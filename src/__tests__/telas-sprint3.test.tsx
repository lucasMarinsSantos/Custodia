// Telas da Sprint 3: render com o cofre real (banco simulado), interação básica e textos do BDD
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Text, TouchableOpacity } from 'react-native';
import { AppStateProvider } from '../context/AppState';
import { Vault } from '../services/VaultService';
import { Repo, newCredential, newFolder } from '../services/Repository';
import { AuthenticatorService } from '../services/AuthenticatorService';
import { SshService } from '../services/SshService';
import { ClipboardService } from '../services/ClipboardService';
import { SessionService } from '../services/SessionService';
import { SyncService } from '../services/SyncService';
import { __setFetch } from '../services/SafeHttp';
import { __setContextMock } from '../native/net';

jest.mock('react-native-vector-icons/Feather', () => 'Icon');
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.setTimeout(120000);

import AuthenticatorScreen from '../screens/authenticator/AuthenticatorScreen';
import AuditScreen from '../screens/security/AuditScreen';
import ReportsScreen from '../screens/security/ReportsScreen';
import NewsScreen from '../screens/security/NewsScreen';
import ShareScreen from '../screens/share/ShareScreen';
import ReceiveScreen from '../screens/share/ReceiveScreen';
import ProximityScreen from '../screens/share/ProximityScreen';
import EmergencyScreen from '../screens/share/EmergencyScreen';
import SshKeysScreen from '../screens/ssh/SshKeysScreen';
import ServiceAccountsScreen from '../screens/settings/ServiceAccountsScreen';
import LocationLockScreen from '../screens/settings/LocationLockScreen';
import AppearanceScreen from '../screens/settings/AppearanceScreen';
import SettingsScreen from '../screens/settings/SettingsScreen';
import FoldersScreen from '../screens/vault/FoldersScreen';
import CredentialDetailScreen from '../screens/vault/CredentialDetailScreen';
import CredentialEditScreen from '../screens/vault/CredentialEditScreen';
import TwoFactorScreen from '../screens/settings/TwoFactorScreen';
import BreachReportScreen from '../screens/security/BreachReportScreen';
import RestoreBackupScreen from '../screens/auth/RestoreBackupScreen';
import { PrivacyCover } from '../components/PrivacyCover';

const SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const flush = () => act(async () => new Promise(r => setTimeout(r, 150)));
const mounted: ReactTestRenderer.ReactTestRenderer[] = [];
let credId = '';

function nav() {
  return { navigate: jest.fn(), goBack: jest.fn(), replace: jest.fn(), popTo: jest.fn(), setParams: jest.fn(), dispatch: jest.fn(), canGoBack: () => true, addListener: jest.fn(() => () => {}) };
}

async function render(el: React.ReactElement) {
  let r!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    r = ReactTestRenderer.create(<AppStateProvider>{el}</AppStateProvider>);
  });
  mounted.push(r);
  await flush();
  return r;
}

const texts = (r: ReactTestRenderer.ReactTestRenderer) =>
  r.root
    .findAllByType(Text)
    .map(t => [].concat(t.props.children as any).join(''))
    .join(' | ');

async function press(r: ReactTestRenderer.ReactTestRenderer, label: RegExp) {
  const btn = r.root.findAll(n => n.type === TouchableOpacity && (label.test(String(n.props.accessibilityLabel || '')) || n.findAllByType(Text).some(t => label.test([].concat(t.props.children as any).join('')))))[0];
  if (!btn) throw new Error(`botão ${label} não achado`);
  await act(async () => btn.props.onPress?.());
  await flush();
}

beforeAll(async () => {
  await Vault.createVault({ masterPassword: 'Cofre#Seguro2026' });
  const f = newFolder('Trabalho');
  await Repo.saveFolder(f);
  const c = newCredential({ title: 'GitHub', username: 'eu', password: 'Senha#Forte2026!', url: 'https://github.com', customFields: AuthenticatorService.withTotp([], SECRET), folderId: f.id });
  await Repo.saveCredential(c);
  credId = c.id;
  await SshService.generate('Servidor', 'ed25519', 'eu@pc');
  __setFetch((async () => ({ status: 200, ok: true, headers: { get: () => null }, text: async () => '<rss><item><title>Aviso</title><link>https://x.com/a</link></item></rss>' })) as any);
  __setContextMock({ locationPermission: false });
});

afterEach(async () => {
  while (mounted.length) {
    const r = mounted.pop()!;
    await act(async () => r.unmount());
  }
});

afterAll(async () => {
  __setFetch(null);
  await ClipboardService.clearNow();
  SessionService.stop();
});

describe('Telas da Sprint 3', () => {
  it('Autenticador mostra o código de 6 dígitos e copia', async () => {
    const r = await render(<AuthenticatorScreen navigation={nav()} />);
    expect(texts(r)).toMatch(/GitHub/);
    expect(texts(r)).toMatch(/\d{3} \d{3}/);
    await press(r, /Copiar código de GitHub/);
    expect(ClipboardService.state?.label).toBe('Código');
  });

  it('Detalhe e edição mostram o TOTP, a rotação e o compartilhamento', async () => {
    const n = nav();
    const d = await render(<CredentialDetailScreen navigation={n} route={{ params: { id: credId } }} />);
    expect(texts(d)).toMatch(/Código de verificação \(TOTP\)/);
    expect(texts(d)).toMatch(/Iniciar troca assistida/);
    await press(d, /Compartilhar via Custódia/);
    expect(n.navigate).toHaveBeenCalledWith('Share', { id: credId });
    const e = await render(<CredentialEditScreen navigation={nav()} route={{ params: { id: credId } }} />);
    expect(texts(e)).toMatch(/Remover TOTP/);
    expect(texts(e)).toMatch(/Sugerir usuário/);
  });

  it('Auditoria, relatórios, notícias e aparência renderizam', async () => {
    const a = await render(<AuditScreen navigation={nav()} />);
    expect(texts(a)).toMatch(/Registro íntegro|Último login/);
    const rep = await render(<ReportsScreen navigation={nav()} />);
    expect(texts(rep)).toMatch(/Esta semana/);
    const news = await render(<NewsScreen navigation={nav()} />);
    expect(texts(news)).toMatch(/Dica de segurança/);
    const ap = await render(<AppearanceScreen navigation={nav()} />);
    expect(texts(ap)).toMatch(/Ícone do app/);
  });

  it('Compartilhar, receber e emergência avisam quando não há sincronização', async () => {
    const s = await render(<ShareScreen navigation={nav()} route={{ params: { id: credId } }} />);
    expect(texts(s)).toMatch(/Destinatário/);
    await press(s, /Buscar destinatário/).catch(() => {});
    const rec = await render(<ReceiveScreen navigation={nav()} />);
    expect(texts(rec)).toMatch(/Meu código de compartilhamento/);
    const em = await render(<EmergencyScreen navigation={nav()} />);
    expect(texts(em)).toMatch(/Meus contatos de confiança/);
    expect(() => SyncService.api()).toThrow();
    const px = await render(<ProximityScreen navigation={nav()} route={{ params: { mode: 'receive' } }} />);
    await press(px, /Esperar o outro aparelho/);
    expect(texts(px)).toMatch(/não tem Bluetooth/);
  });

  it('SSH, contas de serviços, bloqueio por local, pastas, 2FA, vazamentos e ajustes', async () => {
    const ssh = await render(<SshKeysScreen navigation={nav()} />);
    expect(texts(ssh)).toMatch(/Servidor/);
    const acc = await render(<ServiceAccountsScreen navigation={nav()} />);
    expect(texts(acc)).toMatch(/SimpleLogin/);
    const loc = await render(<LocationLockScreen navigation={nav()} />);
    expect(texts(loc)).toMatch(/Precisa da localização/);
    const f = await render(<FoldersScreen navigation={nav()} />);
    expect(texts(f)).toMatch(/Trabalho/);
    const tf = await render(<TwoFactorScreen navigation={nav()} />);
    expect(texts(tf)).toMatch(/Ativar verificação em duas etapas/);
    const br = await render(<BreachReportScreen navigation={nav()} />);
    expect(texts(br)).toMatch(/E-mails e usuários vazados/);
    const st = await render(<SettingsScreen navigation={nav()} />);
    expect(texts(st)).toMatch(/Bloquear capturas de tela/);
    expect(texts(st)).toMatch(/Rosto: reabrir sessão recente/);
  });

  it('Restaurar backup e capa de privacidade', async () => {
    const rb = await render(<RestoreBackupScreen navigation={nav()} />);
    expect(texts(rb)).toMatch(/Escolher arquivo de backup/);
    const pc = await render(<PrivacyCover />);
    expect(pc.toJSON()).toBeNull();
  });
});
