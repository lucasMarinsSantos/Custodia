// Cliente HTTP para APIs externas (alias, HIBP por e-mail, RSS). Toda resposta é entrada hostil:
//  • só HTTPS e só para hosts da lista de cada chamador;
//  • tempo máximo, tamanho máximo do corpo e JSON validado por quem chama;
//  • a chave de API nunca vai para log nem para mensagem de erro;
//  • redirecionamento é recusado (`redirect: 'error'`) e, onde o fetch o segue mesmo assim (OkHttp no Android),
//    o endereço final é conferido de novo: resposta de outro host é descartada;
//  • hosts por nome exato (sem subdomínios) e nunca IP, localhost ou rede interna.

export const DEFAULT_TIMEOUT_MS = 15000;
export const DEFAULT_MAX_CHARS = 1024 * 1024;

export class HttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'HttpError';
  }
}

export interface SafeRequest {
  url: string;
  allowedHosts: string[];
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  maxChars?: number;
}

type FetchFn = typeof fetch;
let fetchImpl: FetchFn = (...a) => fetch(...a);

/** Apenas para testes. */
export function __setFetch(f: FetchFn | null) {
  fetchImpl = f || ((...a) => fetch(...a));
}

const PRIVATE_HOST = /^(localhost|.*\.local|.*\.localhost|.*\.internal|\d{1,3}(\.\d{1,3}){3})$/i;

/** true se o endereço é HTTPS para um host público da lista (comparação exata do nome). */
export function urlAllowed(url: string, allowed: string[]): boolean {
  const m = /^https:\/\/([a-z0-9.-]+)(?::\d+)?(\/[^\s]*)?$/i.exec(url);
  if (!m) return false;
  const host = m[1].toLowerCase().replace(/\.$/, '');
  return !PRIVATE_HOST.test(host) && allowed.some(h => host === h.toLowerCase());
}

function checkUrl(url: string, allowed: string[]): void {
  if (!/^https:\/\//i.test(url)) throw new HttpError('Endereço inválido (só HTTPS).', 0);
  if (!urlAllowed(url, allowed)) throw new HttpError('Endereço fora da lista permitida.', 0);
}

/** Recusa redirecionamento para fora da lista e corpo declarado grande demais. */
function checkResponse(res: Response, req: SafeRequest): void {
  if (res.url && res.url !== req.url && !urlAllowed(res.url, req.allowedHosts)) throw new HttpError('O serviço redirecionou para um endereço fora da lista permitida.', 502);
  if (res.status >= 300 && res.status < 400) throw new HttpError('O serviço pediu um redirecionamento, que não é seguido.', res.status);
  const len = Number(res.headers?.get?.('content-length') || 0);
  if (len > (req.maxChars ?? DEFAULT_MAX_CHARS)) throw new HttpError('Resposta grande demais.', 502);
}

/** Faz a requisição e devolve o texto (limitado). Lança HttpError com status (0 = sem rede/tempo esgotado). */
export async function safeText(req: SafeRequest): Promise<{ status: number; text: string }> {
  checkUrl(req.url, req.allowedHosts);
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = setTimeout(() => ctrl?.abort(), req.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const headers: Record<string, string> = { Accept: 'application/json, application/xml, text/xml, text/plain', ...(req.headers || {}) };
  if (req.body !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  let text: string;
  try {
    res = await fetchImpl(req.url, {
      method: req.method || 'GET',
      headers,
      body: req.body === undefined ? undefined : JSON.stringify(req.body),
      signal: ctrl?.signal,
      redirect: 'error',
    });
    checkResponse(res, req);
    text = await res.text();
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError('Sem conexão com o serviço. Tente mais tarde.', 0);
  } finally {
    clearTimeout(timer);
  }
  if (text.length > (req.maxChars ?? DEFAULT_MAX_CHARS)) throw new HttpError('Resposta grande demais.', 502);
  return { status: res.status, text };
}

export async function safeJson(req: SafeRequest): Promise<{ status: number; json: any }> {
  const { status, text } = await safeText(req);
  if (!text) return { status, json: null };
  try {
    return { status, json: JSON.parse(text) };
  } catch {
    throw new HttpError('Resposta inválida do serviço.', status || 502);
  }
}
