// Curvas elípticas (F-01): X25519 (acordo de chaves, RFC 7748) e Ed25519 (assinatura, RFC 8032).
// Usadas pelo compartilhamento (US-3.01), pelo acesso de emergência (US-3.12), pela proximidade
// (Diffie-Hellman) e pela assinatura da auditoria (US-3.16). Só funções puras sobre bytes.

import { ed25519, x25519 } from '@noble/curves/ed25519';
import { sha256 } from '@noble/hashes/sha2';
import { hkdf } from '@noble/hashes/hkdf';
import { randomBytes, utf8 } from './index';

export const KEY_LEN = 32;
export const SIGNATURE_LEN = 64;

export interface KeyPair {
  secretKey: Uint8Array;
  publicKey: Uint8Array;
}

function requireLen(name: string, bytes: Uint8Array, len: number) {
  if (!(bytes instanceof Uint8Array) || bytes.length !== len) {
    throw new Error(`${name} inválida: esperado ${len} bytes`);
  }
}

/** Par X25519 novo, gerado com o `randomBytes` do app (nativo). */
export function generateX25519(seed: Uint8Array = randomBytes(KEY_LEN)): KeyPair {
  requireLen('Semente', seed, KEY_LEN);
  return { secretKey: seed, publicKey: x25519.getPublicKey(seed) };
}

/** Segredo compartilhado bruto. Rejeita chave pública de ordem pequena (resultado todo zero). */
export function x25519Shared(secretKey: Uint8Array, theirPublicKey: Uint8Array): Uint8Array {
  requireLen('Chave privada', secretKey, KEY_LEN);
  requireLen('Chave pública', theirPublicKey, KEY_LEN);
  return x25519.getSharedSecret(secretKey, theirPublicKey);
}

/** Chave simétrica de 32 bytes derivada do segredo X25519 com HKDF-SHA256 e um rótulo de contexto. */
export function deriveSharedKey(
  secretKey: Uint8Array,
  theirPublicKey: Uint8Array,
  context: string,
  salt?: Uint8Array,
): Uint8Array {
  const shared = x25519Shared(secretKey, theirPublicKey);
  return hkdf(sha256, shared, salt, utf8(`custodia/v1/${context}`), KEY_LEN);
}

export function generateEd25519(seed: Uint8Array = randomBytes(KEY_LEN)): KeyPair {
  requireLen('Semente', seed, KEY_LEN);
  return { secretKey: seed, publicKey: ed25519.getPublicKey(seed) };
}

export function sign(secretKey: Uint8Array, message: Uint8Array): Uint8Array {
  requireLen('Chave privada', secretKey, KEY_LEN);
  return ed25519.sign(message, secretKey);
}

/** Nunca lança: entrada malformada vira `false`. */
export function verify(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean {
  try {
    if (publicKey.length !== KEY_LEN || signature.length !== SIGNATURE_LEN) return false;
    return ed25519.verify(signature, message, publicKey);
  } catch {
    return false;
  }
}

/** Impressão digital curta (4 grupos de 4 hex) para o usuário conferir a chave do destinatário. */
export function fingerprint(publicKey: Uint8Array): string {
  requireLen('Chave pública', publicKey, KEY_LEN);
  const hex = Array.from(sha256(publicKey).slice(0, 8), b => b.toString(16).padStart(2, '0')).join('');
  return hex.replace(/(.{4})/g, '$1 ').trim().toUpperCase();
}
