// Copiar credencial para outro perfil (M-02): cópia independente, senha do outro perfil, integridade sem falso alerta
import { Vault } from '../services/VaultService';
import { IntegrityService } from '../services/IntegrityService';
import { newCredential, Repo } from '../services/Repository';

jest.setTimeout(180000);

describe('Copiar para outro perfil', () => {
  it('copia com a senha do outro perfil e o outro cofre abre íntegro', async () => {
    const pessoal = (await Vault.createVault({ name: 'Pessoal', masterPassword: 'Pessoal#Senha2026' })).profile;
    const trabalho = (await Vault.createProfile({ name: 'Trabalho', masterPassword: 'Trabalho#Senha2026' })).profile;
    // createProfile abre o perfil novo: volta para o pessoal
    await Vault.lock('manual');
    await Vault.completeUnlock(pessoal.id, await Vault.verifyPassword(pessoal.id, 'Pessoal#Senha2026'), 'password');
    const c = newCredential({ title: 'VPN', password: 'Vpn#2026Segura' });
    await Repo.saveCredential(c);
    await expect(Vault.copyToProfile(trabalho.id, 'errada', [{ collection: 'credentials', doc: c }])).rejects.toThrow();
    await expect(Vault.copyToProfile(pessoal.id, 'x', [{ collection: 'credentials', doc: c }])).rejects.toThrow('outro perfil');
    expect(await Vault.copyToProfile(trabalho.id, 'Trabalho#Senha2026', [{ collection: 'credentials', doc: c }])).toBe(1);

    await Vault.lock('manual');
    expect(await IntegrityService.checkFile(trabalho.id)).not.toBe('mismatch');
    await Vault.completeUnlock(trabalho.id, await Vault.verifyPassword(trabalho.id, 'Trabalho#Senha2026'), 'password');
    const copied = await Repo.credentials();
    expect(copied).toHaveLength(1);
    expect(copied[0]).toMatchObject({ title: 'VPN', password: 'Vpn#2026Segura' });
    expect(copied[0].id).not.toBe(c.id);
    expect((await IntegrityService.checkAfterUnlock()).ok).toBe(true);
  });
});
