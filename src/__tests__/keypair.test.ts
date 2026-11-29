import { KeyPairService, KV_SECRET } from '../services/KeyPairService';
import { toB64 } from '../crypto';

const mockKv = new Map<string, string>();
const mockDb: any = {
  isOpen: true,
  profileId: 'p1',
  getKv: jest.fn(async (k: string) => mockKv.get(k) ?? null),
  setKv: jest.fn(async (k: string, v: string) => {
    mockKv.set(k, v);
  }),
  removeKv: jest.fn(async (k: string) => {
    mockKv.delete(k);
  }),
};
jest.mock('../db/Database', () => ({ get vaultDb() { return mockDb; } }));

beforeEach(() => {
  mockKv.clear();
  mockDb.isOpen = true;
  mockDb.profileId = 'p1';
  KeyPairService.clear();
});

describe('KeyPairService', () => {
  it('cria na primeira vez e reaproveita depois, inclusive após limpar a memória', async () => {
    const a = await KeyPairService.ensure();
    const pub = toB64(a.publicKey);
    KeyPairService.clear();
    expect(await KeyPairService.publicKeyB64()).toBe(pub);
    expect(mockKv.get(KV_SECRET)).toBeTruthy();
  });

  it('cada perfil tem o seu par', async () => {
    const a = await KeyPairService.publicKeyB64();
    mockDb.profileId = 'p2';
    mockKv.clear();
    expect(await KeyPairService.publicKeyB64()).not.toBe(a);
  });

  it('recusa com o cofre fechado', async () => {
    mockDb.isOpen = false;
    await expect(KeyPairService.ensure()).rejects.toThrow('desbloqueado');
  });

  it('rotação troca o par e a impressão digital', async () => {
    const f1 = await KeyPairService.fingerprint();
    await KeyPairService.rotate();
    expect(await KeyPairService.fingerprint()).not.toBe(f1);
  });

  it('clear zera a chave privada em memória', async () => {
    const pair = await KeyPairService.ensure();
    KeyPairService.clear();
    expect(Array.from(pair.secretKey).every(b => b === 0)).toBe(true);
  });
});
