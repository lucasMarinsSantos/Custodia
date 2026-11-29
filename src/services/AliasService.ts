// Alias de e-mail (US-3.06, RF 35) pelo SimpleLogin ou AnonAddy (addy.io), com a chave de API do usuário, e alias
// de nome de usuário (RF 61): adjetivo + substantivo + número, sem acentos, gerado no aparelho.

import { randomInt } from '../crypto';
import { WORDLIST } from '../data/wordlist';
import { HttpError, safeJson } from './SafeHttp';
import { SecretSettings } from './SecretSettings';
import { audit } from './events';

export type AliasProvider = 'simplelogin' | 'anonaddy';

export const PROVIDERS: Record<AliasProvider, { name: string; host: string; url: string }> = {
  simplelogin: { name: 'SimpleLogin', host: 'app.simplelogin.io', url: 'https://app.simplelogin.io/api/alias/random/new' },
  anonaddy: { name: 'addy.io (AnonAddy)', host: 'app.addy.io', url: 'https://app.addy.io/api/v1/aliases' },
};

const EMAIL_RE = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;

const ADJECTIVES = 'agil alegre amavel astuto atento azul bravo brilhante calmo certo claro corajoso curioso doce esperto feliz firme forte gentil grande habil leal leve livre lindo manso nobre novo pacato pleno prudente rapido raro sabio sereno sincero solar suave sutil tenaz tranquilo valente veloz verde vivo'.split(' ');
const ascii = (w: string) => w.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/gi, '');
const NOUNS = WORDLIST.map(ascii).filter(w => w.length >= 3 && w.length <= 9);

/** Nome de usuário aleatório: adjetivo + Substantivo + 2 dígitos (ex.: "calmoTucano42"). */
export function randomUsername(): string {
  const adj = ADJECTIVES[randomInt(ADJECTIVES.length)];
  const noun = NOUNS[randomInt(NOUNS.length)];
  return `${adj}${noun[0].toUpperCase()}${noun.slice(1)}${String(randomInt(100)).padStart(2, '0')}`;
}

function messageFor(provider: AliasProvider, status: number): string {
  const name = PROVIDERS[provider].name;
  if (status === 401 || status === 403) return `A chave de API do ${name} foi recusada. Confira em Ajustes.`;
  if (status === 429) return `O ${name} limitou os pedidos. Tente mais tarde.`;
  if (status === 402 || status === 422) return `O ${name} não deixou criar mais aliases nesta conta.`;
  return `O ${name} respondeu com erro (${status}).`;
}

export const AliasService = {
  /** Cria um alias de e-mail aleatório. `note` vai como descrição no serviço (ex.: o site da credencial). */
  async createEmailAlias(provider: AliasProvider, note = ''): Promise<string> {
    const apiKey = await SecretSettings.get(provider);
    if (!apiKey) throw new Error(`Cadastre a chave de API do ${PROVIDERS[provider].name} em Ajustes → Alias de e-mail.`);
    const p = PROVIDERS[provider];
    const description = String(note).replace(/[^\w .:/-]/g, '').slice(0, 100);
    const req: { url: string; method: 'POST'; headers: Record<string, string>; body: unknown } =
      provider === 'simplelogin'
        ? { url: p.url, method: 'POST' as const, headers: { Authentication: apiKey }, body: { note: description } }
        : { url: p.url, method: 'POST' as const, headers: { Authorization: `Bearer ${apiKey}`, 'X-Requested-With': 'XMLHttpRequest' }, body: { domain: 'anonaddy.me', description, format: 'random_characters' } };
    let r: { status: number; json: any };
    try {
      r = await safeJson({ ...req, allowedHosts: [p.host], maxChars: 64 * 1024 });
    } catch (e) {
      throw new Error(e instanceof HttpError ? e.message : 'Não foi possível criar o alias.');
    }
    if (r.status < 200 || r.status >= 300) throw new Error(messageFor(provider, r.status));
    const email = provider === 'simplelogin' ? r.json?.alias ?? r.json?.email : r.json?.data?.email;
    if (typeof email !== 'string' || !EMAIL_RE.test(email)) throw new Error(`Resposta inesperada do ${p.name}.`);
    audit('settings', `alias de e-mail criado (${p.name})`);
    return email;
  },
};
