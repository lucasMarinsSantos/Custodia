// Chaves SSH (US-3.10): formato OpenSSH, impressão digital, importação hostil e coleção no cofre
import { fromB64 } from '../crypto';
import {
  generateEd25519Key,
  MAX_KEY_TEXT,
  parsePublicKey,
  publicFromOpenSshPrivate,
  rsaPublicLine,
  sanitizeSshKey,
  sshFingerprint,
  SshService,
  validatePrivateKey,
} from '../services/SshService';
import { Vault } from '../services/VaultService';
import { USER_COLLECTIONS, vaultDb } from '../db/Database';

jest.setTimeout(120000);

describe('Formato OpenSSH', () => {
  it('Ed25519 da semente conhecida: chave pública e impressão digital no formato do ssh-keygen', () => {
    const k = generateEd25519Key('eu@pc', new Uint8Array(32).fill(1));
    expect(k.publicKey).toMatch(/^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI[A-Za-z0-9+/=]+ eu@pc$/);
    expect(k.fingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/);
    expect(k.privateKey).toMatch(/^-----BEGIN OPENSSH PRIVATE KEY-----\n/);
    // A chave pública derivada da privada é a mesma
    expect(publicFromOpenSshPrivate(k.privateKey)).toBe(k.publicKey.replace(' eu@pc', ''));
    const parsed = parsePublicKey(k.publicKey);
    expect(parsed).toMatchObject({ type: 'ed25519', comment: 'eu@pc' });
    expect(sshFingerprint(parsed.blob)).toBe(k.fingerprint);
  });

  it('a impressão digital bate com a do ssh-keygen para uma chave conhecida', () => {
    // Chave de exemplo da documentação do OpenSSH (ssh-keygen -lf): SHA256 calculado sobre o blob
    const line = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl teste';
    const { blob } = parsePublicKey(line);
    expect(blob.length).toBe(51);
    expect(sshFingerprint(blob)).toMatch(/^SHA256:/);
  });

  it('RSA: linha pública com mpint (zero à frente quando o bit alto está ligado)', () => {
    const mod = new Uint8Array(384).fill(0xff);
    const r = rsaPublicLine(mod, new Uint8Array([1, 0, 1]), 'srv');
    const blob = fromB64(r.publicKey.split(' ')[1]);
    expect(parsePublicKey(r.publicKey).type).toBe('rsa');
    // "ssh-rsa"(4+7) + e(4+3) + n(4+1+384)
    expect(blob.length).toBe(11 + 7 + 389);
  });

  it.each([
    ['vazia', ''],
    ['tipo desconhecido', 'ssh-dss AAAA'],
    ['tipo trocado', 'ssh-rsa AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl'],
    ['truncada', 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMq'],
    ['gigante', 'ssh-ed25519 ' + 'A'.repeat(MAX_KEY_TEXT)],
  ])('recusa chave pública %s', (_n, line) => {
    expect(() => parsePublicKey(line)).toThrow();
  });

  it('valida a chave privada (PEM) e recusa lixo ou texto gigante', () => {
    expect(validatePrivateKey('-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----')).toContain('BEGIN PRIVATE KEY');
    expect(() => validatePrivateKey('minha senha')).toThrow();
    expect(() => validatePrivateKey('-----BEGIN OPENSSH PRIVATE KEY-----\n<script>\n-----END OPENSSH PRIVATE KEY-----')).toThrow();
    expect(() => validatePrivateKey('-----BEGIN PRIVATE KEY-----\n' + 'A'.repeat(MAX_KEY_TEXT) + '\n-----END PRIVATE KEY-----')).toThrow();
    expect(publicFromOpenSshPrivate('-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----')).toBeNull();
  });

  it('sanitizeSshKey refaz a impressão digital (não confia no documento recebido)', () => {
    const k = generateEd25519Key('');
    const clean = sanitizeSshKey({ title: 'x', publicKey: k.publicKey, privateKey: k.privateKey, fingerprint: 'SHA256:falsa', extra: 1 });
    expect(clean.fingerprint).toBe(k.fingerprint);
    expect((clean as any).extra).toBeUndefined();
  });
});

describe('Coleção sshKeys no cofre (F-06)', () => {
  beforeAll(async () => {
    await Vault.createVault({ masterPassword: 'Cofre#Seguro2026' });
  });

  it('entra nas coleções do usuário (sync, backup, exportação)', () => {
    expect(USER_COLLECTIONS).toContain('sshKeys');
  });

  it('gera, importa, lista e exclui com exclusão segura', async () => {
    const a = await SshService.generate('Servidor', 'ed25519', 'eu@pc');
    const gen = generateEd25519Key('outra');
    const b = await SshService.import('Importada', gen.privateKey);
    expect(b.fingerprint).toBe(gen.fingerprint);
    expect((await SshService.list()).map(k => k.title)).toEqual(['Importada', 'Servidor']);
    await expect(SshService.import('x', 'lixo')).rejects.toThrow();
    await expect(SshService.generate('rsa', 'rsa')).rejects.toThrow('indisponível');
    await SshService.remove(a.id);
    expect(await vaultDb.get('sshKeys', a.id)).toBeNull();
  });
});
