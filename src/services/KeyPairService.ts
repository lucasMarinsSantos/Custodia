// Par de chaves do usuário (F-02): X25519 por perfil, gerado no aparelho.
// A chave privada fica no `kv` do banco SQLCipher do perfil, que é cifrado pela DEK. Por isso a troca da DEK
// (recuperação, US-2.17) recifra o par junto com o banco, sem regenerar: quem recebeu a chave pública antiga
// continua conseguindo enviar. Nunca vai para sync, backup em claro, exportação ou log. Só a chave pública sai.

import { vaultDb } from '../db/Database';
import { fromB64, toB64 } from '../crypto';
import { fingerprint, generateX25519, KeyPair } from '../crypto/curves';

export const KV_SECRET = 'identity:x25519:secret';
export const KV_CREATED = 'identity:x25519:createdAt';

let cached: { profileId: string; pair: KeyPair } | null = null;

export const KeyPairService = {
  /** Devolve o par do perfil aberto, criando na primeira vez. */
  async ensure(): Promise<KeyPair> {
    const profileId = vaultDb.profileId;
    if (!vaultDb.isOpen || !profileId) throw new Error('O cofre precisa estar desbloqueado.');
    if (cached && cached.profileId === profileId) return cached.pair;
    const stored = await vaultDb.getKv(KV_SECRET);
    let pair: KeyPair;
    if (stored) {
      const secret = fromB64(stored);
      pair = generateX25519(secret);
    } else {
      pair = generateX25519();
      await vaultDb.setKv(KV_SECRET, toB64(pair.secretKey));
      await vaultDb.setKv(KV_CREATED, new Date().toISOString());
    }
    cached = { profileId, pair };
    return pair;
  },

  async publicKeyB64(): Promise<string> {
    return toB64((await this.ensure()).publicKey);
  },

  async fingerprint(): Promise<string> {
    return fingerprint((await this.ensure()).publicKey);
  },

  /** Chamado ao bloquear o cofre ou trocar de perfil: a chave privada sai da memória. */
  clear() {
    if (cached) cached.pair.secretKey.fill(0);
    cached = null;
  },

  /** Troca o par (rotação manual): quem tinha a chave antiga precisa receber a nova. */
  async rotate(): Promise<KeyPair> {
    this.clear();
    await vaultDb.removeKv(KV_SECRET);
    return this.ensure();
  },
};
