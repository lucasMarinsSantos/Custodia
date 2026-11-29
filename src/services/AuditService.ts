// Registro de auditoria imutável e assinado (US-3.16, RF 66, F-04)
//
// Cada evento sensível vira uma entrada encadeada: `hash = SHA-256(seq | at | kind | detail | prev)` e
// `sig = Ed25519(hash)`. A chave de assinatura é derivada da DEK por HKDF, então só quem abre o cofre assina.
// Apagar, trocar ou reordenar uma entrada quebra o encadeamento, e `verifyChain` aponta onde.
// Troca da DEK (recuperação, US-2.17): a chave de assinatura muda junto. Antes de a DEK antiga sumir, uma entrada
// de passagem assinada pela chave antiga registra a chave nova (`nextKey`); cada entrada leva a chave que a assinou
// (`pub`). A verificação segue as passagens e exige que a última chave seja a da DEK atual.
// O serviço só acrescenta: não existe `remove` nem `update`. `detail` nunca recebe segredo (senha, TOTP, chave);
// quem chama passa um texto curto como "credencial <id>" e este serviço corta e limpa o resto.

import { vaultDb } from '../db/Database';
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha2';
import { fromHex, sha256Hex, toHex, utf8 } from '../crypto';
import { generateEd25519, sign, verify } from '../crypto/curves';
import { Vault } from './VaultService';

export type AuditKind =
  | 'vault.unlock'
  | 'vault.lock'
  | 'credential.view'
  | 'credential.copy'
  | 'credential.create'
  | 'credential.update'
  | 'credential.delete'
  | 'export'
  | 'import'
  | 'backup'
  | 'restore'
  | 'share.create'
  | 'share.receive'
  | 'emergency'
  | 'settings'
  | 'security';

export interface AuditEntry {
  /** Número de ordem com 10 dígitos, para a coleção ordenar por id. */
  id: string;
  seq: number;
  at: string;
  kind: AuditKind;
  detail: string;
  prev: string;
  hash: string;
  sig: string;
  /** Chave pública que assinou (hex). Ausente nas entradas antigas: vale a chave da DEK atual. */
  pub?: string;
  /** Entrada de passagem: a próxima chave de assinatura, depois da troca da DEK. */
  nextKey?: string;
}

export interface ChainResult {
  ok: boolean;
  count: number;
  /** Primeira entrada que não confere (seq), quando `ok` é falso. */
  brokenAt?: number;
  reason?: string;
}

export const MAX_DETAIL = 160;
export const MAX_ENTRIES = 20000;
const GENESIS = '0'.repeat(64);
const SALT = utf8('custodia-audit');
const INFO = 'audit-sign-v1';

const idOf = (seq: number) => String(seq).padStart(10, '0');

/** Mantém só texto curto e imprimível; remove o que parece segredo longo. */
export function cleanDetail(detail: unknown): string {
  const s = String(detail ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\b[A-Za-z0-9+/_-]{40,}={0,2}/g, '[oculto]')
    .trim();
  return s.length > MAX_DETAIL ? s.slice(0, MAX_DETAIL) : s;
}

export function hashEntry(e: Pick<AuditEntry, 'seq' | 'at' | 'kind' | 'detail' | 'prev' | 'pub' | 'nextKey'>): string {
  const extra = (e.pub ? `|pub:${e.pub}` : '') + (e.nextKey ? `|next:${e.nextKey}` : '');
  return sha256Hex(`${e.seq}|${e.at}|${e.kind}|${e.detail}|${e.prev}${extra}`);
}

function signer() {
  return generateEd25519(Vault.deriveSubkey(SALT, INFO, 32));
}

/** Par de assinatura de uma DEK qualquer (usado na troca, quando as duas DEKs estão em mãos). */
function signerFor(dek: Uint8Array) {
  return generateEd25519(hkdf(sha256, dek, SALT, utf8(INFO), 32));
}

async function append(kind: AuditKind, detail: unknown, key: { secretKey: Uint8Array; publicKey: Uint8Array }, nextKey?: string): Promise<AuditEntry> {
  const all = await sorted();
  const last = all[all.length - 1];
  const seq = (last ? last.seq : 0) + 1;
  const base = { seq, at: new Date().toISOString(), kind, detail: cleanDetail(detail), prev: last ? last.hash : GENESIS, pub: toHex(key.publicKey), ...(nextKey ? { nextKey } : {}) };
  const hash = hashEntry(base);
  const sig = toHex(sign(key.secretKey, fromHex(hash)));
  const entry: AuditEntry = { id: idOf(seq), ...base, hash, sig };
  await vaultDb.put('audit', entry, { silent: true });
  return entry;
}

let hooked = false;

/** O que há de errado com uma entrada na posição esperada (null = confere). */
function entryProblem(e: AuditEntry, expectedSeq: number, prev: string, key: string, current: string): string | null {
  if (e.seq !== expectedSeq) return 'entrada ausente';
  if (e.prev !== prev) return 'encadeamento quebrado';
  if (hashEntry(e) !== e.hash) return 'conteúdo alterado';
  if ((e.pub || current) !== key || !verify(fromHex(key), fromHex(e.hash), fromHex(e.sig))) return 'assinatura inválida';
  return null;
}

let chain: Promise<unknown> = Promise.resolve();

function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

async function sorted(): Promise<AuditEntry[]> {
  const all = await vaultDb.all<AuditEntry>('audit');
  return all.sort((a, b) => a.seq - b.seq);
}

export const AuditService = {
  /** Acrescenta uma entrada. Nunca lança: falha de auditoria não pode derrubar a ação do usuário. */
  record(kind: AuditKind, detail: unknown = ''): Promise<AuditEntry | null> {
    return enqueue(async () => {
      try {
        if (!vaultDb.isOpen || !Vault.isUnlocked) return null;
        return await append(kind, detail, signer());
      } catch (e) {
        console.warn('[Auditoria] não registrou', (e as Error)?.message);
        return null;
      }
    });
  },

  /** Liga a auditoria à troca da DEK (chamado uma vez, no início do app). */
  init() {
    if (hooked || typeof Vault.onRekey !== 'function') return;
    hooked = true;
    // Falha da auditoria não pode desfazer a recuperação do acesso: só registra o aviso
    Vault.onRekey(async (_profileId, oldDek, newDek) => {
      await this.recordKeyRotation(oldDek, newDek).catch(e => console.warn('[Auditoria] passagem de chave não registrada', (e as Error)?.message));
    });
  },

  /** Entrada de passagem: assinada pela chave da DEK antiga, aponta a chave da DEK nova. */
  recordKeyRotation(oldDek: Uint8Array, newDek: Uint8Array): Promise<AuditEntry> {
    return enqueue(() => append('security', 'chave do cofre trocada (recuperação)', signerFor(oldDek), toHex(signerFor(newDek).publicKey)));
  },

  async list(opts: { kind?: AuditKind; limit?: number } = {}): Promise<AuditEntry[]> {
    const all = (await sorted()).reverse();
    const filtered = opts.kind ? all.filter(e => e.kind === opts.kind) : all;
    return typeof opts.limit === 'number' ? filtered.slice(0, Math.max(0, opts.limit)) : filtered;
  },

  /** Confere encadeamento, hash e assinatura de todas as entradas. */
  async verifyChain(): Promise<ChainResult> {
    const all = await sorted();
    const current = toHex(signer().publicKey);
    // Primeira chave: a da primeira entrada (ou a atual, nas entradas antigas). Depois só muda por uma passagem.
    let key = all[0]?.pub || current;
    let prev = GENESIS;
    let expected = all.length ? all[0].seq : 1;
    const fail = (seq: number, reason: string): ChainResult => ({ ok: false, count: all.length, brokenAt: seq, reason });
    for (const e of all) {
      const problem = entryProblem(e, expected, prev, key, current);
      if (problem) return fail(e.seq, problem);
      if (e.nextKey) key = e.nextKey;
      prev = e.hash;
      expected = e.seq + 1;
    }
    // A última chave da cadeia tem que ser a da DEK atual: uma cadeia inteira refeita com outra chave não passa
    if (all.length && key !== current) return fail(all[all.length - 1].seq, 'assinatura inválida');
    return { ok: true, count: all.length };
  },

  /** Texto CSV do registro (para exportar): a assinatura segue junto para conferência externa. */
  async exportCsv(): Promise<string> {
    const all = await sorted();
    const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
    return ['seq,data,evento,detalhe,hash,assinatura', ...all.map(e => [e.seq, e.at, e.kind, esc(e.detail), e.hash, e.sig].join(','))].join('\n');
  },
};
