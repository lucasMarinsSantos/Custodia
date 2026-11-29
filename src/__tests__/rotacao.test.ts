// Rotação assistida (US-3.05): pendente nunca se perde, confirmação manual ou pelo aviso do autofill
import { RotationService } from '../services/RotationService';
import { newCredential, Repo } from '../services/Repository';
import { Vault } from '../services/VaultService';
import { vaultDb } from '../db/Database';
import { PasswordRulesService, violations } from '../services/PasswordRulesService';

jest.setTimeout(120000);

describe('Rotação assistida', () => {
  let id = '';
  beforeAll(async () => {
    await Vault.createVault({ masterPassword: 'Cofre#Seguro2026' });
    const c = newCredential({ title: 'Google', url: 'https://accounts.google.com', password: 'Antiga#Senha2025' });
    await Repo.saveCredential(c);
    id = c.id;
  });

  it('conhece as páginas oficiais (só HTTPS)', () => {
    expect(RotationService.targetFor('https://mail.google.com')?.name).toBe('Google');
    expect(RotationService.targetFor('https://outlook.live.com')?.changeUrl).toMatch(/^https:\/\/account\.live\.com\//);
    expect(RotationService.targetFor('https://site-desconhecido.com')).toBeNull();
  });

  it('inicia: guarda a pendente sem mexer na credencial; repetir reaproveita a mesma senha', async () => {
    const a = await RotationService.start(id);
    expect(a.pending.newPassword).not.toBe('Antiga#Senha2025');
    expect((await Repo.credential(id))!.password).toBe('Antiga#Senha2025');
    const b = await RotationService.start(id);
    expect(b.pending.newPassword).toBe(a.pending.newPassword);
  });

  it('confirma: senha nova na credencial e a antiga no histórico', async () => {
    const p = (await RotationService.pending(id))!;
    await RotationService.confirm(id);
    const c = (await Repo.credential(id))!;
    expect(c.password).toBe(p.newPassword);
    expect(c.passwordHistory[0].password).toBe('Antiga#Senha2025');
    expect(await RotationService.pending(id)).toBeNull();
    await expect(RotationService.confirm(id)).rejects.toThrow('Não há troca');
  });

  it('o aviso de troca do autofill confirma a pendente do mesmo site', async () => {
    const { pending } = await RotationService.start(id);
    expect(await RotationService.confirmByDomain('https://outro.com', id)).toBeNull();
    // Login comum (sem credencial ligada) ou aviso de outra credencial não confirma
    expect(await RotationService.confirmByDomain('https://accounts.google.com/x')).toBeNull();
    expect(await RotationService.confirmByDomain('https://accounts.google.com/x', 'outra')).toBeNull();
    expect(await RotationService.confirmByDomain('https://accounts.google.com/x', id)).toBe(id);
    expect((await Repo.credential(id))!.password).toBe(pending.newPassword);
  });

  it('excluir a credencial apaga a senha pendente', async () => {
    const c = newCredential({ title: 'Some', url: 'https://google.com', password: 'Velha#Senha2025' });
    await Repo.saveCredential(c);
    await RotationService.start(c.id);
    await Repo.deleteCredential(c.id);
    expect(await vaultDb.getKv(`rotation:${c.id}`)).toBeNull();
  });

  it('cancelar descarta a pendente; a senha nova segue a regra do site', async () => {
    PasswordRulesService.apply(PasswordRulesService.version + 1, { 'google.com': 'minlength: 12; maxlength: 14; required: digit; allowed: lower, digit;' });
    const { pending } = await RotationService.start(id);
    expect(violations(pending.newPassword, PasswordRulesService.ruleFor('https://google.com')!)).toEqual([]);
    await RotationService.cancel(id);
    expect(await RotationService.pending(id)).toBeNull();
    PasswordRulesService._reset();
  });
});
