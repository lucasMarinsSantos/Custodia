import { vaultDb } from '../db/Database';
import { AuditService, cleanDetail, hashEntry, MAX_DETAIL } from '../services/AuditService';
import { Vault } from '../services/VaultService';

const mockDek = { current: new Uint8Array(32).fill(7) };
jest.mock('../services/VaultService', () => {
  const { hkdf } = require('@noble/hashes/hkdf');
  const { sha256 } = require('@noble/hashes/sha2');
  return {
    Vault: {
      isUnlocked: true,
      deriveSubkey: (s: Uint8Array, i: string, len = 32) => hkdf(sha256, mockDek.current, s, new TextEncoder().encode(i), len),
    },
  };
});

const mockStore = new Map<string, any>();
jest.mock('../db/Database', () => ({
  vaultDb: {
    isOpen: true,
    all: jest.fn(async () => Array.from(mockStore.values()).map(v => JSON.parse(JSON.stringify(v)))),
    put: jest.fn(async (_c: string, d: any) => {
      mockStore.set(d.id, JSON.parse(JSON.stringify(d)));
    }),
  },
}));

beforeEach(() => {
  mockDek.current = new Uint8Array(32).fill(7);
  mockStore.clear();
  (Vault as any).isUnlocked = true;
  (vaultDb as any).isOpen = true;
});

describe('AuditService', () => {
  it('encadeia entradas e a cadeia confere', async () => {
    const a = await AuditService.record('vault.unlock', 'senha');
    const b = await AuditService.record('credential.copy', 'credencial 1');
    expect(a!.seq).toBe(1);
    expect(b!.prev).toBe(a!.hash);
    expect(await AuditService.verifyChain()).toEqual({ ok: true, count: 2 });
  });

  it('detecta conteúdo alterado, entrada removida e assinatura trocada', async () => {
    await AuditService.record('vault.unlock');
    await AuditService.record('export', 'csv');
    await AuditService.record('vault.lock');
    const second = mockStore.get('0000000002');
    mockStore.set('0000000002', { ...second, detail: 'outro' });
    expect(await AuditService.verifyChain()).toMatchObject({ ok: false, brokenAt: 2, reason: 'conteúdo alterado' });
    mockStore.set('0000000002', second);
    mockStore.delete('0000000002');
    expect(await AuditService.verifyChain()).toMatchObject({ ok: false, brokenAt: 3 });
    mockStore.set('0000000002', second);
    const first = mockStore.get('0000000001');
    mockStore.set('0000000001', { ...first, sig: '00'.repeat(64) });
    expect(await AuditService.verifyChain()).toMatchObject({ ok: false, brokenAt: 1, reason: 'assinatura inválida' });
  });

  it('troca da DEK: a entrada de passagem mantém a cadeia válida com a chave nova', async () => {
    await AuditService.record('vault.unlock');
    const oldDek = mockDek.current;
    const newDek = new Uint8Array(32).fill(9);
    await AuditService.recordKeyRotation(oldDek, newDek);
    mockDek.current = newDek;
    await AuditService.record('vault.unlock', 'depois da recuperação');
    expect(await AuditService.verifyChain()).toEqual({ ok: true, count: 3 });
    // Sem a passagem, a troca de chave seria acusada
    mockStore.delete('0000000003');
    mockStore.delete('0000000002');
    expect((await AuditService.verifyChain()).ok).toBe(false);
  });

  it('cadeia inteira refeita com outra chave não passa', async () => {
    await AuditService.record('vault.unlock');
    await AuditService.record('export', 'csv');
    mockDek.current = new Uint8Array(32).fill(1);
    expect(await AuditService.verifyChain()).toMatchObject({ ok: false, reason: 'assinatura inválida' });
  });

  it('entrada com hash refeito mas sem a chave não passa na assinatura', async () => {
    await AuditService.record('vault.unlock');
    const e = mockStore.get('0000000001');
    const forged = { ...e, detail: 'falso' };
    forged.hash = hashEntry(forged);
    mockStore.set(e.id, forged);
    expect(await AuditService.verifyChain()).toMatchObject({ ok: false, reason: 'assinatura inválida' });
  });

  it('não grava com o cofre bloqueado e nunca lança', async () => {
    (Vault as any).isUnlocked = false;
    expect(await AuditService.record('vault.lock')).toBeNull();
    (Vault as any).isUnlocked = true;
    (vaultDb.put as jest.Mock).mockRejectedValueOnce(new Error('falha'));
    expect(await AuditService.record('vault.lock')).toBeNull();
  });

  it('limpa o detalhe: corta, tira controles e esconde segredo longo', () => {
    expect(cleanDetail('a\nb')).toBe('a b');
    expect(cleanDetail('x'.repeat(500)).length).toBeLessThanOrEqual(MAX_DETAIL);
    expect(cleanDetail('chave ' + 'A'.repeat(50))).toBe('chave [oculto]');
    expect(cleanDetail(undefined)).toBe('');
  });

  it('lista do mais novo ao mais antigo, filtra e exporta CSV', async () => {
    await AuditService.record('vault.unlock');
    await AuditService.record('export', 'a "b"');
    expect((await AuditService.list()).map(e => e.seq)).toEqual([2, 1]);
    expect(await AuditService.list({ kind: 'export' })).toHaveLength(1);
    expect(await AuditService.list({ limit: 1 })).toHaveLength(1);
    const csv = await AuditService.exportCsv();
    expect(csv.split('\n')).toHaveLength(3);
    expect(csv).toContain('"a ""b"""');
  });
});

describe('gatilhos do banco (US-3.16)', () => {
  it('o banco recusa alterar ou apagar uma entrada de auditoria', () => {
    const Sqlite = require('better-sqlite3');
    const { SCHEMA } = jest.requireActual('../db/Database');
    const db = new Sqlite(':memory:');
    for (const stmt of SCHEMA) db.exec(stmt);
    const upsert = db.prepare('INSERT INTO docs (collection, id, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(collection, id) DO UPDATE SET data = excluded.data');
    upsert.run('audit', '1', '{}', 'x');
    expect(() => upsert.run('audit', '1', '{"falso":1}', 'x')).toThrow(/imutável/);
    expect(() => db.prepare("DELETE FROM docs WHERE collection = 'audit'").run()).toThrow(/imutável/);
    upsert.run('credentials', 'c1', '{}', 'x');
    expect(db.prepare("DELETE FROM docs WHERE collection = 'credentials'").run().changes).toBe(1);
    db.close();
  });
});
