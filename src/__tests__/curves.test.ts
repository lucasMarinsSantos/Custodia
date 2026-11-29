import { fromHex, toHex } from '../crypto';
import {
  deriveSharedKey,
  fingerprint,
  generateEd25519,
  generateX25519,
  sign,
  verify,
  x25519Shared,
} from '../crypto/curves';

describe('X25519 (RFC 7748)', () => {
  it('bate com o vetor 5.2 (1)', () => {
    const scalar = fromHex('a546e36bf0527c9d3b16154b82465edd62144c0ac1fc5a18506a2244ba449ac4');
    const u = fromHex('e6db6867583030db3594c1a424b15f7c726624ec26b3353b10a903a6d0ab1c4c');
    expect(toHex(x25519Shared(scalar, u))).toBe('c3da55379de9c6908e94ea4df28d084f32eccf03491c71f754b4075577a28552');
  });

  it('dois lados chegam à mesma chave derivada e o contexto muda a chave', () => {
    const a = generateX25519();
    const b = generateX25519();
    const k1 = deriveSharedKey(a.secretKey, b.publicKey, 'share');
    const k2 = deriveSharedKey(b.secretKey, a.publicKey, 'share');
    expect(toHex(k1)).toBe(toHex(k2));
    expect(toHex(deriveSharedKey(a.secretKey, b.publicKey, 'emergency'))).not.toBe(toHex(k1));
  });

  it('rejeita tamanhos errados e chave pública de ordem pequena', () => {
    const a = generateX25519();
    expect(() => x25519Shared(a.secretKey, new Uint8Array(31))).toThrow();
    expect(() => x25519Shared(new Uint8Array(5), a.publicKey)).toThrow();
    expect(() => x25519Shared(a.secretKey, new Uint8Array(32))).toThrow();
    expect(() => generateX25519(new Uint8Array(3))).toThrow();
  });
});

describe('Ed25519 (RFC 8032)', () => {
  const seed = fromHex('9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60');

  it('bate com o vetor 1 (mensagem vazia)', () => {
    const kp = generateEd25519(seed);
    expect(toHex(kp.publicKey)).toBe('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a');
    expect(toHex(sign(seed, new Uint8Array(0)))).toBe(
      'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
    );
  });

  it('verifica assinatura boa e recusa adulterada ou malformada sem lançar', () => {
    const kp = generateEd25519();
    const msg = new Uint8Array([1, 2, 3]);
    const sig = sign(kp.secretKey, msg);
    expect(verify(kp.publicKey, msg, sig)).toBe(true);
    expect(verify(kp.publicKey, new Uint8Array([1, 2, 4]), sig)).toBe(false);
    expect(verify(kp.publicKey, msg, sig.slice(0, 63))).toBe(false);
    expect(verify(new Uint8Array(10), msg, sig)).toBe(false);
    expect(verify(new Uint8Array(32).fill(0xff), msg, sig)).toBe(false);
    expect(() => sign(new Uint8Array(1), msg)).toThrow();
  });
});

describe('impressão digital', () => {
  it('tem 4 grupos de 4 hex e muda com a chave', () => {
    const a = generateX25519();
    const b = generateX25519();
    expect(fingerprint(a.publicKey)).toMatch(/^([0-9A-F]{4} ){3}[0-9A-F]{4}$/);
    expect(fingerprint(a.publicKey)).not.toBe(fingerprint(b.publicKey));
    expect(() => fingerprint(new Uint8Array(3))).toThrow();
  });
});
