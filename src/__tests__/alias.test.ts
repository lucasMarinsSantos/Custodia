// Alias de e-mail e de usuário (US-3.06) com as APIs simuladas; chaves de API (SecretSettings)
import { AliasService, randomUsername } from '../services/AliasService';
import { SecretSettings } from '../services/SecretSettings';
import { __setFetch, safeJson } from '../services/SafeHttp';
import { Vault } from '../services/VaultService';

jest.setTimeout(120000);

function respond(status: number, body: unknown, capture?: (url: string, init: any) => void) {
  __setFetch((async (url: any, init: any) => {
    capture?.(String(url), init);
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return { status, ok: status < 300, headers: { get: () => null }, text: async () => text } as any;
  }) as any);
}

describe('Alias', () => {
  beforeAll(async () => {
    await Vault.createVault({ masterPassword: 'Cofre#Seguro2026' });
  });
  afterEach(() => __setFetch(null));

  it('nome de usuário: adjetivo + Substantivo + 2 dígitos, só ASCII', () => {
    for (let i = 0; i < 50; i++) expect(randomUsername()).toMatch(/^[a-z]+[A-Z][a-z]+\d{2}$/);
  });

  it('sem chave cadastrada, explica onde cadastrar', async () => {
    await expect(AliasService.createEmailAlias('simplelogin')).rejects.toThrow('Cadastre a chave');
  });

  it('SimpleLogin: manda a chave no cabeçalho certo e devolve o e-mail', async () => {
    await SecretSettings.set('simplelogin', 'chave-sl-123');
    let seen: any = null;
    respond(201, { alias: 'abc.xyz@simplelogin.com' }, (url, init) => (seen = { url, init }));
    expect(await AliasService.createEmailAlias('simplelogin', 'github.com')).toBe('abc.xyz@simplelogin.com');
    expect(seen.url).toBe('https://app.simplelogin.io/api/alias/random/new');
    expect(seen.init.headers.Authentication).toBe('chave-sl-123');
  });

  it('addy.io: Bearer e resposta em data.email', async () => {
    await SecretSettings.set('anonaddy', 'chave-addy');
    let seen: any = null;
    respond(201, { data: { email: 'q1w2@anonaddy.me' } }, (_u, init) => (seen = init));
    expect(await AliasService.createEmailAlias('anonaddy')).toBe('q1w2@anonaddy.me');
    expect(seen.headers.Authorization).toBe('Bearer chave-addy');
  });

  it.each([
    [401, {}, 'recusada'],
    [429, {}, 'limitou'],
    [201, { alias: 'não é e-mail' }, 'inesperada'],
    [201, 'html<>', 'Resposta inválida'],
  ])('erro %p tratado sem vazar a chave', async (status, body, msg) => {
    await SecretSettings.set('simplelogin', 'chave-secreta-xyz');
    respond(status as number, body);
    const err = await AliasService.createEmailAlias('simplelogin').catch(e => e);
    expect(err.message).toContain(msg as string);
    expect(err.message).not.toContain('chave-secreta-xyz');
  });

  it('cliente seguro: só HTTPS, só hosts permitidos e corta resposta gigante', async () => {
    await expect(safeJson({ url: 'http://app.simplelogin.io/x', allowedHosts: ['simplelogin.io'] })).rejects.toThrow('HTTPS');
    await expect(safeJson({ url: 'https://evil.com/x', allowedHosts: ['simplelogin.io'] })).rejects.toThrow('lista permitida');
    await expect(safeJson({ url: 'https://simplelogin.io.evil.com/x', allowedHosts: ['simplelogin.io'] })).rejects.toThrow('lista permitida');
    respond(200, 'x'.repeat(2000));
    await expect(safeJson({ url: 'https://app.simplelogin.io/x', allowedHosts: ['app.simplelogin.io'], maxChars: 1000 })).rejects.toThrow('grande demais');
  });

  it('cliente seguro: host exato, sem IP/localhost e sem seguir redirecionamento', async () => {
    // Subdomínio de host permitido não vale (open redirect num subdomínio levaria a chave junto)
    await expect(safeJson({ url: 'https://qualquer.simplelogin.io/x', allowedHosts: ['simplelogin.io'] })).rejects.toThrow('lista permitida');
    await expect(safeJson({ url: 'https://127.0.0.1/x', allowedHosts: ['127.0.0.1'] })).rejects.toThrow('lista permitida');
    await expect(safeJson({ url: 'https://localhost/x', allowedHosts: ['localhost'] })).rejects.toThrow('lista permitida');
    let init: any = null;
    __setFetch((async (_u: any, i: any) => {
      init = i;
      return { status: 200, url: 'https://evil.com/roubo', headers: { get: () => null }, text: async () => '{}' } as any;
    }) as any);
    await expect(safeJson({ url: 'https://app.simplelogin.io/x', allowedHosts: ['app.simplelogin.io'], headers: { Authentication: 'k' } })).rejects.toThrow('redirecionou');
    expect(init.redirect).toBe('error');
    respond(302, '');
    await expect(safeJson({ url: 'https://app.simplelogin.io/x', allowedHosts: ['app.simplelogin.io'] })).rejects.toThrow('redirecionamento');
  });

  it('chave de API: valida, guarda no cofre e remove', async () => {
    await expect(SecretSettings.set('hibp', 'tem espaço')).rejects.toThrow();
    await SecretSettings.set('hibp', 'k'.repeat(32));
    expect(await SecretSettings.has('hibp')).toBe(true);
    await SecretSettings.set('hibp', '');
    expect(await SecretSettings.has('hibp')).toBe(false);
  });
});
