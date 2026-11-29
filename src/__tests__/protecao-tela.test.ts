// Proteção de tela (G-04): ajuste desligado por padrão, aplicado no desbloqueio e na mudança; capa nos recentes
import { NativeModules } from 'react-native';
import { ScreenProtection } from '../services/ScreenProtection';
import { Vault } from '../services/VaultService';
import { DefaultSettings } from '../types/models';

jest.setTimeout(120000);

describe('Proteção de tela (G-04)', () => {
  const setSecureScreen = jest.fn(async () => true);
  beforeAll(async () => {
    (NativeModules as any).CustodiaSystem = { ...(NativeModules as any).CustodiaSystem, setSecureScreen };
    ScreenProtection.init();
    await Vault.createVault({ masterPassword: 'Cofre#Seguro2026' });
  });
  afterAll(() => {
    delete (NativeModules as any).CustodiaSystem;
  });

  it('vem desligado e é aplicado ao desbloquear e ao mudar o ajuste', async () => {
    expect(DefaultSettings.secureScreen).toBe(false);
    expect(setSecureScreen).toHaveBeenLastCalledWith(false);
    await Vault.updateSettings({ secureScreen: true });
    expect(setSecureScreen).toHaveBeenLastCalledWith(true);
  });

  it('capa neutra ao sair de cena com o cofre aberto, nunca com ele fechado', async () => {
    ScreenProtection.onAppState('background');
    expect(ScreenProtection.covered).toBe(true);
    ScreenProtection.onAppState('active');
    expect(ScreenProtection.covered).toBe(false);
    await Vault.lock('manual');
    ScreenProtection.onAppState('background');
    expect(ScreenProtection.covered).toBe(false);
  });
});
