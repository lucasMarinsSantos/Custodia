// Proteção de tela (G-04, RF 23): aplica o ajuste "Bloquear capturas e ocultar nos recentes" do perfil aberto e
// mantém uma capa neutra quando o app sai de cena com o cofre aberto (a miniatura dos recentes não mostra o cofre).

import { AppState, AppStateStatus } from 'react-native';
import { System } from '../native';
import { Vault } from './VaultService';
import { bus, Events } from './events';

export const COVER_EVENT = 'privacyCover';
let initialized = false;
let covered = false;

function setCover(v: boolean) {
  if (covered === v) return;
  covered = v;
  bus.emit(COVER_EVENT, v);
}

export const ScreenProtection = {
  get covered() {
    return covered;
  },

  apply(): Promise<boolean> {
    return System.setSecureScreen(!!Vault.settings.secureScreen).catch(() => false);
  },

  /** Capa neutra: aparece ao sair de cena com o cofre aberto, some ao voltar. */
  onAppState(state: AppStateStatus) {
    if (state === 'active') setCover(false);
    else if (Vault.isUnlocked) setCover(true);
  },

  init() {
    if (initialized) return;
    initialized = true;
    bus.on(Events.UNLOCKED, () => this.apply());
    bus.on(Events.SETTINGS_CHANGED, () => this.apply());
    bus.on(Events.LOCKED, () => setCover(false));
    AppState.addEventListener?.('change', s => this.onAppState(s));
  },
};
