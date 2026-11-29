/* eslint-disable no-bitwise -- formatos binários (SSH, U2F, códigos de conferência) usam deslocamentos de bits */
// Compartilhamento seguro (US-3.01, RF 12 e 50) e envio pelo Signal (US-3.02, RF 54)
//
// Link temporário:
//  • O destinatário é identificado pelo "código de compartilhamento" (id da conta de sincronização) e pela chave
//    pública X25519 que ele publicou (F-03). O app mostra a impressão digital para conferência por outro canal.
//  • O conteúdo é cifrado com AES-256-GCM, chave = HKDF(X25519(efêmera, destinatário) || segredo do link).
//    O segredo do link (32 bytes) vai só no fragmento `#` do link, que nunca chega ao servidor. Assim o servidor
//    não abre o bloco (não tem o segredo nem a chave privada) e um link vazado não abre nada sem a chave privada.
//  • Validade (1 a 24 h), número de aberturas e revogação são impostos pelo servidor.
// Proximidade (Bluetooth): X25519 efêmero dos dois lados, código de conferência de 6 dígitos nas duas telas, só
// depois o envio cifrado.

import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha2';
import { aesDecrypt, aesEncrypt, concatBytes, fromB64, fromUtf8, randomBytes, toB64, utf8, wipe } from '../crypto';
import { deriveSharedKey, fingerprint, generateX25519, KeyPair, x25519Shared } from '../crypto/curves';
import { Credential } from '../types/models';
import { KeyPairService } from './KeyPairService';
import { SyncService } from './SyncService';
import { newCredential, Repo } from './Repository';
import { PolicyService } from './PolicyService';
import { AuthenticatorService } from './AuthenticatorService';
import { audit } from './events';

export const SHARE_VERSION = 1;
export const MAX_SHARE_HOURS = 24;
export const MSG_GONE = 'Compartilhamento expirado ou revogado';
export const MSG_BLOCKED = 'A regra desta pasta não permite exportar nem compartilhar as credenciais.';
const AAD = utf8('custodia-share-v1');
const MAX_FIELD = 10000;

export interface SharedItem {
  v: 1;
  kind: 'credential';
  title: string;
  username: string;
  password: string;
  url: string;
  notes: string;
  totp?: string;
  sharedAt: string;
}

export interface Recipient {
  accountId: string;
  publicKey: string;
  fingerprint: string;
}

export interface CreatedLink {
  id: string;
  url: string;
  expiresAt: string;
}

// ---------------------------------------------------------------------------
// Codificação e envelope
// ---------------------------------------------------------------------------
export const toB64Url = (b: Uint8Array) => toB64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/[=]+$/, '');
export function fromB64Url(s: string): Uint8Array {
  const b = s.replace(/-/g, '+').replace(/_/g, '/');
  return fromB64(b + '='.repeat((4 - (b.length % 4)) % 4));
}

/** Formata o código de compartilhamento (32 hex) em grupos de 4 para ler e ditar. */
export const formatShareCode = (id: string) => id.replace(/(.{4})/g, '$1 ').trim().toUpperCase();
export function parseShareCode(input: string): string | null {
  const id = String(input ?? '').replace(/[\s-]/g, '').toLowerCase();
  return /^[0-9a-f]{32}$/.test(id) ? id : null;
}

/** Cifra para a chave pública, com um segredo extra opcional (o do link). Saída em base64. */
export function seal(recipientPublicKey: Uint8Array, payload: unknown, extraSecret: Uint8Array = new Uint8Array(0), context = 'share'): string {
  const eph = generateX25519();
  const shared = x25519Shared(eph.secretKey, recipientPublicKey);
  const key = hkdf(sha256, concatBytes(shared, extraSecret), eph.publicKey, utf8(`custodia/v1/${context}`), 32);
  const ct = aesEncrypt(key, utf8(JSON.stringify(payload)), AAD);
  wipe(shared);
  wipe(key);
  wipe(eph.secretKey);
  return toB64(concatBytes(new Uint8Array([SHARE_VERSION]), eph.publicKey, ct));
}

/** Abre um envelope com a chave privada. Lança se não for para esta chave ou se foi alterado. */
export function open(mySecretKey: Uint8Array, sealedB64: string, extraSecret: Uint8Array = new Uint8Array(0), context = 'share'): any {
  let raw: Uint8Array;
  try {
    raw = fromB64(sealedB64);
  } catch {
    throw new Error('Conteúdo compartilhado inválido.');
  }
  if (raw.length < 1 + 32 + 29 || raw[0] !== SHARE_VERSION) throw new Error('Conteúdo compartilhado inválido.');
  const ephPub = raw.slice(1, 33);
  const shared = x25519Shared(mySecretKey, ephPub);
  const key = hkdf(sha256, concatBytes(shared, extraSecret), ephPub, utf8(`custodia/v1/${context}`), 32);
  try {
    return JSON.parse(fromUtf8(aesDecrypt(key, raw.slice(33), AAD)));
  } catch {
    throw new Error('Não foi possível abrir: o conteúdo não é para este cofre ou foi alterado.');
  } finally {
    wipe(shared);
    wipe(key);
  }
}

const str = (v: unknown, max = MAX_FIELD) => (typeof v === 'string' ? v.slice(0, max) : '');

/** Valida o item recebido (entrada hostil): só os campos conhecidos, com limite de tamanho. */
export function sanitizeItem(raw: any): SharedItem {
  if (!raw || raw.v !== 1 || raw.kind !== 'credential') throw new Error('Conteúdo compartilhado em formato desconhecido.');
  const item: SharedItem = {
    v: 1,
    kind: 'credential',
    title: str(raw.title, 120).trim() || 'Credencial compartilhada',
    username: str(raw.username, 256),
    password: str(raw.password, 512),
    // Endereço recebido de outra conta: só http(s); qualquer outro esquema (javascript:, intent:, file:) é descartado
    url: /^https?:\/\//i.test(str(raw.url, 2048)) ? str(raw.url, 2048) : '',
    notes: str(raw.notes),
    sharedAt: str(raw.sharedAt, 40),
  };
  if (typeof raw.totp === 'string' && raw.totp) item.totp = str(raw.totp, 1024);
  return item;
}

export function itemOf(c: Credential): SharedItem {
  const info = AuthenticatorService.infoOf(c);
  return {
    v: 1,
    kind: 'credential',
    title: c.title,
    username: c.username,
    password: c.password,
    url: c.url,
    notes: c.notes,
    ...(info ? { totp: info.secret } : {}),
    sharedAt: new Date().toISOString(),
  };
}

/** Código de conferência de 6 dígitos a partir das duas chaves públicas (ordem não importa). */
export function verificationCode(a: Uint8Array, b: Uint8Array): string {
  const [x, y] = toB64(a) < toB64(b) ? [a, b] : [b, a];
  const h = sha256(concatBytes(utf8('custodia-proximity'), x, y));
  const n = ((h[0] << 16) | (h[1] << 8) | h[2]) % 1000000;
  return String(n).padStart(6, '0');
}

async function assertShareable(c: Credential) {
  const policy = PolicyService.forCredential(await Repo.folders(), c);
  if (policy.blockExport) throw new Error(MSG_BLOCKED);
}

// ---------------------------------------------------------------------------
// Link temporário
// ---------------------------------------------------------------------------
export const ShareService = {
  /** Meu código e minha impressão digital; publica a chave pública no servidor se preciso. */
  async myIdentity(): Promise<{ code: string; accountId: string; fingerprint: string }> {
    const { client, account } = SyncService.api();
    const pub = await KeyPairService.publicKeyB64();
    await client.request('PUT', '/api/keys/me', { publicKey: pub });
    return { code: formatShareCode(account.accountId), accountId: account.accountId, fingerprint: await KeyPairService.fingerprint() };
  },

  /** Busca a chave do destinatário para o usuário conferir a impressão digital antes de enviar. */
  async lookup(code: string): Promise<Recipient> {
    const accountId = parseShareCode(code);
    if (!accountId) throw new Error('Código de compartilhamento inválido (32 caracteres).');
    const { client, account } = SyncService.api();
    if (accountId === account.accountId) throw new Error('Esse é o seu próprio código.');
    const j = await client.request('GET', `/api/keys/${accountId}`);
    const pk = typeof j?.publicKey === 'string' ? fromB64(j.publicKey) : null;
    if (!pk || pk.length !== 32) throw new Error('O destinatário ainda não publicou a chave (ele precisa abrir "Receber" uma vez).');
    return { accountId, publicKey: j.publicKey, fingerprint: fingerprint(pk) };
  },

  /** Cria o link: cifra para o destinatário + segredo do link e entrega ao servidor só o bloco cifrado. */
  async createLink(credentialId: string, recipient: Recipient, hours: number, maxOpens = 1): Promise<CreatedLink> {
    const h = Math.round(Number(hours));
    if (!Number.isInteger(h) || h < 1 || h > MAX_SHARE_HOURS) throw new Error('A validade vai de 1 a 24 horas.');
    const c = await Repo.credential(credentialId);
    if (!c) throw new Error('Credencial não encontrada.');
    await assertShareable(c);
    const linkSecret = randomBytes(32);
    const ciphertext = seal(fromB64(recipient.publicKey), itemOf(c), linkSecret);
    const { client } = SyncService.api();
    const j = await client.request('POST', '/api/shares', { recipientId: recipient.accountId, ciphertext, expiresInHours: h, maxOpens });
    if (typeof j?.id !== 'string' || !/^[A-Za-z0-9_-]{24}$/.test(j.id)) throw new Error('Resposta inválida do servidor.');
    audit('share.create', `link ${c.id} para ${recipient.accountId.slice(0, 8)} por ${h} h`);
    const url = `custodia://receber/${j.id}#${toB64Url(linkSecret)}`;
    wipe(linkSecret);
    return { id: j.id, url, expiresAt: String(j.expiresAt || '') };
  },

  /** Abre um link recebido (o pedido vem do DeepLinkService). */
  async openLink(id: string, linkKey: string): Promise<SharedItem> {
    const { client } = SyncService.api();
    let j: any;
    try {
      j = await client.request('GET', `/api/shares/${id}`);
    } catch (e: any) {
      if (e?.status === 410) throw new Error(MSG_GONE);
      if (e?.status === 404) throw new Error('Este link não existe ou foi criado para outra pessoa.');
      throw e;
    }
    if (typeof j?.ciphertext !== 'string') throw new Error('Resposta inválida do servidor.');
    const pair = await KeyPairService.ensure();
    const item = sanitizeItem(open(pair.secretKey, j.ciphertext, fromB64Url(linkKey)));
    audit('share.receive', `link ${id}`);
    return item;
  },

  /** Salva o item recebido como uma credencial nova. */
  async saveReceived(item: SharedItem): Promise<Credential> {
    const fields = item.totp ? AuthenticatorService.withTotp([], item.totp) : [];
    const c = newCredential({ title: item.title, username: item.username, password: item.password, url: item.url, notes: item.notes, customFields: fields });
    await Repo.saveCredential(c);
    return c;
  },

  async listMine(): Promise<{ id: string; recipientId: string; expiresAt: string; opens: number; maxOpens: number; status: string }[]> {
    const { client } = SyncService.api();
    const j = await client.request('GET', '/api/shares');
    return (Array.isArray(j?.shares) ? j.shares : []).filter((s: any) => s && typeof s.id === 'string').slice(0, 100);
  },

  async revoke(id: string): Promise<void> {
    if (!/^[A-Za-z0-9_-]{24}$/.test(id)) throw new Error('Link inválido.');
    const { client } = SyncService.api();
    await client.request('DELETE', `/api/shares/${id}`);
  },
};

// ---------------------------------------------------------------------------
// Proximidade (Bluetooth): o canal é injetável para os testes
// ---------------------------------------------------------------------------
export interface ProximityChannel {
  send(text: string): Promise<void>;
  onMessage(listener: (text: string) => void): () => void;
  close(): Promise<void>;
}

const MAX_MESSAGE = 512 * 1024;

/**
 * Sessão de proximidade. Os dois lados trocam as chaves públicas efêmeras ("hello"), mostram o mesmo código de
 * 6 dígitos e só então o remetente envia o item cifrado ("data"). Mensagem malformada encerra a sessão.
 */
export class ProximitySession {
  private keys: KeyPair = generateX25519();
  private peer: Uint8Array | null = null;
  private off: (() => void) | null = null;
  private waiters: ((v: any) => void)[] = [];
  private received: SharedItem | null = null;
  private failed: string | null = null;

  constructor(private readonly channel: ProximityChannel) {
    this.off = channel.onMessage(text => this.onMessage(text));
  }

  private onMessage(text: string) {
    try {
      if (typeof text !== 'string' || text.length > MAX_MESSAGE) throw new Error('Mensagem grande demais.');
      const m = JSON.parse(text);
      if (m?.t === 'hello' && typeof m.pub === 'string' && !this.peer) {
        const pk = fromB64(m.pub);
        if (pk.length !== 32) throw new Error('Chave do outro aparelho inválida.');
        this.peer = pk;
      } else if (m?.t === 'data' && typeof m.ct === 'string' && this.peer) {
        const key = deriveSharedKey(this.keys.secretKey, this.peer, 'proximity');
        try {
          this.received = sanitizeItem(JSON.parse(fromUtf8(aesDecrypt(key, fromB64(m.ct), AAD))));
        } finally {
          wipe(key);
        }
      } else {
        throw new Error('Mensagem inesperada do outro aparelho.');
      }
    } catch (e: any) {
      this.failed = e?.message || 'Falha na proximidade.';
    }
    const w = this.waiters;
    this.waiters = [];
    w.forEach(f => f(null));
  }

  private wait(cond: () => boolean, timeoutMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const start = Date.now();
      const check = () => {
        if (this.failed) return reject(new Error(this.failed));
        if (cond()) return resolve();
        if (Date.now() - start > timeoutMs) return reject(new Error('O outro aparelho não respondeu.'));
        this.waiters.push(check);
        setTimeout(() => {
          const i = this.waiters.indexOf(check);
          if (i >= 0) {
            this.waiters.splice(i, 1);
            check();
          }
        }, Math.min(500, timeoutMs));
      };
      check();
    });
  }

  /** Troca as chaves e devolve o código de conferência para mostrar na tela. */
  async handshake(timeoutMs = 30000): Promise<string> {
    await this.channel.send(JSON.stringify({ t: 'hello', pub: toB64(this.keys.publicKey) }));
    await this.wait(() => !!this.peer, timeoutMs);
    return verificationCode(this.keys.publicKey, this.peer!);
  }

  /** Remetente: depois de o usuário confirmar que o código é igual nas duas telas. */
  async sendCredential(credentialId: string): Promise<void> {
    if (!this.peer) throw new Error('Faça a conferência do código antes.');
    const c = await Repo.credential(credentialId);
    if (!c) throw new Error('Credencial não encontrada.');
    await assertShareable(c);
    const key = deriveSharedKey(this.keys.secretKey, this.peer, 'proximity');
    try {
      await this.channel.send(JSON.stringify({ t: 'data', ct: toB64(aesEncrypt(key, utf8(JSON.stringify(itemOf(c))), AAD)) }));
    } finally {
      wipe(key);
    }
    audit('share.create', `proximidade ${c.id}`);
  }

  /** Destinatário: espera o item. */
  async receive(timeoutMs = 120000): Promise<SharedItem> {
    await this.wait(() => !!this.received, timeoutMs);
    audit('share.receive', 'proximidade');
    return this.received!;
  }

  async close() {
    this.off?.();
    wipe(this.keys.secretKey);
    await this.channel.close().catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Signal (US-3.02): manda só o link (o conteúdo continua cifrado para o destinatário)
// ---------------------------------------------------------------------------
export const SIGNAL_PACKAGE = 'org.thoughtcrime.securesms';

export function signalMessage(link: CreatedLink, title: string): string {
  const until = link.expiresAt ? new Date(link.expiresAt).toLocaleString('pt-BR') : '';
  return `Compartilhei "${title.slice(0, 60)}" com você pelo Custódia. Abra no seu Custódia (vale até ${until}):\n${link.url}`;
}
