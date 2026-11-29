// Ponte JS do módulo CustodiaFido (FidoModule.kt): transporta mensagens U2F por NFC ou USB.
// A verificação criptográfica fica em services/U2fService.ts.

import { NativeModules } from 'react-native';
import { fromB64, toB64 } from '../crypto';

const M: any = NativeModules || {};

export interface FidoStatus {
  nfc: boolean;
  nfcEnabled: boolean;
  usb: boolean;
}

type Mock = {
  register?: (challenge: Uint8Array, app: Uint8Array) => Uint8Array;
  authenticate?: (challenge: Uint8Array, app: Uint8Array, handles: Uint8Array[]) => { index: number; response: Uint8Array };
};
let mock: Mock = {};

/** Apenas para testes: chave física simulada em software. */
export function __setFidoMock(m: Mock) {
  mock = m;
}

export const Fido = {
  async status(): Promise<FidoStatus> {
    if (M.CustodiaFido) return M.CustodiaFido.status();
    return { nfc: false, nfcEnabled: false, usb: false };
  },

  /** Registra: espera a chave por NFC ou USB e devolve a resposta bruta de REGISTER. */
  async register(challenge: Uint8Array, app: Uint8Array): Promise<Uint8Array> {
    if (M.CustodiaFido) return fromB64(await M.CustodiaFido.register(toB64(challenge), toB64(app)));
    if (!mock.register) throw new Error('Chave física indisponível neste aparelho.');
    return mock.register(challenge, app);
  },

  /** Autentica com um dos identificadores; devolve qual deles a chave reconheceu e a resposta bruta. */
  async authenticate(challenge: Uint8Array, app: Uint8Array, handles: Uint8Array[]): Promise<{ index: number; response: Uint8Array }> {
    if (M.CustodiaFido) {
      const r = await M.CustodiaFido.authenticate(toB64(challenge), toB64(app), handles.map(toB64));
      return { index: Number(r.index), response: fromB64(r.response) };
    }
    if (!mock.authenticate) throw new Error('Chave física indisponível neste aparelho.');
    return mock.authenticate(challenge, app, handles);
  },

  async cancel(): Promise<void> {
    if (M.CustodiaFido) await M.CustodiaFido.cancel();
  },
};
