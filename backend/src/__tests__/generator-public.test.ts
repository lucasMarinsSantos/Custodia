// Gerador no servidor (G-01) e bases públicas (G-02, G-07)
import request from 'supertest';
import { bearer, makeApp, registerAndLogin } from './helpers';
import { generate, parseOptions } from '../routes/generator';

describe('Gerador com crypto do Node.js', () => {
  const { app } = makeApp();

  it('exige autenticação e devolve senha com todas as classes pedidas', async () => {
    await request(app).post('/api/generator/password').send({ length: 20 }).expect(401);
    const a = await registerAndLogin(app);
    for (let i = 0; i < 20; i++) {
      const r = await request(app).post('/api/generator/password').set(bearer(a.token)).send({ length: 20 }).expect(200);
      const pw: string = r.body.password;
      expect(pw).toHaveLength(20);
      expect(pw).toMatch(/[a-z]/);
      expect(pw).toMatch(/[A-Z]/);
      expect(pw).toMatch(/\d/);
      expect(pw).toMatch(/[^A-Za-z0-9]/);
      expect(pw).not.toMatch(/[O0Il1|]/);
      expect(r.headers['cache-control']).toBe('no-store');
    }
  });

  it('respeita as classes escolhidas e recusa parâmetros fora do limite', async () => {
    const a = await registerAndLogin(app);
    const r = await request(app).post('/api/generator/password').set(bearer(a.token)).send({ length: 12, upper: false, symbols: false, digits: false }).expect(200);
    expect(r.body.password).toMatch(/^[a-z]{12}$/);
    for (const bad of [{ length: 7 }, { length: 129 }, { length: 'abc' }, { lower: false, upper: false, digits: false, symbols: false }]) {
      await request(app).post('/api/generator/password').set(bearer(a.token)).send(bad).expect(400);
    }
    await request(app).post('/api/generator/password').set(bearer(a.token)).set('Content-Type', 'application/json').send('{"length":' + '9'.repeat(20000) + '}').expect(413);
  });

  it('a distribuição usa todo o alfabeto (sem viés grosseiro)', () => {
    const o = parseOptions({ length: 128, upper: false, symbols: false, digits: false, avoidAmbiguous: false });
    if (typeof o === 'string') throw new Error(o);
    const counts = new Map<string, number>();
    for (let i = 0; i < 200; i++) for (const ch of generate(o)) counts.set(ch, (counts.get(ch) || 0) + 1);
    expect(counts.size).toBe(26);
    const vals = [...counts.values()];
    expect(Math.min(...vals) / Math.max(...vals)).toBeGreaterThan(0.6);
  });
});

describe('Bases públicas', () => {
  const { app } = makeApp();

  it('domínios e regras de senha com versão; since atual devolve upToDate', async () => {
    const d = await request(app).get('/api/public/domains').expect(200);
    expect(d.body.version).toBeGreaterThan(0);
    expect(d.body.domains['google.com']).toMatchObject({ c: 'email' });
    const same = await request(app).get('/api/public/domains?since=' + d.body.version).expect(200);
    expect(same.body).toEqual({ version: d.body.version, upToDate: true });
    const r = await request(app).get('/api/public/password-rules?since=abc').expect(200);
    expect(r.body.rules['apple.com']).toContain('minlength');
  });
});
