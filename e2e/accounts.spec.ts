import { test, expect } from '@playwright/test';

const PASSWORD = 'RoamTab-E2E-2026!';
const NEW_PASSWORD = 'RoamTab-New-2026!';
/** 首个注册的账号（管理员），供后续账号管理用例复用 */
let adminUsername = '';

function uniqueName(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

async function register(request: import('@playwright/test').APIRequestContext, name: string) {
  const res = await request.post('/api/auth/register', {
    data: { username: name, password: PASSWORD, displayName: name },
  });
  expect(res.status()).toBe(201);
  return (await res.json()) as { user: { id: string; username: string }; token: string; recoveryCode: string };
}

test.describe('RoamTab 本地账号体系', () => {
  test('未登录拒绝访问，注册后放行、登出后会话失效', async ({ request }) => {
    const state = await request.get('/api/auth/state');
    expect(state.ok()).toBeTruthy();
    const initial = await state.json();
    expect(initial.accountsEnabled).toBe(true);
    expect(initial.authRequired).toBe(true);
    expect(initial.authenticated).toBe(false);
    expect(initial.allowRegistration).toBe(true);

    const denied = await request.get('/api/nodes');
    expect(denied.status()).toBe(401);
    expect((await denied.json()).code).toBe('SESSION_REQUIRED');

    const reg = await register(request, uniqueName('first'));
    adminUsername = reg.user.username;
    expect(reg.recoveryCode).toBeTruthy();
    expect(reg.token).toBeTruthy();
    expect(reg.user.username).toMatch(/^first_/);

    const allowed = await request.get('/api/nodes');
    expect(allowed.ok()).toBeTruthy();
    expect(Array.isArray(await allowed.json())).toBe(true);
    const me = await request.get('/api/auth/me');
    expect((await me.json()).user.username).toBe(reg.user.username);

    const out = await request.post('/api/auth/logout');
    expect(out.ok()).toBeTruthy();
    expect((await request.get('/api/nodes')).status()).toBe(401);
  });

  test('输入校验：弱密码 400、错误密码 401、重复用户名 409', async ({ request }) => {
    const weak = await request.post('/api/auth/register', {
      data: { username: uniqueName('weak'), password: 'short' },
    });
    expect(weak.status()).toBe(400);

    const name = uniqueName('dup');
    await register(request, name);
    const dup = await request.post('/api/auth/register', {
      data: { username: name, password: PASSWORD },
    });
    expect(dup.status()).toBe(409);

    const badLogin = await request.post('/api/auth/login', {
      data: { username: name, password: 'wrong-password' },
    });
    expect(badLogin.status()).toBe(401);

    const goodLogin = await request.post('/api/auth/login', {
      data: { username: name, password: PASSWORD },
    });
    expect(goodLogin.ok()).toBeTruthy();
  });

  test('恢复码重置密码：校验恢复码、失效旧会话、新密码可登录', async ({ request }) => {
    const name = uniqueName('reset');
    const reg = await register(request, name);
    // 用独立请求带旧 Bearer 令牌，验证重置后会话被全部吊销
    const oldTokenCheck = await request.get('/api/nodes', {
      headers: { Authorization: `Bearer ${reg.token}` },
    });
    expect(oldTokenCheck.ok()).toBeTruthy();

    const bad = await request.post('/api/auth/reset-password', {
      data: { username: name, recoveryCode: 'wrong-code', newPassword: NEW_PASSWORD },
    });
    expect(bad.status()).toBe(401);

    const ok = await request.post('/api/auth/reset-password', {
      data: { username: name, recoveryCode: reg.recoveryCode, newPassword: NEW_PASSWORD },
    });
    expect(ok.ok()).toBeTruthy();

    expect((await request.get('/api/nodes', {
      headers: { Authorization: `Bearer ${reg.token}` },
    })).status()).toBe(401);
    expect((await request.post('/api/auth/login', {
      data: { username: name, password: PASSWORD },
    })).status()).toBe(401);
    expect((await request.post('/api/auth/login', {
      data: { username: name, password: NEW_PASSWORD },
    })).ok()).toBeTruthy();
  });

  test('已登录修改密码与重新生成恢复码', async ({ request }) => {
    const name = uniqueName('rotate');
    await register(request, name);

    const wrongPwd = await request.post('/api/auth/recovery-code', { data: { password: 'nope' } });
    expect(wrongPwd.status()).toBe(401);

    const rotated = await request.post('/api/auth/recovery-code', { data: { password: PASSWORD } });
    expect(rotated.ok()).toBeTruthy();
    const { recoveryCode } = (await rotated.json()) as { recoveryCode: string };
    expect(recoveryCode).toBeTruthy();

    const changed = await request.post('/api/auth/change-password', {
      data: { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
    });
    expect(changed.ok()).toBeTruthy();

    const reset = await request.post('/api/auth/reset-password', {
      data: { username: name, recoveryCode, newPassword: 'RoamTab-Third-2026!' },
    });
    expect(reset.ok()).toBeTruthy();
    expect((await request.post('/api/auth/login', {
      data: { username: name, password: NEW_PASSWORD },
    })).status()).toBe(401);
    expect((await request.post('/api/auth/login', {
      data: { username: name, password: 'RoamTab-Third-2026!' },
    })).ok()).toBeTruthy();
  });

  test('账号数据隔离：新账号看不到他人图标，管理员可管理账号', async ({ request }) => {
    test.skip(!adminUsername, '需要先由前一个用例创建首个管理员账号');
    const adminLogin = await request.post('/api/auth/login', {
      data: { username: adminUsername, password: PASSWORD },
    });
    expect(adminLogin.ok()).toBeTruthy();
    const adminToken = ((await adminLogin.json()) as { token: string }).token;
    const asAdmin = { Authorization: `Bearer ${adminToken}` };

    const created = await request.post('/api/nodes', {
      headers: asAdmin,
      data: { name: 'AdminOnly', type: 'link', url: 'https://example.com' },
    });
    expect(created.status()).toBe(201);
    const adminNode = (await created.json()) as { id: string };

    // 新注册的普通成员看不到管理员的图标，且拥有自己的一份初始图标
    const memberName = uniqueName('member');
    const member = await register(request, memberName);
    expect(member.user.username).toBe(memberName);
    const asMember = { Authorization: `Bearer ${member.token}` };
    const memberNodes = (await (await request.get('/api/nodes', { headers: asMember })).json()) as Array<{
      id: string;
      name: string;
    }>;
    expect(memberNodes.some((n) => n.name === 'AdminOnly')).toBe(false);
    expect(memberNodes.length).toBeGreaterThanOrEqual(20);
    expect((await request.get(`/api/nodes/${adminNode.id}`, { headers: asMember })).status()).toBe(404);
    // 普通成员不能访问管理员接口
    expect((await request.get('/api/auth/users', { headers: asMember })).status()).toBe(403);

    // 管理员可查看账号列表、禁用/启用成员、重置恢复码、创建与删除账号
    const usersRes = await request.get('/api/auth/users', { headers: asAdmin });
    expect(usersRes.ok()).toBeTruthy();
    const { users } = (await usersRes.json()) as {
      users: Array<{ id: string; username: string; role: string; disabled: boolean; nodeCount: number }>;
    };
    const adminRow = users.find((u) => u.username === adminUsername);
    const memberRow = users.find((u) => u.username === memberName);
    expect(adminRow?.role).toBe('admin');
    expect(adminRow?.nodeCount).toBeGreaterThanOrEqual(20);
    expect(memberRow?.role).toBe('user');
    expect(memberRow?.nodeCount).toBeGreaterThanOrEqual(20);

    expect((await request.patch(`/api/auth/users/${memberRow!.id}`, {
      headers: asAdmin,
      data: { disabled: true },
    })).ok()).toBeTruthy();
    // 禁用后旧会话立即失效、且无法重新登录
    expect((await request.get('/api/nodes', { headers: asMember })).status()).toBe(401);
    expect((await request.post('/api/auth/login', {
      data: { username: memberName, password: PASSWORD },
    })).status()).toBe(403);
    expect((await request.patch(`/api/auth/users/${memberRow!.id}`, {
      headers: asAdmin,
      data: { disabled: false },
    })).ok()).toBeTruthy();

    const reset = await request.post(`/api/auth/users/${memberRow!.id}/recovery-code`, { headers: asAdmin });
    expect(reset.ok()).toBeTruthy();
    expect(((await reset.json()) as { recoveryCode: string }).recoveryCode).toBeTruthy();

    // 管理员新建成员 → 可用新密码登录且工作区独立 → 管理员删除后无法登录
    const extraName = uniqueName('extra');
    const createdUser = await request.post('/api/auth/users', {
      headers: asAdmin,
      data: { username: extraName, password: PASSWORD, displayName: 'Extra' },
    });
    expect(createdUser.status()).toBe(201);
    const extra = (await createdUser.json()) as { user: { id: string }; recoveryCode: string };
    expect(extra.recoveryCode).toBeTruthy();

    const extraLogin = await request.post('/api/auth/login', {
      data: { username: extraName, password: PASSWORD },
    });
    expect(extraLogin.ok()).toBeTruthy();
    const extraToken = ((await extraLogin.json()) as { token: string }).token;
    const extraNodes = (await (await request.get('/api/nodes', {
      headers: { Authorization: `Bearer ${extraToken}` },
    })).json()) as unknown[];
    expect(extraNodes.length).toBeGreaterThanOrEqual(20);

    expect((await request.delete(`/api/auth/users/${extra.user.id}`, { headers: asAdmin })).ok()).toBeTruthy();
    expect((await request.post('/api/auth/login', {
      data: { username: extraName, password: PASSWORD },
    })).status()).toBe(401);
  });

  test('前端弹窗：强制登录 → 注册（展示恢复码）→ 保持登录 → 退出', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByText('RoamTab 账号')).toBeVisible();
    await expect(page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true })).toHaveCount(0);

    await page.getByRole('button', { name: '注册', exact: true }).click();
    const name = uniqueName('ui');
    await page.getByPlaceholder('例如 admin').fill(name);
    await page.getByPlaceholder('设置密码').fill(PASSWORD);
    await page.getByPlaceholder('再次输入密码').fill(PASSWORD);
    await page.getByRole('button', { name: '创建账号' }).click();

    await expect(page.getByText('请妥善保存恢复码（仅显示一次）')).toBeVisible();
    await expect(page.getByText('我已保存')).toBeVisible();
    await page.getByText('我已保存').click();
    await expect(page.getByText(`已登录：${name}（${name}）`)).toBeVisible();

    await page.reload();
    await expect(page.locator('[data-tile]').first()).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.locator('[data-side-rail] button[aria-label="账号"]').click();
    await expect(page.getByText('账号中心')).toBeVisible();
    await page.getByRole('button', { name: '退出登录' }).click();
    await expect(page.getByText('RoamTab 账号')).toBeVisible({ timeout: 10_000 });
  });
});
