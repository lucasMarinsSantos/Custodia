/* eslint-disable no-bitwise -- formatos binários (SSH, U2F, códigos de conferência) usam deslocamentos de bits */
// Chaves SSH (US-3.10, RF 29)
//  • Gerar Ed25519 no JS (@noble/curves) ou RSA 3072 no nativo (Keystore do Android, só para gerar);
//  • importar uma chave existente (texto PEM/OpenSSH, validado e limitado);
//  • copiar a chave pública no formato OpenSSH e ver a impressão digital SHA-256 (igual ao ssh-keygen -l).
// A chave privada é tratada como senha: fica no banco cifrado, oculta na tela, cópia segura com limpeza, e
// segue as regras da pasta (reautenticação, sem exportação). Entra em sync, backup e exclusão segura (F-06).

import { ed25519 } from '@noble/curves/ed25519';
import { sha256 } from '@noble/hashes/sha2';
import { NativeModules } from 'react-native';
import { concatBytes, fromB64, randomBytes, toB64, utf8, uuid } from '../crypto';
import { vaultDb } from '../db/Database';
import { SshKeyItem } from '../types/models';

const M: any = NativeModules || {};
export const MAX_KEY_TEXT = 16 * 1024;
export const MAX_SSH_KEYS = 200;

// ---------------------------------------------------------------------------
// Formato SSH (RFC 4251): string = uint32 tamanho + bytes; mpint = string com bit de sinal
// ---------------------------------------------------------------------------
const ED = 'ssh-ed25519';
const RSA = 'ssh-rsa';
const u32 = (n: number) => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
export const sshString = (b: Uint8Array | string) => {
  const bytes = typeof b === 'string' ? utf8(b) : b;
  return concatBytes(u32(bytes.length), bytes);
};
export function mpint(b: Uint8Array): Uint8Array {
  let i = 0;
  while (i < b.length - 1 && b[i] === 0) i++;
  let v: Uint8Array = b.slice(i);
  if (v[0] & 0x80) v = concatBytes(new Uint8Array([0]), v);
  return sshString(v);
}

class Reader {
  private o = 0;
  constructor(private readonly b: Uint8Array) {}
  u32(): number {
    if (this.o + 4 > this.b.length) throw new Error('Chave truncada');
    const n = ((this.b[this.o] << 24) >>> 0) + (this.b[this.o + 1] << 16) + (this.b[this.o + 2] << 8) + this.b[this.o + 3];
    this.o += 4;
    return n;
  }
  bytes(n: number): Uint8Array {
    if (n > this.b.length - this.o) throw new Error('Chave truncada');
    const v = this.b.slice(this.o, this.o + n);
    this.o += n;
    return v;
  }
  str(): Uint8Array {
    return this.bytes(this.u32());
  }
  text(): string {
    return String.fromCharCode(...this.str());
  }
}

/** "SHA256:..." do blob da chave pública (base64 sem "="), como o ssh-keygen. */
export function sshFingerprint(blob: Uint8Array): string {
  return 'SHA256:' + toB64(sha256(blob)).replace(/[=]+$/, '');
}

const cleanComment = (c: string) =>
  String(c ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 100);

/** Interpreta a linha da chave pública OpenSSH. */
export function parsePublicKey(line: string): { type: SshKeyItem['type']; blob: Uint8Array; algo: string; comment: string } {
  const text = String(line ?? '').trim();
  if (!text || text.length > MAX_KEY_TEXT) throw new Error('Chave pública vazia ou grande demais.');
  const m = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521))\s+([A-Za-z0-9+/]+={0,2})(?:\s+(.*))?$/.exec(text);
  if (!m) throw new Error('Chave pública OpenSSH inválida (esperado "ssh-ed25519 AAAA..." ou "ssh-rsa AAAA...").');
  const blob = fromB64(m[2]);
  const r = new Reader(blob);
  if (r.text() !== m[1]) throw new Error('O tipo da chave não confere com o conteúdo.');
  if (m[1] === ED && r.str().length !== 32) throw new Error('Chave Ed25519 com tamanho errado.');
  const types: Record<string, SshKeyItem['type']> = { [ED]: 'ed25519', [RSA]: 'rsa' };
  const type = types[m[1]] || 'ecdsa';
  return { type, blob, algo: m[1], comment: cleanComment(m[3] || '') };
}

const PEM_RE = /^-----BEGIN (OPENSSH|RSA|EC|ENCRYPTED|) ?PRIVATE KEY-----\r?\n[A-Za-z0-9+/=\r\n:,\- ]+\r?\n-----END \1 ?PRIVATE KEY-----\s*$/;

/** Valida o texto da chave privada (formato PEM conhecido, tamanho). Não guarda nada além do texto. */
export function validatePrivateKey(text: string): string {
  const t = String(text ?? '').trim();
  if (!t || t.length > MAX_KEY_TEXT) throw new Error('Chave privada vazia ou grande demais.');
  if (!PEM_RE.test(t)) throw new Error('Chave privada em formato desconhecido (use OpenSSH ou PEM).');
  return t + '\n';
}

/** Chave pública de uma chave OpenSSH Ed25519 sem senha (para importar só com a privada). */
export function publicFromOpenSshPrivate(pem: string): string | null {
  const m = /-----BEGIN OPENSSH PRIVATE KEY-----([\s\S]+?)-----END OPENSSH PRIVATE KEY-----/.exec(pem);
  if (!m) return null;
  try {
    const raw = fromB64(m[1].replace(/\s/g, ''));
    const magic = 'openssh-key-v1\0';
    if (String.fromCharCode(...raw.slice(0, magic.length)) !== magic) return null;
    const r = new Reader(raw.slice(magic.length));
    r.text(); // cifra
    r.text(); // kdf
    r.str(); // opções do kdf
    if (r.u32() !== 1) return null;
    const blob = r.str();
    const pr = new Reader(blob);
    const algo = pr.text();
    if (algo !== ED && algo !== RSA) return null;
    return `${algo} ${toB64(blob)}`;
  } catch {
    return null;
  }
}

function wrapPem(label: string, body: Uint8Array): string {
  const b64 = toB64(body).replace(/(.{70})/g, '$1\n').replace(/\n$/, '');
  return `-----BEGIN ${label}-----\n${b64}\n-----END ${label}-----\n`;
}

/** Par Ed25519 no formato do ssh-keygen (openssh-key-v1, sem senha: o cofre já cifra). */
export function generateEd25519Key(comment: string, seed: Uint8Array = randomBytes(32)): { publicKey: string; privateKey: string; fingerprint: string } {
  const pub = ed25519.getPublicKey(seed);
  const blob = concatBytes(sshString(ED), sshString(pub));
  const check = randomBytes(4);
  let priv = concatBytes(check, check, sshString(ED), sshString(pub), sshString(concatBytes(seed, pub)), sshString(cleanComment(comment)));
  // Preenchimento 1, 2, 3... até múltiplo de 8
  const pad = (8 - (priv.length % 8)) % 8;
  priv = concatBytes(priv, Uint8Array.from({ length: pad }, (_, i) => i + 1));
  const body = concatBytes(utf8('openssh-key-v1\0'), sshString('none'), sshString('none'), sshString(new Uint8Array(0)), u32(1), sshString(blob), sshString(priv));
  const c = cleanComment(comment);
  return { publicKey: `${ED} ${toB64(blob)}${c ? ' ' + c : ''}`, privateKey: wrapPem('OPENSSH PRIVATE KEY', body), fingerprint: sshFingerprint(blob) };
}

/** Linha pública "ssh-rsa" a partir do módulo e do expoente. */
export function rsaPublicLine(modulus: Uint8Array, exponent: Uint8Array, comment: string): { publicKey: string; fingerprint: string } {
  const blob = concatBytes(sshString(RSA), mpint(exponent), mpint(modulus));
  const c = cleanComment(comment);
  return { publicKey: `${RSA} ${toB64(blob)}${c ? ' ' + c : ''}`, fingerprint: sshFingerprint(blob) };
}

/** Documento vindo do backup/sync (entrada externa): só campos conhecidos e válidos. */
export function sanitizeSshKey(d: any): Omit<SshKeyItem, 'id' | 'createdAt' | 'updatedAt' | 'folderId'> {
  const pub = parsePublicKey(String(d?.publicKey ?? ''));
  return {
    title: String(d?.title ?? '').trim().slice(0, 120) || 'Chave SSH',
    type: pub.type,
    publicKey: String(d.publicKey).trim(),
    privateKey: validatePrivateKey(String(d?.privateKey ?? '')),
    fingerprint: sshFingerprint(pub.blob),
    comment: pub.comment,
  };
}

export const SshService = {
  async list(): Promise<SshKeyItem[]> {
    return (await vaultDb.all<SshKeyItem>('sshKeys')).sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'));
  },

  get(id: string): Promise<SshKeyItem | null> {
    return vaultDb.get<SshKeyItem>('sshKeys', id);
  },

  async generate(title: string, type: 'ed25519' | 'rsa', comment = ''): Promise<SshKeyItem> {
    let keys: { publicKey: string; privateKey: string; fingerprint: string };
    if (type === 'ed25519') keys = generateEd25519Key(comment);
    else {
      if (!M.CustodiaSecurity?.generateRsa) throw new Error('Geração de RSA indisponível neste aparelho.');
      const r = await M.CustodiaSecurity.generateRsa(3072);
      const pub = rsaPublicLine(fromB64(r.modulus), fromB64(r.exponent), comment);
      keys = { ...pub, privateKey: wrapPem('PRIVATE KEY', fromB64(r.pkcs8)) };
    }
    return this.save({ title, type, comment: cleanComment(comment), ...keys });
  },

  /** Importa: chave privada obrigatória; a pública pode ser derivada (OpenSSH) ou colada. */
  async import(title: string, privateKey: string, publicKey = ''): Promise<SshKeyItem> {
    const priv = validatePrivateKey(privateKey);
    const pubLine = publicKey.trim() || publicFromOpenSshPrivate(priv);
    if (!pubLine) throw new Error('Cole também a chave pública (arquivo .pub).');
    const pub = parsePublicKey(pubLine);
    return this.save({ title, type: pub.type, publicKey: pubLine.trim(), privateKey: priv, fingerprint: sshFingerprint(pub.blob), comment: pub.comment });
  },

  async save(input: Omit<SshKeyItem, 'id' | 'createdAt' | 'updatedAt' | 'folderId'> & { id?: string; folderId?: string | null }): Promise<SshKeyItem> {
    const all = await vaultDb.all<SshKeyItem>('sshKeys');
    if (!input.id && all.length >= MAX_SSH_KEYS) throw new Error(`Use no máximo ${MAX_SSH_KEYS} chaves SSH.`);
    const now = new Date().toISOString();
    const prev = input.id ? all.find(k => k.id === input.id) : undefined;
    const item: SshKeyItem = {
      id: input.id || uuid(),
      title: input.title.trim().slice(0, 120) || 'Chave SSH',
      type: input.type,
      publicKey: input.publicKey,
      privateKey: input.privateKey,
      fingerprint: input.fingerprint,
      comment: input.comment,
      folderId: input.folderId ?? prev?.folderId ?? null,
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
    };
    await vaultDb.put('sshKeys', item);
    return item;
  },

  async remove(id: string): Promise<void> {
    await vaultDb.remove('sshKeys', id);
  },
};
