// Bases públicas atualizáveis (G-02 domínios, RF 14; G-07 regras de senha, RF 21)
// Baixadas do servidor do Custódia (o mesmo da sincronização), no máximo uma vez por semana no desbloqueio, ou
// pelo botão em Ajustes. A resposta é entrada hostil: tamanho limitado, versão crescente, cada item validado.
// A base embutida no app continua como reserva. Os dados são listas públicas iguais para todos.

import { vaultDb } from '../db/Database';
import { BUILTIN_DOMAINS, KNOWN_DOMAINS } from '../data/domains';
import { CredentialCategory, Credential } from '../types/models';
import { maxAcceptedVersion, PasswordRulesService, violations } from './PasswordRulesService';
import { AlertService } from './AlertService';
import { SyncService } from './SyncService';
import { sha256Hex } from '../crypto';
import { registrableDomain } from '../utils';

export const KV_DOMAINS = 'public:domains';
export const KV_RULES = 'public:rules';
export const KV_CHECKED = 'public:checkedAt';
export const KV_SEEN = 'public:rulesSeen';
export const UPDATE_EVERY_MS = 7 * 24 * 3600 * 1000;
export const MAX_DOMAINS = 50000;

const CATEGORIES: CredentialCategory[] = ['social', 'email', 'finance', 'work', 'shopping', 'entertainment', 'development', 'government', 'education', 'health', 'travel', 'other'];
const DOMAIN_RE = /^(?=.{3,100}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
let domainsVersion = 0;

/**
 * Valida e acrescenta a lista de domínios à base em memória (categorias e nomes). Os domínios embutidos não são
 * alterados, e a lista baixada não entra na defesa anti-phishing (`BUILTIN_DOMAINS`). Devolve quantos entraram.
 */
export function applyDomains(version: number, raw: unknown): number {
  if (!Number.isSafeInteger(version) || version <= domainsVersion || version > maxAcceptedVersion() || !raw || typeof raw !== 'object') return 0;
  let n = 0;
  for (const [d, v] of Object.entries(raw as Record<string, any>).slice(0, MAX_DOMAINS)) {
    if (BUILTIN_DOMAINS.has(d) || !DOMAIN_RE.test(d) || !v || typeof v !== 'object' || !CATEGORIES.includes(v.c) || typeof v.n !== 'string' || !v.n.trim()) continue;
    KNOWN_DOMAINS[d] = { category: v.c, name: v.n.trim().slice(0, 60), twoFactor: v.t === true };
    n++;
  }
  domainsVersion = version;
  return n;
}

async function readJson(key: string): Promise<any> {
  try {
    const raw = await vaultDb.getKv(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** Alerta de uma credencial (G-07): regra mudou desde a última vista ou a senha não atende. Atualiza `seen`. */
async function policyAlert(c: Credential, seen: Record<string, string>): Promise<boolean> {
  if (!c.url || c.inactive) return false;
  const text = PasswordRulesService.textFor(c.url);
  if (!text) return false;
  const domain = registrableDomain(c.url);
  const hash = sha256Hex(text).slice(0, 16);
  const changed = !!seen[domain] && seen[domain] !== hash;
  seen[domain] = hash;
  const rule = PasswordRulesService.ruleFor(c.url);
  const broken = rule ? violations(c.password, rule) : [];
  if (!changed && !broken.length) return false;
  const created = await AlertService.raise({
    type: 'password_policy',
    severity: broken.length ? 'warning' : 'info',
    title: changed ? `A política de senha de ${domain} mudou` : `A senha de ${c.title} não atende a política de ${domain}`,
    message: broken.length ? `Recomendação: troque a senha. Falta: ${broken.join(', ')}. O gerador já segue a regra nova.` : 'Confira se a sua senha continua aceita. O gerador já segue a regra nova.',
    ref: c.id,
  });
  return !!created;
}

export const PublicDataService = {
  get domainsVersion() {
    return domainsVersion;
  },

  /** No desbloqueio: aplica o que já foi baixado antes (sem rede). */
  async loadCached(): Promise<void> {
    const d = await readJson(KV_DOMAINS);
    if (d) applyDomains(d.version, d.domains);
    const r = await readJson(KV_RULES);
    if (r) PasswordRulesService.apply(r.version, r.rules);
  },

  /** Baixa do servidor (se a sincronização está conectada). Devolve o que mudou. */
  async update(force = false): Promise<{ domains: number; rules: number; changedPolicies: number }> {
    const last = Number((await vaultDb.getKv(KV_CHECKED)) || 0);
    if (!force && Date.now() - last < UPDATE_EVERY_MS) return { domains: 0, rules: 0, changedPolicies: 0 };
    const { client } = SyncService.api();
    const result = { domains: 0, rules: 0, changedPolicies: 0 };
    const d = await client.publicGet(`/api/public/domains?since=${domainsVersion}`);
    if (d && !d.upToDate && typeof d.version === 'number') {
      result.domains = applyDomains(d.version, d.domains);
      if (result.domains) await vaultDb.setKv(KV_DOMAINS, JSON.stringify({ version: d.version, domains: d.domains }));
    }
    const r = await client.publicGet(`/api/public/password-rules?since=${PasswordRulesService.version}`);
    if (r && !r.upToDate && typeof r.version === 'number') {
      result.rules = PasswordRulesService.apply(r.version, r.rules);
      if (result.rules) await vaultDb.setKv(KV_RULES, JSON.stringify({ version: r.version, rules: r.rules }));
    }
    await vaultDb.setKv(KV_CHECKED, String(Date.now()));
    result.changedPolicies = await this.checkPolicies();
    return result;
  },

  /**
   * Compara a regra atual de cada site do cofre com a última vista. Regra mudou → alerta "A política de senha de X
   * mudou"; senha guardada fora da regra → alerta com o que falta. Devolve quantos alertas novos.
   */
  async checkPolicies(creds?: Credential[]): Promise<number> {
    const list = creds || (await vaultDb.all<Credential>('credentials'));
    const seen: Record<string, string> = (await readJson(KV_SEEN)) || {};
    let alerts = 0;
    for (const c of list) if (await policyAlert(c, seen)) alerts++;
    await vaultDb.setKv(KV_SEEN, JSON.stringify(seen));
    return alerts;
  },

  /** Apenas para testes. */
  _reset() {
    domainsVersion = 0;
  },
};
