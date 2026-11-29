/* eslint-disable no-bitwise -- formatos binários (SSH, U2F, códigos de conferência) usam deslocamentos de bits */
// Chave U2F simulada em software (P-256) para os testes da US-3.03
import { p256 } from '@noble/curves/p256';
import { sha256 } from '@noble/hashes/sha2';
import { concatBytes, randomBytes } from '../src/crypto';
import { appParam, signedData } from '../src/services/U2fService';

/** Chave U2F em software: registra e assina como uma chave real. */
export function softKey() {
  const sk = p256.utils.randomPrivateKey();
  const pk = p256.getPublicKey(sk, false);
  const handle = randomBytes(64);
  let counter = 0;
  return {
    handle,
    pk,
    register(): Uint8Array {
      const fakeCert = new Uint8Array([0x30, 0x03, 0x02, 0x01, 0x01]);
      return concatBytes(new Uint8Array([0x05]), pk, new Uint8Array([handle.length]), handle, fakeCert, new Uint8Array(70));
    },
    sign(challenge: Uint8Array, app = appParam(), opts: { flags?: number; counter?: number } = {}): Uint8Array {
      counter = opts.counter ?? counter + 1;
      const c = new Uint8Array([(counter >>> 24) & 255, (counter >>> 16) & 255, (counter >>> 8) & 255, counter & 255]);
      const flags = opts.flags ?? 1;
      const sig = p256.sign(sha256(signedData(app, flags, c, challenge)), sk).toDERRawBytes();
      return concatBytes(new Uint8Array([flags]), c, sig);
    },
  };
}

