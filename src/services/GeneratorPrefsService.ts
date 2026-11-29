// Preferências do gerador sincronizadas (G-01, RF 5)
// Ficam num documento da coleção `prefs` (id "generator"), que entra na sincronização cifrada como qualquer outro:
// o servidor nunca vê as preferências em claro. O gerador do servidor (crypto.randomInt do Node.js) é opcional e
// fica desligado por padrão, porque a senha gerada lá trafega pela rede (HTTPS) até o aparelho.

import { vaultDb } from '../db/Database';
import { randomInt } from '../crypto';
import { DefaultPasswordOptions, PasswordOptions, PasswordService } from './PasswordService';
import { SyncService } from './SyncService';

export const PREFS_ID = 'generator';
const LEGACY_KV = 'generatorPrefs';

export interface GeneratorPrefs extends PasswordOptions {
  id: typeof PREFS_ID;
  /** Gerar no servidor (opcional, desligado por padrão). */
  serverGenerator: boolean;
  updatedAt: string;
}

/** Valida o documento (pode vir de outro aparelho pela sincronização). */
export function sanitizePrefs(raw: any): GeneratorPrefs {
  const d = DefaultPasswordOptions;
  const b = (v: unknown, def: boolean) => (typeof v === 'boolean' ? v : def);
  const length = Number.isInteger(raw?.length) ? Math.min(64, Math.max(8, raw.length)) : d.length;
  const p: GeneratorPrefs = {
    id: PREFS_ID,
    length,
    uppercase: b(raw?.uppercase, d.uppercase),
    lowercase: b(raw?.lowercase, d.lowercase),
    numbers: b(raw?.numbers, d.numbers),
    symbols: b(raw?.symbols, d.symbols),
    avoidAmbiguous: b(raw?.avoidAmbiguous, d.avoidAmbiguous),
    pronounceable: b(raw?.pronounceable, d.pronounceable),
    serverGenerator: raw?.serverGenerator === true,
    updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt.slice(0, 40) : new Date(0).toISOString(),
  };
  if (!p.uppercase && !p.lowercase && !p.numbers && !p.symbols) p.lowercase = true;
  return p;
}

const CLASS_TESTS: [keyof PasswordOptions, RegExp][] = [
  ['uppercase', /[A-Z]/],
  ['lowercase', /[a-z]/],
  ['numbers', /\d/],
  ['symbols', /[^A-Za-z0-9]/],
];

/** Mistura a senha do servidor com uma gerada no aparelho (posições sorteadas localmente). */
export function mixWithLocal(server: string, o: PasswordOptions): string {
  for (let attempt = 0; attempt < 20; attempt++) {
    const local = PasswordService.generate({ ...o, pronounceable: false });
    const out = server.split('');
    const idx = out.map((_, i) => i);
    for (let i = idx.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [idx[i], idx[j]] = [idx[j], idx[i]];
    }
    for (const i of idx.slice(0, Math.ceil(out.length / 2))) out[i] = local[i];
    const pw = out.join('');
    if (CLASS_TESTS.every(([k, re]) => !o[k] || re.test(pw))) return pw;
  }
  return PasswordService.generate({ ...o, pronounceable: false });
}

export const GeneratorPrefsService = {
  async load(): Promise<GeneratorPrefs> {
    if (!vaultDb.isOpen) return sanitizePrefs({});
    const doc = await vaultDb.get<GeneratorPrefs>('prefs', PREFS_ID);
    if (doc) return sanitizePrefs(doc);
    // Migra as preferências da Sprint 2 (kv local) para o documento sincronizado
    try {
      const legacy = await vaultDb.getKv(LEGACY_KV);
      if (legacy) return this.save(JSON.parse(legacy));
    } catch {
      // padrão
    }
    return sanitizePrefs({});
  },

  async save(patch: Partial<GeneratorPrefs>): Promise<GeneratorPrefs> {
    const current = (await vaultDb.get<GeneratorPrefs>('prefs', PREFS_ID)) || {};
    const next = sanitizePrefs({ ...current, ...patch, updatedAt: new Date().toISOString() });
    await vaultDb.put('prefs', next);
    return next;
  },

  /**
   * Senha gerada no servidor com o crypto do Node.js (só se a opção estiver ligada e a sync conectada), misturada
   * com aleatoriedade do aparelho: metade das posições, escolhidas aqui, recebe caracteres gerados localmente.
   * Assim um servidor comprometido não fica sabendo da senha final nem consegue torná-la previsível.
   */
  async generateOnServer(o: PasswordOptions): Promise<string> {
    const { client } = SyncService.api();
    const j = await client.request('POST', '/api/generator/password', {
      length: o.length,
      lower: o.lowercase,
      upper: o.uppercase,
      digits: o.numbers,
      symbols: o.symbols,
      avoidAmbiguous: o.avoidAmbiguous,
    });
    const pw = j?.password;
    if (typeof pw !== 'string' || pw.length !== o.length || !/^[\x21-\x7e]+$/.test(pw)) throw new Error('Resposta inválida do servidor.');
    return mixWithLocal(pw, o);
  },
};
