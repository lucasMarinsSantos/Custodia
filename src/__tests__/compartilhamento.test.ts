/* eslint-disable no-bitwise -- formatos binários (SSH, U2F, códigos de conferência) usam deslocamentos de bits */
// Compartilhamento (US-3.01), Signal (US-3.02) e emergência (US-3.12) no app, com servidor simulado
import { toB64 } from '../crypto';
import { generateX25519 } from '../crypto/curves';
import {
  formatShareCode,
  fromB64Url,
  MSG_BLOCKED,
  MSG_GONE,
  open,
  parseShareCode,
  ProximityChannel,
  ProximitySession,
  sanitizeItem,
  seal,
  ShareService,
  signalMessage,
  toB64Url,
  verificationCode,
} from '../services/ShareService';
import { EmergencyService } from '../services/EmergencyService';
import { SyncService } from '../services/SyncService';
import { KeyPairService } from '../services/KeyPairService';
import { Vault } from '../services/VaultService';
import { newCredential, newFolder, Repo } from '../services/Repository';
import { DeepLinkService } from '../services/DeepLinkService';

jest.setTimeout(120000);
const MASTER = 'Cofre#Seguro2026';

/** Servidor simulado: guarda chaves e blocos, aplica as mesmas regras de dono/destinatário. */
function fakeServer() {
  const keys = new Map<string, string>();
  const shares = new Map<string, { recipient: string; ct: string; opens: number; max: number; revoked: boolean }>();
  const grants = new Map<string, any>();
  let me = 'a'.repeat(32);
  const err = (status: number, message: string) => Object.assign(new Error(message), { status });
  const client = {
    async request(method: string, path: string, body?: any): Promise<any> {
      if (method === 'PUT' && path === '/api/keys/me') {
        keys.set(me, body.publicKey);
        return undefined;
      }
      if (method === 'GET' && path.startsWith('/api/keys/')) {
        const k = keys.get(path.slice(10));
        if (!k) throw err(404, 'Chave não encontrada');
        return { publicKey: k };
      }
      if (method === 'POST' && path === '/api/shares') {
        const id = 'S'.repeat(23) + shares.size;
        shares.set(id, { recipient: body.recipientId, ct: body.ciphertext, opens: 0, max: body.maxOpens, revoked: false });
        return { id, expiresAt: new Date(Date.now() + 3600e3).toISOString() };
      }
      if (method === 'GET' && path.startsWith('/api/shares/')) {
        const s = shares.get(path.slice(12));
        if (!s || s.recipient !== me) throw err(404, 'x');
        if (s.revoked || s.opens >= s.max) throw err(410, MSG_GONE);
        s.opens++;
        return { ciphertext: s.ct };
      }
      if (method === 'DELETE' && path.startsWith('/api/shares/')) {
        shares.get(path.slice(12))!.revoked = true;
        return undefined;
      }
      if (method === 'PUT' && path === '/api/emergency/grants') {
        const id = 'G'.repeat(23) + body.granteeId[0];
        if (grants.get(id)?.status === 'available') return { id, frozen: true };
        grants.set(id, { id, grantorId: me, granteeId: body.granteeId, ct: body.ciphertext, status: grants.get(id)?.status || 'idle' });
        return { id };
      }
      if (method === 'GET' && path === '/api/emergency/grants') return { grants: [...grants.values()].filter(g => g.grantorId === me) };
      if (method === 'GET' && path === '/api/emergency/incoming') return { grants: [...grants.values()].filter(g => g.granteeId === me) };
      const m = /^\/api\/emergency\/grants\/(\w+)\/(request|deny|package)$/.exec(path);
      if (m) {
        const g = grants.get(m[1]);
        if (m[2] === 'request') g.status = 'waiting';
        if (m[2] === 'deny') g.status = 'denied';
        if (m[2] === 'package') {
          if (g.status !== 'available') throw err(423, 'Aguardando a carência de 24 horas');
          return { ciphertext: g.ct };
        }
        return g;
      }
      throw err(404, `rota ${method} ${path}`);
    },
  };
  return { client, keys, shares, grants, setMe: (id: string) => (me = id), getMe: () => me };
}

describe('Envelope do compartilhamento', () => {
  it('só abre com a chave privada certa E o segredo do link', () => {
    const bob = generateX25519();
    const eve = generateX25519();
    const secret = new Uint8Array(32).fill(9);
    const sealed = seal(bob.publicKey, { v: 1, kind: 'credential', title: 'Banco', password: 'x' }, secret);
    expect(sealed).not.toContain('Banco');
    expect(open(bob.secretKey, sealed, secret).title).toBe('Banco');
    expect(() => open(bob.secretKey, sealed, new Uint8Array(32))).toThrow('não é para este cofre');
    expect(() => open(eve.secretKey, sealed, secret)).toThrow('não é para este cofre');
    const tampered = toB64(Uint8Array.from(Buffer.from(sealed, 'base64')).map((b, i) => (i === 50 ? b ^ 1 : b)));
    expect(() => open(bob.secretKey, tampered, secret)).toThrow();
    expect(() => open(bob.secretKey, 'lixo')).toThrow();
  });

  it('base64url, código de compartilhamento e item recebido saneado', () => {
    const b = new Uint8Array([251, 255, 0, 1]);
    expect(Array.from(fromB64Url(toB64Url(b)))).toEqual([251, 255, 0, 1]);
    expect(parseShareCode('ABCD ef01 2345 6789 abcd ef01 2345 6789')).toBe('abcdef0123456789abcdef0123456789');
    expect(parseShareCode('xyz')).toBeNull();
    expect(formatShareCode('abcdef0123456789abcdef0123456789')).toBe('ABCD EF01 2345 6789 ABCD EF01 2345 6789');
    const item = sanitizeItem({ v: 1, kind: 'credential', title: 'x'.repeat(500), password: 'p', extra: 'ignorado', username: 7 });
    expect(item.title).toHaveLength(120);
    expect(item.username).toBe('');
    expect((item as any).extra).toBeUndefined();
    expect(() => sanitizeItem({ v: 2 })).toThrow();
  });

  it('o código de conferência é igual nos dois lados e muda com as chaves', () => {
    const a = generateX25519();
    const b = generateX25519();
    expect(verificationCode(a.publicKey, b.publicKey)).toBe(verificationCode(b.publicKey, a.publicKey));
    expect(verificationCode(a.publicKey, b.publicKey)).toMatch(/^\d{6}$/);
    expect(verificationCode(a.publicKey, generateX25519().publicKey)).not.toBe(verificationCode(a.publicKey, b.publicKey));
  });
});

describe('Link temporário, Signal e emergência pelo app', () => {
  const server = fakeServer();
  const A = 'a'.repeat(32);
  const B = 'b'.repeat(32);
  let credId = '';

  beforeAll(async () => {
    await Vault.createVault({ masterPassword: MASTER });
    jest.spyOn(SyncService, 'api').mockImplementation(() => ({ client: server.client as any, account: { accountId: server.getMe() } as any }));
    const c = newCredential({ title: 'Banco', username: 'eu', password: 'Senha#Forte2026' });
    await Repo.saveCredential(c);
    credId = c.id;
  });

  it('remetente cria o link e destinatário abre uma vez; o link segue o formato do deep link', async () => {
    // B publica a chave (com outro par: simula o outro aparelho)
    const bob = generateX25519();
    server.keys.set(B, toB64(bob.publicKey));
    const r = await ShareService.lookup(B);
    expect(r.fingerprint).toMatch(/^([0-9A-F]{4} ){3}[0-9A-F]{4}$/);
    await expect(ShareService.createLink(credId, r, 25)).rejects.toThrow('1 a 24');
    const link = await ShareService.createLink(credId, r, 1);
    expect(DeepLinkService.handle(link.url)).toBe(true);
    const req = DeepLinkService.take()!;
    const stored = server.shares.get(req.id)!;
    expect(stored.ct).not.toContain('Senha#Forte2026');
    const item = open(bob.secretKey, stored.ct, fromB64Url(req.key));
    expect(item).toMatchObject({ title: 'Banco', password: 'Senha#Forte2026' });
    expect(signalMessage(link, 'Banco')).toContain(link.url);
    expect(signalMessage(link, 'Banco')).not.toContain('Senha#Forte2026');
  });

  it('destinatário abre pelo app; segunda abertura diz expirado ou revogado', async () => {
    const pub = await KeyPairService.publicKeyB64();
    server.keys.set(A, pub);
    server.setMe(B);
    const link = await ShareService.createLink(credId, await ShareService.lookup(A), 2);
    server.setMe(A);
    DeepLinkService.handle(link.url);
    const req = DeepLinkService.take()!;
    const item = await ShareService.openLink(req.id, req.key);
    expect(item.password).toBe('Senha#Forte2026');
    await expect(ShareService.openLink(req.id, req.key)).rejects.toThrow(MSG_GONE);
    const saved = await ShareService.saveReceived(item);
    expect((await Repo.credential(saved.id))!.title).toBe('Banco');
  });

  it('regra de pasta que proíbe exportar também bloqueia compartilhar', async () => {
    const f = newFolder('Restrita');
    await Repo.saveFolder({ ...f, policy: { requireReauth: false, minStrength: null, maxAgeDays: null, blockAutofill: false, blockExport: true, clipboardSeconds: null } });
    const c = newCredential({ title: 'Trancada', password: 'x', folderId: f.id });
    await Repo.saveCredential(c);
    server.keys.set(B, toB64(generateX25519().publicKey));
    await expect(ShareService.createLink(c.id, await ShareService.lookup(B), 1)).rejects.toThrow(MSG_BLOCKED);
  });

  it('não aceita o próprio código nem destinatário sem chave publicada', async () => {
    await expect(ShareService.lookup(A)).rejects.toThrow('próprio código');
    await expect(ShareService.lookup('c'.repeat(32))).rejects.toThrow();
  });

  it('emergência: adiciona contato conferido, envia pacote cifrado e o contato só abre quando liberado', async () => {
    const contact = generateX25519();
    server.keys.set(B, toB64(contact.publicKey));
    const r = await ShareService.lookup(B);
    await expect(EmergencyService.addContact(B, 'Maria', 'AAAA AAAA AAAA AAAA')).rejects.toThrow('impressão digital');
    await EmergencyService.addContact(B, 'Maria', r.fingerprint);
    const g = [...server.grants.values()][0];
    expect(g.ct).not.toContain('Senha#Forte2026');
    const pkg = open(contact.secretKey, g.ct, undefined, 'emergency');
    expect(pkg.credentials.map((c: any) => c.title)).toContain('Banco');
    // A regra "Bloquear exportação" da pasta vale também para o pacote de emergência
    expect(pkg.credentials.map((c: any) => c.title)).not.toContain('Trancada');
    // Sem mudança no cofre, não reenvia
    expect(await EmergencyService.publish()).toBe(0);
    // Pedido em aberto vira alerta para o dono
    g.status = 'waiting';
    expect(await EmergencyService.checkRequests()).toHaveLength(1);
    await EmergencyService.deny(g.id);
    expect(g.status).toBe('denied');
    // Acesso já liberado: continua alertando o dono e o pacote fica congelado no servidor
    g.status = 'available';
    const alerts = await EmergencyService.checkRequests();
    expect(alerts.map(a => a.status)).toEqual(['available']);
    await Repo.saveCredential(newCredential({ title: 'Nova depois da liberação', password: 'Outra#Senha2026' }));
    const before = g.ct;
    expect(await EmergencyService.publish(true)).toBe(0);
    expect(g.ct).toBe(before);
  });
});

describe('Proximidade por Bluetooth (canal simulado)', () => {
  function pipe(): [ProximityChannel, ProximityChannel] {
    const l: ((t: string) => void)[][] = [[], []];
    const mk = (me: number): ProximityChannel => ({
      send: async t => {
        setTimeout(() => l[1 - me].forEach(f => f(t)), 1);
      },
      onMessage: f => {
        l[me].push(f);
        return () => (l[me] = l[me].filter(x => x !== f));
      },
      close: async () => {},
    });
    return [mk(0), mk(1)];
  }

  it('os dois lados veem o mesmo código e o item chega cifrado', async () => {
    const c = newCredential({ title: 'Wi-Fi', password: 'Wifi#Casa2026' });
    await Repo.saveCredential(c);
    const [x, y] = pipe();
    const sent: string[] = [];
    const spy: ProximityChannel = {
      ...x,
      send: async t => {
        sent.push(t);
        return x.send(t);
      },
    };
    const sender = new ProximitySession(spy);
    const receiver = new ProximitySession(y);
    const [c1, c2] = await Promise.all([sender.handshake(2000), receiver.handshake(2000)]);
    expect(c1).toBe(c2);
    const got = receiver.receive(2000);
    await sender.sendCredential(c.id);
    expect((await got).password).toBe('Wifi#Casa2026');
    expect(sent.join('')).not.toContain('Wifi#Casa2026');
    await sender.close();
    await receiver.close();
  });

  it('mensagem malformada encerra a sessão com erro', async () => {
    const [x, y] = pipe();
    const receiver = new ProximitySession(y);
    const p = receiver.handshake(2000);
    await x.send('{"t":"hello","pub":"curta"}');
    await expect(p).rejects.toThrow();
  });
});
