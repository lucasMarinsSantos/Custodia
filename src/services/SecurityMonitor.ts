// Monitor de segurança: liga os serviços da Sprint 2 ao ciclo de vida do cofre
//  • Histórico de acessos (US-2.10) e notificações do sistema (US-2.10)
//  • Vazamentos (US-2.08): verificação automática ao salvar/alterar uma senha e periódica (a cada 7 dias),
//    quando "breachAutoCheck" está ligado. Sem rede, a verificação é adiada sem incomodar o usuário.
//    A periódica roda no desbloqueio e quando o app volta ao primeiro plano (timers de JS não rodam em segundo
//    plano no Android, e um intervalo longo só manteria um timer pendurado).
// Chamado uma vez por AppController.init().

import { AppState } from 'react-native';
import { vaultDb } from '../db/Database';
import { AccessLogService } from './AccessLogService';
import { AuditKind, AuditService } from './AuditService';
import { KeyPairService } from './KeyPairService';
import { EmergencyService } from './EmergencyService';
import { PublicDataService } from './PublicDataService';
import { RotationService } from './RotationService';
import { ReportService } from './ReportService';
import { LocationLockService } from './LocationLockService';
import { ScreenProtection } from './ScreenProtection';
import { BackupService } from './BackupService';
import { Notifications } from '../native/notifications';
import { AutofillService, PASSWORD_CHANGE_EVENT } from './AutofillService';
import { BreachOfflineError, BreachService } from './BreachService';
import { bus, Events } from './events';
import { NotificationService } from './NotificationService';
import { Repo } from './Repository';
import { Vault } from './VaultService';
import { afterIntegrityCheck } from './unlockGate';

/** Espera depois de salvar antes de consultar (edições seguidas viram uma consulta só). */
export const AUTO_CHECK_DEBOUNCE_MS = 1500;
/** Espera depois do desbloqueio antes da verificação periódica (não atrasa a abertura do cofre). */
export const PERIODIC_DELAY_MS = 5000;
const KV_NOTIF_ASKED = 'notifPermissionAsked';

let initialized = false;
const pendingIds = new Set<string>();
let debounce: ReturnType<typeof setTimeout> | null = null;
let periodicTimer: ReturnType<typeof setTimeout> | null = null;
let periodicRunning = false;

const autoEnabled = () => Vault.isUnlocked && !!Vault.settings.breachAutoCheck;

function logDeferred(e: any) {
  if (e instanceof BreachOfflineError) console.warn('[Vazamentos] verificação automática adiada: sem rede');
  else console.warn('[Vazamentos] verificação automática falhou:', e?.message);
}

function clearTimers() {
  if (debounce) clearTimeout(debounce);
  if (periodicTimer) clearTimeout(periodicTimer);
  debounce = periodicTimer = null;
  pendingIds.clear();
}

export const SecurityMonitor = {
  init() {
    if (initialized) return;
    initialized = true;
    // A ordem importa: o histórico grava a tentativa antes de a notificação contar as falhas
    AuditService.init();
    AccessLogService.init();
    LocationLockService.init();
    ScreenProtection.init();
    NotificationService.init();

    // Auditoria (US-3.16): escritas nas coleções do usuário e ações pedidas pelos serviços (exportar, importar...)
    vaultDb.onWrite(e => {
      if (['credentials', 'notes', 'forms', 'folders', 'sshKeys'].includes(e.collection)) {
        AuditService.record(e.deleted ? 'credential.delete' : 'credential.update', `${e.collection} ${e.id}`).catch(() => {});
      }
    });
    // Rotação assistida (US-3.05): o aviso de troca de senha do preenchimento automático confirma a pendente
    bus.on(PASSWORD_CHANGE_EVENT, () => {
      AutofillService.passwordChangeSuggestions()
        .then(async list => {
          for (const sug of list) {
            if (sug.type === 'update' && sug.url && (await RotationService.confirmByDomain(sug.url, sug.credentialId))) bus.emit(Events.DATA_CHANGED);
          }
        })
        .catch(() => {});
    });
    bus.on(Events.AUDIT, (p: { kind: AuditKind; detail?: string }) => {
      AuditService.record(p.kind, p.detail ?? '').catch(() => {});
    });

    vaultDb.onWrite(e => {
      if (e.collection !== 'credentials') return;
      if (e.deleted) {
        BreachService.forget(e.id).catch(() => {});
        return;
      }
      if (!autoEnabled()) return;
      pendingIds.add(e.id);
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => {
        this.runAutoChecks().catch(logDeferred);
      }, AUTO_CHECK_DEBOUNCE_MS);
    });

    bus.on(Events.UNLOCKED, () => {
      this.onUnlocked().catch(e => console.warn('[Segurança] desbloqueio', e?.message));
    });
    AppState.addEventListener?.('change', st => {
      if (st === 'active' && Vault.isUnlocked) this.runPeriodic().catch(logDeferred);
    });
    bus.on(Events.LOCKED, () => {
      clearTimers();
      BreachService.clearMemory();
      KeyPairService.clear();
    });
  },

  async onUnlocked() {
    await BreachService.load();
    // As verificações gravam alertas no banco: só depois da verificação de integridade do desbloqueio
    await afterIntegrityCheck();
    if (!Vault.isUnlocked) return;
    AuditService.record('vault.unlock', Vault.currentProfile?.name ?? '').catch(() => {});
    // Acesso de emergência (US-3.12): pedidos em aberto viram alerta; o pacote é refeito se o cofre mudou
    setTimeout(() => {
      if (!Vault.isUnlocked) return;
      EmergencyService.checkRequests().catch(() => {});
      EmergencyService.publish(false, Vault.currentProfile?.name ?? '').catch(() => {});
      // Lembretes com o app fechado (M-03): reagendados a cada desbloqueio
      SecurityMonitor.scheduleReminders().catch(() => {});
      // Retrato semanal dos relatórios (US-3.07)
      ReportService.recordWeekly().catch(() => {});
      // Bases públicas (G-02, G-07): aplica o que já foi baixado e atualiza uma vez por semana
      PublicDataService.loadCached()
        .then(() => PublicDataService.update())
        .catch(() => PublicDataService.checkPolicies().catch(() => {}));
    }, PERIODIC_DELAY_MS);
    if (Vault.settings.securityNotifications && !(await vaultDb.getKv(KV_NOTIF_ASKED))) {
      await vaultDb.setKv(KV_NOTIF_ASKED, new Date().toISOString());
      await NotificationService.ensurePermission();
    }
    if (periodicTimer) clearTimeout(periodicTimer);
    periodicTimer = setTimeout(() => {
      periodicTimer = null;
      this.runPeriodic().catch(logDeferred);
    }, PERIODIC_DELAY_MS);
  },

  /** M-03: backup atrasado (1 dia depois do previsto) e vazamentos sem conferir há 8 dias. */
  async scheduleReminders(): Promise<void> {
    const st = await BackupService.status();
    await Notifications.scheduleReminder('backup', st.autoBackup && st.nextAt ? Date.parse(st.nextAt) + 24 * 3600 * 1000 : 0);
    await Notifications.scheduleReminder('breach', Vault.settings.breachAutoCheck ? Date.now() + 8 * 24 * 3600 * 1000 : 0);
  },

  /** Verifica as credenciais salvas/alteradas desde a última rodada (só consulta se a senha mudou). */
  async runAutoChecks(): Promise<number> {
    const ids = [...pendingIds];
    pendingIds.clear();
    if (!autoEnabled()) return 0;
    let checked = 0;
    for (const id of ids) {
      const cred = await Repo.credential(id);
      if (!cred || !Vault.isUnlocked) continue;
      const r = await BreachService.checkCredential(cred);
      if (!r.cached) checked++;
    }
    return checked;
  },

  /** Verificação periódica do cofre inteiro, se ligada e vencida. */
  async runPeriodic(): Promise<boolean> {
    if (periodicRunning || !autoEnabled() || !(await BreachService.isDue())) return false;
    periodicRunning = true;
    try {
      const run = await BreachService.checkAll(await Repo.credentials());
      if (run.offline) throw new BreachOfflineError();
      return true;
    } finally {
      periodicRunning = false;
    }
  },

  /** Apenas para testes. */
  _reset() {
    clearTimers();
  },
};
