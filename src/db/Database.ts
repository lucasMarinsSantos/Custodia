// Banco local criptografado (SQLCipher via @op-engineering/op-sqlite)
// O arquivo do banco é cifrado (AES-256) com a chave do cofre (DEK), que só existe em memória
// enquanto o cofre está desbloqueado.

import { open, type DB } from '@op-engineering/op-sqlite';
import { sha256Hex } from '../crypto';

export type Collection = 'credentials' | 'folders' | 'versions' | 'logos' | 'notes' | 'forms' | 'alerts' | 'accessLog' | 'audit' | 'sshKeys' | 'prefs';

/** Coleções com dados do usuário (sincronizadas, exportadas e incluídas no backup). */
export const USER_COLLECTIONS: Collection[] = ['credentials', 'folders', 'notes', 'forms', 'sshKeys', 'prefs'];

export interface WriteEvent {
  collection: Collection;
  id: string;
  deleted: boolean;
  data?: any;
}

type WriteListener = (e: WriteEvent) => void;

/** Passes de sobrescrita com dados aleatórios antes de apagar um documento (US-2.11). */
export const SECURE_DELETE_PASSES = 3;

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS docs (
     collection TEXT NOT NULL,
     id TEXT NOT NULL,
     data TEXT NOT NULL,
     updated_at TEXT NOT NULL,
     PRIMARY KEY (collection, id)
   )`,
  'CREATE INDEX IF NOT EXISTS idx_docs_collection ON docs(collection)',
  `CREATE TABLE IF NOT EXISTS kv (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL
   )`,
  // Auditoria imutável (US-3.16): o banco recusa alterar ou apagar uma entrada já gravada
  `CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON docs WHEN OLD.collection = 'audit'
     BEGIN SELECT RAISE(ABORT, 'registro de auditoria imutável'); END`,
  `CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON docs WHEN OLD.collection = 'audit'
     BEGIN SELECT RAISE(ABORT, 'registro de auditoria imutável'); END`,
];

/** Só a exclusão do perfil inteiro (o arquivo some junto) desliga a proteção da auditoria. */
const DROP_AUDIT_TRIGGERS = ['DROP TRIGGER IF EXISTS audit_no_update', 'DROP TRIGGER IF EXISTS audit_no_delete'];

export class VaultDatabase {
  private db: DB | null = null;
  private listeners = new Set<WriteListener>();
  private anyListeners = new Set<() => void>();
  private cache = new Map<Collection, Map<string, any>>();
  profileId: string | null = null;

  get isOpen(): boolean {
    return this.db !== null;
  }

  static fileName(profileId: string): string {
    return `custodia_${profileId}.sqlite`;
  }

  async open(profileId: string, keyHex: string): Promise<void> {
    if (this.db) this.close();
    const db = open({ name: VaultDatabase.fileName(profileId), encryptionKey: keyHex });
    try {
      // Falha aqui se a chave estiver errada (SQLCipher retorna "file is not a database")
      await db.execute('SELECT count(*) AS n FROM sqlite_master');
      await db.execute('PRAGMA journal_mode = DELETE');
      // US-2.11: o SQLite zera as páginas e células liberadas (DELETE/UPDATE), sem deixar restos no arquivo
      await db.execute('PRAGMA secure_delete = ON');
      await db.execute('PRAGMA foreign_keys = ON');
      for (const stmt of SCHEMA) await db.execute(stmt);
    } catch (e) {
      try {
        db.close();
      } catch {
        // ignora
      }
      throw e;
    }
    this.db = db;
    this.profileId = profileId;
    this.cache.clear();
  }

  close(): void {
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // ignora
      }
    }
    this.db = null;
    this.profileId = null;
    this.cache.clear();
  }

  /**
   * Troca a chave do SQLCipher (US-2.17). `PRAGMA rekey` recifra todas as páginas dentro de uma transação: se o
   * processo morrer no meio, o journal desfaz a troca e o arquivo continua com a chave antiga.
   * A chave é sempre a DEK em hexadecimal (validada aqui), então não há como injetar SQL pela string.
   */
  async rekey(keyHex: string): Promise<void> {
    if (!/^[0-9a-f]{64}$/.test(keyHex)) throw new Error('Chave do cofre inválida');
    await this.req().execute(`PRAGMA rekey = '${keyHex}'`);
  }

  /**
   * Exclusão de um perfil (US-2.25): apaga o conteúdo com `secure_delete` (sobrescreve as páginas liberadas), compacta
   * e remove o arquivo. Usa uma conexão própria, independente do cofre aberto no momento.
   */
  static async destroy(profileId: string, keyHex: string): Promise<void> {
    const db = open({ name: VaultDatabase.fileName(profileId), encryptionKey: keyHex });
    try {
      await db.execute('PRAGMA secure_delete = ON');
      for (const stmt of SCHEMA) await db.execute(stmt);
      for (const stmt of DROP_AUDIT_TRIGGERS) await db.execute(stmt);
      await db.execute('DELETE FROM docs');
      await db.execute('DELETE FROM kv');
      await db.execute('VACUUM');
    } finally {
      db.delete();
    }
  }

  getPath(): string | null {
    try {
      return this.db ? this.db.getDbPath() : null;
    } catch {
      return null;
    }
  }

  private req(): DB {
    if (!this.db) throw new Error('Cofre bloqueado');
    return this.db;
  }

  onWrite(listener: WriteListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Notificado em qualquer escrita (inclusive silenciosas). Usado pela verificação de integridade. */
  onAnyWrite(listener: () => void): () => void {
    this.anyListeners.add(listener);
    return () => this.anyListeners.delete(listener);
  }

  private touched() {
    this.anyListeners.forEach(l => {
      try {
        l();
      } catch {
        // ignora
      }
    });
  }

  private emit(e: WriteEvent) {
    this.listeners.forEach(l => {
      try {
        l(e);
      } catch {
        // ignora
      }
    });
  }

  async integrityCheck(): Promise<string> {
    const res = await this.req().execute('PRAGMA integrity_check');
    const row = res.rows[0] as any;
    return row ? String(Object.values(row)[0]) : 'unknown';
  }

  // -------------------------------------------------------------------------
  // Documentos
  // -------------------------------------------------------------------------
  private async loadCollection(collection: Collection): Promise<Map<string, any>> {
    const cached = this.cache.get(collection);
    if (cached) return cached;
    const res = await this.req().execute('SELECT id, data FROM docs WHERE collection = ?', [collection]);
    const map = new Map<string, any>();
    for (const row of res.rows as any[]) {
      try {
        map.set(String(row.id), JSON.parse(String(row.data)));
      } catch {
        // documento corrompido é ignorado (detectado pela verificação de integridade)
      }
    }
    this.cache.set(collection, map);
    return map;
  }

  async all<T>(collection: Collection): Promise<T[]> {
    const map = await this.loadCollection(collection);
    return [...map.values()].map(v => JSON.parse(JSON.stringify(v)));
  }

  async get<T>(collection: Collection, id: string): Promise<T | null> {
    const map = await this.loadCollection(collection);
    const v = map.get(id);
    return v ? JSON.parse(JSON.stringify(v)) : null;
  }

  async put<T extends { id: string }>(collection: Collection, doc: T, opts: { silent?: boolean } = {}): Promise<void> {
    const data = JSON.stringify(doc);
    const now = new Date().toISOString();
    await this.req().execute(
      'INSERT INTO docs (collection, id, data, updated_at) VALUES (?, ?, ?, ?) ' +
        'ON CONFLICT(collection, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at',
      [collection, doc.id, data, now],
    );
    const map = await this.loadCollection(collection);
    map.set(doc.id, JSON.parse(data));
    this.touched();
    if (!opts.silent) this.emit({ collection, id: doc.id, deleted: false, data: doc });
  }

  /**
   * Exclusão segura (US-2.11): antes do DELETE, o conteúdo do documento é sobrescrito no próprio banco por
   * SECURE_DELETE_PASSES passes de dados aleatórios do mesmo tamanho em bytes (cada passe é gravado no arquivo
   * antes do seguinte). Com `secure_delete = ON`, o espaço liberado pelo DELETE também é zerado.
   */
  async scrub(collection: Collection, id: string): Promise<void> {
    const db = this.req();
    for (let pass = 0; pass < SECURE_DELETE_PASSES; pass++) {
      await db.execute(
        'UPDATE docs SET data = substr(hex(randomblob((length(CAST(data AS BLOB)) + 1) / 2)), 1, length(CAST(data AS BLOB))), ' +
          "updated_at = '1970-01-01T00:00:00.000Z' WHERE collection = ? AND id = ?",
        [collection, id],
      );
    }
  }

  async remove(collection: Collection, id: string, opts: { silent?: boolean } = {}): Promise<void> {
    await this.scrub(collection, id);
    await this.req().execute('DELETE FROM docs WHERE collection = ? AND id = ?', [collection, id]);
    const map = await this.loadCollection(collection);
    map.delete(id);
    this.touched();
    if (!opts.silent) this.emit({ collection, id, deleted: true });
  }

  async clearCollection(collection: Collection): Promise<void> {
    const docs = await this.all<{ id: string }>(collection);
    for (const d of docs) await this.remove(collection, d.id, { silent: true });
  }

  // -------------------------------------------------------------------------
  // KV
  // -------------------------------------------------------------------------
  async getKv(key: string): Promise<string | null> {
    const res = await this.req().execute('SELECT value FROM kv WHERE key = ?', [key]);
    const row = res.rows[0] as any;
    return row ? String(row.value) : null;
  }

  async setKv(key: string, value: string): Promise<void> {
    await this.req().execute(
      'INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [key, value],
    );
  }

  /** Chaves do kv que começam com o prefixo (usado pelos metadados da sincronização). */
  async kvKeys(prefix: string): Promise<string[]> {
    const res = await this.req().execute('SELECT key FROM kv WHERE substr(key, 1, ?) = ? ORDER BY key', [prefix.length, prefix]);
    return (res.rows as any[]).map(r => String(r.key));
  }

  async removeKv(key: string): Promise<void> {
    await this.req().execute('DELETE FROM kv WHERE key = ?', [key]);
  }

  /** Apaga todas as chaves do kv com o prefixo (ex.: desconectar a sincronização). */
  async removeKvPrefix(prefix: string): Promise<void> {
    await this.req().execute('DELETE FROM kv WHERE substr(key, 1, ?) = ?', [prefix.length, prefix]);
  }

  // -------------------------------------------------------------------------
  // Integridade: digest de todo o conteúdo do banco
  // -------------------------------------------------------------------------
  async contentDigest(): Promise<string> {
    const res = await this.req().execute('SELECT collection, id, data FROM docs ORDER BY collection, id');
    let acc = '';
    for (const row of res.rows as any[]) {
      acc = sha256Hex(acc + '|' + row.collection + '|' + row.id + '|' + sha256Hex(String(row.data)));
    }
    return sha256Hex(acc);
  }
}

export const vaultDb = new VaultDatabase();
