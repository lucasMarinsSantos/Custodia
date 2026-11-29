// Preferências do gerador sincronizadas (G-01): documento na coleção prefs, validado, migrado da Sprint 2
import { GeneratorPrefsService, sanitizePrefs } from '../services/GeneratorPrefsService';
import { USER_COLLECTIONS, vaultDb } from '../db/Database';
import { SyncService } from '../services/SyncService';
import { Vault } from '../services/VaultService';

jest.setTimeout(120000);

describe('Preferências do gerador (G-01)', () => {
  beforeAll(async () => {
    await Vault.createVault({ masterPassword: 'Cofre#Seguro2026' });
  });

  it('a coleção prefs entra na sincronização', () => {
    expect(USER_COLLECTIONS).toContain('prefs');
  });

  it('valida o documento vindo de outro aparelho', () => {
    const p = sanitizePrefs({ length: 999, uppercase: false, lowercase: false, numbers: false, symbols: false, serverGenerator: 'sim', extra: 1 });
    expect(p.length).toBe(64);
    expect(p.lowercase).toBe(true);
    expect(p.serverGenerator).toBe(false);
    expect((p as any).extra).toBeUndefined();
  });

  it('migra a preferência antiga (kv) e grava no documento sincronizado', async () => {
    await vaultDb.setKv('generatorPrefs', JSON.stringify({ length: 24, symbols: false }));
    const p = await GeneratorPrefsService.load();
    expect(p).toMatchObject({ length: 24, symbols: false });
    expect(await vaultDb.get('prefs', 'generator')).toMatchObject({ length: 24 });
    await GeneratorPrefsService.save({ serverGenerator: true });
    expect((await GeneratorPrefsService.load()).serverGenerator).toBe(true);
  });

  it('gera no servidor e recusa resposta com tamanho errado', async () => {
    const request = jest.fn().mockResolvedValueOnce({ password: 'a'.repeat(16) }).mockResolvedValueOnce({ password: 'curta' });
    jest.spyOn(SyncService, 'api').mockReturnValue({ client: { request } as any, account: {} as any });
    const opts = { length: 16, uppercase: true, lowercase: true, numbers: true, symbols: true, avoidAmbiguous: true, pronounceable: false };
    const pw = await GeneratorPrefsService.generateOnServer(opts);
    expect(pw).toHaveLength(16);
    // Servidor previsível ("aaaa…") não decide a senha: metade vem do aparelho e as classes pedidas aparecem
    expect(pw).not.toBe('a'.repeat(16));
    expect(pw).toMatch(/[A-Z]/);
    expect(pw).toMatch(/\d/);
    expect(request).toHaveBeenCalledWith('POST', '/api/generator/password', expect.objectContaining({ length: 16, upper: true }));
    await expect(GeneratorPrefsService.generateOnServer(opts)).rejects.toThrow('inválida');
  });
});
