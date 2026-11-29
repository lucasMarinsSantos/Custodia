// Chaves de API do usuário (alias SimpleLogin/AnonAddy, HIBP): guardadas no `kv` do banco do perfil, que é
// cifrado pela DEK. Nunca vão para sync, backup em claro, exportação ou log.

import { vaultDb } from '../db/Database';

export type SecretName = 'simplelogin' | 'anonaddy' | 'hibp';
const key = (n: SecretName) => `secret:${n}`;
export const MAX_SECRET = 200;

export const SecretSettings = {
  async get(n: SecretName): Promise<string | null> {
    return vaultDb.getKv(key(n));
  },
  async has(n: SecretName): Promise<boolean> {
    return !!(await vaultDb.getKv(key(n)));
  },
  async set(n: SecretName, value: string): Promise<void> {
    const v = String(value ?? '').trim();
    if (!v) return vaultDb.removeKv(key(n));
    // eslint-disable-next-line no-control-regex
    if (v.length > MAX_SECRET || /[\s\u0000-\u001f]/.test(v)) throw new Error('Chave de API inválida.');
    await vaultDb.setKv(key(n), v);
  },
  async remove(n: SecretName): Promise<void> {
    await vaultDb.removeKv(key(n));
  },
};
