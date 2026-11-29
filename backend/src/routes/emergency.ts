// Acesso de emergência (US-3.12, RF 20). O dono entrega ao servidor um pacote cifrado para a chave pública do
// contato de confiança. O contato pede acesso; o dono tem a carência (24 h) para negar. Passada a carência sem
// negação, o servidor libera o pacote ao contato. A carência é contada AQUI, no servidor, e o conteúdo é cego.
import { randomBytes } from 'crypto';
import { Router, type Response } from 'express';
import type { Config } from '../config';
import { clock, EMERGENCY_WAIT_MS } from '../config';
import type { DB } from '../db';
import type { AuthedRequest } from './auth';
import { ACCOUNT_ID_RE, isSmallCiphertext, matches, SHARE_ID_RE } from '../validate';

export const MAX_CONTACTS = 5;
/** Depois de liberado, o acesso vale por 7 dias; depois disso o contato precisa pedir de novo (e o dono é avisado). */
export const RELEASE_MS = 7 * 24 * 60 * 60 * 1000;
/** Depois de uma negação, o contato só pode pedir de novo passadas 24 h (evita pedidos repetidos sem fim). */
export const DENY_COOLDOWN_MS = 24 * 60 * 60 * 1000;

interface GrantRow {
  id: string;
  grantor_id: string;
  grantee_id: string;
  ciphertext: string;
  wait_ms: number;
  requested_at: number | null;
  denied_at: number | null;
  updated_at: number;
  created_at: number;
}

export type GrantStatus = 'idle' | 'waiting' | 'available' | 'denied';

export function statusOf(g: Pick<GrantRow, 'requested_at' | 'denied_at' | 'wait_ms'>, now: number): GrantStatus {
  if (g.denied_at && (!g.requested_at || g.denied_at >= g.requested_at)) return 'denied';
  if (!g.requested_at) return 'idle';
  if (now >= g.requested_at + g.wait_ms + RELEASE_MS) return 'idle';
  return now >= g.requested_at + g.wait_ms ? 'available' : 'waiting';
}

export function emergencyRouter(config: Config, db: DB): Router {
  const router = Router();
  const now = () => clock(config);
  const wait = config.emergencyWaitMs ?? EMERGENCY_WAIT_MS;
  const accountExists = db.prepare('SELECT 1 FROM accounts WHERE id = ?');
  const countMine = db.prepare('SELECT COUNT(*) AS n FROM emergency_grants WHERE grantor_id = ?');
  const upsert = db.prepare(
    `INSERT INTO emergency_grants (id, grantor_id, grantee_id, ciphertext, wait_ms, updated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(grantor_id, grantee_id) DO UPDATE SET ciphertext = excluded.ciphertext, updated_at = excluded.updated_at`,
  );
  const byPair = db.prepare('SELECT * FROM emergency_grants WHERE grantor_id = ? AND grantee_id = ?');
  const byId = db.prepare('SELECT * FROM emergency_grants WHERE id = ?');
  const outgoing = db.prepare('SELECT * FROM emergency_grants WHERE grantor_id = ? ORDER BY created_at');
  const incoming = db.prepare('SELECT * FROM emergency_grants WHERE grantee_id = ? ORDER BY created_at');
  const request = db.prepare('UPDATE emergency_grants SET requested_at = ?, denied_at = NULL WHERE id = ? AND grantee_id = ?');
  const deny = db.prepare('UPDATE emergency_grants SET denied_at = ? WHERE id = ? AND grantor_id = ?');
  const remove = db.prepare('DELETE FROM emergency_grants WHERE id = ? AND grantor_id = ?');

  const view = (g: GrantRow, t: number) => ({
    id: g.id,
    grantorId: g.grantor_id,
    granteeId: g.grantee_id,
    status: statusOf(g, t),
    requestedAt: g.requested_at ? new Date(g.requested_at).toISOString() : null,
    availableAt: g.requested_at ? new Date(g.requested_at + g.wait_ms).toISOString() : null,
    updatedAt: new Date(g.updated_at).toISOString(),
  });

  /** Dono: cria ou atualiza o pacote para um contato. */
  router.put('/grants', (req: AuthedRequest, res: Response) => {
    const { granteeId, ciphertext } = req.body || {};
    const me = req.auth!.accountId;
    if (!matches(ACCOUNT_ID_RE, granteeId) || granteeId === me) return res.status(400).json({ error: 'Contato inválido' });
    if (!isSmallCiphertext(ciphertext)) return res.status(400).json({ error: 'Pacote cifrado inválido ou grande demais' });
    if (!accountExists.get(granteeId)) return res.status(404).json({ error: 'Contato não encontrado' });
    const existing = byPair.get(me, granteeId) as GrantRow | undefined;
    if (!existing && (countMine.get(me) as { n: number }).n >= MAX_CONTACTS) return res.status(429).json({ error: `No máximo ${MAX_CONTACTS} contatos de emergência` });
    const t = now();
    // Com o acesso liberado, o pacote fica congelado: senhas novas não vão para o contato sem novo pedido.
    if (existing && statusOf(existing, t) === 'available') return res.json({ ...view(existing, t), frozen: true });
    upsert.run(existing?.id ?? randomBytes(18).toString('base64url'), me, granteeId, ciphertext, wait, t, t);
    res.json(view(byPair.get(me, granteeId) as GrantRow, t));
  });

  router.get('/grants', (req: AuthedRequest, res: Response) => {
    const t = now();
    res.json({ grants: (outgoing.all(req.auth!.accountId) as GrantRow[]).map(g => view(g, t)) });
  });

  router.get('/incoming', (req: AuthedRequest, res: Response) => {
    const t = now();
    res.json({ grants: (incoming.all(req.auth!.accountId) as GrantRow[]).map(g => view(g, t)) });
  });

  const load = (req: AuthedRequest, res: Response): GrantRow | null => {
    const id = req.params.id;
    if (!matches(SHARE_ID_RE, id)) {
      res.status(400).json({ error: 'Id inválido' });
      return null;
    }
    const g = byId.get(id) as GrantRow | undefined;
    const me = req.auth!.accountId;
    if (!g || (g.grantor_id !== me && g.grantee_id !== me)) {
      res.status(404).json({ error: 'Acesso de emergência não encontrado' });
      return null;
    }
    return g;
  };

  /** Contato: pede o acesso (começa a carência). Depois de uma negação, só 24 h depois; recomeça a contagem. */
  router.post('/grants/:id/request', (req: AuthedRequest, res: Response) => {
    const g = load(req, res);
    if (!g) return;
    if (g.grantee_id !== req.auth!.accountId) return res.status(403).json({ error: 'Só o contato pode pedir o acesso' });
    const t = now();
    const st = statusOf(g, t);
    if (st === 'waiting' || st === 'available') return res.json(view(g, t));
    if (st === 'denied' && g.denied_at && t < g.denied_at + DENY_COOLDOWN_MS) {
      return res.status(429).json({ error: 'O dono negou o acesso. Tente de novo depois de 24 horas.', status: st });
    }
    request.run(t, g.id, req.auth!.accountId);
    res.json(view(byId.get(g.id) as GrantRow, t));
  });

  /** Dono: nega o pedido dentro da carência (ou depois, cortando o acesso futuro). */
  router.post('/grants/:id/deny', (req: AuthedRequest, res: Response) => {
    const g = load(req, res);
    if (!g) return;
    if (g.grantor_id !== req.auth!.accountId) return res.status(403).json({ error: 'Só o dono pode negar' });
    const t = now();
    deny.run(t, g.id, req.auth!.accountId);
    res.json(view(byId.get(g.id) as GrantRow, t));
  });

  /** Contato: baixa o pacote, só depois da carência e sem negação. */
  router.get('/grants/:id/package', (req: AuthedRequest, res: Response) => {
    const g = load(req, res);
    if (!g) return;
    if (g.grantee_id !== req.auth!.accountId) return res.status(403).json({ error: 'Só o contato pode baixar o pacote' });
    const t = now();
    const st = statusOf(g, t);
    if (st !== 'available') return res.status(423).json({ error: st === 'waiting' ? 'Aguardando a carência de 24 horas' : st === 'denied' ? 'O dono negou o acesso' : 'Peça o acesso primeiro', status: st });
    res.json({ ciphertext: g.ciphertext, updatedAt: new Date(g.updated_at).toISOString() });
  });

  /** Dono: revoga (apaga a concessão e o pacote). */
  router.delete('/grants/:id', (req: AuthedRequest, res: Response) => {
    const g = load(req, res);
    if (!g) return;
    if (!remove.run(g.id, req.auth!.accountId).changes) return res.status(403).json({ error: 'Só o dono pode revogar' });
    res.status(204).end();
  });

  return router;
}
