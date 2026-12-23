import {
  createCipheriv, createDecipheriv, randomBytes, timingSafeEqual as nodeTimingSafeEqual,
} from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Database } from 'better-sqlite3';

/**
 * 应用级敏感凭据存储：AES-256-GCM 加密后落在 app_secrets 表。
 * 密钥优先取 ROAMTAB_SECRET_KEY（hex / base64 的 32 字节），否则自动生成并保存到 <db 文件>.key。
 * 这样 DB 文件单独被拷贝走时不含可用凭据；备份 / 导出 / API 响应也不会带出明文。
 */
const KEY_BYTES = 32;
const PREFIX = 'v1';

export class SecretStore {
  private readonly key: Buffer;

  constructor(
    private sqlite: Database,
    dbPath: string,
    envKey = process.env.ROAMTAB_SECRET_KEY,
  ) {
    this.key = envKey ? parseKey(envKey) : loadOrCreateKeyFile(dbPath);
    this.sqlite.exec(`CREATE TABLE IF NOT EXISTS app_secrets (
      key TEXT PRIMARY KEY,
      cipher TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );`);
  }

  get(key: string): string | null {
    const row = this.sqlite
      .prepare('SELECT cipher FROM app_secrets WHERE key = ?')
      .get(key) as { cipher: string } | undefined;
    if (!row) return null;
    try {
      return decrypt(row.cipher, this.key, key);
    } catch {
      // 密钥更换或密文损坏：视为不存在，避免把乱码当作密码发给 WebDAV
      return null;
    }
  }

  set(key: string, value: string): void {
    const now = Date.now();
    this.sqlite.prepare(`INSERT INTO app_secrets (key, cipher, created_at, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET cipher = excluded.cipher, updated_at = excluded.updated_at`)
      .run(key, encrypt(value, this.key, key), now, now);
  }

  remove(key: string): void {
    this.sqlite.prepare('DELETE FROM app_secrets WHERE key = ?').run(key);
  }
}

/** 把旧版 sync_state.etag 里的明文密码迁入加密表，并抹掉原行（幂等） */
export function migrateLegacyWebDavPassword(sqlite: Database, secrets: SecretStore): void {
  const legacy = sqlite
    .prepare("SELECT etag FROM sync_state WHERE key = 'webdav_password'")
    .get() as { etag: string | null } | undefined;
  if (!legacy) return;
  // 已有加密记录时以现有记录为准，但仍清掉遗留的明文行
  if (legacy.etag && !secrets.get('webdav_password')) secrets.set('webdav_password', legacy.etag);
  sqlite.prepare("DELETE FROM sync_state WHERE key = 'webdav_password'").run();
}

function parseKey(raw: string): Buffer {
  const trimmed = raw.trim();
  let buf: Buffer;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) buf = Buffer.from(trimmed, 'hex');
  else buf = Buffer.from(trimmed, 'base64');
  if (buf.length !== KEY_BYTES) {
    throw new Error('ROAMTAB_SECRET_KEY 必须是 32 字节密钥（64 位 hex 或 base64）');
  }
  return buf;
}

function loadOrCreateKeyFile(dbPath: string): Buffer {
  // :memory: 仅用于测试，密钥不落盘
  if (dbPath === ':memory:' || dbPath.startsWith('file::memory:')) return randomBytes(KEY_BYTES);
  const file = `${resolve(dbPath)}.key`;
  if (existsSync(file)) {
    const parsed = parseKey(readFileSync(file, 'utf8'));
    return parsed;
  }
  const key = randomBytes(KEY_BYTES);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, key.toString('hex'), { mode: 0o600 });
  try { chmodSync(file, 0o600); } catch { /* Windows 忽略 */ }
  return key;
}

function encrypt(plain: string, key: Buffer, aad: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [PREFIX, iv.toString('base64'), cipher.getAuthTag().toString('base64'), body.toString('base64')].join(':');
}

function decrypt(payload: string, key: Buffer, aad: string): string {
  const [version, ivB64, tagB64, bodyB64] = payload.split(':');
  if (version !== PREFIX || !ivB64 || !tagB64 || !bodyB64) throw new Error('bad cipher payload');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(bodyB64, 'base64')), decipher.final()]).toString('utf8');
}

/** 定长安全比较，用于 token 校验 */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  if (x.length !== y.length) return false;
  return nodeTimingSafeEqual(x, y);
}
