// Links custodia:// (F-05). O link é ENTRADA HOSTIL: qualquer app ou página pode abri-lo.
// Regras: só o formato `custodia://receber/<id>#<chave>` é aceito; nada é executado ao abrir. O resultado é só
// um pedido para mostrar a tela de recebimento, que mostra o conteúdo para o usuário confirmar e exige o cofre
// desbloqueado (o pedido espera o desbloqueio, nunca o contorna). A chave vai no fragmento (depois do #), que
// o servidor nunca recebe.

import { bus, Events } from './events';

export const LINK_SCHEME = 'custodia:';
export const MAX_LINK_LENGTH = 512;
const ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const KEY_RE = /^[A-Za-z0-9_-]{22,86}$/;

export interface ReceiveRequest {
  kind: 'receber';
  id: string;
  key: string;
}

/** Devolve o pedido ou null se o link não for exatamente o formato esperado. Nunca lança. */
export function parseLink(url: unknown): ReceiveRequest | null {
  if (typeof url !== 'string' || url.length === 0 || url.length > MAX_LINK_LENGTH) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000- \u007f]/.test(url)) return null;
  const m = /^custodia:\/\/receber\/([^/?#]+)#([^/?#]+)$/.exec(url);
  if (!m) return null;
  const [, id, key] = m;
  if (!ID_RE.test(id) || !KEY_RE.test(key)) return null;
  return { kind: 'receber', id, key };
}

export const DEEP_LINK_EVENT = 'deepLinkRequest';

/** Um pedido não usado em 10 minutos expira (link aberto e esquecido não fica esperando o próximo desbloqueio). */
export const PENDING_TTL_MS = 10 * 60 * 1000;

let pending: ReceiveRequest | null = null;
let pendingAt = 0;

function fresh(): ReceiveRequest | null {
  if (pending && Date.now() - pendingAt > PENDING_TTL_MS) pending = null;
  return pending;
}

export const DeepLinkService = {
  /** Recebe a URL de abertura ou de um novo link. Link inválido é ignorado em silêncio. */
  handle(url: unknown): boolean {
    const req = parseLink(url);
    if (!req) return false;
    pending = req;
    pendingAt = Date.now();
    bus.emit(DEEP_LINK_EVENT, req);
    return true;
  },

  /** Quem mostra a tela de recebimento (com o cofre aberto) pega o pedido uma única vez. */
  take(): ReceiveRequest | null {
    const r = fresh();
    pending = null;
    return r;
  },

  peek(): ReceiveRequest | null {
    return fresh();
  },

  clear() {
    pending = null;
  },
};

// Bloquear o cofre ou trocar de perfil descarta o pedido em aberto
bus.on(Events.LOCKED, () => DeepLinkService.clear());
