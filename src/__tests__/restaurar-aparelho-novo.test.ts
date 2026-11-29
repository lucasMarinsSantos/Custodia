/* eslint-disable no-bitwise -- formatos binários (SSH, U2F, códigos de conferência) usam deslocamentos de bits */
// Restaurar backup num aparelho novo sem criar cofre antes (G-06)
import { BACKUP_DECRYPT_ERROR, BACKUP_INTEGRITY_ERROR, BackupService } from '../services/BackupService';
import { Vault } from '../services/VaultService';
import { newCredential, Repo } from '../services/Repository';
import { __resetNativeMocks } from '../native';

jest.setTimeout(180000);
const MASTER = 'Cofre#Seguro2026';

async function newDevice() {
  await Vault.lock('manual');
  __resetNativeMocks();
  BackupService._reset();
}

describe('Restaurar em aparelho novo (G-06)', () => {
  let file: any;
  let recovery = '';

  beforeAll(async () => {
    recovery = (await Vault.createVault({ masterPassword: MASTER })).recoveryCode;
    await Repo.saveCredential(newCredential({ title: 'Banco', password: 'Senha#Banco2026' }));
    file = (await BackupService.build()).file;
  });

  it('com a senha do backup: cria o cofre com a mesma senha e restaura tudo', async () => {
    await newDevice();
    expect(await Vault.hasVault()).toBe(false);
    const r = await BackupService.restoreOnNewDevice(file, MASTER);
    expect(r).toMatchObject({ viaPassword: true });
    expect((await Repo.credentials()).map(c => c.title)).toEqual(['Banco']);
    await Vault.lock('manual');
    const p = (await Vault.getProfile())!;
    await Vault.completeUnlock(p.id, await Vault.verifyPassword(p.id, MASTER), 'password');
    expect(Vault.isUnlocked).toBe(true);
  });

  it('com o código de recuperação: exige senha nova', async () => {
    await newDevice();
    await expect(BackupService.restoreOnNewDevice(file, recovery)).rejects.toThrow('senha mestra nova');
    expect(await Vault.hasVault()).toBe(false);
    await BackupService.restoreOnNewDevice(file, recovery, 'Outra#Senha2026x');
    expect((await Repo.credentials())[0].password).toBe('Senha#Banco2026');
  });

  it('senha errada conta falhas e trava; arquivo adulterado é recusado; com cofre existente, recusa', async () => {
    await expect(BackupService.restoreOnNewDevice(file, MASTER)).rejects.toThrow('Já existe um cofre');
    await newDevice();
    for (let i = 0; i < 5; i++) await expect(BackupService.restoreOnNewDevice(file, 'errada')).rejects.toThrow(BACKUP_DECRYPT_ERROR);
    await expect(BackupService.restoreOnNewDevice(file, MASTER)).rejects.toThrow('Muitas tentativas');
    BackupService._reset();
    const data = Buffer.from(file.data, 'base64');
    data[40] ^= 1;
    await expect(BackupService.restoreOnNewDevice({ ...file, data: data.toString('base64') }, MASTER)).rejects.toThrow(BACKUP_INTEGRITY_ERROR);
    expect(await Vault.hasVault()).toBe(false);
  });
});
