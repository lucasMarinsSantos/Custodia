// Gerador de senhas no servidor (G-01, RF 5): usa o `crypto` nativo do Node.js (`randomInt`, CSPRNG).
// Opcional no app (desligado por padrão, porque a senha trafega pela rede). As PREFERÊNCIAS do gerador não
// passam por aqui: elas andam cifradas pela sincronização, como qualquer documento (o servidor continua cego).
import { randomInt } from 'crypto';
import { Router, type Request, type Response } from 'express';

export const MIN_LENGTH = 8;
export const MAX_LENGTH = 128;
const SETS = {
  lower: 'abcdefghijklmnopqrstuvwxyz',
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  digits: '0123456789',
  symbols: '!@#$%&*()-_=+[]{};:,.?/',
};
const AMBIGUOUS = /[O0Il1|`'"]/g;

export interface GeneratorOptions {
  length: number;
  lower: boolean;
  upper: boolean;
  digits: boolean;
  symbols: boolean;
  avoidAmbiguous: boolean;
}

export function parseOptions(body: unknown): GeneratorOptions | string {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const length = Number(b.length ?? 16);
  if (!Number.isInteger(length) || length < MIN_LENGTH || length > MAX_LENGTH) return `Comprimento entre ${MIN_LENGTH} e ${MAX_LENGTH}`;
  const flag = (k: string, d: boolean) => (b[k] === undefined ? d : b[k] === true);
  const o = { length, lower: flag('lower', true), upper: flag('upper', true), digits: flag('digits', true), symbols: flag('symbols', true), avoidAmbiguous: flag('avoidAmbiguous', true) };
  if (!o.lower && !o.upper && !o.digits && !o.symbols) return 'Escolha pelo menos um tipo de caractere';
  return o;
}

/** Senha com pelo menos um caractere de cada classe pedida, embaralhada com Fisher-Yates. */
export function generate(o: GeneratorOptions): string {
  const sets = (Object.keys(SETS) as (keyof typeof SETS)[])
    .filter(k => o[k])
    .map(k => (o.avoidAmbiguous ? SETS[k].replace(AMBIGUOUS, '') : SETS[k]));
  const all = sets.join('');
  const chars = sets.map(s => s[randomInt(s.length)]);
  while (chars.length < o.length) chars.push(all[randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export function generatorRouter(): Router {
  const router = Router();
  router.post('/password', (req: Request, res: Response) => {
    const o = parseOptions(req.body);
    if (typeof o === 'string') return res.status(400).json({ error: o });
    res.set('Cache-Control', 'no-store');
    res.json({ password: generate(o) });
  });
  return router;
}
