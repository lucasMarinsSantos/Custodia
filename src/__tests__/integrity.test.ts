// Verificação de integridade: hash do arquivo cifrado antes do desbloqueio e digest do conteúdo depois
import { AppController } from '../services/AppController';
import { IntegrityService } from '../services/IntegrityService';
import { Vault } from '../services/VaultService';
import { Repo, newCredential } from '../services/Repository';
import { Security } from '../native';
import { vaultDb } from '../db/Database';
import { bus, Events } from '../services/events';

jest.setTimeout(60000);

const MASTER = 'Integridade#2026';
let fileHash = 'hash-1';
let profileId = '';

beforeAll(async () => {
  jest.spyOn(Security, 'sha256File').mockImplementation(async () => fileHash);
  AppController.init();
  AppController.init(); // idempotente
  profileId = (await Vault.createVault({ masterPassword: MASTER })).profile.id;
  await new Promise(r => setTimeout(r, 50));
});

async function unlock() {
  const checked = new Promise(r => {
    const off = bus.on(Events.INTEGRITY_CHECKED, () => {
      off();
      r(null);
    });
  });
  await Vault.completeUnlock(profileId, await Vault.verifyPassword(profileId, MASTER));
  await checked;
}

it('arquivo inalterado → "ok"; o hash é registrado ao bloquear (banco fechado)', async () => {
  await Repo.saveCredential(newCredential({ title: 'Gmail', password: 'x' }));
  await Vault.lock();
  expect(await Security.secureGet(`p:${profileId}:dbhash`)).toBe('hash-1');
  expect(await IntegrityService.checkFile(profileId)).toBe('ok');
  await unlock();
  expect((await IntegrityService.lastResult())?.ok).toBe(true);
  expect((await IntegrityService.lastResult())?.fileStatus).toBe('ok');
});

it('arquivo alterado com conteúdo íntegro → aviso, sem falha', async () => {
  await Vault.lock();
  fileHash = 'hash-2';
  expect(await IntegrityService.checkFile(profileId)).toBe('mismatch');
  await unlock();
  const r = await IntegrityService.lastResult();
  expect(r?.ok).toBe(true);
  expect(r?.message).toMatch(/conteúdo confere/);
});

it('sem registro anterior → "unknown"', async () => {
  await Vault.lock();
  await Security.secureRemove(`p:${profileId}:dbhash`);
  expect(await IntegrityService.checkFile(profileId)).toBe('unknown');
  await unlock();
  expect(Vault.isUnlocked).toBe(true);
  await Vault.lock();
});

describe('autocorreção e correção guiada', () => {
  // Cada chamada troca o texto de volta e adiante: uma segunda adulteração no mesmo teste precisa mesmo mudar o conteúdo
  let flip = false;
  const tamper = () => {
    const [from, to] = flip ? ['Gmai1', 'Gmail'] : ['Gmail', 'Gmai1'];
    flip = !flip;
    return (vaultDb as any).req().execute(`UPDATE docs SET data = replace(data, '${from}', '${to}') WHERE collection = 'credentials'`);
  };

  it('app encerrado antes de gravar o registro → refaz sozinho, sem alerta', async () => {
    await unlock();
    IntegrityService.start();
    await IntegrityService.flush();
    expect((await IntegrityService.checkAfterUnlock()).ok).toBe(true);
    // Escrita que o app não chegou a registrar (marcador "sujo" ficou nas preferências protegidas)
    await Security.secureSet(`p:${profileId}:dirty`, '1');
    await tamper();
    const r = await IntegrityService.checkAfterUnlock();
    expect(r.ok).toBe(true);
    expect(r.message).toMatch(/refeito automaticamente/);
    expect((await IntegrityService.checkAfterUnlock()).ok).toBe(true);
    expect(await Security.secureGet(`p:${profileId}:dirty`)).toBeNull();
  });

  it('alteração sem marcador → alerta com instrução; reconcile() corrige com um toque', async () => {
    await IntegrityService.flush();
    expect((await IntegrityService.checkAfterUnlock()).ok).toBe(true);
    // Sem o monitor de escritas ativo e sem marcador "sujo": é uma alteração de fora do app
    IntegrityService.stop();
    await Security.secureRemove(`p:${profileId}:dirty`);
    await tamper();
    const r = await IntegrityService.checkAfterUnlock();
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/toque aqui para aceitar/);
    expect((await IntegrityService.reconcile()).ok).toBe(true);
    expect((await IntegrityService.lastResult())?.ok).toBe(true);
  });
});
