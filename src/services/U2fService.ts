/* eslint-disable no-bitwise -- formatos binários (SSH, U2F, códigos de conferência) usam deslocamentos de bits */
// Chave física FIDO U2F (US-3.03 parte 2, RF 47): formato das mensagens e verificação, sem nada nativo.
//
// O módulo Kotlin só transporta APDUs (NFC ou USB HID). Aqui o app:
//  • monta o pedido de registro e de autenticação (desafio aleatório + appId do Custódia);
//  • lê a resposta de registro (chave pública P-256 e keyHandle);
//  • confere a assinatura ECDSA P-256 da autenticação e o contador (anti-clonagem: tem de crescer).
// A chave física é uma alternativa ao código TOTP no segundo fator do cofre (US-2.16).

import { p256 } from '@noble/curves/p256';
import { sha256 } from '@noble/hashes/sha2';
import { concatBytes, utf8 } from '../crypto';

/** appId fixo do Custódia: o "site" que a chave vê. Muda a chave derivada pela chave física. */
export const U2F_APP_ID = 'android:apk-key-hash:custodia';
export const appParam = (): Uint8Array => sha256(utf8(U2F_APP_ID));
export const MAX_KEY_HANDLE = 255;
export const MAX_RESPONSE = 4096;

export interface U2fRegistration {
  /** Chave pública P-256 não comprimida (65 bytes, começa com 0x04). */
  publicKey: Uint8Array;
  keyHandle: Uint8Array;
}

export class U2fError extends Error {}

/** Resposta de REGISTER: 0x05 | pubkey(65) | L | keyHandle(L) | certificado X.509 (DER) | assinatura. */
export function parseRegistration(resp: Uint8Array): U2fRegistration {
  if (!(resp instanceof Uint8Array) || resp.length < 67 + 1 || resp.length > MAX_RESPONSE) throw new U2fError('Resposta de registro inválida.');
  if (resp[0] !== 0x05) throw new U2fError('Resposta de registro inválida (byte reservado).');
  const publicKey = resp.slice(1, 66);
  if (publicKey[0] !== 0x04) throw new U2fError('Chave pública inválida.');
  const len = resp[66];
  if (len === 0 || 67 + len > resp.length) throw new U2fError('Identificador da chave inválido.');
  const keyHandle = resp.slice(67, 67 + len);
  try {
    p256.ProjectivePoint.fromHex(publicKey).assertValidity();
  } catch {
    throw new U2fError('Chave pública fora da curva P-256.');
  }
  return { publicKey, keyHandle };
}

/** Bytes assinados pela chave na autenticação: appParam | presença(1) | contador(4) | desafio(32). */
export function signedData(app: Uint8Array, flags: number, counter: Uint8Array, challenge: Uint8Array): Uint8Array {
  return concatBytes(app, new Uint8Array([flags]), counter, challenge);
}

/**
 * Confere a resposta de AUTHENTICATE: presença(1) | contador(4, big-endian) | assinatura ECDSA (DER).
 * Devolve o contador novo. Recusa sem presença do usuário, contador que não cresceu ou assinatura inválida.
 */
export function verifyAuthentication(
  publicKey: Uint8Array,
  challenge: Uint8Array,
  resp: Uint8Array,
  lastCounter: number,
  app: Uint8Array = appParam(),
): number {
  if (!(resp instanceof Uint8Array) || resp.length < 5 + 8 || resp.length > MAX_RESPONSE) throw new U2fError('Resposta da chave inválida.');
  const flags = resp[0];
  if ((flags & 0x01) !== 0x01) throw new U2fError('Toque na chave para confirmar a presença.');
  const counterBytes = resp.slice(1, 5);
  const counter = ((counterBytes[0] << 24) >>> 0) + (counterBytes[1] << 16) + (counterBytes[2] << 8) + counterBytes[3];
  const sig = resp.slice(5);
  let ok = false;
  try {
    ok = p256.verify(p256.Signature.fromDER(sig).toCompactRawBytes(), sha256(signedData(app, flags, counterBytes, challenge)), publicKey, { prehash: false });
  } catch {
    ok = false;
  }
  if (!ok) throw new U2fError('A assinatura da chave física não confere.');
  if (counter <= lastCounter) throw new U2fError('Contador da chave física não avançou: a chave pode ter sido clonada.');
  return counter;
}
