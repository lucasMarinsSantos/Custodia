// Diretório de chaves públicas (F-03): publicar a própria e buscar a de outra conta.
// Só a chave pública X25519 passa por aqui. O app mostra a impressão digital para o usuário conferir com o
// destinatário por outro canal, então o servidor não consegue trocar a chave sem ser notado.
import { Router, type Response } from 'express';
import type { DB } from '../db';
import type { AuthedRequest } from './auth';
import { ACCOUNT_ID_RE, isPublicKey, matches } from '../validate';

interface KeyRow {
  public_key: string;
  updated_at: string;
}

export function keysRouter(db: DB): Router {
  const router = Router();
  const upsert = db.prepare(
    `INSERT INTO public_keys (account_id, public_key, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(account_id) DO UPDATE SET public_key = excluded.public_key, updated_at = excluded.updated_at`,
  );
  const find = db.prepare('SELECT public_key, updated_at FROM public_keys WHERE account_id = ?');

  router.put('/me', (req: AuthedRequest, res: Response) => {
    const publicKey = (req.body || {}).publicKey;
    if (!isPublicKey(publicKey)) return res.status(400).json({ error: 'Chave pública inválida' });
    const now = new Date().toISOString();
    upsert.run(req.auth!.accountId, publicKey, now);
    res.json({ accountId: req.auth!.accountId, publicKey, updatedAt: now });
  });

  router.get('/:accountId', (req: AuthedRequest, res: Response) => {
    const id = req.params.accountId;
    if (!matches(ACCOUNT_ID_RE, id)) return res.status(400).json({ error: 'Id de conta inválido' });
    const row = find.get(id) as KeyRow | undefined;
    if (!row) return res.status(404).json({ error: 'Chave não encontrada' });
    res.json({ accountId: id, publicKey: row.public_key, updatedAt: row.updated_at });
  });

  return router;
}
