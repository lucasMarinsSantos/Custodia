// Acesso de emergência (US-3.12): carência de 24 h contada no servidor, negação, revogação, zero-knowledge
import request from 'supertest';
import { bearer, blob, makeApp, registerAndLogin } from './helpers';

let t = 1_800_000_000_000;
const DAY = 24 * 3600 * 1000;

describe('Acesso de emergência', () => {
  const { app, db } = makeApp({ now: () => t });

  async function setup() {
    const owner = await registerAndLogin(app, 'Dono');
    const contact = await registerAndLogin(app, 'Contato');
    const ct = blob(500);
    const g = await request(app).put('/api/emergency/grants').set(bearer(owner.token)).send({ granteeId: contact.acc.accountId, ciphertext: ct }).expect(200);
    return { owner, contact, ct, id: g.body.id as string };
  }

  it('o contato pede, espera 24 h e recebe o pacote', async () => {
    const { contact, ct, id } = await setup();
    await request(app).get(`/api/emergency/grants/${id}/package`).set(bearer(contact.token)).expect(423);
    const r = await request(app).post(`/api/emergency/grants/${id}/request`).set(bearer(contact.token)).expect(200);
    expect(r.body.status).toBe('waiting');
    t += DAY - 1000;
    const early = await request(app).get(`/api/emergency/grants/${id}/package`).set(bearer(contact.token)).expect(423);
    expect(early.body.error).toMatch(/24 horas/);
    t += 2000;
    const got = await request(app).get(`/api/emergency/grants/${id}/package`).set(bearer(contact.token)).expect(200);
    expect(got.body.ciphertext).toBe(ct);
  });

  it('o dono vê o pedido e nega dentro da carência', async () => {
    const { owner, contact, id } = await setup();
    await request(app).post(`/api/emergency/grants/${id}/request`).set(bearer(contact.token)).expect(200);
    const out = await request(app).get('/api/emergency/grants').set(bearer(owner.token)).expect(200);
    expect(out.body.grants[0]).toMatchObject({ id, status: 'waiting' });
    await request(app).post(`/api/emergency/grants/${id}/deny`).set(bearer(contact.token)).expect(403);
    await request(app).post(`/api/emergency/grants/${id}/deny`).set(bearer(owner.token)).expect(200);
    t += 2 * DAY;
    const r = await request(app).get(`/api/emergency/grants/${id}/package`).set(bearer(contact.token)).expect(423);
    expect(r.body.status).toBe('denied');
    // Novo pedido recomeça a carência (a espera de 24 h depois da negação já passou)
    const again = await request(app).post(`/api/emergency/grants/${id}/request`).set(bearer(contact.token)).expect(200);
    expect(again.body.status).toBe('waiting');
  });

  it('negação impõe espera para novo pedido; liberação vale 7 dias e congela o pacote', async () => {
    const { owner, contact, ct, id } = await setup();
    await request(app).post(`/api/emergency/grants/${id}/request`).set(bearer(contact.token)).expect(200);
    await request(app).post(`/api/emergency/grants/${id}/deny`).set(bearer(owner.token)).expect(200);
    const tooSoon = await request(app).post(`/api/emergency/grants/${id}/request`).set(bearer(contact.token)).expect(429);
    expect(tooSoon.body.error).toMatch(/24 horas/);
    t += DAY + 1000;
    await request(app).post(`/api/emergency/grants/${id}/request`).set(bearer(contact.token)).expect(200);
    t += DAY + 1000;
    // Liberado: o dono não consegue mais trocar o pacote (senhas novas não vazam sem novo pedido)
    const upd = await request(app).put('/api/emergency/grants').set(bearer(owner.token)).send({ granteeId: contact.acc.accountId, ciphertext: blob(300) }).expect(200);
    expect(upd.body).toMatchObject({ status: 'available', frozen: true });
    const got = await request(app).get(`/api/emergency/grants/${id}/package`).set(bearer(contact.token)).expect(200);
    expect(got.body.ciphertext).toBe(ct);
    // Passados 7 dias, a liberação expira: precisa pedir de novo
    t += 7 * DAY;
    const exp = await request(app).get(`/api/emergency/grants/${id}/package`).set(bearer(contact.token)).expect(423);
    expect(exp.body.status).toBe('idle');
  });

  it('só dono e contato enxergam; terceiros recebem 404; o dono revoga', async () => {
    const { owner, contact, id } = await setup();
    const other = await registerAndLogin(app, 'Outro');
    await request(app).post(`/api/emergency/grants/${id}/request`).set(bearer(other.token)).expect(404);
    await request(app).get(`/api/emergency/grants/${id}/package`).set(bearer(owner.token)).expect(403);
    await request(app).delete(`/api/emergency/grants/${id}`).set(bearer(contact.token)).expect(403);
    await request(app).delete(`/api/emergency/grants/${id}`).set(bearer(owner.token)).expect(204);
    await request(app).post(`/api/emergency/grants/${id}/request`).set(bearer(contact.token)).expect(404);
    const inc = await request(app).get('/api/emergency/incoming').set(bearer(contact.token)).expect(200);
    expect(inc.body.grants.find((g: any) => g.id === id)).toBeUndefined();
  });

  it('valida contato e pacote; atualizar o pacote mantém a concessão', async () => {
    const { owner, contact, id } = await setup();
    await request(app).put('/api/emergency/grants').set(bearer(owner.token)).send({ granteeId: owner.acc.accountId, ciphertext: blob() }).expect(400);
    await request(app).put('/api/emergency/grants').set(bearer(owner.token)).send({ granteeId: 'f'.repeat(32), ciphertext: blob() }).expect(404);
    await request(app).put('/api/emergency/grants').set(bearer(owner.token)).send({ granteeId: contact.acc.accountId, ciphertext: 'claro' }).expect(400);
    const upd = await request(app).put('/api/emergency/grants').set(bearer(owner.token)).send({ granteeId: contact.acc.accountId, ciphertext: blob() }).expect(200);
    expect(upd.body.id).toBe(id);
  });

  it('zero-knowledge: nada do cofre em claro no banco do servidor', async () => {
    const owner = await registerAndLogin(app, 'Dono');
    const contact = await registerAndLogin(app, 'Contato');
    await request(app).put('/api/emergency/grants').set(bearer(owner.token)).send({ granteeId: contact.acc.accountId, ciphertext: blob(100), titulo: 'Banco do Brasil', senha: 'Segredo#2026' }).expect(200);
    const dump = JSON.stringify(db.prepare('SELECT * FROM emergency_grants').all());
    expect(dump).not.toContain('Segredo#2026');
    expect(dump).not.toContain('Banco do Brasil');
  });
});
