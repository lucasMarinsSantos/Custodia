// Diretório de chaves públicas (F-03) e zero-knowledge (RNF-02).
import { randomBytes } from 'crypto';
import request from 'supertest';
import { bearer, makeApp, registerAndLogin } from './helpers';

const pub = () => randomBytes(32).toString('base64');

describe('Diretório de chaves públicas', () => {
  const { app, db } = makeApp();

  it('exige autenticação', async () => {
    await request(app).put('/api/keys/me').send({ publicKey: pub() }).expect(401);
    await request(app).get('/api/keys/' + 'a'.repeat(32)).expect(401);
  });

  it('publica, busca por outra conta e atualiza', async () => {
    const a = await registerAndLogin(app, 'A');
    const b = await registerAndLogin(app, 'B');
    const k1 = pub();
    await request(app).put('/api/keys/me').set(bearer(a.token)).send({ publicKey: k1 }).expect(200);
    const got = await request(app).get('/api/keys/' + a.acc.accountId).set(bearer(b.token)).expect(200);
    expect(got.body).toMatchObject({ accountId: a.acc.accountId, publicKey: k1 });
    const k2 = pub();
    await request(app).put('/api/keys/me').set(bearer(a.token)).send({ publicKey: k2 }).expect(200);
    const again = await request(app).get('/api/keys/' + a.acc.accountId).set(bearer(b.token)).expect(200);
    expect(again.body.publicKey).toBe(k2);
  });

  it('só publica a própria chave: não dá para trocar a de outra conta', async () => {
    const a = await registerAndLogin(app, 'A');
    const b = await registerAndLogin(app, 'B');
    const ka = pub();
    await request(app).put('/api/keys/me').set(bearer(a.token)).send({ publicKey: ka }).expect(200);
    await request(app).put('/api/keys/' + a.acc.accountId).set(bearer(b.token)).send({ publicKey: pub() }).expect(404);
    const got = await request(app).get('/api/keys/' + a.acc.accountId).set(bearer(b.token)).expect(200);
    expect(got.body.publicKey).toBe(ka);
  });

  it('valida a chave (tamanho, alfabeto, tipo) e o id da conta', async () => {
    const a = await registerAndLogin(app, 'A');
    for (const bad of ['', 'abc', Buffer.alloc(31).toString('base64'), Buffer.alloc(33).toString('base64'), 'é'.repeat(44), 123, null, ['x']]) {
      await request(app).put('/api/keys/me').set(bearer(a.token)).send({ publicKey: bad }).expect(400);
    }
    await request(app).get('/api/keys/xyz').set(bearer(a.token)).expect(400);
    await request(app).get('/api/keys/' + 'f'.repeat(32)).set(bearer(a.token)).expect(404);
  });

  it('o banco guarda só a chave pública, e apagar a conta apaga a chave', async () => {
    const a = await registerAndLogin(app, 'A');
    const k = pub();
    await request(app).put('/api/keys/me').set(bearer(a.token)).send({ publicKey: k, secretKey: 'SEGREDO-NAO-GRAVAR' }).expect(200);
    const rows = JSON.stringify(db.prepare('SELECT * FROM public_keys').all());
    expect(rows).toContain(k);
    expect(rows).not.toContain('SEGREDO-NAO-GRAVAR');
    db.prepare('DELETE FROM accounts WHERE id = ?').run(a.acc.accountId);
    expect(db.prepare('SELECT COUNT(*) AS n FROM public_keys WHERE account_id = ?').get(a.acc.accountId)).toEqual({ n: 0 });
  });
});
