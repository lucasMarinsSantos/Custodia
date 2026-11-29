// Acesso de emergência (US-3.12, RF 20)
//
// Dono: escolhe contatos de confiança (código de compartilhamento + impressão digital conferida). Para cada um, o
// app cifra um retrato do cofre (credenciais e notas, sem anexos) para a chave pública do contato e entrega ao
// servidor. O retrato é refeito no desbloqueio quando o cofre mudou e a cada backup automático.
// Contato: pede o acesso; o servidor só libera o pacote depois da carência de 24 h sem negação. O dono recebe um
// alerta (e notificação) ao abrir o cofre enquanto há pedido em aberto, e pode negar ou revogar.
// Limite documentado: o servidor controla o relógio. Ele não lê o pacote, mas um servidor malicioso poderia
// liberar antes da carência para o contato legítimo.

import { vaultDb } from '../db/Database';
import { fromB64 } from '../crypto';
import { Credential, SecureNote } from '../types/models';
import { AlertService } from './AlertService';
import { PolicyService } from './PolicyService';
import { Repo } from './Repository';
import { KeyPairService } from './KeyPairService';
import { open, parseShareCode, seal, ShareService } from './ShareService';
import { SyncService } from './SyncService';
import { audit } from './events';

export const KV_CONTACTS = 'emergency:contacts';
export const KV_DIGEST = 'emergency:digest';
export const MAX_CONTACTS = 5;
export const MAX_PACKAGE_CHARS = 512 * 1024;

export interface EmergencyContact {
  accountId: string;
  name: string;
  publicKey: string;
  fingerprint: string;
  addedAt: string;
}

export type GrantStatus = 'idle' | 'waiting' | 'available' | 'denied';

export interface GrantView {
  id: string;
  grantorId: string;
  granteeId: string;
  status: GrantStatus;
  requestedAt: string | null;
  availableAt: string | null;
}

export interface EmergencyPackage {
  v: 1;
  createdAt: string;
  owner: string;
  credentials: Pick<Credential, 'title' | 'username' | 'password' | 'url' | 'notes'>[];
  notes: { title: string; content: string }[];
}

const STATUSES: GrantStatus[] = ['idle', 'waiting', 'available', 'denied'];

function sanitizeGrant(g: any): GrantView | null {
  if (!g || typeof g.id !== 'string' || !/^[A-Za-z0-9_-]{24}$/.test(g.id) || !STATUSES.includes(g.status)) return null;
  const date = (v: unknown) => (typeof v === 'string' && v.length <= 40 ? v : null);
  return { id: g.id, grantorId: String(g.grantorId || ''), granteeId: String(g.granteeId || ''), status: g.status, requestedAt: date(g.requestedAt), availableAt: date(g.availableAt) };
}

async function readContacts(): Promise<EmergencyContact[]> {
  try {
    const raw = await vaultDb.getKv(KV_CONTACTS);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter(c => c && typeof c.accountId === 'string' && typeof c.publicKey === 'string') : [];
  } catch {
    return [];
  }
}

export const MSG_PROTECTED_OUT = 'Pastas com a regra "Bloquear exportação" ficam fora do pacote de emergência.';

/**
 * Retrato do cofre para o contato: credenciais e notas, sem anexos nem histórico. Itens de pastas com
 * "Bloquear exportação" ficam de fora (a regra da pasta vale também para o acesso de emergência).
 */
export async function buildPackage(ownerName: string): Promise<EmergencyPackage> {
  const folders = await Repo.folders();
  const allowed = (item: { folderId?: string | null }) => !PolicyService.effective(folders, item.folderId ?? null).blockExport;
  const creds = (await vaultDb.all<Credential>('credentials')).filter(allowed);
  const notes = (await vaultDb.all<SecureNote>('notes')).filter(allowed);
  return {
    v: 1,
    createdAt: new Date().toISOString(),
    owner: ownerName.slice(0, 60),
    credentials: creds.map(c => ({ title: c.title, username: c.username, password: c.password, url: c.url, notes: c.notes })),
    notes: notes.map(n => ({ title: n.title || '', content: n.content || '' })),
  };
}

function sanitizePackage(p: any): EmergencyPackage {
  if (!p || p.v !== 1 || !Array.isArray(p.credentials) || !Array.isArray(p.notes)) throw new Error('Pacote de emergência em formato desconhecido.');
  const s = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
  return {
    v: 1,
    createdAt: s(p.createdAt, 40),
    owner: s(p.owner, 60),
    credentials: p.credentials.slice(0, 20000).map((c: any) => ({ title: s(c?.title, 120), username: s(c?.username, 256), password: s(c?.password, 512), url: s(c?.url, 2048), notes: s(c?.notes, 10000) })),
    notes: p.notes.slice(0, 5000).map((n: any) => ({ title: s(n?.title, 120), content: s(n?.content, 20000) })),
  };
}

export const EmergencyService = {
  contacts: readContacts,

  /** Adiciona um contato depois de o usuário conferir a impressão digital (ShareService.lookup). */
  async addContact(code: string, name: string, confirmedFingerprint: string): Promise<EmergencyContact> {
    const r = await ShareService.lookup(code);
    if (r.fingerprint !== confirmedFingerprint) throw new Error('A impressão digital mudou desde a conferência. Confira de novo.');
    const list = await readContacts();
    if (list.some(c => c.accountId === r.accountId)) throw new Error('Esse contato já é de emergência.');
    if (list.length >= MAX_CONTACTS) throw new Error(`No máximo ${MAX_CONTACTS} contatos de emergência.`);
    const contact: EmergencyContact = { accountId: r.accountId, name: String(name ?? '').trim().slice(0, 40) || 'Contato', publicKey: r.publicKey, fingerprint: r.fingerprint, addedAt: new Date().toISOString() };
    await vaultDb.setKv(KV_CONTACTS, JSON.stringify([...list, contact]));
    await this.publish(true);
    audit('emergency', `contato adicionado ${r.accountId.slice(0, 8)}`);
    return contact;
  },

  async removeContact(accountId: string): Promise<void> {
    const list = await readContacts();
    const grant = (await this.outgoing()).find(g => g.granteeId === accountId);
    const { client } = SyncService.api();
    if (grant) await client.request('DELETE', `/api/emergency/grants/${grant.id}`);
    await vaultDb.setKv(KV_CONTACTS, JSON.stringify(list.filter(c => c.accountId !== accountId)));
    audit('emergency', `contato removido ${accountId.slice(0, 8)}`);
  },

  /** Envia (ou refaz) o pacote para cada contato. Sem mudança no cofre, não reenvia (a não ser com `force`). */
  async publish(force = false, ownerName = ''): Promise<number> {
    const list = await readContacts();
    if (!list.length) return 0;
    const digest = await vaultDb.contentDigest();
    if (!force && (await vaultDb.getKv(KV_DIGEST)) === digest) return 0;
    const pkg = await buildPackage(ownerName);
    const { client } = SyncService.api();
    let sent = 0;
    for (const c of list) {
      const ciphertext = seal(fromB64(c.publicKey), pkg, undefined, 'emergency');
      if (ciphertext.length > MAX_PACKAGE_CHARS) throw new Error('O cofre ficou grande demais para o pacote de emergência (máximo 512 KB).');
      const r = await client.request('PUT', '/api/emergency/grants', { granteeId: c.accountId, ciphertext });
      // Acesso já liberado: o servidor congela o pacote e não aceita senhas novas sem novo pedido.
      if (!r?.frozen) sent++;
    }
    await vaultDb.setKv(KV_DIGEST, digest);
    return sent;
  },

  async outgoing(): Promise<GrantView[]> {
    const { client } = SyncService.api();
    const j = await client.request('GET', '/api/emergency/grants');
    return (Array.isArray(j?.grants) ? j.grants : []).map(sanitizeGrant).filter(Boolean) as GrantView[];
  },

  async incoming(): Promise<GrantView[]> {
    const { client } = SyncService.api();
    await ShareService.myIdentity().catch(() => null);
    const j = await client.request('GET', '/api/emergency/incoming');
    return (Array.isArray(j?.grants) ? j.grants : []).map(sanitizeGrant).filter(Boolean) as GrantView[];
  },

  /** Dono: confere pedidos em aberto e acessos já liberados e cria o alerta (chamado no desbloqueio). */
  async checkRequests(): Promise<GrantView[]> {
    const active = (await this.outgoing()).filter(g => g.status === 'waiting' || g.status === 'available');
    const contacts = await readContacts();
    for (const g of active) {
      const who = contacts.find(c => c.accountId === g.granteeId)?.name || 'Um contato';
      const when = g.availableAt ? new Date(g.availableAt).toLocaleString('pt-BR') : '24 horas';
      await AlertService.raise({
        type: 'emergency',
        severity: 'danger',
        title: g.status === 'available' ? `${who} já pode ler o seu cofre (acesso de emergência)` : `${who} pediu acesso de emergência`,
        message:
          g.status === 'available'
            ? `O acesso foi liberado em ${when}, com o retrato do cofre daquele momento. Se não foi combinado, negue ou revogue em Ajustes → Acesso de emergência e troque as senhas.`
            : `Se você não negar, o acesso de leitura será liberado em ${when}. Abra Ajustes → Acesso de emergência.`,
        ref: `${g.id}:${g.status}`,
      });
    }
    return active;
  },

  async deny(id: string): Promise<void> {
    const { client } = SyncService.api();
    await client.request('POST', `/api/emergency/grants/${id}/deny`);
    audit('emergency', `pedido negado ${id.slice(0, 6)}`);
  },

  /** Contato: pede o acesso. */
  async request(id: string): Promise<GrantView | null> {
    const { client } = SyncService.api();
    const g = sanitizeGrant(await client.request('POST', `/api/emergency/grants/${id}/request`));
    audit('emergency', `acesso pedido ${id.slice(0, 6)}`);
    return g;
  },

  /** Contato: baixa e abre o pacote (só depois da carência). Fica só em memória, para leitura. */
  async openPackage(id: string): Promise<EmergencyPackage> {
    const { client } = SyncService.api();
    let j: any;
    try {
      j = await client.request('GET', `/api/emergency/grants/${id}/package`);
    } catch (e: any) {
      if (e?.status === 423) throw new Error(e.message || 'Acesso ainda não liberado.');
      throw e;
    }
    if (typeof j?.ciphertext !== 'string') throw new Error('Resposta inválida do servidor.');
    const pair = await KeyPairService.ensure();
    const pkg = sanitizePackage(open(pair.secretKey, j.ciphertext, undefined, 'emergency'));
    audit('emergency', `pacote aberto ${id.slice(0, 6)}`);
    return pkg;
  },
};

export { parseShareCode };
