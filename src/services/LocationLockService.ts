// Bloqueio por localização (US-3.11, RF 42): o cofre bloqueia na hora ao sair de um Wi-Fi confiável ou de uma
// área (ponto + raio) definida pelo usuário. A regra vale com o app em uso (sem localização em segundo plano).
//  • Sem permissão de localização ou com o GPS desligado, a regra BLOQUEIA (falha para o lado seguro).
//  • O nome do Wi-Fi pode ser imitado: é uma camada extra, não a proteção principal (documentado na tela).

import { AppState } from 'react-native';
import { vaultDb } from '../db/Database';
import { ContextInfo, Net } from '../native/net';
import { Vault } from './VaultService';
import { Security } from '../native';
import { bus, Events } from './events';

export const KV_LOCATION_LOCK = 'locationLock';
const MIRROR_KEY = 'locationLock.cfg';
export const CHECK_EVERY_MS = 60 * 1000;
/** Posição mais velha que isso não serve para liberar (pode ser de antes de sair do lugar). */
export const MAX_LOCATION_AGE_MS = 15 * 60 * 1000;
export const MIN_RADIUS_M = 50;
export const MAX_RADIUS_M = 5000;
export const MAX_ITEMS = 20;

export interface TrustedPlace {
  name: string;
  lat: number;
  lon: number;
  radiusM: number;
}

export interface LocationLockConfig {
  enabled: boolean;
  trustedWifi: string[];
  places: TrustedPlace[];
}

export const EmptyConfig: LocationLockConfig = { enabled: false, trustedWifi: [], places: [] };

/** Distância em metros (haversine). */
export function distanceM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLon = toRad(bLon - aLon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Decide (função pura). `null` = pode ficar aberto; texto = motivo do bloqueio. */
export function evaluate(cfg: LocationLockConfig, ctx: ContextInfo | null, now = Date.now()): string | null {
  if (!cfg.enabled || (!cfg.trustedWifi.length && !cfg.places.length)) return null;
  if (!ctx || !ctx.locationPermission) return 'sem permissão de localização para conferir o local';
  if (ctx.ssid && cfg.trustedWifi.includes(ctx.ssid)) return null;
  const fresh = typeof ctx.locationAt === 'number' && now - ctx.locationAt <= MAX_LOCATION_AGE_MS;
  if (fresh && typeof ctx.lat === 'number' && typeof ctx.lon === 'number') {
    const accuracy = Math.min(ctx.accuracy ?? 0, 500);
    if (cfg.places.some(p => distanceM(ctx.lat!, ctx.lon!, p.lat, p.lon) <= p.radiusM + accuracy)) return null;
  }
  if (ctx.locationEnabled === false) return 'localização do aparelho desligada';
  return 'fora de um local confiável';
}

function sanitize(raw: any): LocationLockConfig {
  if (!raw || typeof raw !== 'object') return { ...EmptyConfig };
  const wifi = Array.isArray(raw.trustedWifi) ? raw.trustedWifi.filter((s: unknown) => typeof s === 'string' && s.length > 0 && s.length <= 32) : [];
  const places = Array.isArray(raw.places)
    ? raw.places.filter((p: any) => p && Number.isFinite(p.lat) && Math.abs(p.lat) <= 90 && Number.isFinite(p.lon) && Math.abs(p.lon) <= 180 && Number.isFinite(p.radiusM))
    : [];
  return {
    enabled: raw.enabled === true,
    trustedWifi: wifi.slice(0, MAX_ITEMS),
    places: places.slice(0, MAX_ITEMS).map((p: any) => ({ name: String(p.name || 'Local').slice(0, 40), lat: p.lat, lon: p.lon, radiusM: Math.min(MAX_RADIUS_M, Math.max(MIN_RADIUS_M, p.radiusM)) })),
  };
}

let timer: ReturnType<typeof setInterval> | null = null;
let initialized = false;

export const LocationLockService = {
  async config(): Promise<LocationLockConfig> {
    try {
      return sanitize(JSON.parse((await vaultDb.getKv(KV_LOCATION_LOCK)) || 'null'));
    } catch {
      return { ...EmptyConfig };
    }
  },

  async save(cfg: LocationLockConfig): Promise<LocationLockConfig> {
    const clean = sanitize(cfg);
    await vaultDb.setKv(KV_LOCATION_LOCK, JSON.stringify(clean));
    // Cópia no Keystore: o cofre ainda está fechado quando a regra precisa ser conferida no desbloqueio
    await Security.secureSet(MIRROR_KEY, JSON.stringify(clean)).catch(() => {});
    return clean;
  },

  /** Confere agora e bloqueia se preciso. Devolve o motivo (ou null). */
  async check(): Promise<string | null> {
    if (!Vault.isUnlocked) return null;
    const cfg = await this.config();
    if (!cfg.enabled) return null;
    const reason = evaluate(cfg, await Net.contextInfo().catch(() => null));
    if (reason && Vault.isUnlocked) await Vault.lock(`bloqueio por local: ${reason}`);
    return reason;
  },

  /** Antes de abrir o cofre: fora do local confiável o desbloqueio é recusado (falha para o lado seguro). */
  async checkBeforeUnlock(): Promise<string | null> {
    let cfg: LocationLockConfig;
    try {
      cfg = sanitize(JSON.parse((await Security.secureGet(MIRROR_KEY)) || 'null'));
    } catch {
      return null;
    }
    if (!cfg.enabled) return null;
    return evaluate(cfg, await Net.contextInfo().catch(() => null));
  },

  init() {
    if (initialized) return;
    initialized = true;
    Vault.setUnlockGate(() => this.checkBeforeUnlock());
    const run = () => this.check().catch(() => {});
    bus.on(Events.UNLOCKED, () => {
      if (timer) clearInterval(timer);
      timer = setInterval(run, CHECK_EVERY_MS);
      setTimeout(run, 1500);
    });
    bus.on(Events.LOCKED, () => {
      if (timer) clearInterval(timer);
      timer = null;
    });
    AppState.addEventListener?.('change', st => {
      if (st === 'active') run();
    });
  },
};
