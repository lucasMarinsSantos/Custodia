// Vazamento por e-mail/usuário (G-05) com respostas simuladas do HIBP
import { accountsOf, BreachEmailService } from '../services/BreachEmailService';
import { SecretSettings } from '../services/SecretSettings';
import { __setFetch } from '../services/SafeHttp';
import { newCredential } from '../services/Repository';
import { Vault } from '../services/VaultService';
import { AlertService } from '../services/AlertService';

jest.setTimeout(120000);
const KEY = 'chave-hibp-secreta-123';

function mock(map: Record<string, [number, unknown]>, seen: any[] = []) {
  __setFetch((async (url: string, init: any) => {
    seen.push({ url, init });
    const acc = decodeURIComponent(url.split('/breachedaccount/')[1].split('?')[0]);
    const [status, body] = map[acc] || [404, ''];
    return { status, ok: status === 200, headers: { get: () => null }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) } as any;
  }) as any);
  return seen;
}

describe('Vazamento por e-mail (G-05)', () => {
  const creds = [
    newCredential({ title: 'a', username: 'Eu@Exemplo.com' }),
    newCredential({ title: 'b', username: 'eu@exemplo.com' }),
    newCredential({ title: 'c', username: 'gamer_99' }),
    newCredential({ title: 'd', username: 'x' }),
  ];

  beforeAll(async () => {
    await Vault.createVault({ masterPassword: 'Cofre#Seguro2026' });
  });
  afterEach(() => __setFetch(null));

  it('contas únicas (e-mail e usuário), sem as curtas', () => {
    expect(accountsOf(creds)).toEqual(['eu@exemplo.com', 'gamer_99']);
  });

  it('sem chave ou sem consentimento, não consulta', async () => {
    await expect(BreachEmailService.checkAll(creds)).rejects.toThrow('Cadastre a chave');
    await SecretSettings.set('hibp', KEY);
    await expect(BreachEmailService.checkAll(creds)).rejects.toThrow('Confirme');
  });

  it('200 vira alerta, 404 é limpo; a chave vai no cabeçalho e não aparece em erro', async () => {
    await BreachEmailService.giveConsent();
    const seen = mock({ 'eu@exemplo.com': [200, [{ Name: 'Adobe', Title: 'Adobe', BreachDate: '2013-10-04', Domain: 'adobe.com', DataClasses: ['Email addresses', 'Passwords'] }]] });
    const raise = jest.spyOn(AlertService, 'raise');
    const r = await BreachEmailService.checkAll(creds, { gapMs: 0 });
    expect(r.map(x => x.breaches.length)).toEqual([1, 0]);
    expect(raise).toHaveBeenCalledTimes(1);
    expect(seen[0].init.headers['hibp-api-key']).toBe(KEY);
    expect(seen[0].url).toMatch(/^https:\/\/haveibeenpwned\.com\/api\/v3\/breachedaccount\/eu%40exemplo\.com/);
    expect((await BreachEmailService.lastResults())[0].breaches[0].title).toBe('Adobe');
    raise.mockRestore();
  });

  it.each([
    [401, 'recusada'],
    [429, 'limitou'],
    [500, 'erro (500)'],
  ])('status %p tratado', async (status, msg) => {
    mock({ 'eu@exemplo.com': [status as number, {}] });
    const err = await BreachEmailService.checkAll(creds, { gapMs: 0 }).catch(e => e);
    expect(err.message).toContain(msg as string);
    expect(err.message).not.toContain(KEY);
  });

  it('resposta malformada ou gigante é recusada', async () => {
    mock({ 'eu@exemplo.com': [200, 'não é json'] });
    await expect(BreachEmailService.checkAll(creds, { gapMs: 0 })).rejects.toThrow();
    mock({ 'eu@exemplo.com': [200, { nao: 'lista' }] });
    await expect(BreachEmailService.checkAll(creds, { gapMs: 0 })).rejects.toThrow('inválida');
  });
});
