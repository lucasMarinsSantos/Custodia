// Chave física no segundo fator do cofre (US-3.03), com chave simulada
import { Vault } from '../services/VaultService';
import { TotpService } from '../services/TotpService';
import { __setFidoMock } from '../native/fido';
import { softKey } from '../../jest/u2fSoftKey';

jest.setTimeout(120000);
const MASTER = 'Cofre#Seguro2026';

describe('Chave física como segundo fator', () => {
  let profileId = '';
  const key = softKey();

  beforeAll(async () => {
    profileId = (await Vault.createVault({ masterPassword: MASTER })).profile.id;
  });

  it('exige o 2FA ativo antes de cadastrar', async () => {
    __setFidoMock({ register: () => key.register() });
    await expect(Vault.addSecurityKey(MASTER, 'YubiKey')).rejects.toThrow('Ative a verificação');
  });

  it('cadastra, entra com a chave e recusa chave desconhecida', async () => {
    const { secret } = await Vault.beginTwoFactorSetup();
    await Vault.confirmTwoFactorSetup(MASTER, TotpService.generate(secret));
    await expect(Vault.addSecurityKey('errada', 'YubiKey')).rejects.toThrow();
    await Vault.addSecurityKey(MASTER, 'YubiKey');
    await expect(Vault.addSecurityKey(MASTER, 'De novo')).rejects.toThrow('já está cadastrada');
    expect((await Vault.listSecurityKeys()).map(k => k.name)).toEqual(['YubiKey']);

    await Vault.lock('manual');
    __setFidoMock({ authenticate: (ch, app) => ({ index: 0, response: key.sign(ch, app) }) });
    let dek = await Vault.verifyPassword(profileId, MASTER);
    expect(await Vault.completeUnlock(profileId, dek, 'password')).toBe('second_factor');
    await Vault.verifySecondFactorWithKey();
    expect(Vault.isUnlocked).toBe(true);

    await Vault.lock('manual');
    const intruder = softKey();
    __setFidoMock({ authenticate: (ch, app) => ({ index: 0, response: intruder.sign(ch, app) }) });
    dek = await Vault.verifyPassword(profileId, MASTER);
    await Vault.completeUnlock(profileId, dek, 'password');
    await expect(Vault.verifySecondFactorWithKey()).rejects.toThrow('não foi reconhecida');
    expect(Vault.isUnlocked).toBe(false);
  });

  it('cancelar a leitura da chave não conta como tentativa', async () => {
    __setFidoMock({
      authenticate: () => {
        throw Object.assign(new Error('Leitura cancelada.'), { code: 'E_CANCELLED' });
      },
    });
    for (let i = 0; i < 6; i++) await expect(Vault.verifySecondFactorWithKey()).rejects.toThrow('cancelada');
    __setFidoMock({ authenticate: (ch, app) => ({ index: 0, response: key.sign(ch, app) }) });
    await Vault.verifySecondFactorWithKey();
    expect(Vault.isUnlocked).toBe(true);
  });

  it('remove a chave com a senha mestra', async () => {
    __setFidoMock({ authenticate: (ch, app) => ({ index: 0, response: key.sign(ch, app) }) });
    await Vault.verifySecondFactorWithKey().catch(() => {});
    if (!Vault.isUnlocked) {
      const dek = await Vault.verifyPassword(profileId, MASTER);
      await Vault.completeUnlock(profileId, dek, 'password');
      await Vault.verifySecondFactorWithKey();
    }
    const [k] = await Vault.listSecurityKeys();
    await Vault.removeSecurityKey(MASTER, k.id);
    expect(await Vault.listSecurityKeys()).toEqual([]);
  });
});
