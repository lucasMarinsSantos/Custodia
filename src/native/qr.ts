// Ponte JS do módulo CustodiaQr (QrModule.kt): QR Code pela câmera do sistema ou pela galeria (ZXing local).
// Só o texto volta para o JS; quem chama valida o conteúdo (é entrada hostil).

import { NativeModules } from 'react-native';
import { withExternal } from './transfer';

const M: any = NativeModules || {};
const queue: (string | null)[] = [];

/** Apenas para testes: o próximo scan devolve este texto (null = cancelado ou sem QR). */
export function __queueQr(text: string | null) {
  queue.push(text);
}

export const Qr = {
  isAvailable(): boolean {
    return !!M.CustodiaQr;
  },
  async scan(source: 'camera' | 'gallery'): Promise<string | null> {
    if (!M.CustodiaQr) return queue.length ? queue.shift()! : null;
    const run = () => (source === 'camera' ? M.CustodiaQr.scanCamera() : M.CustodiaQr.scanGallery());
    const text = await withExternal(run);
    return typeof text === 'string' ? text : null;
  },
};
