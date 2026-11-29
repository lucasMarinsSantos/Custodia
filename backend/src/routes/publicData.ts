// Bases públicas (G-02 domínios, G-07 regras de senha). São listas iguais para todos e não revelam nada do
// usuário: o app baixa a lista inteira. `since` devolve 304-like ({ upToDate: true }) quando o app já tem a versão.
import { Router, type Request, type Response } from 'express';
import { DOMAINS, DOMAINS_VERSION } from '../data/domains';
import { PASSWORD_RULES, PASSWORD_RULES_VERSION } from '../data/passwordRules';

const since = (req: Request) => {
  const n = Number(req.query.since);
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
};

export function publicDataRouter(): Router {
  const router = Router();
  router.get('/domains', (req: Request, res: Response) => {
    res.set('Cache-Control', 'public, max-age=3600');
    if (since(req) >= DOMAINS_VERSION) return res.json({ version: DOMAINS_VERSION, upToDate: true });
    res.json({ version: DOMAINS_VERSION, domains: DOMAINS });
  });
  router.get('/password-rules', (req: Request, res: Response) => {
    res.set('Cache-Control', 'public, max-age=3600');
    if (since(req) >= PASSWORD_RULES_VERSION) return res.json({ version: PASSWORD_RULES_VERSION, upToDate: true });
    res.json({ version: PASSWORD_RULES_VERSION, rules: PASSWORD_RULES });
  });
  return router;
}
