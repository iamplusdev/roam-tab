import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const ORIGIN = 'http://127.0.0.1:3100';

test.describe('RoamTab 核心链路', () => {
  test('首屏渲染：侧栏、网格、时钟、网络标识、favicon', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(/RoamTab/);
    await expect(page.locator('[data-side-rail]')).toBeVisible();
    await expect(page.locator('[data-grid="root"]')).toBeVisible();
    await expect(page.locator('[data-tile]').first()).toBeVisible();
    await expect(page.locator('[data-network-env]')).toBeAttached();
    const icons = await page.locator('link[rel*="icon"]').count();
    expect(icons).toBeGreaterThan(0);
  });

  test('API 边界：health 放行、跨源写被拒、同源写放行', async ({ request }) => {
    const health = await request.get('/api/health');
    expect(health.ok()).toBeTruthy();

    const blocked = await request.post('/api/backups', {
      headers: { Origin: 'https://evil.example.com' },
    });
    expect(blocked.status()).toBe(403);

    const allowed = await request.post('/api/backups', { headers: { Origin: ORIGIN } });
    expect(allowed.status()).toBe(201);
    const summary = await allowed.json();
    const removed = await request.delete(`/api/backups/${summary.id}`);
    expect(removed.ok()).toBeTruthy();
  });

  test('导出不含 WebDAV 密码，设置写入与读取脱敏', async ({ request }) => {
    const secret = `e2e-secret-${Date.now()}`;
    const saved = await request.put('/api/settings', { data: { webdavPassword: secret } });
    expect(saved.ok()).toBeTruthy();
    expect(JSON.stringify(await saved.json())).not.toContain(secret);

    const settings = await request.get('/api/settings');
    expect(JSON.stringify(await settings.json())).not.toContain(secret);
    const bundle = await request.get('/api/export');
    expect(JSON.stringify(await bundle.json())).not.toContain(secret);
  });

  test('右键菜单：单地址直接执行、多地址才有二级菜单', async ({ page, request }) => {
    const single = await request.post('/api/nodes', {
      data: { name: 'E2E 单地址', type: 'link', url: 'https://example.com', network: 'public4' },
    });
    const singleNode = await single.json();
    const multi = await request.post('/api/nodes', {
      data: {
        name: 'E2E 多地址', type: 'link', url: 'https://example.com', network: 'public4',
        urls: { lan: 'http://192.168.1.10:8080', mesh: 'http://100.64.0.10:8080' },
      },
    });
    const multiNode = await multi.json();

    await page.goto('/');
    await expect(page.locator(`[data-tile="${singleNode.id}"]`)).toBeVisible();
    await page.locator(`[data-tile="${singleNode.id}"]`).click({ button: 'right' });
    await expect(page.getByRole('menu')).toBeVisible();
    await expect(page.locator('[data-submenu-parent]')).toHaveCount(0);
    await expect(page.getByRole('menu').getByText('打开', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');

    await page.locator(`[data-tile="${multiNode.id}"]`).click({ button: 'right' });
    await expect(page.locator('[data-submenu-parent="open"]')).toBeVisible();
    await page.locator('[data-submenu-parent="open"]').hover();
    await expect(page.locator('[data-submenu="open"]')).toBeVisible();
  });

  test('畸形写请求被 JSON Schema 拒绝', async ({ request }) => {
    const badNode = await request.post('/api/nodes', {
      data: { name: { evil: true }, type: 'link' },
    });
    expect(badNode.status()).toBe(400);
    expect((await badNode.json()).error).toContain('请求参数不合法');

    const badReorder = await request.post('/api/nodes/reorder', { data: { items: 'oops' } });
    expect(badReorder.status()).toBe(400);

    const badImport = await request.post('/api/import', { data: { schemaVersion: 2, nodes: [] } });
    expect(badImport.status()).toBe(400);
  });

  test('按需加载：首屏只取主包，打开弹窗后才加载对应 chunk', async ({ page }) => {
    const chunks: string[] = [];
    page.on('request', (r) => {
      if (/\/assets\/.*\.js/.test(r.url())) chunks.push(new URL(r.url()).pathname);
    });
    await page.goto('/');
    await expect(page.locator('[data-tile]').first()).toBeVisible();
    expect(chunks.some((c) => c.includes('SettingsDialog'))).toBe(false);
    expect(chunks.some((c) => c.includes('AddIconDialog'))).toBe(false);
    expect(chunks.some((c) => c.includes('brand-icons'))).toBe(false);

    await page.locator('[data-side-rail] button[aria-label="关于 RoamTab"]').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(chunks.some((c) => c.includes('SettingsDialog'))).toBe(true);
    await page.locator('button[aria-label="关闭设置"]').click();

    await page.locator('button').filter({ hasText: '添加图标' }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByText(/内置 \d+ 个站点/)).toBeVisible();
    expect(chunks.some((c) => c.includes('AddIconDialog'))).toBe(true);
    // 网址导航卡片使用站点品牌图标，此时才加载品牌 chunk
    await expect.poll(() => chunks.some((c) => c.includes('brand-icons'))).toBe(true);
  });

  test('上传图标：哈希去重、节点引用与静态资源读取', async ({ page, request }) => {
    const data = `data:image/png;base64,${readFileSync('apps/web/public/favicon-16.png').toString('base64')}`;
    const up = await request.post('/api/icons', { data: { filename: 'e2e.png', mime: 'image/png', data } });
    expect(up.status()).toBe(201);
    const { ref } = await up.json();
    expect(ref).toMatch(/^[a-f0-9]{64}\.png$/);

    const img = await request.get(`/api-icons/${ref}`);
    expect(img.status()).toBe(200);
    expect(img.headers()['content-type']).toContain('image/png');
    expect(img.headers()['cache-control']).toContain('immutable');

    const created = await request.post('/api/nodes', {
      data: {
        name: 'E2E 上传图标', type: 'link', url: 'https://example.com',
        iconType: 'upload', iconRef: ref,
      },
    });
    const node = await created.json();
    await page.goto('/');
    const icon = page.locator(`[data-tile="${node.id}"] img`);
    await expect(icon).toBeVisible();
    expect(await icon.getAttribute('src')).toContain(ref);

    const bad = await request.post('/api/icons', { data: { mime: 'text/html', data: 'PGh0bWw+' } });
    expect(bad.status()).toBe(400);
  });

  test('PWA 与离线快照：资源可用、API 中断时仍能渲染', async ({ page, request }) => {
    const manifest = await request.get('/manifest.webmanifest');
    expect(manifest.ok()).toBeTruthy();
    expect((await manifest.json()).name).toContain('RoamTab');
    const sw = await request.get('/sw.js');
    expect(sw.ok()).toBeTruthy();

    await page.goto('/');
    await expect(page.locator('[data-tile]').first()).toBeVisible();
    // 模拟自托管服务停机：所有 API 请求失败，页面应回退到最近一次本地快照
    await page.route('**/api/**', (route) => route.abort());
    await page.reload();
    await expect(page.getByText('当前离线', { exact: false })).toBeVisible();
    await expect(page.locator('[data-tile]').first()).toBeVisible();
  });

  test('状态推送：另一端写操作后页面自动刷新（无需轮询）', async ({ page, request }) => {
    await page.goto('/');
    await expect(page.locator('[data-tile]').first()).toBeVisible();
    // 等待 SSE 连接建立
    await page.waitForTimeout(500);
    const created = await request.post('/api/nodes', {
      data: { name: 'E2E 推送节点', type: 'link', url: 'https://example.com' },
    });
    const node = await created.json();
    await expect(page.locator(`[data-tile="${node.id}"]`)).toBeVisible({ timeout: 10_000 });
  });

  test('搜索栏与设置中心可交互', async ({ page }) => {
    await page.goto('/');
    const search = page.getByPlaceholder('搜索或输入网址');
    await expect(search).toBeVisible();
    await search.fill('RoamTab E2E');
    await expect(search).toHaveValue('RoamTab E2E');

    await page.locator('[data-side-rail] button[aria-label="关于 RoamTab"]').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.locator('[data-active-tab="true"]').first()).toBeVisible();
    await page.locator('button[aria-label="关闭设置"]').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});
