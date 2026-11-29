// Verificação de integridade do banco de dados
// Ao iniciar, calcula o SHA-256 do arquivo SQLCipher cifrado e compara com o hash registrado
// na última escrita (guardado fora do banco, em preferências protegidas pelo Keystore).
// Após o desbloqueio, executa PRAGMA integrity_check e compara o digest do conteúdo.

import { vaultDb, VaultDatabase } from '../db/Database';
import { Security } from '../native';
import { bus, Events } from './events';

let debounce: any = null;
let unsub: (() => void) | null = null;
let pendingFileHash: Promise<void> | null = null;
let preUnlock: { status: 'ok' | 'mismatch' | 'unknown'; profileId: string } | null = null;
// Escritas ainda não registradas: o marcador "sujo" fica nas preferências protegidas até o registro novo ser gravado.
// Se o app for encerrado antes disso, o próximo desbloqueio sabe que a divergência é só registro atrasado (não adulteração).
let dirtyMarked = false;
let writeSeq = 0;

const key = (profileId: string, name: string) => `p:${profileId}:${name}`;

async function record() {
  const profileId = vaultDb.profileId;
  if (!vaultDb.isOpen || !profileId) return;
  try {
    const seq = writeSeq;
    const digest = await vaultDb.contentDigest();
    await Security.secureSet(key(profileId, 'digest'), digest);
    const fileHash = await Security.sha256File(VaultDatabase.fileName(profileId));
    if (fileHash) await Security.secureSet(key(profileId, 'dbhash'), fileHash);
    // Nenhuma escrita nova durante o registro: o registro está em dia, tira o marcador
    if (seq === writeSeq) {
      await Security.secureRemove(key(profileId, 'dirty'));
      dirtyMarked = false;
    }
  } catch (e) {
    console.warn('[Integrity] record', e);
  }
}

const MSG_REPAIRED = 'O registro de integridade estava desatualizado (o app foi encerrado antes de gravá-lo) e foi refeito automaticamente.';
const MSG_CONTENT = 'O conteúdo do banco não corresponde ao hash registrado: ele pode ter sido alterado externamente ou restaurado de outra cópia. Se foi você (restaurou um backup ou reinstalou), toque aqui para aceitar; se não foi, troque a senha mestra.';
const MSG_FILE = 'O arquivo foi modificado após o último registro, mas o conteúdo confere (provável encerramento inesperado do app).';

/** Decide o resultado da verificação (função pura). */
function classify(i: { structural: string; contentChanged: boolean; unrecorded: boolean; fileChanged: boolean }): { ok: boolean; repaired: boolean; message: string } {
  if (i.structural !== 'ok') {
    return { ok: false, repaired: false, message: `O banco de dados apresenta corrupção (${i.structural}). Restaure um backup em Ajustes > Backup > Restaurar Backup.` };
  }
  // Autocorreção: o app foi fechado antes de gravar o registro; o banco está íntegro e o registro é refeito sozinho.
  if (i.contentChanged && i.unrecorded) return { ok: true, repaired: true, message: MSG_REPAIRED };
  if (i.contentChanged) return { ok: false, repaired: false, message: MSG_CONTENT };
  return { ok: true, repaired: false, message: i.fileChanged ? MSG_FILE : 'Banco íntegro' };
}

export const IntegrityService = {
  /** Antes do desbloqueio: compara o hash do arquivo cifrado com o registrado. */
  async checkFile(profileId: string): Promise<'ok' | 'mismatch' | 'unknown'> {
    // Logo após um bloqueio o banco ainda está sendo fechado e o hash do arquivo, registrado
    for (let i = 0; i < 30 && vaultDb.isOpen; i++) await new Promise(r => setTimeout(r, 100));
    if (pendingFileHash) await pendingFileHash.catch(() => {});
    const stored = await Security.secureGet(key(profileId, 'dbhash'));
    const current = await Security.sha256File(VaultDatabase.fileName(profileId)).catch(() => null);
    const status = !stored || !current ? 'unknown' : stored === current ? 'ok' : 'mismatch';
    preUnlock = { status, profileId };
    return status;
  },

  /** Após o desbloqueio: integridade estrutural + digest do conteúdo. */
  async checkAfterUnlock(): Promise<{ ok: boolean; message: string }> {
    const profileId = vaultDb.profileId!;
    const structural = await vaultDb.integrityCheck().catch(() => 'erro');
    const stored = await Security.secureGet(key(profileId, 'digest'));
    // O app foi encerrado antes de registrar as últimas escritas da sessão anterior?
    const unrecorded = (await Security.secureGet(key(profileId, 'dirty'))) === '1';
    let digest = await vaultDb.contentDigest();
    // Escrita legítima em andamento (sincronização, autofill) no instante da conferência: espera e confere de novo
    if (stored && stored !== digest && (debounce || unrecorded === false)) {
      await new Promise(r => setTimeout(r, 1500));
      if (debounce) await IntegrityService.flush();
      digest = await vaultDb.contentDigest();
    }
    const fileChanged = preUnlock?.profileId === profileId && preUnlock.status === 'mismatch';
    const contentChanged = !!stored && stored !== digest && !(await IntegrityService.currentIsRecorded(profileId, digest));
    const { ok, repaired, message } = classify({ structural, contentChanged, unrecorded, fileChanged });
    await vaultDb.setKv('lastIntegrityCheck', JSON.stringify({ at: new Date().toISOString(), ok, message, fileStatus: preUnlock?.status || 'unknown', repaired }));
    if (!stored || (ok && (fileChanged || repaired))) await record();
    // Divergência só do arquivo já conciliada (conteúdo confere): novas verificações na sessão não repetem o alerta
    if (ok && preUnlock?.profileId === profileId) preUnlock = { status: 'ok', profileId };
    return { ok, message };
  },

  /** O digest atual já é o registrado? (relido do armazenamento protegido, caso um registro novo tenha acabado de sair) */
  async currentIsRecorded(profileId: string, digest: string): Promise<boolean> {
    return (await Security.secureGet(key(profileId, 'digest'))) === digest;
  },

  /**
   * Correção com um toque (banner "Falha na verificação"): se a estrutura do banco está íntegra, aceita o conteúdo atual
   * como novo registro e confere de novo. Corrupção estrutural não é corrigida (o app orienta restaurar um backup).
   */
  async reconcile(): Promise<{ ok: boolean; message: string }> {
    const structural = await vaultDb.integrityCheck().catch(() => 'erro');
    if (structural !== 'ok') return { ok: false, message: `O banco de dados apresenta corrupção (${structural}). Restaure um backup em Ajustes > Backup > Restaurar Backup.` };
    await record();
    preUnlock = vaultDb.profileId ? { status: 'ok', profileId: vaultDb.profileId } : null;
    const r = await IntegrityService.checkAfterUnlock();
    bus.emit(Events.INTEGRITY_CHECKED);
    return r;
  },

  async lastResult(): Promise<{ at: string; ok: boolean; message: string; fileStatus: string } | null> {
    const raw = vaultDb.isOpen ? await vaultDb.getKv('lastIntegrityCheck') : null;
    return raw ? JSON.parse(raw) : null;
  },

  start() {
    unsub?.();
    dirtyMarked = false;
    unsub = vaultDb.onAnyWrite(() => {
      writeSeq += 1;
      const profileId = vaultDb.profileId;
      if (!dirtyMarked && profileId) {
        dirtyMarked = true;
        Security.secureSet(key(profileId, 'dirty'), '1').catch(() => {
          dirtyMarked = false;
        });
      }
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => {
        debounce = null;
        record();
      }, 400);
    });
  },

  /** Com o banco fechado, o arquivo cifrado é estável: registra seu SHA-256. */
  recordFileHash(profileId: string): Promise<void> {
    pendingFileHash = (async () => {
      const fileHash = await Security.sha256File(VaultDatabase.fileName(profileId)).catch(() => null);
      if (fileHash) await Security.secureSet(key(profileId, 'dbhash'), fileHash);
    })();
    return pendingFileHash;
  },

  async flush() {
    if (debounce) clearTimeout(debounce);
    debounce = null;
    await record();
  },

  stop() {
    unsub?.();
    unsub = null;
  },
};
