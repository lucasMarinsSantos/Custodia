import { DeepLinkService, MAX_LINK_LENGTH, parseLink, PENDING_TTL_MS } from '../services/DeepLinkService';
import { sanitizeItem } from '../services/ShareService';
import { bus } from '../services/events';

const ID = 'AbCdEfGhIjKlMnOp';
const KEY = 'A'.repeat(43);

describe('parseLink', () => {
  it('aceita o formato exato', () => {
    expect(parseLink(`custodia://receber/${ID}#${KEY}`)).toEqual({ kind: 'receber', id: ID, key: KEY });
  });

  it.each([
    [undefined],
    [null],
    [42],
    [''],
    ['https://receber/' + ID + '#' + KEY],
    [`custodia://abrir/${ID}#${KEY}`],
    [`custodia://receber/${ID}`],
    [`custodia://receber/${ID}#`],
    [`custodia://receber/curto#${KEY}`],
    [`custodia://receber/${ID}#curta`],
    [`custodia://receber/${ID}?x=1#${KEY}`],
    [`custodia://receber/${ID}/extra#${KEY}`],
    [`custodia://receber/${ID}#${KEY}\n`],
    [`custodia://receber/${ID} #${KEY}`],
    [`custodia://receber/${ID}#${KEY}%00`],
    [`custodia://receber/<script>#${KEY}`],
    [`custodia://receber/${ID}#${'A'.repeat(MAX_LINK_LENGTH)}`],
  ])('recusa %p', input => {
    expect(parseLink(input)).toBeNull();
  });
});

describe('DeepLinkService', () => {
  beforeEach(() => DeepLinkService.clear());

  it('guarda o pedido, avisa e entrega uma vez só', () => {
    const seen: any[] = [];
    const off = bus.on('deepLinkRequest', r => seen.push(r));
    expect(DeepLinkService.handle(`custodia://receber/${ID}#${KEY}`)).toBe(true);
    expect(seen).toHaveLength(1);
    expect(DeepLinkService.peek()).not.toBeNull();
    expect(DeepLinkService.take()?.id).toBe(ID);
    expect(DeepLinkService.take()).toBeNull();
    off();
  });

  it('link inválido não cria pedido nem avisa', () => {
    const seen: any[] = [];
    const off = bus.on('deepLinkRequest', r => seen.push(r));
    expect(DeepLinkService.handle('custodia://receber/x#y')).toBe(false);
    expect(DeepLinkService.peek()).toBeNull();
    expect(seen).toHaveLength(0);
    off();
  });

  it('pedido expira e some ao bloquear o cofre', () => {
    DeepLinkService.handle(`custodia://receber/${ID}#${KEY}`);
    bus.emit('locked');
    expect(DeepLinkService.peek()).toBeNull();
    const now = Date.now();
    const spy = jest.spyOn(Date, 'now');
    spy.mockReturnValue(now);
    DeepLinkService.handle(`custodia://receber/${ID}#${KEY}`);
    spy.mockReturnValue(now + PENDING_TTL_MS + 1000);
    expect(DeepLinkService.take()).toBeNull();
    spy.mockRestore();
  });

  it('item recebido: endereço só http(s)', () => {
    expect(sanitizeItem({ v: 1, kind: 'credential', title: 't', password: 'p', url: ['javascript', 'alert(1)'].join(':') }).url).toBe('');
    expect(sanitizeItem({ v: 1, kind: 'credential', title: 't', password: 'p', url: 'https://ok.com' }).url).toBe('https://ok.com');
  });
});
