import { AuthenticatorService, parseTotpInput, TOTP_FIELD } from '../services/AuthenticatorService';
import { TotpService } from '../services/TotpService';
import { newCredential } from '../services/Repository';
import { __queueQr, Qr } from '../native/qr';

// Segredo "12345678901234567890" da RFC 6238 em Base32
const SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

describe('AuthenticatorService (US-3.03)', () => {
  it('aceita URI otpauth e segredo puro, com espaços e minúsculas', () => {
    expect(parseTotpInput(`otpauth://totp/GitHub:eu?secret=${SECRET}&issuer=GitHub`)).toMatchObject({ secret: SECRET, issuer: 'GitHub', account: 'eu' });
    expect(parseTotpInput('gezd gnbv gy3t qojq gezd gnbv gy3t qojq').secret).toBe(SECRET);
  });

  it.each([[''], ['abc'], ['otpauth://hotp/x?secret=' + SECRET], ['otpauth://totp/x?secret=' + SECRET + '&digits=8'], ['x'.repeat(2000)], [null]])(
    'recusa entrada inválida %p',
    input => {
      expect(() => parseTotpInput(input)).toThrow();
    },
  );

  it('grava no campo oculto TOTP, troca e remove', () => {
    let fields = AuthenticatorService.withTotp([], SECRET);
    expect(fields).toEqual([expect.objectContaining({ label: TOTP_FIELD, value: SECRET, type: 'hidden' })]);
    const id = fields[0].id;
    fields = AuthenticatorService.withTotp(fields, `otpauth://totp/x?secret=${SECRET}`);
    expect(fields).toHaveLength(1);
    expect(fields[0].id).toBe(id);
    expect(AuthenticatorService.withoutTotp(fields)).toEqual([]);
    expect(() => AuthenticatorService.withTotp([], 'lixo')).toThrow();
  });

  it('gera o código da RFC 6238 (59 s → 287082) e os segundos restantes', () => {
    const c = newCredential({ title: 'X', customFields: AuthenticatorService.withTotp([], SECRET) });
    expect(AuthenticatorService.code(c, 59000)).toEqual({ code: '287082', remaining: 1 });
    expect(AuthenticatorService.code(c, 59000)!.code).toBe(TotpService.generate(SECRET, 59000));
    expect(AuthenticatorService.format('287082')).toBe('287 082');
  });

  it('lista só as credenciais com TOTP válido, em ordem', () => {
    const a = newCredential({ title: 'b', customFields: AuthenticatorService.withTotp([], SECRET) });
    const b = newCredential({ title: 'a', customFields: AuthenticatorService.withTotp([], SECRET) });
    const bad = newCredential({ title: 'c', customFields: [{ id: '1', label: 'totp', value: 'lixo', type: 'hidden' }] });
    const none = newCredential({ title: 'd' });
    expect(AuthenticatorService.list([a, b, bad, none]).map(c => c.title)).toEqual(['a', 'b']);
    expect(AuthenticatorService.code(none)).toBeNull();
  });

  it('o leitor de QR devolve o texto simulado ou null', async () => {
    __queueQr(`otpauth://totp/x?secret=${SECRET}`);
    expect(await Qr.scan('gallery')).toContain('otpauth');
    expect(await Qr.scan('camera')).toBeNull();
  });
});
