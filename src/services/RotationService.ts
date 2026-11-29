// Rotação de senhas assistida (US-3.05, RF 32)
//
// Google, Microsoft e afins não têm API para trocar a senha de uma conta pessoal. Então a rotação é assistida:
//  1. o app gera a senha nova (seguindo a regra do site, G-07, e a força mínima da pasta);
//  2. guarda a senha nova como PENDENTE (no banco cifrado: se o fluxo for interrompido, ela não se perde);
//  3. abre a página oficial de troca no navegador e copia a senha nova (limpeza automática);
//  4. a credencial só é atualizada depois da confirmação: pelo aviso de troca de senha do preenchimento
//     automático (Sprint 2) para o mesmo site, ou pelo botão "Concluí a troca". A senha antiga vai para o
//     histórico das 10 últimas.
// Desvio registrado: não é "em segundo plano"; o usuário conclui a troca na página do serviço.

import { vaultDb } from '../db/Database';
import { Credential } from '../types/models';
import { Repo } from './Repository';
import { PasswordRulesService, generateFor } from './PasswordRulesService';
import { DictionaryService } from './DictionaryService';
import { FolderRulesService } from './FolderRulesService';
import { registrableDomain } from '../utils';
import { audit } from './events';

export interface RotationTarget {
  name: string;
  changeUrl: string;
}

/** Páginas oficiais de troca de senha (só HTTPS, domínio do próprio serviço). */
const GOOGLE: RotationTarget = { name: 'Google', changeUrl: 'https://myaccount.google.com/signinoptions/password' };
const MICROSOFT: RotationTarget = { name: 'Microsoft', changeUrl: 'https://account.live.com/password/Change' };
const X: RotationTarget = { name: 'X', changeUrl: 'https://x.com/settings/password' };

export const ROTATION_CATALOG: Record<string, RotationTarget> = {
  'google.com': GOOGLE,
  'gmail.com': GOOGLE,
  'youtube.com': GOOGLE,
  'microsoft.com': MICROSOFT,
  'live.com': MICROSOFT,
  'outlook.com': MICROSOFT,
  'office.com': MICROSOFT,
  'github.com': { name: 'GitHub', changeUrl: 'https://github.com/settings/security' },
  'facebook.com': { name: 'Facebook', changeUrl: 'https://accountscenter.facebook.com/password_and_security' },
  'instagram.com': { name: 'Instagram', changeUrl: 'https://accountscenter.instagram.com/password_and_security' },
  'apple.com': { name: 'Apple', changeUrl: 'https://account.apple.com/account/manage' },
  'amazon.com.br': { name: 'Amazon', changeUrl: 'https://www.amazon.com.br/ap/cnep' },
  'netflix.com': { name: 'Netflix', changeUrl: 'https://www.netflix.com/password' },
  'x.com': X,
  'twitter.com': X,
  'linkedin.com': { name: 'LinkedIn', changeUrl: 'https://www.linkedin.com/mypreferences/d/change-password' },
};

export interface PendingRotation {
  credentialId: string;
  newPassword: string;
  startedAt: string;
  domain: string;
}

const kvKey = (id: string) => `rotation:${id}`;
export const PENDING_TTL_MS = 30 * 24 * 3600 * 1000;

export const RotationService = {
  targetFor(url: string): RotationTarget | null {
    return ROTATION_CATALOG[registrableDomain(url)] || null;
  },

  /** Gera a senha nova respeitando a regra do site e a força mínima da pasta. */
  async newPasswordFor(c: Credential): Promise<string> {
    const folders = await Repo.folders();
    const rule = c.url ? PasswordRulesService.ruleFor(c.url) : null;
    for (let i = 0; i < 20; i++) {
      const pw = rule ? generateFor(rule, 20) : DictionaryService.generate();
      if (pw !== c.password && !FolderRulesService.passwordError(folders, c.folderId, pw)) return pw;
    }
    throw new Error('Não foi possível gerar uma senha que atenda as regras do site e da pasta.');
  },

  async pending(id: string): Promise<PendingRotation | null> {
    try {
      const raw = await vaultDb.getKv(kvKey(id));
      const p = raw ? (JSON.parse(raw) as PendingRotation) : null;
      if (p && Date.now() - Date.parse(p.startedAt) > PENDING_TTL_MS) {
        await vaultDb.removeKv(kvKey(id));
        return null;
      }
      return p;
    } catch {
      return null;
    }
  },

  /** Passo 1: gera e guarda a senha nova como pendente. Reaproveita a pendente se já existe. */
  async start(id: string): Promise<{ pending: PendingRotation; target: RotationTarget | null }> {
    const c = await Repo.credential(id);
    if (!c) throw new Error('Credencial não encontrada.');
    const existing = await this.pending(id);
    const target = this.targetFor(c.url);
    if (existing) return { pending: existing, target };
    const pending: PendingRotation = { credentialId: id, newPassword: await this.newPasswordFor(c), startedAt: new Date().toISOString(), domain: registrableDomain(c.url) };
    await vaultDb.setKv(kvKey(id), JSON.stringify(pending));
    audit('security', `rotação iniciada ${id}`);
    return { pending, target };
  },

  /** Passo final: grava a senha nova na credencial (a antiga vai para o histórico) e apaga a pendência. */
  async confirm(id: string): Promise<Credential> {
    const p = await this.pending(id);
    if (!p) throw new Error('Não há troca de senha pendente para esta credencial.');
    const c = await Repo.credential(id);
    if (!c) throw new Error('Credencial não encontrada.');
    const saved = await Repo.saveCredential({ ...c, password: p.newPassword });
    await vaultDb.removeKv(kvKey(id));
    audit('security', `rotação concluída ${id}`);
    return saved;
  },

  async cancel(id: string): Promise<void> {
    await vaultDb.removeKv(kvKey(id));
    audit('security', `rotação cancelada ${id}`);
  },

  /**
   * Aviso de troca de senha do preenchimento automático: confirma a pendente do mesmo site. Só vale para o aviso
   * de troca ("update") ligado à mesma credencial; um login comum no site não confirma nada.
   */
  async confirmByDomain(url: string, credentialId?: string | null): Promise<string | null> {
    const domain = registrableDomain(url);
    if (!domain || !credentialId) return null;
    for (const key of await vaultDb.kvKeys('rotation:')) {
      const id = key.slice('rotation:'.length);
      const p = await this.pending(id);
      if (p && p.domain === domain && id === credentialId) {
        await this.confirm(id);
        return id;
      }
    }
    return null;
  },
};
