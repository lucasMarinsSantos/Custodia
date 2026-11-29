// Compartilhamento por link (US-3.01): validade e aberturas no servidor, só o destinatário, zero-knowledge
import request from 'supertest';
import { bearer, blob, makeApp, registerAndLogin } from './helpers';

let t = 1_800_000_000_000;
const HOUR = 3600 * 1000;

describe('Compartilhamento por link', () => {
  const { app, db } = makeApp({ now: () => t });

  async function pair() {
    return { a: await registerAndLogin(app, 'A'), b: await registerAndLogin(app, 'B'), c: await registerAndLogin(app, 'C') };
  }

  it('cria, o destinatário abre uma vez e depois o link esgota', async () => {
    const { a, b } = await pair();
    const ct = blob(200);
    const r = await request(app).post('/api/shares').set(bearer(a.token)).send({ recipientId: b.acc.accountId, ciphertext: ct, expiresInHours: 1 }).expect(201);
    expect(r.body.id).toMatch(/^[A-Za-z0-9_-]{24}$/);
    const got = await request(app).get('/api/shares/' + r.body.id).set(bearer(b.token)).expect(200);
    expect(got.body).toMatchObject({ ciphertext: ct, senderId: a.acc.accountId });
    const again = await request(app).get('/api/shares/' + r.body.id).set(bearer(b.token)).expect(410);
    expect(again.body.error).toBe('Compartilhamento expirado ou revogado');
  });

  it('outra conta (nem o remetente) não abre: responde como inexistente', async () => {
    const { a, b, c } = await pair();
    const r = await request(app).post('/api/shares').set(bearer(a.token)).send({ recipientId: b.acc.accountId, ciphertext: blob(), expiresInHours: 1 }).expect(201);
    await request(app).get('/api/shares/' + r.body.id).set(bearer(c.token)).expect(404);
    await request(app).get('/api/shares/' + r.body.id).set(bearer(a.token)).expect(404);
    await request(app).get('/api/shares/' + 'x'.repeat(24)).set(bearer(b.token)).expect(404);
    await request(app).get('/api/shares/curto').set(bearer(b.token)).expect(400);
  });

  it('expira no prazo escolhido (contado no servidor) e o bloco é apagado', async () => {
    const { a, b } = await pair();
    const r = await request(app).post('/api/shares').set(bearer(a.token)).send({ recipientId: b.acc.accountId, ciphertext: blob(), expiresInHours: 1, maxOpens: 3 }).expect(201);
    t += HOUR + 1;
    await request(app).get('/api/shares/' + r.body.id).set(bearer(b.token)).expect(410);
    const row = db.prepare('SELECT ciphertext FROM shares WHERE id = ?').get(r.body.id) as { ciphertext: string };
    expect(row.ciphertext).toBe('');
  });

  it('o remetente revoga e vê o status', async () => {
    const { a, b } = await pair();
    const r = await request(app).post('/api/shares').set(bearer(a.token)).send({ recipientId: b.acc.accountId, ciphertext: blob(), expiresInHours: 24 }).expect(201);
    await request(app).delete('/api/shares/' + r.body.id).set(bearer(b.token)).expect(404);
    await request(app).delete('/api/shares/' + r.body.id).set(bearer(a.token)).expect(204);
    await request(app).get('/api/shares/' + r.body.id).set(bearer(b.token)).expect(410);
    const list = await request(app).get('/api/shares').set(bearer(a.token)).expect(200);
    expect(list.body.shares.find((s: any) => s.id === r.body.id).status).toBe('revoked');
  });

  it('valida entradas: destinatário, validade (1 a 24 h), aberturas e bloco', async () => {
    const { a, b } = await pair();
    const base = { recipientId: b.acc.accountId, ciphertext: blob(), expiresInHours: 1 };
    for (const bad of [
      { ...base, recipientId: 'x' },
      { ...base, recipientId: 'f'.repeat(32) },
      { ...base, expiresInHours: 25 },
      { ...base, expiresInHours: 0 },
      { ...base, expiresInHours: 1.5 },
      { ...base, maxOpens: 6 },
      { ...base, ciphertext: 'senha em claro' },
      { ...base, ciphertext: 'A'.repeat(600 * 1024) },
    ]) {
      const r = await request(app).post('/api/shares').set(bearer(a.token)).send(bad);
      expect([400, 404, 413]).toContain(r.status);
    }
    await request(app).post('/api/shares').send(base).expect(401);
  });

  it('zero-knowledge: o banco guarda só o bloco cifrado', async () => {
    const { a, b } = await pair();
    const ct = blob(300);
    await request(app).post('/api/shares').set(bearer(a.token)).send({ recipientId: b.acc.accountId, ciphertext: ct, expiresInHours: 2, title: 'Banco', password: 'SenhaSecreta#2026' }).expect(201);
    const dump = JSON.stringify(db.prepare('SELECT * FROM shares').all());
    expect(dump).not.toContain('SenhaSecreta#2026');
    expect(dump).not.toContain('Banco');
  });
});
