// Autenticador TOTP por credencial (US-3.03 parte 1, RF 17)
//
// O segredo fica no campo personalizado oculto "TOTP" da credencial, o mesmo que os importadores da Sprint 2 já
// preenchem (Bitwarden, 1Password, LastPass...). Assim o segredo entra, sem código novo, na sincronização, no
// backup, na exportação cifrada e na exclusão segura, e fica fora do inventário (que não leva campos
// personalizados). O campo aceita a URI otpauth://totp completa ou só o segredo Base32.

import { Credential, CustomField } from '../types/models';
import { uuid } from '../crypto';
import { TotpService } from './TotpService';

export const TOTP_FIELD = 'TOTP';
export const MAX_TOTP_INPUT = 1024;

export interface TotpInfo {
  secret: string;
  issuer?: string;
  account?: string;
}

const isTotpField = (f: CustomField) => f.label.trim().toUpperCase() === TOTP_FIELD;

/** Interpreta o texto do campo ou do QR: URI otpauth ou segredo Base32. Lança Error com mensagem para a tela. */
export function parseTotpInput(raw: unknown): TotpInfo {
  const text = String(raw ?? '').trim();
  if (!text) throw new Error('Informe o código do QR ou a chave secreta.');
  if (text.length > MAX_TOTP_INPUT) throw new Error('Conteúdo do QR Code grande demais.');
  if (/^otpauth:/i.test(text)) {
    const p = TotpService.parseUri(text);
    return { secret: p.secret, issuer: p.issuer, account: p.account };
  }
  const secret = text.replace(/[\s-]/g, '').toUpperCase();
  if (!TotpService.isValidSecret(secret)) throw new Error('Chave secreta TOTP inválida (Base32, pelo menos 16 caracteres).');
  return { secret };
}

export const AuthenticatorService = {
  /** Dados TOTP da credencial, ou null se ela não tem (ou se o campo está inválido). */
  infoOf(c: Pick<Credential, 'customFields'>): TotpInfo | null {
    const f = (c.customFields || []).find(isTotpField);
    if (!f || !f.value) return null;
    try {
      return parseTotpInput(f.value);
    } catch {
      return null;
    }
  },

  has(c: Pick<Credential, 'customFields'>): boolean {
    return !!this.infoOf(c);
  },

  /** Código atual (6 dígitos) e segundos restantes. */
  code(c: Pick<Credential, 'customFields'>, at = Date.now()): { code: string; remaining: number } | null {
    const info = this.infoOf(c);
    if (!info) return null;
    return { code: TotpService.generate(info.secret, at), remaining: TotpService.remaining(at) };
  },

  /** Campos personalizados com o TOTP novo (substitui o anterior). Valida antes de gravar. */
  withTotp(fields: CustomField[], input: string): CustomField[] {
    const info = parseTotpInput(input);
    const value = /^otpauth:/i.test(input.trim()) ? input.trim() : info.secret;
    const rest = (fields || []).filter(f => !isTotpField(f));
    const prev = (fields || []).find(isTotpField);
    return [...rest, { id: prev?.id || uuid(), label: TOTP_FIELD, value, type: 'hidden' }];
  },

  withoutTotp(fields: CustomField[]): CustomField[] {
    return (fields || []).filter(f => !isTotpField(f));
  },

  /** Credenciais com TOTP, em ordem alfabética. */
  list(creds: Credential[]): Credential[] {
    return creds.filter(c => this.has(c)).sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'));
  },

  /** Formata "123 456". */
  format(code: string): string {
    return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
  },
};
