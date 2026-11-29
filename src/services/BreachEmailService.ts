// Vazamento por e-mail e nome de usuário (G-05, RF 18) pela API do Have I Been Pwned (breachedaccount).
// A API exige chave paga (hibp-api-key), cadastrada pelo usuário em Contas de serviços. Sem chave, a tela explica e
// oferece abrir haveibeenpwned.com. Privacidade: diferente da senha (k-anonimato), o e-mail vai em claro para o
// HIBP; o app mostra isso e pede confirmação antes da primeira consulta. A chave nunca vai para log nem mensagem.

import { vaultDb } from '../db/Database';
import { Credential } from '../types/models';
import { AlertService } from './AlertService';
import { HttpError, safeJson } from './SafeHttp';
import { SecretSettings } from './SecretSettings';
import { audit } from './events';

export const HIBP_HOST = 'haveibeenpwned.com';
export const KV_CONSENT = 'hibp:emailConsent';
export const KV_RESULTS = 'hibp:emailResults';
export const MAX_ACCOUNTS = 100;
/** Intervalo entre consultas (o plano mais barato da API aceita 10 por minuto). */
export const REQUEST_GAP_MS = 6500;

export interface AccountBreach {
  name: string;
  title: string;
  date: string;
  domain: string;
  dataClasses: string[];
}

export interface AccountResult {
  account: string;
  breaches: AccountBreach[];
  checkedAt: string;
}

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;

/** Contas únicas do cofre (e-mails e nomes de usuário de 3 a 60 caracteres). */
export function accountsOf(creds: Credential[]): string[] {
  const set = new Set<string>();
  for (const c of creds) {
    const u = (c.username || '').trim().toLowerCase();
    if (u.length >= 3 && u.length <= 60 && (EMAIL_RE.test(u) || /^[a-z0-9._-]+$/.test(u))) set.add(u);
  }
  return [...set].slice(0, MAX_ACCOUNTS);
}

function sanitizeBreaches(json: unknown): AccountBreach[] {
  if (!Array.isArray(json)) throw new HttpError('Resposta inválida do Have I Been Pwned.', 502);
  return json.slice(0, 500).map((b: any) => ({
    name: String(b?.Name ?? '').slice(0, 80),
    title: String(b?.Title ?? b?.Name ?? '').slice(0, 120),
    date: String(b?.BreachDate ?? '').slice(0, 10),
    domain: String(b?.Domain ?? '').slice(0, 100),
    dataClasses: Array.isArray(b?.DataClasses) ? b.DataClasses.slice(0, 20).map((d: unknown) => String(d).slice(0, 60)) : [],
  }));
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export const BreachEmailService = {
  async hasConsent(): Promise<boolean> {
    return !!(await vaultDb.getKv(KV_CONSENT));
  },

  async giveConsent(): Promise<void> {
    await vaultDb.setKv(KV_CONSENT, new Date().toISOString());
  },

  async lastResults(): Promise<AccountResult[]> {
    try {
      const list = JSON.parse((await vaultDb.getKv(KV_RESULTS)) || '[]');
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  },

  /** Consulta uma conta. 404 = nenhum vazamento. */
  async checkAccount(account: string, apiKey: string): Promise<AccountBreach[]> {
    const url = `https://${HIBP_HOST}/api/v3/breachedaccount/${encodeURIComponent(account)}?truncateResponse=false`;
    const { status, json } = await safeJson({ url, allowedHosts: [HIBP_HOST], headers: { 'hibp-api-key': apiKey, 'user-agent': 'Custodia-app' }, maxChars: 2 * 1024 * 1024 });
    if (status === 404) return [];
    if (status === 401) throw new HttpError('A chave da API do Have I Been Pwned foi recusada. Confira em Contas de serviços.', 401);
    if (status === 429) throw new HttpError('O Have I Been Pwned limitou as consultas. Tente de novo em alguns minutos.', 429);
    if (status !== 200) throw new HttpError(`O Have I Been Pwned respondeu com erro (${status}).`, status);
    return sanitizeBreaches(json);
  },

  /** Verifica todas as contas do cofre, uma por vez, e cria alertas para as encontradas. */
  async checkAll(creds: Credential[], opts: { gapMs?: number; onProgress?: (done: number, total: number) => void } = {}): Promise<AccountResult[]> {
    const apiKey = await SecretSettings.get('hibp');
    if (!apiKey) throw new Error('Cadastre a chave da API do Have I Been Pwned em Ajustes → Contas de serviços.');
    if (!(await this.hasConsent())) throw new Error('Confirme antes que os e-mails serão enviados ao Have I Been Pwned.');
    const accounts = accountsOf(creds);
    const results: AccountResult[] = [];
    for (let i = 0; i < accounts.length; i++) {
      if (i > 0) await sleep(opts.gapMs ?? REQUEST_GAP_MS);
      const breaches = await this.checkAccount(accounts[i], apiKey);
      results.push({ account: accounts[i], breaches, checkedAt: new Date().toISOString() });
      opts.onProgress?.(i + 1, accounts.length);
      if (breaches.length) {
        await AlertService.raise({
          type: 'breach',
          severity: 'danger',
          title: `${accounts[i]} apareceu em ${breaches.length === 1 ? '1 vazamento' : String(breaches.length) + ' vazamentos'}`,
          message: `Troque as senhas das contas que usam esse e-mail ou usuário. Último: ${breaches[0].title} (${breaches[0].date}).`,
          ref: null,
        });
      }
    }
    await vaultDb.setKv(KV_RESULTS, JSON.stringify(results));
    audit('security', `vazamento por e-mail: ${accounts.length} contas consultadas`);
    return results;
  },
};
