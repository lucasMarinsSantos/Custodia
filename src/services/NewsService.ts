// Dicas (US-3.13, RF 43) e avisos de segurança por RSS (RF 52)
// O feed é entrada hostil: só HTTPS, tamanho máximo, XML sem DTD/entidades externas (recusado), texto exibido sem
// HTML, link só HTTPS e aberto no navegador depois de confirmação. Os feeds são configuráveis e desligáveis.

import { randomInt } from '../crypto';
import { vaultDb } from '../db/Database';
import { SECURITY_TIPS } from '../data/tips';
import { safeText } from './SafeHttp';

export const KV_NEWS = 'news:config';
export const MAX_FEED_CHARS = 512 * 1024;
export const MAX_ITEMS_PER_FEED = 30;
export const MAX_FEEDS = 6;

export interface Feed {
  name: string;
  url: string;
}

export interface NewsConfig {
  enabled: boolean;
  feeds: Feed[];
}

export interface NewsItem {
  feed: string;
  title: string;
  link: string | null;
  date: string | null;
  summary: string;
}

export const DEFAULT_FEEDS: Feed[] = [
  { name: 'WeLiveSecurity (português)', url: 'https://www.welivesecurity.com/br/feed/' },
  { name: 'BleepingComputer (inglês)', url: 'https://www.bleepingcomputer.com/feed/' },
];

export const DefaultNewsConfig: NewsConfig = { enabled: true, feeds: DEFAULT_FEEDS };

export function randomTip(): string {
  return SECURITY_TIPS[randomInt(SECURITY_TIPS.length)];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Texto limpo: tira CDATA, tags HTML e decodifica só as entidades básicas e numéricas. */
export function plainText(s: string, max = 500): string {
  // Corta antes das expressões: o resultado nunca passa de `max`, e um trecho limitado mantém o custo linear
  return s
    .slice(0, Math.max(max * 8, 4096))
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (m, e: string) => {
      if (e[0] === '#') {
        const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return code > 31 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/<[^>]*>/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

const isTagEnd = (ch: string | undefined) => ch === '>' || ch === '/' || (!!ch && /\s/.test(ch));

/** Conteúdo da primeira tag `<n …>…</n>` (busca por indexOf: custo linear, sem expressão regular sobre o bloco). */
function tag(block: string, names: string[]): string | null {
  const low = block.toLowerCase();
  for (const name of names) {
    const found = findTag(low, name.toLowerCase());
    if (found) return block.slice(found[0], found[1]);
  }
  return null;
}

/** Início e fim do conteúdo da primeira tag `n` com abertura e fechamento (tag que se fecha sozinha é pulada). */
function findTag(low: string, n: string): [number, number] | null {
  let from = 0;
  for (;;) {
    const i = low.indexOf('<' + n, from);
    const gt = i < 0 ? -1 : low.indexOf('>', i);
    if (gt < 0) return null;
    if (isTagEnd(low[i + n.length + 1]) && low[gt - 1] !== '/') {
      const close = low.indexOf(`</${n}>`, gt);
      return close < 0 ? null : [gt + 1, close];
    }
    from = gt + 1;
  }
}

export const MAX_ITEM_CHARS = 64 * 1024;

/** Próxima abertura de `<item` ou `<entry` a partir de `pos`. */
function nextOpening(low: string, pos: number): [number, 'item' | 'entry'] | null {
  const a = low.indexOf('<item', pos);
  const b = low.indexOf('<entry', pos);
  if (a < 0 && b < 0) return null;
  return a >= 0 && (b < 0 || a < b) ? [a, 'item'] : [b, 'entry'];
}

/** Blocos `<item>`/`<entry>` do feed, em uma passada (um bloco sem fechamento encerra a leitura). */
function blocksOf(xml: string): string[] {
  const low = xml.toLowerCase();
  const out: string[] = [];
  let pos = 0;
  while (out.length < MAX_ITEMS_PER_FEED) {
    const next = nextOpening(low, pos);
    if (!next) break;
    const [i, name] = next;
    if (!isTagEnd(low[i + name.length + 1])) {
      pos = i + 1;
      continue;
    }
    const close = low.indexOf(`</${name}>`, i);
    if (close < 0) break;
    const end = close + name.length + 3;
    if (end - i <= MAX_ITEM_CHARS) out.push(xml.slice(i, end));
    pos = end;
  }
  return out;
}

/** Interpreta RSS 2.0 ou Atom. Recusa XML com DOCTYPE/ENTITY. */
export function parseFeed(xml: string, feedName: string): NewsItem[] {
  if (typeof xml !== 'string' || xml.length > MAX_FEED_CHARS) throw new Error('Feed grande demais.');
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('Feed recusado (DTD não permitido).');
  if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(xml)) throw new Error('O endereço não é um feed RSS/Atom.');
  return blocksOf(xml).map(b => {
    let link = tag(b, ['link']);
    if (!link) {
      const m = /<link[^>]*href="([^"]+)"/i.exec(b);
      link = m ? m[1] : null;
    }
    const cleanLink = link ? plainText(link, 2048) : '';
    const date = tag(b, ['pubDate', 'updated', 'published', 'dc:date']);
    const parsed = date ? Date.parse(plainText(date, 60)) : NaN;
    return {
      feed: feedName,
      title: plainText(tag(b, ['title']) || '', 200) || '(sem título)',
      link: /^https:\/\/[^\s"<>]+$/i.test(cleanLink) ? cleanLink : null,
      date: Number.isFinite(parsed) ? new Date(parsed).toISOString() : null,
      summary: plainText(tag(b, ['description', 'summary', 'content']) || '', 300),
    };
  });
}

function sanitizeConfig(raw: any): NewsConfig {
  if (!raw || typeof raw !== 'object') return { ...DefaultNewsConfig };
  const feeds = Array.isArray(raw.feeds) ? raw.feeds.filter((f: any) => f && typeof f.url === 'string' && /^https:\/\/[a-z0-9.-]+(\/[^\s]*)?$/i.test(f.url) && f.url.length <= 300) : DEFAULT_FEEDS;
  return { enabled: raw.enabled !== false, feeds: feeds.slice(0, MAX_FEEDS).map((f: any) => ({ name: String(f.name || f.url).slice(0, 60), url: f.url })) };
}

export const NewsService = {
  async config(): Promise<NewsConfig> {
    try {
      return sanitizeConfig(JSON.parse((await vaultDb.getKv(KV_NEWS)) || 'null'));
    } catch {
      return { ...DefaultNewsConfig };
    }
  },

  async save(cfg: NewsConfig): Promise<NewsConfig> {
    const clean = sanitizeConfig(cfg);
    await vaultDb.setKv(KV_NEWS, JSON.stringify(clean));
    return clean;
  },

  /** Valida o endereço de um feed novo (só HTTPS). */
  validateUrl(url: string): string {
    const u = String(url ?? '').trim();
    if (!/^https:\/\/[a-z0-9.-]+(\/[^\s]*)?$/i.test(u) || u.length > 300) throw new Error('Use um endereço HTTPS de feed RSS.');
    return u;
  },

  /** Baixa os feeds (os que falham são ignorados) e junta, do mais novo ao mais antigo. */
  async fetchAll(cfg?: NewsConfig): Promise<{ items: NewsItem[]; errors: string[] }> {
    const c = cfg || (await this.config());
    if (!c.enabled) return { items: [], errors: [] };
    const items: NewsItem[] = [];
    const errors: string[] = [];
    for (const f of c.feeds) {
      try {
        const host = /^https:\/\/([a-z0-9.-]+)/i.exec(f.url)![1].toLowerCase();
        const { status, text } = await safeText({ url: f.url, allowedHosts: [host], maxChars: MAX_FEED_CHARS });
        if (status < 200 || status >= 300) throw new Error(`erro ${status}`);
        items.push(...parseFeed(text, f.name));
      } catch (e: any) {
        errors.push(`${f.name}: ${e?.message || 'falhou'}`);
      }
    }
    items.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    return { items, errors };
  },
};
