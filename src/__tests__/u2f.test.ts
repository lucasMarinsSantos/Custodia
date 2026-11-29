// Chave física U2F (US-3.03): mensagens e verificação com uma chave simulada em software (P-256)
import { concatBytes, randomBytes } from '../crypto';
import { appParam, parseRegistration, U2fError, verifyAuthentication } from '../services/U2fService';
import { softKey } from '../../jest/u2fSoftKey';

describe('U2F', () => {
  it('lê a resposta de registro', () => {
    const k = softKey();
    const r = parseRegistration(k.register());
    expect(Array.from(r.publicKey)).toEqual(Array.from(k.pk));
    expect(Array.from(r.keyHandle)).toEqual(Array.from(k.handle));
  });

  it.each([
    ['vazia', new Uint8Array(0)],
    ['byte reservado errado', concatBytes(new Uint8Array([0x04]), new Uint8Array(100))],
    ['keyHandle maior que a resposta', concatBytes(new Uint8Array([0x05]), new Uint8Array([4, ...new Array(64).fill(1)]), new Uint8Array([200]), new Uint8Array(10))],
    ['ponto fora da curva', concatBytes(new Uint8Array([0x05, 0x04]), new Uint8Array(64).fill(7), new Uint8Array([1, 9]), new Uint8Array(20))],
    ['gigante', new Uint8Array(5000)],
  ])('recusa registro %s', (_n, resp) => {
    expect(() => parseRegistration(resp)).toThrow(U2fError);
  });

  it('aceita assinatura válida com contador crescente', () => {
    const k = softKey();
    const ch = randomBytes(32);
    expect(verifyAuthentication(k.pk, ch, k.sign(ch), 0)).toBe(1);
    const ch2 = randomBytes(32);
    expect(verifyAuthentication(k.pk, ch2, k.sign(ch2), 1)).toBe(2);
  });

  it('recusa desafio trocado, outra appId, sem presença, contador repetido e outra chave', () => {
    const k = softKey();
    const other = softKey();
    const ch = randomBytes(32);
    expect(() => verifyAuthentication(k.pk, randomBytes(32), k.sign(ch), 0)).toThrow('assinatura');
    expect(() => verifyAuthentication(k.pk, ch, k.sign(ch, randomBytes(32)), 0)).toThrow('assinatura');
    expect(() => verifyAuthentication(k.pk, ch, k.sign(ch, appParam(), { flags: 0 }), 0)).toThrow('presença');
    expect(() => verifyAuthentication(k.pk, ch, k.sign(ch, appParam(), { counter: 5 }), 5)).toThrow('clonada');
    expect(() => verifyAuthentication(other.pk, ch, k.sign(ch), 0)).toThrow('assinatura');
    expect(() => verifyAuthentication(k.pk, ch, new Uint8Array(3), 0)).toThrow(U2fError);
  });
});
