// Bloqueio por local (US-3.11) e local aproximado do login falho (G-03)
import { distanceM, evaluate, LocationLockService, MAX_LOCATION_AGE_MS } from '../services/LocationLockService';
import { deviceLabel, roundCoord } from '../services/AccessLogService';
import { __setContextMock } from '../native/net';
import { Vault } from '../services/VaultService';

jest.setTimeout(120000);
const casa = { name: 'Casa', lat: -23.5505, lon: -46.6333, radiusM: 200 };

describe('Regra do bloqueio por local', () => {
  const now = 1_800_000_000_000;
  const cfg = { enabled: true, trustedWifi: ['Casa 5G'], places: [casa] };

  it('distância haversine', () => {
    expect(distanceM(0, 0, 0, 1)).toBeGreaterThan(111000);
    expect(distanceM(0, 0, 0, 1)).toBeLessThan(111400);
  });

  it('libera no Wi-Fi confiável ou dentro da área com posição recente', () => {
    expect(evaluate(cfg, { locationPermission: true, ssid: 'Casa 5G' }, now)).toBeNull();
    expect(evaluate(cfg, { locationPermission: true, lat: -23.551, lon: -46.6335, locationAt: now - 1000, accuracy: 20 }, now)).toBeNull();
  });

  it('bloqueia fora, com posição velha, sem permissão (lado seguro) ou com GPS desligado', () => {
    expect(evaluate(cfg, { locationPermission: true, ssid: 'Cafe', lat: -23.6, lon: -46.7, locationAt: now }, now)).toBe('fora de um local confiável');
    expect(evaluate(cfg, { locationPermission: true, lat: casa.lat, lon: casa.lon, locationAt: now - MAX_LOCATION_AGE_MS - 1 }, now)).toBe('fora de um local confiável');
    expect(evaluate(cfg, { locationPermission: false }, now)).toMatch(/sem permissão/);
    expect(evaluate(cfg, null, now)).toMatch(/sem permissão/);
    expect(evaluate(cfg, { locationPermission: true, locationEnabled: false }, now)).toMatch(/desligada/);
  });

  it('desligada ou sem itens, nunca bloqueia', () => {
    expect(evaluate({ ...cfg, enabled: false }, null, now)).toBeNull();
    expect(evaluate({ enabled: true, trustedWifi: [], places: [] }, null, now)).toBeNull();
  });
});

describe('Serviço com o cofre', () => {
  beforeAll(async () => {
    await Vault.createVault({ masterPassword: 'Cofre#Seguro2026' });
  });

  it('salva só itens válidos e bloqueia o cofre fora do local', async () => {
    const saved = await LocationLockService.save({ enabled: true, trustedWifi: ['Casa 5G', 'x'.repeat(40)], places: [casa, { name: 'ruim', lat: 200, lon: 0, radiusM: 10 }] } as any);
    expect(saved.trustedWifi).toEqual(['Casa 5G']);
    expect(saved.places).toHaveLength(1);
    __setContextMock({ locationPermission: true, ssid: 'Casa 5G' });
    expect(await LocationLockService.check()).toBeNull();
    expect(Vault.isUnlocked).toBe(true);
    __setContextMock({ locationPermission: true, ssid: 'Aeroporto' });
    expect(await LocationLockService.check()).toBe('fora de um local confiável');
    expect(Vault.isUnlocked).toBe(false);
  });

  it('recusa o desbloqueio fora do local e libera dentro dele', async () => {
    LocationLockService.init();
    const p = (await Vault.getProfile())!;
    const dek = await Vault.verifyPassword(p.id, 'Cofre#Seguro2026');
    __setContextMock({ locationPermission: true, ssid: 'Aeroporto' });
    await expect(Vault.completeUnlock(p.id, dek, 'password')).rejects.toThrow(/Desbloqueio recusado/);
    expect(Vault.isUnlocked).toBe(false);
    __setContextMock({ locationPermission: true, ssid: 'Casa 5G' });
    await expect(Vault.completeUnlock(p.id, dek, 'password')).resolves.toBe('unlocked');
    expect(Vault.isUnlocked).toBe(true);
  });
});

describe('Local do login falho (G-03)', () => {
  it('sem permissão: só modelo e rede; com permissão: Wi-Fi e posição arredondada', async () => {
    __setContextMock({ locationPermission: false });
    expect(await deviceLabel()).not.toMatch(/perto de/);
    __setContextMock({ locationPermission: true, ssid: 'Casa 5G', lat: -23.55049, lon: -46.63331, locationAt: Date.now() });
    const label = await deviceLabel();
    expect(label).toContain('perto de -23.55, -46.63');
    expect(label).not.toContain('-23.5504');
    expect(roundCoord(-23.556)).toBe(-23.56);
    __setContextMock({ locationPermission: false });
  });
});
