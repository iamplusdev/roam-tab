import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Database } from 'better-sqlite3';
import { HttpError } from '../http-error.js';

export interface AccountUser {
  id: string;
  username: string;
  displayName: string;
  createdAt: number;
}

export interface AuthState {
  /** 账号体系是否启用（ROAMTAB_ACCOUNTS !== '0'） */
  accountsEnabled: boolean;
  /** 当前是否强制登录（auto 模式下：存在账号即开启） */
  authRequired: boolean;
  hasAccounts: boolean;
  authenticated: boolean;
  user: AccountUser | null;
  allowRegistration: boolean;
}

export interface AuthResult {
  user: AccountUser;
  token: string;
  /** 仅注册/重新生成恢复码时返回一次，服务端只保存哈希 */
  recoveryCode?: string;
}

interface UserRow {
  id: string;
  username: string;
  display_name: string;
  password_hash: string;
  recovery_hash: string;
  created_at: number;
  updated_at: number;
}

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SCRYPT_PARAMS = { N: 16_384, r: 8, p: 1 };
const USERNAME_RE = /^[a-z0-9_.-]{2,32}$/;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 12;

function hashSecret(plain: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(plain, salt, 64, SCRYPT_PARAMS);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifySecret(plain: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[1], 'hex');
  const expected = Buffer.from(parts[2], 'hex');
  const actual = scryptSync(plain, salt, expected.length, SCRYPT_PARAMS);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** 用户名不存在时也执行一次同等开销的校验，避免通过响应耗时枚举账号 */
const DUMMY_HASH = hashSecret('roamtab-dummy-credential');

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function generateRecoveryCode(): string {
  return randomBytes(15).toString('base64url');
}

function toUser(row: UserRow): AccountUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    createdAt: row.created_at,
  };
}

function mode(): string {
  return (process.env.ROAMTAB_ACCOUNTS ?? 'auto').trim().toLowerCase();
}

function registrationPolicy(): string {
  return (process.env.ROAMTAB_ALLOW_REGISTRATION ?? 'auto').trim().toLowerCase();
}

function isOn(value: string): boolean {
  return value === '1' || value === 'true' || value === 'on' || value === 'yes';
}

function isOff(value: string): boolean {
  return value === '0' || value === 'false' || value === 'off' || value === 'no';
}

/**
 * 自托管本地账号体系（共享工作区访问控制）：
 * - 密码与恢复码用 scrypt 加盐哈希存储，会话数据库只存 SHA-256 令牌哈希；
 * - 忘记密码不依赖邮件服务，凭注册时一次性下发的恢复码自助重置；
 * - auto 模式下老库（无账号）保持开箱即用，注册首个账号后自动启用登录校验。
 */
export class AccountService {
  /** 简单的内存限流：按 IP + 动作统计，防暴力破解 */
  private readonly attempts = new Map<string, number[]>();

  constructor(private sqlite: Database) {}

  private get userCount(): number {
    return (this.sqlite.prepare('SELECT COUNT(*) AS n FROM auth_users').get() as { n: number }).n;
  }

  accountsEnabled(): boolean {
    return !isOff(mode());
  }

  hasAccounts(): boolean {
    return this.userCount > 0;
  }

  authRequired(): boolean {
    const m = mode();
    if (isOff(m)) return false;
    if (isOn(m) || m === 'required') return true;
    return this.userCount > 0; // auto：首次注册后自动开启
  }

  allowRegistration(): boolean {
    if (!this.accountsEnabled()) return false;
    const p = registrationPolicy();
    if (isOff(p)) return false;
    if (isOn(p)) return true;
    return this.userCount === 0; // auto：仅允许创建首个账号
  }

  private checkRateLimit(action: string, ip: string): void {
    const key = `${action}:${ip}`;
    const now = Date.now();
    const recent = (this.attempts.get(key) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
    recent.push(now);
    this.attempts.set(key, recent);
    if (recent.length > RATE_MAX) {
      throw new HttpError(429, '尝试过于频繁，请稍后再试');
    }
    if (this.attempts.size > 500) {
      for (const [k, times] of this.attempts) {
        if (times.every((t) => now - t >= RATE_WINDOW_MS)) this.attempts.delete(k);
      }
    }
  }

  private findUser(username: string): UserRow | undefined {
    return this.sqlite
      .prepare('SELECT * FROM auth_users WHERE username = ?')
      .get(username) as UserRow | undefined;
  }

  private createSession(userId: string): string {
    const now = Date.now();
    const token = randomBytes(32).toString('base64url');
    this.sqlite.prepare('DELETE FROM auth_sessions WHERE expires_at <= ?').run(now);
    this.sqlite
      .prepare('INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(sha256(token), userId, now, now + SESSION_TTL_MS);
    return token;
  }

  authenticate(token: string | null | undefined): AccountUser | null {
    if (!token || !this.accountsEnabled()) return null;
    const now = Date.now();
    const row = this.sqlite
      .prepare(`SELECT u.* FROM auth_sessions s
        JOIN auth_users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > ?`)
      .get(sha256(token), now) as UserRow | undefined;
    return row ? toUser(row) : null;
  }

  state(token: string | null | undefined): AuthState {
    const user = this.authenticate(token);
    return {
      accountsEnabled: this.accountsEnabled(),
      authRequired: this.authRequired(),
      hasAccounts: this.userCount > 0,
      authenticated: user !== null,
      user,
      allowRegistration: this.allowRegistration(),
    };
  }

  register(input: {
    username?: unknown;
    password?: unknown;
    displayName?: unknown;
  }, ip: string): AuthResult {
    if (!this.accountsEnabled()) throw new HttpError(403, '账号体系已关闭');
    if (!this.allowRegistration()) {
      throw new HttpError(403, '当前不允许注册新账号（设置 ROAMTAB_ALLOW_REGISTRATION=1 可开放注册）');
    }
    this.checkRateLimit('register', ip);

    const username = typeof input.username === 'string' ? input.username.trim().toLowerCase() : '';
    const password = typeof input.password === 'string' ? input.password : '';
    const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : '';
    if (!USERNAME_RE.test(username)) {
      throw new HttpError(400, '用户名须为 2–32 位字母、数字、下划线、点或连字符');
    }
    if (password.length < 8 || password.length > 128) {
      throw new HttpError(400, '密码长度须为 8–128 位');
    }
    if (displayName.length > 60) throw new HttpError(400, '昵称不能超过 60 个字符');
    if (this.findUser(username)) throw new HttpError(409, '用户名已被占用');

    const now = Date.now();
    const id = randomUUID();
    const recoveryCode = generateRecoveryCode();
    this.sqlite
      .prepare(`INSERT INTO auth_users
        (id, username, display_name, password_hash, recovery_hash, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(id, username, displayName || username, hashSecret(password), hashSecret(recoveryCode), now, now);

    const token = this.createSession(id);
    return {
      user: { id, username, displayName: displayName || username, createdAt: now },
      token,
      recoveryCode,
    };
  }

  login(input: { username?: unknown; password?: unknown }, ip: string): AuthResult {
    if (!this.accountsEnabled()) throw new HttpError(403, '账号体系已关闭');
    this.checkRateLimit('login', ip);

    const username = typeof input.username === 'string' ? input.username.trim().toLowerCase() : '';
    const password = typeof input.password === 'string' ? input.password : '';
    if (!username || !password) throw new HttpError(400, '请输入用户名和密码');

    const row = this.findUser(username);
    const valid = verifySecret(password, row?.password_hash ?? DUMMY_HASH);
    if (!row || !valid) throw new HttpError(401, '用户名或密码错误');

    return { user: toUser(row), token: this.createSession(row.id) };
  }

  logout(token: string | null | undefined): void {
    if (!token) return;
    this.sqlite.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(sha256(token));
  }

  /** 忘记密码：凭用户名 + 注册时一次性下发的恢复码重设密码，并失效所有会话 */
  resetPassword(input: {
    username?: unknown;
    recoveryCode?: unknown;
    newPassword?: unknown;
  }, ip: string): void {
    this.checkRateLimit('reset', ip);
    const username = typeof input.username === 'string' ? input.username.trim().toLowerCase() : '';
    const code = typeof input.recoveryCode === 'string' ? input.recoveryCode.trim() : '';
    const newPassword = typeof input.newPassword === 'string' ? input.newPassword : '';
    if (!username || !code) throw new HttpError(400, '请输入用户名和密码恢复码');
    if (newPassword.length < 8 || newPassword.length > 128) {
      throw new HttpError(400, '新密码长度须为 8–128 位');
    }

    const row = this.findUser(username);
    const valid = verifySecret(code, row?.recovery_hash ?? DUMMY_HASH);
    if (!row || !valid) throw new HttpError(401, '用户名或恢复码不正确');

    const now = Date.now();
    this.sqlite.transaction(() => {
      this.sqlite
        .prepare('UPDATE auth_users SET password_hash = ?, updated_at = ? WHERE id = ?')
        .run(hashSecret(newPassword), now, row.id);
      this.sqlite.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(row.id);
    })();
  }

  /** 已登录修改密码：校验当前密码，保留当前会话、失效其它设备 */
  changePassword(userId: string, currentToken: string | null | undefined, input: {
    currentPassword?: unknown;
    newPassword?: unknown;
  }): void {
    const row = this.sqlite.prepare('SELECT * FROM auth_users WHERE id = ?').get(userId) as UserRow | undefined;
    if (!row) throw new HttpError(401, '请先登录');
    const currentPassword = typeof input.currentPassword === 'string' ? input.currentPassword : '';
    const newPassword = typeof input.newPassword === 'string' ? input.newPassword : '';
    if (!verifySecret(currentPassword, row.password_hash)) throw new HttpError(401, '当前密码不正确');
    if (newPassword.length < 8 || newPassword.length > 128) {
      throw new HttpError(400, '新密码长度须为 8–128 位');
    }

    const keepHash = currentToken ? sha256(currentToken) : null;
    this.sqlite.transaction(() => {
      this.sqlite
        .prepare('UPDATE auth_users SET password_hash = ?, updated_at = ? WHERE id = ?')
        .run(hashSecret(newPassword), Date.now(), row.id);
      if (keepHash) {
        this.sqlite
          .prepare('DELETE FROM auth_sessions WHERE user_id = ? AND token_hash != ?')
          .run(row.id, keepHash);
      } else {
        this.sqlite.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(row.id);
      }
    })();
  }

  /** 校验当前密码后重新生成一次性恢复码，旧恢复码立即失效 */
  regenerateRecoveryCode(userId: string, input: { password?: unknown }): { recoveryCode: string } {
    const row = this.sqlite.prepare('SELECT * FROM auth_users WHERE id = ?').get(userId) as UserRow | undefined;
    if (!row) throw new HttpError(401, '请先登录');
    const password = typeof input.password === 'string' ? input.password : '';
    if (!verifySecret(password, row.password_hash)) throw new HttpError(401, '密码不正确');

    const recoveryCode = generateRecoveryCode();
    this.sqlite
      .prepare('UPDATE auth_users SET recovery_hash = ?, updated_at = ? WHERE id = ?')
      .run(hashSecret(recoveryCode), Date.now(), row.id);
    return { recoveryCode };
  }
}

function randomUUID(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${randomBytes(12).toString('hex')}`;
}
