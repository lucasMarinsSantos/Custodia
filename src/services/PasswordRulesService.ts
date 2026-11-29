// Regras de senha por domínio (G-07, RF 21), no formato `password-rules` (apple/password-manager-resources):
//   "minlength: 8; maxlength: 20; required: lower; required: upper; required: digit; allowed: [-@#];"
// Usos: (1) o gerador respeita a regra do site da credencial; (2) o app avisa quando a regra de um site do cofre
// muda ou quando a senha guardada não atende a regra atual.

import { randomInt } from '../crypto';
import { PASSWORD_RULES, PASSWORD_RULES_VERSION } from '../data/passwordRules';
import { registrableDomain } from '../utils';

export type CharClass = 'lower' | 'upper' | 'digit' | 'special';
const CLASS_CHARS: Record<CharClass, string> = {
  lower: 'abcdefghijklmnopqrstuvwxyz',
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  digit: '0123456789',
  special: '-~!@#$%^&*_+=`|(){}[:;"\'<>,.?] /\\',
};
const AMBIGUOUS = /[O0Il1|`'"]/;
export const MAX_RULE_TEXT = 1000;

export interface PasswordRule {
  minLength: number;
  maxLength: number;
  /** Cada grupo exige pelo menos um caractere de uma das classes/conjuntos do grupo. */
  required: string[];
  /** Todos os caracteres permitidos (união de allowed e required). */
  allowed: string;
  maxConsecutive: number | null;
}

function charsOf(token: string): string | null {
  const t = token.trim();
  if (t === 'ascii-printable' || t === 'unicode') return CLASS_CHARS.lower + CLASS_CHARS.upper + CLASS_CHARS.digit + CLASS_CHARS.special;
  if (t in CLASS_CHARS) return CLASS_CHARS[t as CharClass];
  const m = /^\[(.*)\]$/.exec(t);
  if (m) return m[1].replace(/[^\x20-\x7e]/g, '');
  return null;
}

/** Divide "a, b, [c,d]" por vírgula fora dos colchetes. */
function splitList(v: string): string[] {
  const out: string[] = [];
  let cur = '';
  let depth = 0;
  for (const ch of v) {
    if (ch === '[') depth++;
    if (ch === ']') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

/** Divide por ";" fora dos colchetes. */
function splitRules(text: string): string[] {
  const out: string[] = [];
  let cur = '';
  let depth = 0;
  for (const ch of text) {
    if (ch === '[') depth++;
    if (ch === ']') depth = Math.max(0, depth - 1);
    if (ch === ';' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

const uniq = (s: string) => Array.from(new Set(s.split(''))).join('');

const INVALID = 'Regra de senha inválida.';

interface RuleDraft {
  min: number;
  max: number;
  maxConsecutive: number | null;
  required: string[];
  allowed: string;
}

function applyNumber(d: RuleDraft, name: string, value: string) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 1000) throw new Error(INVALID);
  if (name === 'minlength') d.min = n;
  else if (name === 'maxlength') d.max = n;
  else d.maxConsecutive = n;
}

function applySets(d: RuleDraft, name: string, value: string) {
  const sets = splitList(value).map(charsOf);
  if (sets.some(c => !c)) throw new Error(INVALID);
  const joined = uniq(sets.join(''));
  if (name === 'required') d.required.push(joined);
  d.allowed += joined;
}

/** Interpreta a regra. Lança em texto inválido (entrada externa). */
export function parseRule(text: string): PasswordRule {
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_RULE_TEXT) throw new Error(INVALID);
  const d: RuleDraft = { min: 8, max: 64, maxConsecutive: null, required: [], allowed: '' };
  for (const part of splitRules(text)) {
    const sep = part.indexOf(':');
    if (sep < 0) throw new Error(INVALID);
    const name = part.slice(0, sep).trim().toLowerCase();
    const value = part.slice(sep + 1).trim();
    if (name === 'minlength' || name === 'maxlength' || name === 'max-consecutive') applyNumber(d, name, value);
    else if (name === 'required' || name === 'allowed') applySets(d, name, value);
    else throw new Error(INVALID);
  }
  if (d.min > d.max) throw new Error(INVALID);
  const all = CLASS_CHARS.lower + CLASS_CHARS.upper + CLASS_CHARS.digit + CLASS_CHARS.special;
  const allowed = uniq(d.allowed + d.required.join('')) || all;
  return { minLength: d.min, maxLength: d.max, required: d.required, allowed, maxConsecutive: d.maxConsecutive };
}

function longestRun(pw: string): number {
  let best = pw ? 1 : 0;
  let run = 1;
  for (let i = 1; i < pw.length; i++) {
    run = pw[i] === pw[i - 1] ? run + 1 : 1;
    best = Math.max(best, run);
  }
  return best;
}

/** O que a senha não cumpre na regra (lista vazia = atende). */
export function violations(password: string, rule: PasswordRule): string[] {
  const out: string[] = [];
  const pw = String(password ?? '');
  if (pw.length < rule.minLength) out.push(`mínimo de ${rule.minLength} caracteres`);
  if (pw.length > rule.maxLength) out.push(`máximo de ${rule.maxLength} caracteres`);
  for (const group of rule.required) if (![...pw].some(ch => group.includes(ch))) out.push('falta um tipo de caractere obrigatório');
  if ([...pw].some(ch => !rule.allowed.includes(ch))) out.push('tem caractere não aceito pelo site');
  if (rule.maxConsecutive && longestRun(pw) > rule.maxConsecutive) out.push(`no máximo ${rule.maxConsecutive} caracteres iguais seguidos`);
  return Array.from(new Set(out));
}

/** Gera uma senha que atende a regra (comprimento preferido 16, dentro dos limites). */
export function generateFor(rule: PasswordRule, preferred = 16): string {
  const length = Math.max(rule.minLength, Math.min(rule.maxLength, preferred));
  const pool = rule.allowed.split('').filter(c => !AMBIGUOUS.test(c)).join('') || rule.allowed;
  for (let attempt = 0; attempt < 50; attempt++) {
    const chars = rule.required.map(g => {
      const opts = g.split('').filter(c => !AMBIGUOUS.test(c));
      const src = opts.length ? opts : g.split('');
      return src[randomInt(src.length)];
    });
    while (chars.length < length) chars.push(pool[randomInt(pool.length)]);
    for (let i = chars.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    const pw = chars.slice(0, length).join('');
    if (!violations(pw, rule).length) return pw;
  }
  throw new Error('Não foi possível gerar uma senha que atenda a regra deste site.');
}

// ---------------------------------------------------------------------------
// Base de regras (embutida + atualização do servidor)
// ---------------------------------------------------------------------------
let rules: Record<string, string> = { ...PASSWORD_RULES };

/** Piso para regras vindas do servidor: abaixo disso a regra deixaria o gerador fraco e é ignorada. */
export const MIN_SERVER_RULE_LENGTH = 12;
export const MIN_SERVER_RULE_ALPHABET = 20;

/**
 * Maior versão aceita para uma base pública. As versões são datas (AAAAMMDD): uma versão "do futuro" travaria as
 * atualizações legítimas para sempre, então só vale até amanhã.
 */
export function maxAcceptedVersion(now = new Date()): number {
  const d = new Date(now.getTime() + 24 * 3600 * 1000);
  return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
}

/** Regra do servidor que respeita o piso de segurança. */
function strongEnough(text: string): boolean {
  const r = parseRule(text);
  return r.maxLength >= MIN_SERVER_RULE_LENGTH && r.allowed.length >= MIN_SERVER_RULE_ALPHABET;
}
let version = PASSWORD_RULES_VERSION;

export const PasswordRulesService = {
  get version() {
    return version;
  },

  /**
   * Atualiza a base: só versão maior e não "do futuro"; cada regra é validada e precisa respeitar o piso de
   * segurança (a fraca ou inválida é descartada). O resultado é a base embutida mais as regras do servidor:
   * o servidor acrescenta e atualiza, mas não apaga a base do app.
   */
  apply(newVersion: number, raw: Record<string, unknown>): number {
    if (!Number.isSafeInteger(newVersion) || newVersion <= version || newVersion > maxAcceptedVersion() || !raw || typeof raw !== 'object') return 0;
    const fromServer: Record<string, string> = {};
    for (const [domain, text] of Object.entries(raw).slice(0, 5000)) {
      if (!/^[a-z0-9.-]{3,100}$/.test(domain) || typeof text !== 'string') continue;
      try {
        if (strongEnough(text)) fromServer[domain] = text;
      } catch {
        // regra inválida: descartada
      }
    }
    rules = { ...PASSWORD_RULES, ...fromServer };
    version = newVersion;
    return Object.keys(fromServer).length;
  },

  textFor(url: string): string | null {
    const host = (url || '').toLowerCase().replace(/^https?:\/\//, '').split('/')[0].replace(/^www\./, '');
    return rules[host] || rules[registrableDomain(url)] || null;
  },

  ruleFor(url: string): PasswordRule | null {
    const t = this.textFor(url);
    try {
      return t ? parseRule(t) : null;
    } catch {
      return null;
    }
  },

  /** Apenas para testes. */
  _reset() {
    rules = { ...PASSWORD_RULES };
    version = PASSWORD_RULES_VERSION;
  },
};
