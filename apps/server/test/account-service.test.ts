import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountService } from '../src/services/account-service.js';
import { seedIfEmpty } from '../src/seed.js';
import { LOCAL_OWNER } from '../src/owner.js';
import { HttpError } from '../src/http-error.js';
import { countRows, createTestContext } from './helpers.js';

const PASSWORD = 'password-1234';

function setup() {
  const ctx = createTestContext();
  seedIfEmpty(ctx.sqlite, ctx.hlc);
  const hooks = {
    onFirstUser: vi.fn<(id: string) => void>(),
    seedWorkspace: vi.fn<(id: string) => void>(),
    onUserDeleted: vi.fn<(id: string) => void>(),
  };
  const accounts = new AccountService(ctx.sqlite, hooks);
  return { ...ctx, accounts, hooks };
}

function expectError(fn: () => unknown, status: number, message?: RegExp): void {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).statusCode).toBe(status);
    if (message) expect((err as HttpError).message).toMatch(message);
    return;
  }
  throw new Error('expected function to throw');
}

beforeEach(() => {
  vi.stubEnv('ROAMTAB_ACCOUNTS', 'auto');
  vi.stubEnv('ROAMTAB_ALLOW_REGISTRATION', 'auto');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('AccountService 注册与工作区认领', () => {
  it('首个账号成为管理员并认领本地工作区，不再重复写入初始图标', () => {
    const { sqlite, accounts, hooks } = setup();
    expect(accounts.hasAccounts()).toBe(false);
    expect(accounts.authRequired()).toBe(false);
    expect(accounts.allowRegistration()).toBe(true);
    expect(countRows(sqlite, 'nodes', 'owner_id = ?', LOCAL_OWNER)).toBe(20);

    const res = accounts.register({ username: 'Alice', password: PASSWORD, displayName: 'Alice' }, '1.1.1.1');
    expect(res.user).toMatchObject({ username: 'alice', displayName: 'Alice', role: 'admin' });
    expect(res.recoveryCode).toBeTruthy();
    expect(res.token).toBeTruthy();
    expect(hooks.onFirstUser).toHaveBeenCalledWith(res.user.id);
    expect(hooks.seedWorkspace).not.toHaveBeenCalled();
    expect(countRows(sqlite, 'nodes', 'owner_id = ?', res.user.id)).toBe(20);
    expect(countRows(sqlite, 'nodes', 'owner_id = ?', LOCAL_OWNER)).toBe(0);
    expect(accounts.authRequired()).toBe(true);
    expect(accounts.allowRegistration()).toBe(false);
    expect(accounts.hasAccounts()).toBe(true);
  });

  it('auto 模式下仅允许创建首个账号；显式开放后后续账号为普通成员并独立初始化', () => {
    const { accounts, hooks } = setup();
    accounts.register({ username: 'admin', password: PASSWORD }, '1.1.1.1');
    expectError(
      () => accounts.register({ username: 'bob', password: PASSWORD }, '1.1.1.1'),
      403,
      /不允许注册/,
    );

    vi.stubEnv('ROAMTAB_ALLOW_REGISTRATION', '1');
    expect(accounts.allowRegistration()).toBe(true);
    const bob = accounts.register({ username: 'bob', password: PASSWORD }, '1.1.1.1');
    expect(bob.user.role).toBe('user');
    expect(bob.user.displayName).toBe('bob');
    expect(hooks.seedWorkspace).toHaveBeenCalledWith(bob.user.id);
    expect(accounts.listUserIds()).toHaveLength(2);
  });

  it('校验用户名、密码、昵称与重复用户名', () => {
    const { accounts } = setup();
    expectError(() => accounts.register({ username: 'a', password: PASSWORD }, 'ip'), 400, /用户名/);
    expectError(() => accounts.register({ username: 'bad name', password: PASSWORD }, 'ip'), 400, /用户名/);
    expectError(() => accounts.register({ username: 'alice', password: 'short' }, 'ip'), 400, /密码长度/);
    expectError(() => accounts.register({ username: 'alice', password: PASSWORD, displayName: 'x'.repeat(61) }, 'ip'), 400, /昵称/);
    accounts.register({ username: 'alice', password: PASSWORD }, 'ip');
    vi.stubEnv('ROAMTAB_ALLOW_REGISTRATION', '1');
    expectError(() => accounts.register({ username: 'alice', password: PASSWORD }, 'ip'), 409, /已被占用/);
  });

  it('账号体系关闭时不注册、不登录、不校验会话', () => {
    const { accounts } = setup();
    vi.stubEnv('ROAMTAB_ACCOUNTS', '0');
    expect(accounts.accountsEnabled()).toBe(false);
    expect(accounts.authRequired()).toBe(false);
    expect(accounts.allowRegistration()).toBe(false);
    expectError(() => accounts.register({ username: 'alice', password: PASSWORD }, 'ip'), 403, /已关闭/);
    expectError(() => accounts.login({ username: 'alice', password: PASSWORD }, 'ip'), 403, /已关闭/);
    expect(accounts.authenticate('anything')).toBeNull();
    expect(accounts.state(null)).toMatchObject({ accountsEnabled: false, authenticated: false });
  });

  it('显式 required 模式下即使无账号也要求登录', () => {
    const { accounts } = setup();
    vi.stubEnv('ROAMTAB_ACCOUNTS', 'required');
    expect(accounts.authRequired()).toBe(true);
    expect(accounts.state(null).authRequired).toBe(true);
  });
});

describe('AccountService 会话、密码与恢复码', () => {
  it('登录、登出与错误凭据', () => {
    const { accounts } = setup();
    const reg = accounts.register({ username: 'alice', password: PASSWORD }, 'ip');
    expectError(() => accounts.login({ username: '', password: '' }, 'ip'), 400, /请输入/);
    expectError(() => accounts.login({ username: 'alice', password: 'wrong-password' }, 'ip'), 401);
    expectError(() => accounts.login({ username: 'nobody', password: PASSWORD }, 'ip'), 401);

    const login = accounts.login({ username: ' ALICE ', password: PASSWORD }, 'ip');
    expect(login.user.id).toBe(reg.user.id);
    expect(accounts.authenticate(login.token)?.username).toBe('alice');
    expect(accounts.authenticate(null)).toBeNull();
    expect(accounts.authenticate('bogus-token')).toBeNull();

    const state = accounts.state(login.token);
    expect(state).toMatchObject({ authenticated: true, user: { username: 'alice', role: 'admin' } });

    accounts.logout(login.token);
    expect(accounts.authenticate(login.token)).toBeNull();
    accounts.logout(null); // 无 token 时安全忽略
  });

  it('凭恢复码重置密码后旧会话失效，恢复码仍可用于下一次重置', () => {
    const { accounts } = setup();
    const reg = accounts.register({ username: 'alice', password: PASSWORD }, 'ip');
    expectError(
      () => accounts.resetPassword({ username: 'alice', recoveryCode: 'wrong', newPassword: 'new-password-1' }, 'ip'),
      401,
    );
    expectError(
      () => accounts.resetPassword({ username: 'alice', recoveryCode: reg.recoveryCode, newPassword: 'short' }, 'ip'),
      400,
      /新密码长度/,
    );
    expectError(() => accounts.resetPassword({ username: 'alice' }, 'ip'), 400, /恢复码/);

    accounts.resetPassword({ username: 'alice', recoveryCode: reg.recoveryCode, newPassword: 'new-password-1' }, 'ip');
    expect(accounts.authenticate(reg.token)).toBeNull();
    expectError(() => accounts.login({ username: 'alice', password: PASSWORD }, 'ip'), 401);
    const token = accounts.login({ username: 'alice', password: 'new-password-1' }, 'ip').token;
    expect(accounts.authenticate(token)).not.toBeNull();

    // 恢复码未轮换：仍可用于再次自助重置（轮换入口为「重新生成恢复码」）
    accounts.resetPassword({ username: 'alice', recoveryCode: reg.recoveryCode, newPassword: 'another-password' }, 'ip');
    expect(accounts.login({ username: 'alice', password: 'another-password' }, 'ip').token).toBeTruthy();
  });

  it('修改密码保留当前会话、失效其它设备；忘记当前密码被拒绝', () => {
    const { accounts } = setup();
    const reg = accounts.register({ username: 'alice', password: PASSWORD }, 'ip');
    const other = accounts.login({ username: 'alice', password: PASSWORD }, 'ip');

    expectError(() => accounts.changePassword('missing', null, { currentPassword: PASSWORD, newPassword: 'new-password-1' }), 401);
    expectError(() => accounts.changePassword(reg.user.id, reg.token, { currentPassword: 'bad', newPassword: 'new-password-1' }), 401, /当前密码/);
    expectError(() => accounts.changePassword(reg.user.id, reg.token, { currentPassword: PASSWORD, newPassword: 'short' }), 400, /新密码长度/);

    accounts.changePassword(reg.user.id, reg.token, { currentPassword: PASSWORD, newPassword: 'new-password-1' });
    expect(accounts.authenticate(reg.token)).not.toBeNull();
    expect(accounts.authenticate(other.token)).toBeNull();

    // 不带当前 token：全部会话失效
    accounts.changePassword(reg.user.id, null, { currentPassword: 'new-password-1', newPassword: 'third-password-1' });
    expect(accounts.authenticate(reg.token)).toBeNull();
    expect(accounts.login({ username: 'alice', password: 'third-password-1' }, 'ip').token).toBeTruthy();
  });

  it('重新生成恢复码后旧恢复码立即失效', () => {
    const { accounts } = setup();
    const reg = accounts.register({ username: 'alice', password: PASSWORD }, 'ip');
    expectError(() => accounts.regenerateRecoveryCode('missing', { password: PASSWORD }), 401);
    expectError(() => accounts.regenerateRecoveryCode(reg.user.id, { password: 'bad' }), 401, /密码不正确/);

    const { recoveryCode } = accounts.regenerateRecoveryCode(reg.user.id, { password: PASSWORD });
    expect(recoveryCode).not.toBe(reg.recoveryCode);
    expectError(
      () => accounts.resetPassword({ username: 'alice', recoveryCode: reg.recoveryCode, newPassword: 'new-password-1' }, 'ip'),
      401,
    );
    accounts.resetPassword({ username: 'alice', recoveryCode, newPassword: 'new-password-1' }, 'ip');
    expect(accounts.login({ username: 'alice', password: 'new-password-1' }, 'ip').token).toBeTruthy();
  });

  it('按 IP 限制同一动作的尝试频率', () => {
    const { accounts } = setup();
    accounts.register({ username: 'alice', password: PASSWORD }, 'rl-ip');
    for (let i = 0; i < 12; i++) {
      expectError(() => accounts.login({ username: 'alice', password: 'wrong-password' }, 'rl-ip'), 401);
    }
    expectError(() => accounts.login({ username: 'alice', password: PASSWORD }, 'rl-ip'), 429, /频繁/);
    // 其它 IP 不受影响
    expect(accounts.login({ username: 'alice', password: PASSWORD }, 'other-ip').token).toBeTruthy();
  });
});

describe('AccountService 管理员能力', () => {
  it('仅管理员可管理账号；创建成员返回恢复码并初始化其工作区', () => {
    const { accounts, hooks } = setup();
    const admin = accounts.register({ username: 'admin', password: PASSWORD }, 'ip');
    const member = accounts.adminCreateUser(admin.user.id, { username: 'bob', password: PASSWORD, displayName: 'Bob' });
    expect(member.user).toMatchObject({ username: 'bob', displayName: 'Bob', role: 'user' });
    expect(member.recoveryCode).toBeTruthy();
    expect(hooks.seedWorkspace).toHaveBeenCalledWith(member.user.id);

    const memberToken = accounts.login({ username: 'bob', password: PASSWORD }, 'ip').token;
    expectError(() => accounts.listUsers(member.user.id), 403, /管理员/);
    expectError(() => accounts.adminCreateUser(member.user.id, { username: 'carl', password: PASSWORD }), 403);
    expectError(() => accounts.setUserDisabled(member.user.id, admin.user.id, true), 403);
    expectError(() => accounts.adminResetRecoveryCode(member.user.id, admin.user.id), 403);
    expectError(() => accounts.deleteUser(member.user.id, admin.user.id), 403);
    expectError(() => accounts.listUsers('missing'), 403);
    expect(memberToken).toBeTruthy();

    expectError(() => accounts.adminCreateUser(admin.user.id, { username: 'bob', password: PASSWORD }), 409);
    const list = accounts.listUsers(admin.user.id);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ username: 'admin', role: 'admin', disabled: false, nodeCount: 20 });
    expect(list[1]).toMatchObject({ username: 'bob', role: 'user', disabled: false });
  });

  it('禁用账号立即使其会话失效且无法登录，重新启用后恢复', () => {
    const { accounts, sqlite } = setup();
    const admin = accounts.register({ username: 'admin', password: PASSWORD }, 'ip');
    const member = accounts.adminCreateUser(admin.user.id, { username: 'bob', password: PASSWORD });
    const token = accounts.login({ username: 'bob', password: PASSWORD }, 'ip').token;

    expectError(() => accounts.setUserDisabled(admin.user.id, admin.user.id, true), 400, /当前登录/);
    expectError(() => accounts.setUserDisabled(admin.user.id, 'missing', true), 404);

    accounts.setUserDisabled(admin.user.id, member.user.id, true);
    expect(accounts.authenticate(token)).toBeNull();
    expect(accounts.listUserIds()).not.toContain(member.user.id);
    expectError(() => accounts.login({ username: 'bob', password: PASSWORD }, 'ip'), 403, /禁用/);
    expectError(
      () => accounts.resetPassword({ username: 'bob', recoveryCode: member.recoveryCode, newPassword: 'new-password-1' }, 'ip'),
      403,
      /禁用/,
    );
    expect(accounts.listUsers(admin.user.id).find((u) => u.id === member.user.id)?.disabled).toBe(true);
    expect(countRows(sqlite, 'auth_sessions', 'user_id = ?', member.user.id)).toBe(0);

    accounts.setUserDisabled(admin.user.id, member.user.id, false);
    expect(accounts.listUserIds()).toContain(member.user.id);
    expect(accounts.login({ username: 'bob', password: PASSWORD }, 'ip').token).toBeTruthy();
  });

  it('管理员可重置成员恢复码，成员可凭新码自助重置', () => {
    const { accounts } = setup();
    const admin = accounts.register({ username: 'admin', password: PASSWORD }, 'ip');
    const member = accounts.adminCreateUser(admin.user.id, { username: 'bob', password: PASSWORD });
    expectError(() => accounts.adminResetRecoveryCode(admin.user.id, 'missing'), 404);

    const { recoveryCode } = accounts.adminResetRecoveryCode(admin.user.id, member.user.id);
    expect(recoveryCode).not.toBe(member.recoveryCode);
    expectError(
      () => accounts.resetPassword({ username: 'bob', recoveryCode: member.recoveryCode, newPassword: 'new-password-1' }, 'ip'),
      401,
    );
    accounts.resetPassword({ username: 'bob', recoveryCode, newPassword: 'new-password-1' }, 'ip');
    expect(accounts.login({ username: 'bob', password: 'new-password-1' }, 'ip').token).toBeTruthy();
  });

  it('删除账号会清理其工作区数据、会话与附属凭据', () => {
    const { accounts, sqlite, hooks } = setup();
    const admin = accounts.register({ username: 'admin', password: PASSWORD }, 'ip');
    const member = accounts.adminCreateUser(admin.user.id, { username: 'bob', password: PASSWORD });
    sqlite
      .prepare(`INSERT INTO nodes (id, owner_id, type, parent_id, order_index, name, hlc_p, hlc_c, hlc_id, created_at, deleted)
        VALUES ('bob-node', ?, 'link', NULL, 0, 'Bob site', 1, 0, 'test', 1, 0)`)
      .run(member.user.id);
    accounts.login({ username: 'bob', password: PASSWORD }, 'ip');

    expectError(() => accounts.deleteUser(admin.user.id, admin.user.id), 400, /当前登录/);
    expectError(() => accounts.deleteUser(admin.user.id, 'missing'), 404);

    accounts.deleteUser(admin.user.id, member.user.id);
    expect(hooks.onUserDeleted).toHaveBeenCalledWith(member.user.id);
    expect(countRows(sqlite, 'auth_users', 'id = ?', member.user.id)).toBe(0);
    expect(countRows(sqlite, 'nodes', 'owner_id = ?', member.user.id)).toBe(0);
    expect(countRows(sqlite, 'auth_sessions', 'user_id = ?', member.user.id)).toBe(0);
    expect(countRows(sqlite, 'nodes', 'owner_id = ?', admin.user.id)).toBe(20);
    expectError(() => accounts.login({ username: 'bob', password: PASSWORD }, 'ip'), 401);
  });

  it('多管理员时允许停用另一位管理员，但始终保留唯一管理员', () => {
    const { accounts, sqlite } = setup();
    const first = accounts.register({ username: 'admin', password: PASSWORD }, 'ip');
    const second = accounts.adminCreateUser(first.user.id, { username: 'admin2', password: PASSWORD });
    sqlite.prepare("UPDATE auth_users SET role = 'admin' WHERE id = ?").run(second.user.id);

    accounts.setUserDisabled(first.user.id, second.user.id, true);
    expect(accounts.listUsers(first.user.id).find((u) => u.id === second.user.id)?.disabled).toBe(true);

    // 唯一可用管理员无法删除自己，且仍可正常管理
    expectError(() => accounts.deleteUser(first.user.id, first.user.id), 400);
    expect(accounts.listUsers(first.user.id)).toHaveLength(2);
  });
});
