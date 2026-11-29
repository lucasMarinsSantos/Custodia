// Compartilhamento por link temporário (US-3.01, RF 12): servidor cego que guarda um bloco cifrado para a
// chave pública do destinatário (X25519) e para um segredo que só existe no link (fragmento #, nunca enviado).
// O servidor impõe a validade (no máximo 24 h), o limite de aberturas e a revogação. Só o destinatário baixa.
import { randomBytes } from 'crypto';
import { Router, type Response } from 'express';
import type { Config } from '../config';
import { clock } from '../config';
import type { DB } from '../db';
import type { AuthedRequest } from './auth';
import { ACCOUNT_ID_RE, isSmallCiphertext, matches, SHARE_ID_RE } from '../validate';

export const MAX_SHARE_HOURS = 24;
export const MAX_OPENS = 5;
export const MAX_ACTIVE_SHARES = 50;
export const MSG_GONE = 'Compartilhamento expirado ou revogado';

interface ShareRow {
  id: string;
  sender_id: string;
  recipient_id: string;
  ciphertext: string;
  expires_at: number;
  max_opens: number;
  opens: number;
  revoked_at: number | null;
  created_at: number;
}

const newId = () => randomBytes(18).toString('base64url');

export function sharesRouter(config: Config, db: DB): Router {
  const router = Router();
  const now = () => clock(config);
  const accountExists = db.prepare('SELECT 1 FROM accounts WHERE id = ?');
  const active = db.prepare('SELECT COUNT(*) AS n FROM shares WHERE sender_id = ? AND revoked_at IS NULL AND expires_at > ? AND opens < max_opens');
  const insert = db.prepare(
    'INSERT INTO shares (id, sender_id, recipient_id, ciphertext, expires_at, max_opens, opens, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)',
  );
  const find = db.prepare('SELECT * FROM shares WHERE id = ?');
  const open = db.prepare('UPDATE shares SET opens = opens + 1 WHERE id = ? AND opens < max_opens');
  const revoke = db.prepare('UPDATE shares SET revoked_at = ?, ciphertext = ? WHERE id = ? AND sender_id = ? AND revoked_at IS NULL');
  const mine = db.prepare('SELECT id, recipient_id, expires_at, max_opens, opens, revoked_at, created_at FROM shares WHERE sender_id = ? ORDER BY created_at DESC LIMIT 100');
  // Limpeza: o bloco cifrado de link vencido, esgotado ou revogado é apagado (a linha fica 7 dias para o status)
  const purge = db.prepare("UPDATE shares SET ciphertext = '' WHERE ciphertext != '' AND (expires_at <= ? OR opens >= max_opens OR revoked_at IS NOT NULL)");
  const drop = db.prepare('DELETE FROM shares WHERE created_at < ?');

  // A limpeza roda no máximo uma vez por minuto (não a cada requisição)
  let lastPurge = 0;
  router.use((_req, _res, next) => {
    const t = now();
    if (t - lastPurge >= 60_000 || t < lastPurge) {
      lastPurge = t;
      purge.run(t);
      drop.run(t - 7 * 24 * 3600 * 1000);
    }
    next();
  });

  router.post('/', (req: AuthedRequest, res: Response) => {
    const { recipientId, ciphertext, expiresInHours, maxOpens } = req.body || {};
    const sender = req.auth!.accountId;
    if (!matches(ACCOUNT_ID_RE, recipientId)) return res.status(400).json({ error: 'Destinatário inválido' });
    if (!isSmallCiphertext(ciphertext)) return res.status(400).json({ error: 'Conteúdo cifrado inválido ou grande demais' });
    const hours = Number(expiresInHours);
    if (!Number.isInteger(hours) || hours < 1 || hours > MAX_SHARE_HOURS) return res.status(400).json({ error: `Validade entre 1 e ${MAX_SHARE_HOURS} horas` });
    const opens = maxOpens === undefined ? 1 : Number(maxOpens);
    if (!Number.isInteger(opens) || opens < 1 || opens > MAX_OPENS) return res.status(400).json({ error: `Aberturas entre 1 e ${MAX_OPENS}` });
    if (!accountExists.get(recipientId)) return res.status(404).json({ error: 'Destinatário não encontrado' });
    if ((active.get(sender, now()) as { n: number }).n >= MAX_ACTIVE_SHARES) return res.status(429).json({ error: 'Muitos compartilhamentos ativos' });
    const id = newId();
    const t = now();
    const expiresAt = t + hours * 3600 * 1000;
    insert.run(id, sender, recipientId, ciphertext, expiresAt, opens, t);
    res.status(201).json({ id, expiresAt: new Date(expiresAt).toISOString(), maxOpens: opens });
  });

  router.get('/', (req: AuthedRequest, res: Response) => {
    const t = now();
    const rows = mine.all(req.auth!.accountId) as Omit<ShareRow, 'ciphertext' | 'sender_id'>[];
    res.json({
      shares: rows.map(r => ({
        id: r.id,
        recipientId: r.recipient_id,
        expiresAt: new Date(r.expires_at).toISOString(),
        opens: r.opens,
        maxOpens: r.max_opens,
        status: r.revoked_at ? 'revoked' : r.expires_at <= t ? 'expired' : r.opens >= r.max_opens ? 'used' : 'active',
      })),
    });
  });

  router.get('/:id', (req: AuthedRequest, res: Response) => {
    const id = req.params.id;
    if (!matches(SHARE_ID_RE, id)) return res.status(400).json({ error: 'Link inválido' });
    const row = find.get(id) as ShareRow | undefined;
    // Link de outra pessoa responde igual a link inexistente: não confirma que o id existe
    if (!row || row.recipient_id !== req.auth!.accountId) return res.status(404).json({ error: 'Link não encontrado' });
    if (row.revoked_at || row.expires_at <= now() || row.opens >= row.max_opens || !row.ciphertext) return res.status(410).json({ error: MSG_GONE });
    if (!open.run(id).changes) return res.status(410).json({ error: MSG_GONE });
    res.json({ ciphertext: row.ciphertext, senderId: row.sender_id, expiresAt: new Date(row.expires_at).toISOString() });
  });

  router.delete('/:id', (req: AuthedRequest, res: Response) => {
    const id = req.params.id;
    if (!matches(SHARE_ID_RE, id)) return res.status(400).json({ error: 'Link inválido' });
    if (!revoke.run(now(), '', id, req.auth!.accountId).changes) return res.status(404).json({ error: 'Link não encontrado' });
    res.status(204).end();
  });

  return router;
}
