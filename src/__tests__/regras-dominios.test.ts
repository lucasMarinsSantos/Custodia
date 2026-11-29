// Regras de senha por site (G-07) e bases públicas atualizáveis (G-02)
import { generateFor, maxAcceptedVersion, parseRule, PasswordRulesService, violations } from '../services/PasswordRulesService';
import { analyzeDomain } from '../services/DomainService';
import { applyDomains, PublicDataService } from '../services/PublicDataService';
import { CategoryService } from '../services/CategoryService';
import { SyncService } from '../services/SyncService';
import { AlertService } from '../services/AlertService';
import { Vault } from '../services/VaultService';
import { newCredential, Repo } from '../services/Repository';

jest.setTimeout(120000);

describe('Formato password-rules', () => {
  it('interpreta mínimo, máximo, obrigatórios, permitidos e consecutivos', () => {
    const r = parseRule('minlength: 8; maxlength: 20; max-consecutive: 3; required: lower; required: upper; required: digit; allowed: [-@#*()+={}/?~;,._];');
    expect(r).toMatchObject({ minLength: 8, maxLength: 20, maxConsecutive: 3 });
    expect(r.required).toHaveLength(3);
    expect(r.allowed).toContain('@');
    expect(r.allowed).not.toContain('!');
  });

  it.each(['', 'minlength: abc;', 'foo: bar;', 'minlength: 30; maxlength: 10;', 'required: [];', 'x'.repeat(2000), 'allowed: emoji;'])('recusa regra inválida %p', t => {
    expect(() => parseRule(t)).toThrow();
  });

  it('aponta o que a senha não cumpre', () => {
    const r = parseRule('minlength: 8; maxlength: 12; max-consecutive: 2; required: digit; allowed: lower, digit;');
    expect(violations('abc', r)).toEqual(expect.arrayContaining(['mínimo de 8 caracteres', 'falta um tipo de caractere obrigatório']));
    expect(violations('abcdefgh1234567', r)).toContain('máximo de 12 caracteres');
    expect(violations('abcdefg1!', r)).toContain('tem caractere não aceito pelo site');
    expect(violations('aaabcdef1', r)).toContain('no máximo 2 caracteres iguais seguidos');
    expect(violations('abcdefg1', r)).toEqual([]);
  });

  it('o gerador atende a regra (inclusive senha só de dígitos do banco)', () => {
    const rules = ['minlength: 6; maxlength: 6; required: digit;', 'minlength: 8; maxlength: 20; max-consecutive: 3; required: lower; required: upper; required: digit; allowed: [-@#*()+={}/?~;,._];', 'minlength: 15; allowed: ascii-printable;'];
    for (const t of rules) {
      const r = parseRule(t);
      for (let i = 0; i < 30; i++) expect(violations(generateFor(r), r)).toEqual([]);
    }
    expect(generateFor(parseRule('minlength: 6; maxlength: 6; required: digit;'))).toMatch(/^\d{6}$/);
  });

  it('a base só aceita versão maior e descarta regra inválida', () => {
    PasswordRulesService._reset();
    expect(PasswordRulesService.ruleFor('https://www.apple.com/login')).not.toBeNull();
    const v = PasswordRulesService.version;
    expect(PasswordRulesService.apply(v - 1, { 'x.com': 'minlength: 9;' })).toBe(0);
    expect(PasswordRulesService.apply(v + 1, { 'x.com': 'minlength: 9;', 'y.com': 'lixo', '../a': 'minlength: 9;' })).toBe(1);
    expect(PasswordRulesService.ruleFor('https://x.com')!.minLength).toBe(9);
    // O servidor acrescenta, mas não apaga a base embutida
    expect(PasswordRulesService.ruleFor('https://apple.com')).not.toBeNull();
    PasswordRulesService._reset();
  });

  it('servidor malicioso: regra fraca e versão do futuro são recusadas', () => {
    PasswordRulesService._reset();
    const v = PasswordRulesService.version;
    // 6 caracteres de 2 símbolos deixaria o gerador e a rotação fracos para o site
    expect(PasswordRulesService.apply(v + 1, { 'fraco.com': 'minlength: 1; maxlength: 6; allowed: [ab];', 'curto.com': 'maxlength: 8;' })).toBe(0);
    expect(PasswordRulesService.ruleFor('https://fraco.com')).toBeNull();
    const after = PasswordRulesService.version;
    // Versão gigante travaria todas as atualizações legítimas
    expect(PasswordRulesService.apply(Number.MAX_SAFE_INTEGER, { 'x.com': 'minlength: 9;' })).toBe(0);
    expect(PasswordRulesService.apply(maxAcceptedVersion() + 1, { 'x.com': 'minlength: 9;' })).toBe(0);
    expect(PasswordRulesService.version).toBe(after);
    PasswordRulesService._reset();
  });
});

describe('Base de domínios atualizável', () => {
  beforeEach(() => PublicDataService._reset());

  it('aplica só itens válidos e muda a categoria sugerida', () => {
    expect(CategoryService.lookup('https://meubanco-novo.com.br')).toBeNull();
    const n = applyDomains(5, {
      'meubanco-novo.com.br': { c: 'finance', n: 'Meu Banco' },
      'ruim..com': { c: 'finance', n: 'x' },
      'outro.com': { c: 'hacker', n: 'x' },
      'semnome.com': { c: 'email' },
    });
    expect(n).toBe(1);
    expect(CategoryService.suggest('https://meubanco-novo.com.br', '')).toMatchObject({ category: 'finance', name: 'Meu Banco' });
    expect(applyDomains(4, { 'z.com': { c: 'email', n: 'Z' } })).toBe(0);
    expect(applyDomains(6, 'lixo' as any)).toBe(0);
  });

  it('servidor malicioso não muda a defesa anti-phishing nem os domínios embutidos', () => {
    const before = analyzeDomain('https://nubamk.com.br');
    expect(before.level).toBe('danger');
    // Injeta o domínio falso como "conhecido" e um parecido com o Google
    applyDomains(10, { 'nubamk.com.br': { c: 'finance', n: 'Nubank' }, 'google.com': { c: 'other', n: 'Falso' } });
    expect(analyzeDomain('https://nubamk.com.br').level).toBe('danger');
    expect(CategoryService.lookup('https://google.com')?.name).toBe('Google');
    expect(applyDomains(maxAcceptedVersion() + 1, { 'z.com': { c: 'email', n: 'Z' } })).toBe(0);
  });
});

describe('Alerta de mudança de política (G-07)', () => {
  beforeAll(async () => {
    await Vault.createVault({ masterPassword: 'Cofre#Seguro2026' });
    PasswordRulesService._reset();
  });

  it('avisa quando a senha não atende e quando a regra do site muda', async () => {
    const c = newCredential({ title: 'Conta Apple', url: 'https://apple.com', password: 'curta' });
    await Repo.saveCredential(c);
    const raise = jest.spyOn(AlertService, 'raise');
    expect(await PublicDataService.checkPolicies()).toBe(1);
    expect(raise.mock.calls[0][0]).toMatchObject({ type: 'password_policy', title: expect.stringContaining('não atende') });
    await Repo.saveCredential({ ...(await Repo.credential(c.id))!, password: 'Senha#Boa2026x' });
    raise.mockClear();
    expect(await PublicDataService.checkPolicies()).toBe(0);
    PasswordRulesService.apply(PasswordRulesService.version + 1, { 'apple.com': 'minlength: 10; maxlength: 63; required: lower; required: upper; required: digit; allowed: ascii-printable;' });
    await PublicDataService.checkPolicies();
    expect(raise.mock.calls[0][0].title).toBe('A política de senha de apple.com mudou');
    raise.mockRestore();
    PasswordRulesService._reset();
  });

  it('atualização pelo servidor valida a resposta e respeita a semana', async () => {
    const publicGet = jest.fn(async (path: string) => (path.includes('domains') ? { version: 20200101, domains: { 'novo-site.com': { c: 'shopping', n: 'Novo' } } } : { version: 1, upToDate: true }));
    jest.spyOn(SyncService, 'api').mockReturnValue({ client: { publicGet } as any, account: {} as any });
    const r = await PublicDataService.update(true);
    expect(r.domains).toBe(1);
    expect(CategoryService.lookup('https://novo-site.com')?.category).toBe('shopping');
    publicGet.mockClear();
    await PublicDataService.update();
    expect(publicGet).not.toHaveBeenCalled();
  });
});
