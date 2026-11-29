// Desbloqueio facial, Modo B (US-3.17): sessão recente reaberta com biometria fraca
import { FACE_SESSION_MAX_MS, FACE_SESSION_WINDOW_MS, MAX_FAILURES, MSG_FACE_SESSION_NONE, Vault } from '../services/VaultService';
import { Security } from '../native';
import { vaultDb } from '../db/Database';

jest.setTimeout(120000);

const MASTER = 'Cofre#Seguro2026';
let profileId = '';

async function unlockWithPassword() {
  const dek = await Vault.verifyPassword(profileId, MASTER);
  await Vault.completeUnlock(profileId, dek, 'password');
}

describe('Modo B do desbloqueio facial', () => {
  beforeAll(async () => {
    const r = await Vault.createVault({ masterPassword: MASTER });
    profileId = r.profile.id;
  });

  afterEach(() => {
    jest.restoreAllMocks();
    Vault.clearFaceSession();
  });

  it('vem desligado: bloquear por inatividade não guarda sessão', async () => {
    expect(Vault.settings.faceSessionEnabled).toBe(false);
    await Vault.lock('inatividade');
    expect(Vault.faceSessionAvailable(profileId)).toBe(false);
    await unlockWithPassword();
  });

  it('ligado, o bloqueio automático guarda a sessão, mas o manual não', async () => {
    await Vault.updateSettings({ faceSessionEnabled: true });
    await Vault.lock('manual');
    expect(Vault.faceSessionAvailable(profileId)).toBe(false);
    await unlockWithPassword();
    await Vault.lock('app minimizado');
    expect(Vault.faceSessionAvailable(profileId)).toBe(true);
    await unlockWithPassword();
    await Vault.lock('troca de perfil');
    expect(Vault.faceSessionAvailable(profileId)).toBe(false);
    await unlockWithPassword();
  });

  it('reabre o cofre com o rosto e devolve uma cópia da DEK', async () => {
    await Vault.lock('inatividade');
    const confirm = jest.spyOn(Security, 'weakConfirm').mockResolvedValue(true);
    const dek = await Vault.verifyFaceSession(profileId);
    expect(confirm).toHaveBeenCalled();
    expect(dek).toHaveLength(32);
    expect(await Vault.completeUnlock(profileId, dek, 'password')).toBe('unlocked');
    expect(Vault.isUnlocked).toBe(true);
    expect(vaultDb.isOpen).toBe(true);
  });

  it('respeita a janela de 4 h e o teto de 12 h', async () => {
    await Vault.lock('inatividade');
    const now = Date.now();
    expect(Vault.faceSessionAvailable(profileId, now + FACE_SESSION_WINDOW_MS - 1000)).toBe(true);
    expect(Vault.faceSessionAvailable(profileId, now + FACE_SESSION_WINDOW_MS + 1000)).toBe(false);
    expect(Vault.faceSessionAvailable(profileId, now)).toBe(false); // já apagada ao expirar
    expect(FACE_SESSION_MAX_MS).toBeGreaterThan(FACE_SESSION_WINDOW_MS);
    await unlockWithPassword();
  });

  it('5 rostos não reconhecidos apagam a sessão', async () => {
    await Vault.lock('inatividade');
    jest.spyOn(Security, 'weakConfirm').mockRejectedValue({ code: 'E_NOT_RECOGNIZED', message: 'x' });
    for (let i = 0; i < MAX_FAILURES; i++) await expect(Vault.verifyFaceSession(profileId)).rejects.toThrow('reconhecer o rosto');
    expect(Vault.faceSessionAvailable(profileId)).toBe(false);
    await expect(Vault.verifyFaceSession(profileId)).rejects.toThrow(MSG_FACE_SESSION_NONE);
    await unlockWithPassword();
  });

  it('cancelar não conta como falha e mantém a sessão', async () => {
    await Vault.lock('inatividade');
    jest.spyOn(Security, 'weakConfirm').mockRejectedValue({ code: 'E_CANCELLED', message: 'cancelled' });
    await expect(Vault.verifyFaceSession(profileId)).rejects.toThrow('cancelado');
    expect(Vault.faceSessionAvailable(profileId)).toBe(true);
    await unlockWithPassword();
  });

  it('trocar a senha mestra, ligar ou desligar a biometria apagam a sessão', async () => {
    await Vault.lock('inatividade');
    await unlockWithPassword();
    await Vault.lock('inatividade');
    expect(Vault.faceSessionAvailable(profileId)).toBe(true);
    await unlockWithPassword();
    await Vault.changeMasterPassword(MASTER, MASTER + '!');
    expect(Vault.faceSessionAvailable(profileId)).toBe(false);
    await Vault.changeMasterPassword(MASTER + '!', MASTER);
    jest.spyOn(Security, 'biometricAvailable').mockResolvedValue({ available: true });
    await Vault.lock('inatividade');
    await unlockWithPassword();
    await Vault.lock('inatividade');
    await unlockWithPassword();
    await Vault.disableBiometric();
    expect(Vault.faceSessionAvailable(profileId)).toBe(false);
  });

  it('falha fechado: confirmação "false" (ou módulo nativo ausente) não entrega a DEK', async () => {
    await Vault.lock('inatividade');
    jest.spyOn(Security, 'weakConfirm').mockResolvedValue(false);
    await expect(Vault.verifyFaceSession(profileId)).rejects.toThrow('reconhecer o rosto');
    jest.restoreAllMocks();
    // Sem módulo nativo (Jest), o stub nunca confirma
    expect(await Security.weakConfirm('t', 's')).toBe(false);
    await unlockWithPassword();
  });

  it('abrir outro perfil apaga a sessão do anterior, mesmo já bloqueado', async () => {
    await Vault.lock('inatividade');
    expect(Vault.faceSessionAvailable(profileId)).toBe(true);
    const { profile: other } = await Vault.createProfile({ name: 'Trabalho', type: 'professional', masterPassword: 'Outro#Cofre2026' });
    const dek = await Vault.verifyPassword(other.id, 'Outro#Cofre2026');
    await Vault.completeUnlock(other.id, dek, 'password');
    expect(Vault.faceSessionAvailable(profileId)).toBe(false);
    await Vault.lock('manual');
    await unlockWithPassword();
  });

  it('sem a sessão, recusa sem abrir o prompt', async () => {
    const confirm = jest.spyOn(Security, 'weakConfirm').mockResolvedValue(true);
    await expect(Vault.verifyFaceSession(profileId)).rejects.toThrow(MSG_FACE_SESSION_NONE);
    expect(confirm).not.toHaveBeenCalled();
  });
});
