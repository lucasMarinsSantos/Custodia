// Relatórios de segurança (US-3.07, RF 26 e 33)
//  • Retrato semanal das métricas (sem nenhuma senha dentro), gravado no desbloqueio: pontuação, fracas,
//    reutilizadas, vazadas, antigas, adicionadas na semana e quantas precisam ser trocadas.
//  • Evolução mensal (último retrato de cada mês).
//  • PDF: credenciais de uma pasta (com senha obrigatória quando há senhas), relatório de segurança e auditoria.
// O PDF é desenhado no nativo (pdfbox-android, AES-256). Texto do usuário vai como texto simples e limitado.

import { NativeModules } from 'react-native';
import { vaultDb } from '../db/Database';
import { Credential, Folder, PasswordStrength } from '../types/models';
import { AnalysisService } from './AnalysisService';
import { ExpiryService } from './ExpiryService';
import { BreachService } from './BreachService';
import { PolicyService } from './PolicyService';
import { Repo } from './Repository';
import { AuditService } from './AuditService';
import { audit } from './events';

const M: any = NativeModules || {};
export const MIN_PDF_PASSWORD = 12;
export const MSG_PDF_PASSWORD = `A senha do PDF precisa de pelo menos ${MIN_PDF_PASSWORD} caracteres.`;
export const KV_SNAPSHOTS = 'reports:snapshots';
export const MAX_SNAPSHOTS = 104;
export const MAX_PDF_LINES = 5000;
const DAY = 86400000;

export interface WeeklySnapshot {
  week: string;
  at: string;
  total: number;
  score: number;
  weak: number;
  reused: number;
  breached: number;
  old: number;
  added: number;
  needChange: number;
  distribution: Record<PasswordStrength, number>;
}

export interface PdfDoc {
  title: string;
  subtitle?: string;
  sections: { heading: string; lines?: string[]; bars?: { label: string; value: number; color: string }[] }[];
}

/** Semana ISO ("2026-W48"). */
export function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const year = t.getUTCFullYear();
  const week = Math.ceil(((t.getTime() - Date.UTC(year, 0, 1)) / DAY + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** Métricas atuais (função pura). */
export function computeSnapshot(creds: Credential[], folders: Folder[], breached: Set<string>, now = Date.now()): WeeklySnapshot {
  const active = creds.filter(c => !c.inactive);
  const r = AnalysisService.report(active);
  const att = ExpiryService.attention(active, folders, now);
  const reusedIds = new Set(r.reused.flat().map(c => c.id));
  const weakIds = new Set(r.weak.map(c => c.id));
  const breachedIn = active.filter(c => breached.has(c.id));
  const needChange = new Set([...weakIds, ...reusedIds, ...breachedIn.map(c => c.id), ...att.old.map(c => c.id), ...att.expired.map(c => c.id)]);
  return {
    week: isoWeek(new Date(now)),
    at: new Date(now).toISOString(),
    total: active.length,
    score: r.score,
    weak: weakIds.size,
    reused: reusedIds.size,
    breached: breachedIn.length,
    old: att.old.length + att.expired.length,
    added: creds.filter(c => now - Date.parse(c.createdAt) <= 7 * DAY).length,
    needChange: needChange.size,
    distribution: r.distribution,
  };
}

/** Último retrato de cada mês, em ordem (para o gráfico de evolução). */
export function monthlyEvolution(list: WeeklySnapshot[]): { month: string; score: number; weak: number; total: number }[] {
  const byMonth = new Map<string, WeeklySnapshot>();
  for (const s of [...list].sort((a, b) => a.at.localeCompare(b.at))) byMonth.set(s.at.slice(0, 7), s);
  return [...byMonth.entries()].map(([month, s]) => ({ month, score: s.score, weak: s.weak, total: s.total }));
}

/** Texto seguro para o PDF: sem controles, tamanho limitado. */
export const pdfText = (v: unknown, max = 200) =>
  String(v ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ')
    .slice(0, max);

async function breachedIds(): Promise<Set<string>> {
  const entries = BreachService.cachedEntries();
  return new Set(Object.entries(entries).filter(([, e]) => e && e.count > 0).map(([id]) => id));
}

async function readSnapshots(): Promise<WeeklySnapshot[]> {
  try {
    const list = JSON.parse((await vaultDb.getKv(KV_SNAPSHOTS)) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export const ReportService = {
  snapshots: readSnapshots,

  /** Grava (ou atualiza) o retrato da semana. Chamado no desbloqueio. */
  async recordWeekly(now = Date.now()): Promise<WeeklySnapshot> {
    const snap = computeSnapshot(await Repo.credentials(), await Repo.folders(), await breachedIds(), now);
    const list = (await readSnapshots()).filter(s => s.week !== snap.week);
    list.push(snap);
    list.sort((a, b) => a.at.localeCompare(b.at));
    await vaultDb.setKv(KV_SNAPSHOTS, JSON.stringify(list.slice(-MAX_SNAPSHOTS)));
    return snap;
  },

  /** Documento do relatório de segurança (o mesmo número da tela). */
  async securityDoc(): Promise<PdfDoc> {
    const snap = await this.recordWeekly();
    const evo = monthlyEvolution(await readSnapshots());
    return {
      title: 'Relatório de segurança do cofre',
      subtitle: `Gerado em ${new Date().toLocaleString('pt-BR')} • semana ${snap.week}`,
      sections: [
        {
          heading: 'Resumo da semana',
          lines: [
            `Pontuação de segurança: ${snap.score}/100`,
            `Credenciais ativas: ${snap.total}`,
            `Adicionadas nos últimos 7 dias: ${snap.added}`,
            `Precisam ser trocadas: ${snap.needChange}`,
            `Fracas: ${snap.weak} • Reutilizadas: ${snap.reused} • Vazadas: ${snap.breached} • Antigas ou vencidas: ${snap.old}`,
          ],
        },
        {
          heading: 'Força das senhas',
          bars: [
            { label: 'Críticas', value: snap.distribution.critical, color: '#B91C1C' },
            { label: 'Fracas', value: snap.distribution.weak, color: '#EA580C' },
            { label: 'Médias', value: snap.distribution.medium, color: '#CA8A04' },
            { label: 'Fortes', value: snap.distribution.strong, color: '#16A34A' },
            { label: 'Muito fortes', value: snap.distribution.very_strong, color: '#0D9488' },
          ],
        },
        {
          heading: 'Evolução mensal da pontuação',
          bars: evo.slice(-12).map(e => ({ label: e.month, value: e.score, color: '#0D9488' })),
        },
      ],
    };
  },

  /** Documento das credenciais de uma pasta (e subpastas). Recusa a pasta que proíbe exportar. */
  async folderDoc(folderId: string | null, includePasswords: boolean): Promise<PdfDoc> {
    const folders = await Repo.folders();
    const ids = new Set<string | null>([folderId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const f of folders) {
        if (f.parentId !== null && ids.has(f.parentId) && !ids.has(f.id)) {
          ids.add(f.id);
          grew = true;
        }
      }
    }
    const creds = (await Repo.credentials()).filter(c => ids.has(c.folderId));
    if (creds.some(c => PolicyService.forCredential(folders, c).blockExport)) throw new Error('A regra desta pasta não permite exportar.');
    const name = folderId ? Repo.folderPath(folders, folderId) : 'Sem pasta';
    return {
      title: `Credenciais: ${pdfText(name, 80)}`,
      subtitle: `${creds.length} itens • ${new Date().toLocaleString('pt-BR')}${includePasswords ? ' • CONFIDENCIAL' : ''}`,
      sections: creds.slice(0, MAX_PDF_LINES / 5).map(c => ({
        heading: pdfText(c.title, 120),
        lines: [
          c.username ? `Usuário: ${pdfText(c.username)}` : '',
          c.url ? `Site: ${pdfText(c.url)}` : '',
          includePasswords ? `Senha: ${pdfText(c.password, 512)}` : '',
          c.notes ? `Notas: ${pdfText(c.notes, 500)}` : '',
        ].filter(Boolean),
      })),
    };
  },

  async auditDoc(days = 30): Promise<PdfDoc> {
    const since = Date.now() - days * DAY;
    const entries = (await AuditService.list()).filter(e => Date.parse(e.at) >= since);
    const chain = await AuditService.verifyChain();
    return {
      title: 'Registro de auditoria',
      subtitle: `Últimos ${days} dias • ${entries.length} entradas • cadeia ${chain.ok ? 'íntegra' : 'ADULTERADA'}`,
      sections: [{ heading: 'Ações registradas', lines: entries.slice(0, MAX_PDF_LINES).map(e => `#${e.seq} ${new Date(e.at).toLocaleString('pt-BR')} • ${e.kind}${e.detail ? ' • ' + pdfText(e.detail, 120) : ''}`) }],
    };
  },

  /**
   * Desenha o PDF (com senha opcional). O AES-256 do PDF só é tão forte quanto a senha (dá para tentar senhas
   * fora do aparelho), por isso o mínimo é 12 caracteres. e devolve o arquivo em base64 para salvar. */
  async render(doc: PdfDoc, password: string | null, name: string): Promise<{ name: string; mime: string; base64: string }> {
    if (!M.CustodiaPdf) throw new Error('Geração de PDF indisponível neste aparelho.');
    if (password !== null && password.length < MIN_PDF_PASSWORD) throw new Error(MSG_PDF_PASSWORD);
    const base64 = await M.CustodiaPdf.create(JSON.stringify(doc), password || '');
    return { name: name.replace(/[^\w.-]/g, '_').slice(0, 80) + '.pdf', mime: 'application/pdf', base64 };
  },

  async auditPdf(days = 30, password: string | null = null) {
    audit('export', 'PDF da auditoria');
    return this.render(await this.auditDoc(days), password, `custodia-auditoria-${days}d`);
  },

  async securityPdf(password: string | null = null) {
    audit('export', 'PDF do relatório de segurança');
    return this.render(await this.securityDoc(), password, 'custodia-relatorio-seguranca');
  },

  /** PDF de pasta: com senhas, a proteção por senha é obrigatória. */
  async folderPdf(folderId: string | null, includePasswords: boolean, password: string | null) {
    if (includePasswords && !password) throw new Error('Defina uma senha para o PDF: ele terá as senhas da pasta.');
    audit('export', `PDF da pasta ${folderId ?? 'sem pasta'}${includePasswords ? ' com senhas' : ''}`);
    return this.render(await this.folderDoc(folderId, includePasswords), password, 'custodia-pasta');
  },
};
