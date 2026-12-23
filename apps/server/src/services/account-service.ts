import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Database } from 'better-sqlite3';
import { HttpError } from '../http-error.js';
import { LOCAL_OWNER } from '../owner.js';

export type AccountRole = 'admin' | 'user';

export interface AccountUser {
  id: string;
  username: string;
  displayName: string;
  role: AccountRole;
  createdAt: number;
}

export interface AdminUserView extends AccountUser {
  disabled: boolean;
  updatedAt: number;
  nodeCount: number;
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

export interface AccountServiceDeps {
  /** 首个账号注册并认领本地工作区后调用（如迁移 WebDAV 密码键） */
  onFirstUser?: (userId: string) => void;
  /** 为新账号初始化独立工作区（写入默认热门图标） */
  seedWorkspace?: (userId: string) => void;
  /** 删除账号时清理其工作区之外的附属数据（如加密凭据） */
  onUserDeleted?: (userId: string) => void;
}

interface UserRow {
  id: string;
  username: string;
  display_name: string;
  password_hash: string;
  recovery_hash: string;
  role: string;
  disabled: number;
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
    role: row.role === 'admin' ? 'admin' : 'user',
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

/** 所有需要按账号隔离的工作区表 */
const OWNED_TABLES = [
  'nodes', 'tombstones', 'folder_orders', 'conflict_log', 'settings',
  'sync_state', 'icon_files', 'op_queue', 'backups',
] as const;

/**
 * 自托管本地账号体系（按账号隔离的独立工作区）：
 * - 密码与恢复码用 scrypt 加盐哈希存储，会话数据库只存 SHA-256 令牌哈希；
 * - 首个注册的账号为管理员，并认领无账号时期的本地工作区数据（'local'）；
 * - 之后注册的账号各自拥有独立的图标、设置、备份与同步空间，并自动写入初始热门图标；
 * - 忘记密码不依赖邮件服务，凭注册时一次性下发的恢复码自助重置；
 * - auto 模式下老库（无账号）保持开箱即用，注册首个账号后自动启用登录校验。
 */
export class AccountService {
  /** 简单的内存限流：按 IP + 动作统计，防暴力破解 */
  private readonly attempts = new Map<string, number[]>();

  constructor(
    private sqlite: Database,
    private readonly deps: AccountServiceDeps = {},
  ) {}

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

  /** 所有可用账号 id（用于启动时为各工作区恢复自动同步定时器） */
  listUserIds(): string[] {
    return (this.sqlite.prepare('SELECT id FROM auth_users WHERE disabled = 0').all() as Array<{ id: string }>).map(
      (r) => r.id,
    );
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

  private findUserById(id: string): UserRow | undefined {
    return this.sqlite.prepare('SELECT * FROM auth_users WHERE id = ?').get(id) as UserRow | undefined;
  }

  private validateCredentials(input: {
    username?: unknown;
    password?: unknown;
    displayName?: unknown;
  }): { username: string; password: string; displayName: string } {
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
    return { username, password, displayName };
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
        WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0`)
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

  /**
   * 把无账号时期 / 旧版本遗留的 'local' 工作区整体转交给指定账号。
   * 仅在首个账号注册时调用，保证升级后原有图标、设置与同步状态不丢失。
   */
  private claimLocalWorkspace(userId: string): void {
    for (const table of OWNED_TABLES) {
      this.sqlite.prepare(`UPDATE ${table} SET owner_id = ? WHERE owner_id = ?`).run(userId, LOCAL_OWNER);
    }
  }

  private insertUserRow(input: {
    username: string;
    password: string;
    displayName: string;
    role: AccountRole;
  }): { row: UserRow; recoveryCode: string } {
    const now = Date.now();
    const id = randomUUID();
    const recoveryCode = generateRecoveryCode();
    const passwordHash = hashSecret(input.password);
    const recoveryHash = hashSecret(recoveryCode);
    this.sqlite
      .prepare(`INSERT INTO auth_users
        (id, username, display_name, password_hash, recovery_hash, role, disabled, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`)
      .run(id, input.username, input.displayName, passwordHash, recoveryHash, input.role, now, now);
    return {
      row: {
        id,
        username: input.username,
        display_name: input.displayName,
        password_hash: passwordHash,
        recovery_hash: recoveryHash,
        role: input.role,
        disabled: 0,
        created_at: now,
        updated_at: now,
      },
      recoveryCode,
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

    const { username, password, displayName } = this.validateCredentials(input);
    const isFirst = this.userCount === 0;

    let created!: { row: UserRow; recoveryCode: string };
    this.sqlite.transaction(() => {
      created = this.insertUserRow({
        username,
        password,
        displayName: displayName || username,
        role: isFirst ? 'admin' : 'user',
      });
      if (isFirst) this.claimLocalWorkspace(created.row.id);
    })();

    if (isFirst) this.deps.onFirstUser?.(created.row.id);
    else this.deps.seedWorkspace?.(created.row.id);

    const token = this.createSession(created.row.id);
    return { user: toUser(created.row), token, recoveryCode: created.recoveryCode };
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
    if (row.disabled) throw new HttpError(403, '账号已被管理员禁用');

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
    if (row.disabled) throw new HttpError(403, '账号已被管理员禁用');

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
    const row = this.findUserById(userId);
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
    const row = this.findUserById(userId);
    if (!row) throw new HttpError(401, '请先登录');
    const password = typeof input.password === 'string' ? input.password : '';
    if (!verifySecret(password, row.password_hash)) throw new HttpError(401, '密码不正确');

    const recoveryCode = generateRecoveryCode();
    this.sqlite
      .prepare('UPDATE auth_users SET recovery_hash = ?, updated_at = ? WHERE id = ?')
      .run(hashSecret(recoveryCode), Date.now(), row.id);
    return { recoveryCode };
  }

  // ---------- 管理员能力 ----------

  private assertAdmin(adminId: string): UserRow {
    const admin = this.findUserById(adminId);
    if (!admin || admin.role !== 'admin' || admin.disabled) throw new HttpError(403, '需要管理员权限');
    return admin;
  }

  private enabledAdminCount(excludeUserId?: string): number {
    const row = this.sqlite
      .prepare("SELECT COUNT(*) AS n FROM auth_users WHERE role = 'admin' AND disabled = 0 AND id != ?")
      .get(excludeUserId ?? '') as { n: number };
    return row.n;
  }

  listUsers(adminId: string): AdminUserView[] {
    this.assertAdmin(adminId);
    const rows = this.sqlite
      .prepare(`SELECT u.*, (SELECT COUNT(*) FROM nodes n WHERE n.owner_id = u.id AND n.deleted = 0) AS node_count
        FROM auth_users u ORDER BY u.created_at ASC`)
      .all() as Array<UserRow & { node_count: number }>;
    return rows.map((row) => ({
      ...toUser(row),
      disabled: row.disabled !== 0,
      updatedAt: row.updated_at,
      nodeCount: row.node_count,
    }));
  }

  /** 管理员创建账号（默认注册策略关闭多账号时，由管理员为家庭成员开通） */
  adminCreateUser(adminId: string, input: {
    username?: unknown;
    password?: unknown;
    displayName?: unknown;
  }): { user: AccountUser; recoveryCode: string } {
    this.assertAdmin(adminId);
    const { username, password, displayName } = this.validateCredentials(input);
    const created = this.insertUserRow({
      username,
      password,
      displayName: displayName || username,
      role: 'user',
    });
    this.deps.seedWorkspace?.(created.row.id);
    return { user: toUser(created.row), recoveryCode: created.recoveryCode };
  }

  setUserDisabled(adminId: string, targetId: string, disabled: boolean): void {
    this.assertAdmin(adminId);
    const target = this.findUserById(targetId);
    if (!target) throw new HttpError(404, '账号不存在');
    if (disabled && targetId === adminId) throw new HttpError(400, '不能禁用当前登录的账号');
    if (disabled && target.role === 'admin' && this.enabledAdminCount(targetId) === 0) {
      throw new HttpError(400, '至少需要保留一个可用的管理员账号');
    }
    const now = Date.now();
    this.sqlite.transaction(() => {
      this.sqlite
        .prepare('UPDATE auth_users SET disabled = ?, updated_at = ? WHERE id = ?')
        .run(disabled ? 1 : 0, now, targetId);
      if (disabled) this.sqlite.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(targetId);
    })();
  }

  adminResetRecoveryCode(adminId: string, targetId: string): { recoveryCode: string } {
    this.assertAdmin(adminId);
    const target = this.findUserById(targetId);
    if (!target) throw new HttpError(404, '账号不存在');
    const recoveryCode = generateRecoveryCode();
    this.sqlite
      .prepare('UPDATE auth_users SET recovery_hash = ?, updated_at = ? WHERE id = ?')
      .run(hashSecret(recoveryCode), Date.now(), targetId);
    return { recoveryCode };
  }

  deleteUser(adminId: string, targetId: string): void {
    this.assertAdmin(adminId);
    const target = this.findUserById(targetId);
    if (!target) throw new HttpError(404, '账号不存在');
    if (targetId === adminId) throw new HttpError(400, '不能删除当前登录的账号');
    if (target.role === 'admin' && this.enabledAdminCount(targetId) === 0) {
      throw new HttpError(400, '至少需要保留一个可用的管理员账号');
    }
    this.sqlite.transaction(() => {
      for (const table of OWNED_TABLES) {
        this.sqlite.prepare(`DELETE FROM ${table} WHERE owner_id = ?`).run(targetId);
      }
      this.sqlite.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(targetId);
      this.sqlite.prepare('DELETE FROM auth_users WHERE id = ?').run(targetId);
    })();
    this.deps.onUserDeleted?.(targetId);
  }
}

function randomUUID(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${randomBytes(12).toString('hex')}`;
}
