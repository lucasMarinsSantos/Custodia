// Ponte JS do CustodiaBluetooth (BluetoothModule.kt): canal de texto entre aparelhos pareados (US-3.01).
// A segurança (X25519 + código de conferência + AES-GCM) fica em ShareService.ProximitySession.

import { NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { onNativeEvent } from './index';
import type { ProximityChannel } from '../services/ShareService';

const M: any = NativeModules || {};

export interface BtDevice {
  name: string;
  address: string;
}

export const Bluetooth = {
  isAvailable(): boolean {
    return !!M.CustodiaBluetooth;
  },

  async status(): Promise<{ available: boolean; enabled: boolean; permission: boolean }> {
    if (M.CustodiaBluetooth) return M.CustodiaBluetooth.status();
    return { available: false, enabled: false, permission: false };
  },

  /** Pede BLUETOOTH_CONNECT e BLUETOOTH_SCAN (Android 12+) na hora do uso. */
  async requestPermission(): Promise<boolean> {
    if (Platform.OS !== 'android' || (Platform.Version as number) < 31) return true;
    const r = await PermissionsAndroid.requestMultiple([
      'android.permission.BLUETOOTH_CONNECT' as any,
      'android.permission.BLUETOOTH_SCAN' as any,
    ]);
    return Object.values(r).every(v => v === PermissionsAndroid.RESULTS.GRANTED);
  },

  async pairedDevices(): Promise<BtDevice[]> {
    if (!M.CustodiaBluetooth) return [];
    const list = await M.CustodiaBluetooth.pairedDevices();
    return (Array.isArray(list) ? list : []).filter((d: any) => d && typeof d.address === 'string').map((d: any) => ({ name: String(d.name || d.address).slice(0, 60), address: d.address }));
  },

  async listen(): Promise<void> {
    await M.CustodiaBluetooth.listen();
  },

  async connect(address: string): Promise<void> {
    await M.CustodiaBluetooth.connect(address);
  },

  /** Canal para a ProximitySession. */
  channel(): ProximityChannel {
    return {
      send: (text: string) => M.CustodiaBluetooth.send(text),
      onMessage: listener => onNativeEvent('CustodiaBluetooth', 'CustodiaBtMessage', (e: any) => listener(String(e?.text ?? ''))),
      close: () => M.CustodiaBluetooth.close(),
    };
  },

  onState(listener: (state: string) => void): () => void {
    return onNativeEvent('CustodiaBluetooth', 'CustodiaBtState', (e: any) => listener(String(e?.state ?? '')));
  },
};
