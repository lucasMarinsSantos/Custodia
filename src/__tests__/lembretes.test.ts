// Lembretes com o app fechado (M-03): reagendados no desbloqueio, sem dado do cofre
import { SecurityMonitor } from '../services/SecurityMonitor';
import { reminders } from '../native/notifications';
import { Vault } from '../services/VaultService';

jest.setTimeout(120000);

describe('Lembretes (M-03)', () => {
  beforeAll(async () => {
    await Vault.createVault({ masterPassword: 'Cofre#Seguro2026' });
  });

  it('agenda o de vazamentos só com a verificação automática ligada', async () => {
    await Vault.updateSettings({ breachAutoCheck: true });
    await SecurityMonitor.scheduleReminders();
    expect(reminders.get('breach')).toBeGreaterThan(Date.now());
    await Vault.updateSettings({ breachAutoCheck: false });
    await SecurityMonitor.scheduleReminders();
    expect(reminders.get('breach')).toBe(0);
    expect(reminders.has('backup')).toBe(true);
  });
});
