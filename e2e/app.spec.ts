import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const ORIGIN = 'http://127.0.0.1:3100';

/** 1×1 透明 PNG，用于验证抓取结果的魔数校验与静态资源回读 */
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64',
);

test.describe('RoamTab 核心链路', () => {
  test('初始图标：空库 seed 为热门分类前 20 项', async ({ request }) => {
    const res = await request.get('/api/nodes');
    expect(res.ok()).toBeTruthy();
    const nodes = (await res.json()) as Array<{ id: string; name: string; icon_name?: string }>;
    const seeds = nodes.filter((n) => n.id.startsWith('seed-'));
    expect(seeds).toHaveLength(20);
    const names = seeds.map((n) => n.name);
    expect(names).toContain('ChatGPT');
    expect(names).toContain('GitHub');
    expect(names).toContain('YouTube');
    // 旧的 14 项 seed 不再出现
    expect(names).not.toContain('Figma');
    expect(names).not.toContain('Vercel');
  });

  test('按网址抓取图标：解析页面 favicon、校验魔数并落本地', async ({ request }) => {
    const server = createServer((req, res) => {
      if (req.url === '/icon.png') {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(TINY_PNG);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html><head><link rel="icon" href="/icon.png"></head><body>test</body></html>');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    try {
      const res = await request.post('/api/icons/fetch', { data: { url: `http://127.0.0.1:${port}/` } });
      expect(res.ok()).toBeTruthy();
      const body = (await res.json()) as { ref: string; mime: string; sourceUrl: string };
      expect(body.mime).toBe('image/png');
      expect(body.sourceUrl).toBe(`http://127.0.0.1:${port}/icon.png`);
      const icon = await request.get(`/api-icons/${body.ref}`);
      expect(icon.ok()).toBeTruthy();
      expect(await icon.body()).toEqual(TINY_PNG);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('按网址抓取图标：拒绝危险协议与云元数据地址', async ({ request }) => {
    const file = await request.post('/api/icons/fetch', { data: { url: 'file:///etc/passwd' } });
    expect(file.status()).toBe(400);
    const meta = await request.post('/api/icons/fetch', { data: { url: 'http://169.254.169.254/latest/meta-data' } });
    expect(meta.status()).toBe(400);
    const junk = await request.post('/api/icons/fetch', { data: { url: 'not-a-url' } });
    expect(junk.status()).toBe(400);
  });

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
    // 初始 20 个图标即热门站点品牌，品牌 chunk 属首屏必需；这里只断言弹窗未加载
    await expect.poll(() => chunks.some((c) => c.includes('brand-icons'))).toBe(true);

    await page.locator('[data-side-rail] button[aria-label="关于 RoamTab"]').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(chunks.some((c) => c.includes('SettingsDialog'))).toBe(true);
    await page.locator('button[aria-label="关闭设置"]').click();

    await page.locator('button').filter({ hasText: '添加图标' }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByText(/内置 \d+ 个站点/)).toBeVisible();
    expect(chunks.some((c) => c.includes('AddIconDialog'))).toBe(true);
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

  test('主题/壁纸：上传本地图片并应用到背景', async ({ page, request }) => {
    await page.goto('/');
    await page.locator('[data-side-rail] button[aria-label="关于 RoamTab"]').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('navigation', { name: '设置分区' }).getByRole('button', { name: '主题/壁纸' }).click();

    await page
      .locator('input[type="file"][aria-label="上传壁纸图片"]')
      .setInputFiles({ name: 'wall.png', mimeType: 'image/png', buffer: TINY_PNG });
    await expect(page.getByText('壁纸已上传并应用')).toBeVisible();

    const settings = (await (await request.get('/api/settings')).json()) as {
      wallpaper: { imageUrl: string };
    };
    expect(settings.wallpaper.imageUrl).toMatch(/^\/api-wallpapers\/[a-f0-9]{64}\.png$/);
    const served = await request.get(settings.wallpaper.imageUrl);
    expect(served.ok()).toBeTruthy();
    expect(await served.body()).toEqual(TINY_PNG);

    await page.locator('button[aria-label="关闭设置"]').click();
    await expect(page.locator(`img[src="${settings.wallpaper.imageUrl}"]`)).toBeVisible();

    // 还原设置，避免污染后续用例
    await request.put('/api/settings', { data: { wallpaper: { imageUrl: '' } } });
  });

  test('浏览器书签导入：解析书签 HTML 并按根级图标追加', async ({ page, request }) => {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
  <DT><H3 ADD_DATE="1">工作</H3>
  <DL><p>
    <DT><A HREF="https://bookmark-a.example.com/" ADD_DATE="1">书签 A</A>
    <DT><A HREF="https://bookmark-b.example.com/path?q=1">书签 B &amp; 标题</A>
  </DL><p>
  <DT><A HREF="javascript:alert(1)">危险脚本</A>
  <DT><A HREF="https://bookmark-a.example.com/" ADD_DATE="2">重复的书签 A</A>
</DL><p>`;
    await page.goto('/');
    await page.locator('[data-side-rail] button[aria-label="关于 RoamTab"]').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page
      .getByRole('navigation', { name: '设置分区' })
      .getByRole('button', { name: '备份与恢复' })
      .click();

    const fileInput = page.locator('input[type="file"][accept="text/html,.html,.htm"]');
    await fileInput.setInputFiles({ name: 'bookmarks.html', mimeType: 'text/html', buffer: Buffer.from(html) });
    await expect(page.getByText('书签导入完成：新增 2 个图标，跳过 0 个')).toBeVisible();

    const res = await request.get('/api/nodes');
    const nodes = (await res.json()) as Array<{ name: string; url?: string; type: string; parent_id?: string }>;
    const imported = nodes.filter((n) => n.name === '书签 A' || n.name === '书签 B & 标题');
    expect(imported.map((n) => n.url).sort()).toEqual([
      'https://bookmark-a.example.com/',
      'https://bookmark-b.example.com/path?q=1',
    ]);
    expect(nodes.some((n) => n.url?.startsWith('javascript:'))).toBe(false);
    expect(nodes.filter((n) => n.url === 'https://bookmark-a.example.com/')).toHaveLength(1);
  });

  test('容器发现：勾选多个容器批量添加为图标，默认地址按主机与已发布端口生成', async ({ page }) => {
    const now = Date.now();
    const captured: Array<{ id: string; body: Record<string, unknown> }> = [];
    const scan = {
      ok: true,
      discoveredAt: now,
      items: [
        { containerId: 'c-nextcloud', name: 'nextcloud', ports: [{ private: 80, public: 8080, type: 'tcp' }], discoveredAt: now },
        { containerId: 'c-jellyfin', name: 'jellyfin', ports: [{ private: 8096, public: 8096, type: 'tcp' }], discoveredAt: now },
        { containerId: 'c-db', name: 'internal-db', ports: [{ private: 5432, type: 'tcp' }], discoveredAt: now },
      ],
    };
    await page.route('**/api/scan/containers**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(scan) }),
    );
    await page.route('**/api/discoveries/*/pin', async (route) => {
      const req = route.request();
      const parts = new URL(req.url()).pathname.split('/');
      const id = decodeURIComponent(parts[parts.length - 2] ?? '');
      captured.push({ id, body: req.postDataJSON() as Record<string, unknown> });
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ id: `tmp-${id}`, name: id, type: 'link', url: 'https://example.com' }),
      });
    });

    await page.goto('/#dock');
    await expect(page.getByRole('heading', { name: 'Docker 容器发现' })).toBeVisible();
    await expect(page.getByText('3 个容器')).toBeVisible();

    // 未发布端口的容器也能选中，但进入批量弹窗后需要手动填写地址
    await page.getByLabel('选择容器 nextcloud').check();
    await page.getByLabel('选择容器 jellyfin').check();
    await page.getByLabel('选择容器 internal-db').check();
    await expect(page.getByRole('button', { name: '批量添加 (3)' })).toBeEnabled();

    // 取消勾选无发布端口的容器后批量添加 2 个
    await page.getByLabel('选择容器 internal-db').uncheck();
    await expect(page.getByRole('button', { name: '批量添加 (2)' })).toBeVisible();
    await page.getByRole('button', { name: '批量添加 (2)' }).click();

    await expect(page.getByRole('heading', { name: '批量添加为图标' })).toBeVisible();
    const ncUrl = page.getByLabel('nextcloud 访问地址');
    const jfUrl = page.getByLabel('jellyfin 访问地址');
    await expect(ncUrl).toHaveValue('http://127.0.0.1:8080');
    await expect(jfUrl).toHaveValue('http://127.0.0.1:8096');

    // 手动修改其中一条地址，另一条保持自动生成
    await ncUrl.fill('https://cloud.example.com');
    await page.getByRole('button', { name: '添加 2 个图标' }).click();

    await expect(page.getByRole('heading', { name: '批量添加为图标' })).toHaveCount(0);
    expect(captured).toHaveLength(2);
    const byId = new Map(captured.map((c) => [c.id, c.body]));
    expect(byId.get('c-nextcloud')?.url).toBe('https://cloud.example.com');
    expect(byId.get('c-jellyfin')?.url).toBe('http://127.0.0.1:8096');
    expect(byId.get('c-jellyfin')?.name).toBe('jellyfin');
    expect(byId.get('c-jellyfin')?.iconType).toBe('builtin');
     expect(byId.get('c-jellyfin')?.network).toBe('lan');
  });

  test('网络配置：探测配置地址，外网子域名免端口、批量/自定义添加', async ({ page, request }) => {
    await request.put('/api/settings', {
      data: { network: { lan: '192.168.50.10', public4: 'v4.example.com', public6: 'v6.example.com' } },
    });
    try {
      const probed: string[] = [];
      await page.route('http://192.168.50.10/**', async (route) => {
        probed.push(route.request().url());
        await route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' });
      });
      await page.route('https://v4.example.com/**', async (route) => {
        probed.push(route.request().url());
        await route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' });
      });
      await page.route('https://v6.example.com/**', async (route) => {
        probed.push(route.request().url());
        await route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' });
      });

      await page.goto('/');
      await expect(page.locator('[data-tile]').first()).toBeVisible();
      // 网络检测会探测网络配置中填写的地址
      await expect.poll(() => probed.includes('https://v4.example.com/')).toBe(true);
      await expect(page.locator('[data-network-env]')).toHaveAttribute('data-network-env', /^(lan|public4)$/);

      // 设置中心 → 网络配置：展示配置值，修改后失焦自动保存并归一化
      await page.evaluate(() => {
        window.dispatchEvent(new CustomEvent('roamtab:open-settings', { detail: { section: 'network' } }));
      });
      const lanInput = page.getByLabel('局域网地址');
      await expect(lanInput).toHaveValue('192.168.50.10');
      await expect(page.getByLabel('外网V4地址')).toHaveValue('v4.example.com');
      await lanInput.fill('192.168.50.20:3001');
      await lanInput.blur();
      await expect
        .poll(async () => {
          const res = await request.get('/api/settings');
          return ((await res.json()) as { network?: { lan?: string } }).network?.lan;
        })
        .toBe('http://192.168.50.20:3001');
      await expect(page.getByText('已保存', { exact: false }).first()).toBeVisible();

      // 容器发现批量添加：默认使用配置的局域网地址，切换范围同步更换基础地址
      const now = Date.now();
      const captured: Array<{ id: string; body: Record<string, unknown> }> = [];
      const scan = {
        ok: true,
        discoveredAt: now,
        items: [
          { containerId: 'c-nextcloud', name: 'nextcloud', ports: [{ private: 80, public: 8080, type: 'tcp' }], discoveredAt: now },
          { containerId: 'c-jellyfin', name: 'jellyfin', ports: [{ private: 8096, public: 8096, type: 'tcp' }], discoveredAt: now },
        ],
      };
      await page.route('**/api/scan/containers**', (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(scan) }),
      );
      await page.route('**/api/discoveries/*/pin', async (route) => {
        const req = route.request();
        const parts = new URL(req.url()).pathname.split('/');
        const id = decodeURIComponent(parts[parts.length - 2] ?? '');
        captured.push({ id, body: req.postDataJSON() as Record<string, unknown> });
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ id: `tmp-${id}`, name: id, type: 'link', url: 'https://example.com' }),
        });
      });

      await page.locator('nav[aria-label="设置分区"]').getByRole('button', { name: '容器发现' }).click();
      await expect(page.getByText('2 个容器')).toBeVisible();
      await page.getByLabel('选择容器 nextcloud').check();
      await page.getByLabel('选择容器 jellyfin').check();
      await page.getByRole('button', { name: '批量添加 (2)' }).click();
      await expect(page.getByRole('heading', { name: '批量添加为图标' })).toBeVisible();
      // 配置地址带端口（RoamTab 端口）时，添加容器使用配置主机 + 容器已发布端口
      await expect(page.getByLabel('nextcloud 访问地址')).toHaveValue('http://192.168.50.20:8080');
      await expect(page.getByLabel('jellyfin 访问地址')).toHaveValue('http://192.168.50.20:8096');

      // 外网走子域名反代：端口无需填写，也不自动追加容器已发布端口
      await page.getByRole('button', { name: '外网V4', exact: true }).click();
      await expect(page.getByLabel('nextcloud 访问地址')).toHaveValue('https://v4.example.com');
      await expect(page.getByLabel('jellyfin 访问地址')).toHaveValue('https://v4.example.com');

      // 子域名反代地址后手动补充剩余路径，提交并校验网络范围
      await page.getByLabel('nextcloud 访问地址').fill('https://v4.example.com/nas');
      await page.getByRole('button', { name: '添加 2 个图标' }).click();
      await expect(page.getByRole('heading', { name: '批量添加为图标' })).toHaveCount(0);
      expect(captured).toHaveLength(2);
      const byId = new Map(captured.map((c) => [c.id, c.body]));
      expect(byId.get('c-nextcloud')?.url).toBe('https://v4.example.com/nas');
      expect(byId.get('c-nextcloud')?.network).toBe('public4');
      expect(byId.get('c-jellyfin')?.url).toBe('https://v4.example.com');
      // 容器扫描添加：局域网/组网替换为容器端口，外网V4/V6 保持子域名反代地址
      expect(byId.get('c-nextcloud')?.urls).toEqual({
        lan: 'http://192.168.50.20:8080',
        public4: 'https://v4.example.com/nas',
        public6: 'https://v6.example.com',
      });
      expect(byId.get('c-jellyfin')?.urls).toEqual({
        lan: 'http://192.168.50.20:8096',
        public4: 'https://v4.example.com',
        public6: 'https://v6.example.com',
      });

      // 自定义添加图标：四个网络环境地址默认为空，不预填配置地址；切换范围也不自动填充
      await page.locator('button[aria-label="关闭设置"]').click();
      await page.locator('button').filter({ hasText: '添加图标' }).first().click();
      await page.getByRole('button', { name: '自定义', exact: true }).click();
      const nodeUrl = page.getByLabel('访问地址');
      await expect(nodeUrl).toHaveValue('');
      await expect(page.locator('[aria-label="地址网络范围"] button[title*="已填写"]')).toHaveCount(0);
      await page.getByRole('button', { name: '局域网', exact: true }).click();
      await expect(nodeUrl).toHaveValue('');
      // 需要时可手动点击「填入网络配置地址」，或自行填写完整地址
      await page.getByRole('button', { name: '填入网络配置地址' }).click();
      await expect(nodeUrl).toHaveValue('http://192.168.50.20:3001');
      await nodeUrl.fill('http://192.168.50.20:8080/files');
      await expect(nodeUrl).toHaveValue('http://192.168.50.20:8080/files');
      await page.keyboard.press('Escape');
    } finally {
      await request.put('/api/settings', {
        data: { network: { public4: '', public6: '', lan: '', mesh: '' } },
      });
    }
  });

  test('网络检测：探测不到局域网地址时按客户端 IP 识别当前网络', async ({ page, request }) => {
    await request.put('/api/settings', {
      data: { network: { lan: 'http://192.168.2.11:3001', public4: 'https://v4.example.com' } },
    });
    try {
      // 模拟 HTTPS 页面被混合内容限制拦截局域网 http 探测，同时外网地址可达
      const probed: string[] = [];
      await page.route('http://192.168.2.11:3001/**', (route) => route.abort());
      await page.route('https://v4.example.com/**', async (route) => {
        probed.push(route.request().url());
        await route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' });
      });
      // 服务端观测到客户端与服务端处于同一局域网网段
      await page.route('**/api/network/client**', (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ips: ['192.168.2.50'] }) }),
      );

      await page.goto('/');
      await expect(page.locator('[data-tile]').first()).toBeVisible();
      await expect.poll(() => probed.includes('https://v4.example.com/')).toBe(true);
      // 即使外网地址可达，也优先按客户端地址识别为局域网，并用本次请求耗时兜底延迟
      await expect(page.locator('[data-network-env]')).toHaveAttribute('data-network-env', 'lan');
      await expect(page.locator('[data-network-env]')).toHaveAttribute('data-network-latency', /\d+/);

      await page.locator('[data-network-env]').click();
      await expect(page.getByText('自动识别：局域网 · 按客户端地址')).toBeVisible();
    } finally {
      await request.put('/api/settings', {
        data: { network: { public4: '', public6: '', lan: '', mesh: '' } },
      });
    }
  });

  test('网络扫描：点击图标优先使用当前检测网络环境的地址', async ({ page, request }) => {
    await request.put('/api/settings', {
      data: { network: { lan: 'http://192.168.60.10:3001', public4: 'https://fast.example.com' } },
    });
    const created = await request.post('/api/nodes', {
      data: {
        name: 'E2E 环境选择',
        type: 'link',
        url: 'https://fast.example.com',
        network: 'public4',
        urls: { lan: 'http://192.168.60.10:8096', public4: 'https://fast.example.com' },
      },
    });
    const node = (await created.json()) as { id: string };
    try {
      // 局域网与可达外网V4 同时可达：当前检测环境为局域网（即使外网延迟更低），点击图标应打开局域网地址
      await page.route(/^http:\/\/192\.168\.60\.10(:\d+)?\/.*/, async (route) => {
        await new Promise((r) => setTimeout(r, 350));
        await route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' });
      });
      await page.route('https://fast.example.com/**', async (route) => {
        await new Promise((r) => setTimeout(r, 10));
        await route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' });
      });
      await page.goto('/');
      await expect(page.locator(`[data-tile="${node.id}"]`)).toBeVisible();
      await expect
        .poll(async () => Number(await page.locator('[data-network-env]').getAttribute('data-network-latency')))
        .toBeGreaterThan(200);
      await expect(page.locator('[data-network-env]')).toHaveAttribute('data-network-env', 'lan');
      await page.evaluate(() => {
        const win = window as unknown as { __opened: string[] };
        win.__opened = [];
        window.open = ((url?: string | URL) => {
          win.__opened.push(String(url));
          return null;
        }) as typeof window.open;
      });
      await page.locator(`[data-tile="${node.id}"]`).click();
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened.length))
        .toBe(1);
      const opened = await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened[0]);
      expect(opened).toMatch(/^http:\/\/192\.168\.60\.10:8096\/?$/);

      // 右键「打开」与点击图标一致：同样按当前检测环境（局域网）打开
      await page.locator(`[data-tile="${node.id}"]`).click({ button: 'right' });
      await expect(page.locator('[data-open-picked]')).toContainText('局域网');
      await page.locator('[data-open-picked]').click();
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened.length))
        .toBe(2);
      const openedByMenu = await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened[1]);
      expect(openedByMenu).toMatch(/^http:\/\/192\.168\.60\.10:8096\/?$/);
    } finally {
      await request.delete(`/api/nodes/${node.id}`);
      await request.put('/api/settings', {
        data: { network: { public4: '', public6: '', lan: '', mesh: '' } },
      });
    }
  });

  test('图标背景：自定义背景可调为透明并持久化', async ({ page, request }) => {
    await request.put('/api/settings', {
      data: { icons: { background: 'auto', backgroundColor: '#ffffff', backgroundOpacity: 1 } },
    });
    try {
      await page.goto('/');
      const tile = page.locator('[data-tile]').first();
      await expect(tile).toBeVisible();
      const iconBox = tile.locator('[data-icon-box] > *').first();

      await page.locator('[data-side-rail] button[aria-label="设置"]').click();
      const dialog = page.getByRole('dialog');
      await dialog
        .getByRole('navigation', { name: '设置分区' })
        .getByRole('button', { name: '图标', exact: true })
        .click();
      await dialog.getByRole('button', { name: '自定义', exact: true }).click();
      await dialog.getByRole('button', { name: '透明', exact: true }).click();

      await expect
        .poll(async () => {
          const body = (await (await request.get('/api/settings')).json()) as {
            icons?: { background?: string; backgroundOpacity?: number };
          };
          return `${body.icons?.background}:${body.icons?.backgroundOpacity}`;
        })
        .toBe('custom:0');

      await expect(iconBox).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    } finally {
      await request.put('/api/settings', {
        data: { icons: { background: 'auto', backgroundColor: '#ffffff', backgroundOpacity: 1 } },
      });
    }
  });

  test('拖拽：自由移动不误合并，拖到文件夹直接移入，右键合并为文件夹', async ({ page, request }) => {
    const mk = async (data: Record<string, unknown>) => {
      const res = await request.post('/api/nodes', { data });
      expect(res.ok()).toBeTruthy();
      return (await res.json()) as { id: string; orderIndex: number };
    };
    const a = await mk({ name: '拖拽A', type: 'link', url: 'https://a.example.com' });
    const b = await mk({ name: '拖拽B', type: 'link', url: 'https://b.example.com' });
    const c = await mk({ name: '拖拽C', type: 'link', url: 'https://c.example.com' });
    const folder = await mk({ name: '拖拽文件夹', type: 'folder', isExpanded: false });
    // 额外创建一个图标后删除，留出同一行中间的空格子用于验证自由落位
    const gap = await mk({ name: '拖拽空位', type: 'link', url: 'https://gap.example.com' });
    let mergedId: string | null = null;
    const center = async (id: string) => {
      const box = await page.locator(`[data-tile="${id}"] [data-icon-box]`).boundingBox();
      if (!box) throw new Error('图标不可见');
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const dragTo = async (fromId: string, to: { x: number; y: number }) => {
      const from = await center(fromId);
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + 12, from.y, { steps: 3 });
      await page.mouse.move(to.x, to.y, { steps: 8 });
    };
    const listNodes = async () =>
      (await (await request.get('/api/nodes')).json()) as Array<{
        id: string;
        type: string;
        name: string;
        parentId: string | null;
        orderIndex: number;
      }>;
    try {
      // 视口加高：图标盒子至少能容下第三行空白区，用于验证拖到空白新行
      await page.setViewportSize({ width: 1280, height: 1100 });
      await page.goto('/');
      await expect(page.locator(`[data-tile="${a.id}"]`)).toBeVisible();
      // 记录空位原坐标后删除该图标，网格保留空格子
      await expect(page.locator(`[data-tile="${gap.id}"]`)).toBeVisible();
      const gapCenter = await center(gap.id);
      await request.delete(`/api/nodes/${gap.id}`);
      await expect(page.locator(`[data-tile="${gap.id}"]`)).toHaveCount(0);
      const before = await listNodes();
      const orderA = before.find((n) => n.id === a.id)!.orderIndex;

      // 拖到另一个链接图标上并停留 1.2s 后松手：只移动位置，不合并为文件夹
      await dragTo(a.id, await center(b.id));
      await expect(page.getByText('松开移动到此')).toBeVisible({ timeout: 2000 });
      // 拖拽提示：整格半透明占位底（盒子大小）+ 图标位置虚影；原位同样显示占位底与图标虚影
      await expect(page.locator('[data-drop-hint]')).toHaveCSS('opacity', '1');
      const dragVisual = await page.evaluate(() => {
        const frame = document.querySelector<HTMLElement>('[data-drop-hint-frame]')!.getBoundingClientRect();
        const ghostEl = document.querySelector<HTMLElement>('[data-drop-hint-ghost]')!;
        const ghost = ghostEl.getBoundingClientRect();
        const source = document.querySelector<HTMLElement>('[data-drag-source]')!.getBoundingClientRect();
        return {
          frameW: frame.width,
          frameH: frame.height,
          ghostW: ghost.width,
          ghostH: ghost.height,
          ghostHasIcon: Boolean(ghostEl.querySelector('[data-icon-box]')),
          sourceW: source.width,
          sourceH: source.height,
        };
      });
      expect(dragVisual.ghostHasIcon).toBe(true);
      // 盒子边框是整格（图标 + 名称区域），比图标虚影更高；图标虚影与图标本身等宽
      expect(dragVisual.frameW).toBeGreaterThanOrEqual(dragVisual.ghostW);
      expect(dragVisual.frameH).toBeGreaterThan(dragVisual.ghostH);
      expect(dragVisual.sourceW).toBeGreaterThanOrEqual(dragVisual.ghostW);
      expect(dragVisual.sourceH).toBeGreaterThanOrEqual(dragVisual.ghostH);
      // 浮起的拖拽虚影是柔和的半透明占位底（盒子 = 图标 + 名称区域），比图标本身更高，且不用虚线边框
      const dragGhost = await page.evaluate(() => {
        const el = document.querySelector<HTMLElement>('[data-drag-ghost]')!;
        const cs = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        const icon = el.querySelector<HTMLElement>('[data-icon-box]')!.getBoundingClientRect();
        return {
          borderWidth: parseFloat(cs.borderTopWidth),
          w: rect.width,
          h: rect.height,
          iconW: icon.width,
          iconH: icon.height,
        };
      });
      expect(dragGhost.borderWidth).toBe(0);
      expect(dragGhost.w).toBeGreaterThanOrEqual(dragGhost.iconW);
      expect(dragGhost.h).toBeGreaterThan(dragGhost.iconH);
      await page.waitForTimeout(1200);
      await page.mouse.up();
      await page.waitForTimeout(400);
      let nodes = await listNodes();
      expect(nodes.filter((n) => n.type === 'folder')).toHaveLength(1);
      expect(nodes.find((n) => n.id === a.id)?.parentId).toBeNull();
      expect(nodes.find((n) => n.id === b.id)?.parentId).toBeNull();
      expect(nodes.find((n) => n.id === a.id)?.orderIndex).not.toBe(orderA);

      // 拖到空白格子（自由布局）：放入被删除图标留下的空位，原格子保留为空
      await dragTo(c.id, gapCenter);
      await page.waitForTimeout(150);
      await page.mouse.up();
      await expect
        .poll(async () => (await listNodes()).find((n) => n.id === c.id)?.orderIndex)
        .toBe(gap.orderIndex);
      expect((await listNodes()).some((n) => n.id !== c.id && n.orderIndex === gap.orderIndex)).toBe(false);

      // 拖到已有行下方的空白新行：网格铺满图标盒子高度，空白行同样可以落位
      const blankRow = await page.evaluate(() => {
        const el = document.querySelector<HTMLElement>('[data-grid="root"]')!;
        const cs = getComputedStyle(el);
        const tracks = cs.gridTemplateColumns
          .split(' ')
          .map((v) => parseFloat(v))
          .filter((n) => Number.isFinite(n) && n > 0);
        const colW = tracks[0]!;
        const colGap = parseFloat(cs.columnGap) || 0;
        const rowH = parseFloat(cs.gridAutoRows);
        const rowGap = parseFloat(cs.rowGap) || 0;
        const r = el.getBoundingClientRect();
        const totalW = tracks.length * colW + (tracks.length - 1) * colGap;
        const offsetX = Math.max(0, (r.width - totalW) / 2);
        const usedBottom = Math.max(
          ...Array.from(document.querySelectorAll<HTMLElement>('[data-grid-item]')).map(
            (x) => x.getBoundingClientRect().bottom,
          ),
        );
        const row = Math.round((usedBottom - r.top) / (rowH + rowGap));
        const y = r.top + row * (rowH + rowGap) + rowH / 2;
        return { slot: row * tracks.length, x: r.left + offsetX + colW / 2, y, inside: y < r.bottom };
      });
      expect(blankRow.inside).toBe(true);
      await dragTo(a.id, { x: blankRow.x, y: blankRow.y });
      await expect(page.locator('[data-drop-hint]')).toHaveCSS('opacity', '1');
      await page.waitForTimeout(120);
      await page.mouse.up();
      await expect
        .poll(async () => (await listNodes()).find((n) => n.id === a.id)?.orderIndex)
        .toBe(blankRow.slot);
      expect((await listNodes()).find((n) => n.id === a.id)?.parentId).toBeNull();

      // 直接拖到文件夹图标上松手：立即移入文件夹（无需停留）
      await dragTo(c.id, await center(folder.id));
      await expect(page.getByText('松开移入文件夹')).toBeVisible({ timeout: 1500 });
      await page.mouse.up();
      await expect
        .poll(async () => (await listNodes()).find((n) => n.id === c.id)?.parentId)
        .toBe(folder.id);

      // 右键「合并为文件夹…」显式选择另一个链接图标
      await page.locator(`[data-tile="${a.id}"]`).click({ button: 'right' });
      await page.getByRole('menuitem', { name: /合并为文件夹/ }).click();
      const mergeDialog = page.getByRole('dialog', { name: '合并为文件夹' });
      await expect(mergeDialog).toBeVisible();
      await mergeDialog.getByRole('button', { name: /拖拽B/ }).click();
      await expect
        .poll(async () => {
          const list = await listNodes();
          return list.find((n) => n.type === 'folder' && n.name !== '拖拽文件夹')?.id ?? null;
        })
        .not.toBeNull();
      nodes = await listNodes();
      const merged = nodes.find((n) => n.type === 'folder' && n.name !== '拖拽文件夹');
      expect(merged).toBeTruthy();
      mergedId = merged!.id;
      expect(nodes.find((n) => n.id === a.id)?.parentId).toBe(mergedId);
      expect(nodes.find((n) => n.id === b.id)?.parentId).toBe(mergedId);
      // 合并后弹出命名弹窗
      await expect(page.getByRole('dialog')).toBeVisible({ timeout: 3000 });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
    } finally {
      for (const id of [a.id, b.id, c.id, folder.id, gap.id, mergedId]) {
        if (id) await request.delete(`/api/nodes/${id}`);
      }
    }
  });

  test('每行最多 16 个图标，超宽或小图标也不超过 16 列', async ({ page, request }) => {
    const columns = () =>
      page.evaluate(() => {
        const el = document.querySelector<HTMLElement>('[data-grid="root"]');
        return el ? getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length : 0;
      });
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto('/');
      await expect(page.locator('[data-grid="root"]')).toBeVisible();
      // 默认 46px 图标 + 8px 间距 + 1100px 最大宽度下每行 16 列
      await expect.poll(columns).toBe(16);

      // 超宽 + 小图标设置：列数仍被限制在 16
      await request.put('/api/settings', {
        data: { icons: { size: 32, gapX: 4, maxWidth: 2400, maxWidthUnit: 'px' } },
      });
      await expect
        .poll(async () => {
          const body = (await (await request.get('/api/settings')).json()) as { icons?: { maxWidth?: number } };
          return body.icons?.maxWidth;
        })
        .toBe(2400);
      await page.reload();
      await expect.poll(columns).toBe(16);
    } finally {
      await request.put('/api/settings', {
        data: { icons: { size: 46, gapX: 8, gapY: 8, maxWidth: 1100, maxWidthUnit: 'px' } },
      });
    }
  });

  test('图标编辑：表单分段选择、保存即时生效且不触发自身 SSE 全量刷新、名称带模糊底衬', async ({ page, request }) => {
    const created = await request.post('/api/nodes', {
      data: { name: '编辑优化', type: 'link', url: 'https://edit-opt.example.com' },
    });
    const node = (await created.json()) as { id: string };
    try {
      await page.goto('/');
      const tile = page.locator(`[data-tile="${node.id}"]`);
      await expect(tile).toBeVisible();

      // 图标名称底部有半透明模糊底衬，浅色 / 高亮壁纸上也清晰
      const labelStyle = await tile.locator('[data-tile-label]').evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          backdrop: cs.backdropFilter || (cs as unknown as { webkitBackdropFilter?: string }).webkitBackdropFilter || '',
          bg: cs.backgroundColor,
        };
      });
      expect(labelStyle.backdrop).toContain('blur');
      expect(labelStyle.bg).not.toBe('rgba(0, 0, 0, 0)');

      // 编辑弹窗：类型与图标来源改为分段选择
      await tile.click({ button: 'right' });
      await page.getByRole('menuitem', { name: '编辑信息' }).click();
      const dialog = page.getByRole('dialog', { name: '编辑图标' });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('button', { name: '链接', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(dialog.getByRole('button', { name: '文件夹', exact: true })).toBeVisible();
      await expect(dialog.getByRole('button', { name: '内置', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(dialog.getByRole('button', { name: 'Favicon', exact: true })).toBeVisible();
      await expect(dialog.getByRole('button', { name: '上传', exact: true })).toBeVisible();

      // 保存：本地乐观更新即时生效；自身写操作产生的 SSE 回声应被忽略，不再全量拉取节点与设置
      const calls: string[] = [];
      const onReq = (req: import('@playwright/test').Request) => {
        if (req.url().includes('/api/')) calls.push(`${req.method()} ${new URL(req.url()).pathname}`);
      };
      page.on('request', onReq);
      await dialog.getByLabel('名称').fill('编辑优化改名');
      await dialog.getByRole('button', { name: '保存', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(tile).toContainText('编辑优化改名');
      await page.waitForTimeout(900);
      page.off('request', onReq);
      expect(calls.filter((c) => c.startsWith('PATCH /api/nodes/'))).toHaveLength(1);
      expect(calls.some((c) => c === 'GET /api/nodes' || c === 'GET /api/settings')).toBe(false);
      await expect
        .poll(async () => {
          const list = (await (await request.get('/api/nodes')).json()) as Array<{ id: string; name: string }>;
          return list.find((n) => n.id === node.id)?.name;
        })
        .toBe('编辑优化改名');
    } finally {
      await request.delete(`/api/nodes/${node.id}`);
    }
  });

  test('图标补齐：抓取到与节点相同 ref 的图标后，弹窗预览与主界面即时更新无需刷新', async ({ page, request }) => {
    // 合法格式但服务器上不存在的 ref：模拟导入备份后图标文件缺失（页面先降级为首字母）
    const ref = `${'b'.repeat(64)}.png`;
    const created = await request.post('/api/nodes', {
      data: {
        name: '补齐图标',
        type: 'link',
        url: 'https://restore-icon.example.com',
        iconType: 'upload',
        iconRef: ref,
      },
    });
    expect(created.ok()).toBeTruthy();
    const node = (await created.json()) as { id: string };

    let available = false;
    // 文件缺失时 404，补齐后返回真实图片
    await page.route(`**/api-icons/${ref}*`, async (route) => {
      if (!available) {
        await route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"图标不存在"}' });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'image/png', body: TINY_PNG });
    });
    // 抓取接口返回与节点原有引用相同的 ref（内容相同、ref 不变的关键场景）
    await page.route('**/api/icons/fetch', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ref, mime: 'image/png', size: TINY_PNG.length, sourceUrl: 'https://restore-icon.example.com/favicon.ico' }),
      });
    });

    try {
      await page.goto('/');
      const tile = page.locator(`[data-tile="${node.id}"]`);
      await expect(tile).toBeVisible();
      await expect(tile.locator('img')).toHaveCount(0);

      await tile.click({ button: 'right' });
      await page.getByRole('menuitem', { name: '编辑信息' }).click();
      const dialog = page.getByRole('dialog', { name: '编辑图标' });
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('img')).toHaveCount(0);

      // 图标文件补齐后抓取：ref 没变，但预览应立即重新加载
      available = true;
      await dialog.getByRole('button', { name: '根据地址抓取图标' }).click();
      await expect(dialog.getByText(/已抓取并保存图标/)).toBeVisible();
      const previewImg = dialog.locator('img');
      await expect(previewImg).toBeVisible();
      expect(await previewImg.getAttribute('src')).toContain(`/api-icons/${ref}?v=1`);

      // 保存后主界面图标同样即时更新，不需要刷新页面
      await dialog.getByRole('button', { name: '保存', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      const tileImg = tile.locator('img');
      await expect(tileImg).toBeVisible();
      expect(await tileImg.getAttribute('src')).toContain(`/api-icons/${ref}?v=1`);
    } finally {
      await page.unroute(`**/api-icons/${ref}*`);
      await page.unroute('**/api/icons/fetch');
      await request.delete(`/api/nodes/${node.id}`);
    }
  });

  test('编辑模式：右键进入，点击不打开，拖动调整位置，右上角 × 快速删除', async ({ page, request }) => {
    const mk = async (name: string, url: string) => {
      const res = await request.post('/api/nodes', { data: { name, type: 'link', url } });
      expect(res.ok()).toBeTruthy();
      return (await res.json()) as { id: string; orderIndex: number };
    };
    const a = await mk('编辑模式A', 'https://edit-a.example.com');
    const b = await mk('编辑模式B', 'https://edit-b.example.com');
    const listNodes = async () =>
      (await (await request.get('/api/nodes')).json()) as Array<{ id: string; orderIndex: number }>;
    const center = async (id: string) => {
      const box = await page.locator(`[data-tile="${id}"] [data-icon-box]`).boundingBox();
      if (!box) throw new Error('图标不可见');
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    try {
      await page.goto('/');
      await expect(page.locator(`[data-tile="${a.id}"]`)).toBeVisible();

      // 右键菜单：原「编辑」更名为「编辑信息」，新增「编辑模式」
      await page.locator(`[data-tile="${a.id}"]`).click({ button: 'right' });
      await expect(page.getByRole('menuitem', { name: '编辑信息' })).toBeVisible();
      await page.getByRole('menuitem', { name: '编辑模式' }).click();
      await expect(page.locator('[data-edit-bar]')).toBeVisible();
      await expect(page.locator(`[data-quick-delete="${a.id}"]`)).toBeVisible();

      // 编辑模式下点击图标不打开链接
      await page.evaluate(() => {
        const win = window as unknown as { __opened: string[] };
        win.__opened = [];
        window.open = ((url?: string | URL) => {
          win.__opened.push(String(url));
          return null;
        }) as typeof window.open;
      });
      await page.locator(`[data-tile="${a.id}"]`).click();
      await page.waitForTimeout(150);
      expect(await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened.length)).toBe(0);

      // 拖动调整位置（把 A 拖到 B 上，交换格子顺序）
      const beforeA = a.orderIndex;
      const from = await center(a.id);
      const to = await center(b.id);
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + 4, from.y, { steps: 2 });
      await page.mouse.move(to.x, to.y, { steps: 8 });
      await page.mouse.up();
      await expect
        .poll(async () => (await listNodes()).find((n) => n.id === a.id)?.orderIndex)
        .toBeGreaterThan(beforeA);

      // 点击右上角 × 快速删除 B
      await page.locator(`[data-quick-delete="${b.id}"]`).click();
      await expect(page.locator(`[data-tile="${b.id}"]`)).toHaveCount(0);
      await expect
        .poll(async () => (await listNodes()).some((n) => n.id === b.id))
        .toBe(false);

      // 点击「完成」退出编辑模式
      await page.locator('[data-edit-bar] button').click();
      await expect(page.locator('[data-edit-bar]')).toHaveCount(0);
      await expect(page.locator('[data-quick-delete]')).toHaveCount(0);
    } finally {
      await request.delete(`/api/nodes/${a.id}`);
      await request.delete(`/api/nodes/${b.id}`);
    }
  });

  test('整页不出现滚动条：图标盒子固定高度不滚动，滚轮仅切换分组', async ({ page, request }) => {
    type GroupRow = { id: string; name: string };
    const created: string[] = [];
    const testGroupId = 'e2e-scroll-box';
    const settingsBefore = (await (await request.get('/api/settings')).json()) as { groups?: GroupRow[] };
    const originalGroups = settingsBefore.groups ?? [{ id: 'default', name: '主页' }];
    await request.put('/api/settings', {
      data: { groups: [...originalGroups, { id: testGroupId, name: '不滚动测试' }] },
    });
    await page.addInitScript((gid) => {
      window.localStorage.setItem('roamtab:active-group', gid);
    }, testGroupId);
    try {
      for (let i = 0; i < 40; i++) {
        const res = await request.post('/api/nodes', {
          data: {
            name: `滚动测试${i}`,
            type: 'link',
            url: `https://scroll-${i}.example.com`,
            groupId: testGroupId,
          },
        });
        created.push(((await res.json()) as { id: string }).id);
      }
      await page.goto('/');
      await expect(page.locator(`[data-tile="${created[0]}"]`)).toBeVisible();

      const metrics = await page.evaluate(() => ({
        docScrollH: document.documentElement.scrollHeight,
        docClientH: document.documentElement.clientHeight,
        bodyScrollH: document.body.scrollHeight,
        bodyClientH: document.body.clientHeight,
        htmlOverflow: getComputedStyle(document.documentElement).overflow,
        rootPosition: getComputedStyle(document.getElementById('root')!).position,
        gridBox: (() => {
          const el = document.querySelector('[data-grid-scroll]');
          return el
            ? {
                scrollH: el.scrollHeight,
                clientH: el.clientHeight,
                overflowY: getComputedStyle(el).overflowY,
                scrollTop: el.scrollTop,
              }
            : null;
        })(),
      }));
      expect(metrics.htmlOverflow).toContain('hidden');
      expect(metrics.rootPosition).toBe('fixed');
      expect(metrics.docScrollH).toBeLessThanOrEqual(metrics.docClientH);
      expect(metrics.bodyScrollH).toBeLessThanOrEqual(metrics.bodyClientH);
      expect(metrics.gridBox).not.toBeNull();
      // 图标盒子固定高度：图标超出时只裁切，不出现任何滚动
      expect(metrics.gridBox!.scrollH).toBeGreaterThan(metrics.gridBox!.clientH);
      expect(metrics.gridBox!.overflowY).toBe('hidden');
      expect(metrics.gridBox!.scrollTop).toBe(0);

      // 无滚动渐隐覆盖层
      await expect(page.locator('[data-scroll-fade-top]')).toHaveCount(0);
      await expect(page.locator('[data-scroll-fade-bottom]')).toHaveCount(0);
      const heightBefore = await page.evaluate(
        () => document.querySelector<HTMLElement>('[data-grid-scroll]')?.clientHeight ?? 0,
      );
      await page.locator('[data-grid-scroll]').hover();
      await page.mouse.wheel(0, 160);
      // 滚轮不再滚动图标盒子，而是切换到下一个分组
      await expect
        .poll(async () =>
          page.evaluate(() => window.localStorage.getItem('roamtab:active-group')),
        )
        .not.toBe(testGroupId);
      const after = await page.evaluate(() => {
        const el = document.querySelector<HTMLElement>('[data-grid-scroll]')!;
        const cs = getComputedStyle(el);
        return {
          clientHeight: el.clientHeight,
          scrollTop: el.scrollTop,
          mask: cs.maskImage || (cs as unknown as { webkitMaskImage?: string }).webkitMaskImage || 'none',
        };
      });
      expect(after.clientHeight).toBe(heightBefore);
      expect(after.scrollTop).toBe(0);
      expect(after.mask).toBe('none');
    } finally {
      for (const id of created) await request.delete(`/api/nodes/${id}`);
      await request.put('/api/settings', { data: { groups: originalGroups } });
    }
  });

  test('悬浮图标：顶部放大不被网格滚动容器裁切', async ({ page }) => {
    await page.goto('/');
    const tile = page.locator('[data-tile]').first();
    await expect(tile).toBeVisible();
    const box = await tile.boundingBox();
    if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(300);
    const metrics = await page.evaluate(() => {
      const grid = document.querySelector('[data-grid-scroll]')!;
      const icon = document.querySelector('[data-icon-box]')!;
      return {
        gridTop: grid.getBoundingClientRect().top,
        iconTop: icon.getBoundingClientRect().top,
        transform: getComputedStyle(icon).transform,
      };
    });
    expect(metrics.iconTop).toBeGreaterThanOrEqual(metrics.gridTop);
    expect(metrics.transform).not.toBe('none');
  });

  test('天气组件：Open-Meteo 数据展示、1×1/2×2/4×2 切换与详情', async ({ page, request }) => {
    const weather = {
      updatedAt: Date.now(),
      timezone: 'Asia/Shanghai',
      current: {
        time: '2026-12-30T10:00',
        temperature: 3,
        apparentTemperature: 1,
        humidity: 70,
        precipitation: 0,
        weatherCode: 45,
        cloudCover: 80,
        pressure: 1011,
        windSpeed: 8,
        windDirection: 20,
        isDay: true,
        aqi: 132,
        pm25: 95,
      },
      hourly: Array.from({ length: 24 }, (_, i) => ({
        time: `2026-12-30T${String(i).padStart(2, '0')}:00`,
        temperature: 3 + (i % 5),
        weatherCode: 45,
        precipitationProbability: 0,
      })),
      daily: Array.from({ length: 7 }, (_, i) => {
        const d = new Date(2026, 11, 30 + i);
        return {
        date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
        weatherCode: i % 2 === 0 ? 2 : 3,
        max: 9 - i,
        min: -5 + i,
        sunrise: '2026-12-30T07:28',
        sunset: '2026-12-30T17:23',
        precipitationSum: 0,
        windSpeedMax: 12,
        };
      }),
    };
    await page.route('**/api/widgets/weather**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(weather) }),
    );
    await page.route('**/api/widgets/cities**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ cities: [{ name: '临颍', admin1: '河南省', country: '中国', latitude: 33.8, longitude: 113.9 }] }),
      }),
    );

    const res = await request.post('/api/nodes', {
      data: {
        name: '天气',
        type: 'widget',
        widgetType: 'weather',
        widgetConfig: { size: '1x1', city: '临颍', latitude: 33.8, longitude: 113.9 },
      },
    });
    const id = ((await res.json()) as { id: string }).id;
    try {
      await page.goto('/');
      await expect(page.locator('[data-widget="weather"][data-widget-size="1x1"]')).toContainText('临颍');
      await expect(page.locator('[data-widget="weather"][data-widget-size="1x1"]')).toContainText('3°');

      // 组件不小于可读尺寸（小图标时自动多占格），且与其它图标/组件互不重叠
      const widgetSpan = await page.locator(`[data-widget-tile="${id}"]`).getAttribute('data-widget-span');
      expect(widgetSpan).toMatch(/^([2-9]|\d{2,})x([2-9]|\d{2,})$/);
      const overlaps = await page.evaluate((widgetId) => {
        const target = document.querySelector(`[data-widget-tile="${widgetId}"]`)?.getBoundingClientRect();
        if (!target) return -1;
        const others = [...document.querySelectorAll('[data-tile]')].filter(
          (el) => !el.closest(`[data-widget-tile="${widgetId}"]`),
        );
        return others.filter((el) => {
          const r = el.getBoundingClientRect();
          return r.left < target.right - 1 && r.right > target.left + 1 && r.top < target.bottom - 1 && r.bottom > target.top + 1;
        }).length;
      }, id);
      expect(overlaps).toBe(0);

      await page.locator(`[data-tile="${id}"]`).click({ button: 'right' });
      await page.getByRole('menuitem', { name: '2×2' }).click();
      const card2 = page.locator('[data-widget="weather"][data-widget-size="2x2"]');
      await expect(card2).toBeVisible();
      await expect(card2).toContainText('AQI 轻度污染/132');
      await expect(card2).toContainText('最高9° 最低-5°');

      await page.locator(`[data-tile="${id}"]`).click({ button: 'right' });
      await page.getByRole('menuitem', { name: '4×2' }).click();
      const card4 = page.locator('[data-widget="weather"][data-widget-size="4x2"]');
      await expect(card4).toBeVisible();
      await expect(card4).toContainText('明天');

      await page.locator(`[data-tile="${id}"]`).click();
      const detail = page.getByRole('dialog', { name: /临颍/ });
      await expect(detail).toBeVisible();
      await expect(detail).toContainText('逐小时');
      await expect(detail).toContainText('7日天气预报');
      await expect(detail).toContainText('湿度 70%');
      await detail.getByRole('button', { name: /切换城市/ }).click();
      await detail.getByLabel('搜索城市').fill('临');
      await expect(detail.getByRole('button', { name: /河南省/ })).toBeVisible();

      // 搜索框外的定位按钮：获取当前定位并反查中文地名，写回组件配置
      await page.route('**/api/widgets/reverse-geocode**', (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: '武汉' }) }),
      );
      await page.context().grantPermissions(['geolocation']);
      await page.context().setGeolocation({ latitude: 30.5928, longitude: 114.3055 });
      await detail.getByRole('button', { name: '定位当前位置' }).click();
      await expect(page.getByRole('dialog', { name: /武汉/ })).toBeVisible();
      await expect
        .poll(async () => {
          const nodes = (await (await request.get('/api/nodes')).json()) as Array<{
            id: string;
            widgetConfig?: { city?: string; latitude?: number; longitude?: number };
          }>;
          return nodes.find((n) => n.id === id)?.widgetConfig;
        })
        .toMatchObject({ city: '武汉', latitude: 30.5928, longitude: 114.3055 });

      // 定位权限被拒绝时给出明确提示，不改变已有城市
      const located = page.getByRole('dialog', { name: /武汉/ });
      await located.getByRole('button', { name: /切换城市/ }).click();
      await page.evaluate(() => {
        navigator.geolocation.getCurrentPosition = ((_ok: PositionCallback, err?: PositionErrorCallback | null) => {
          err?.({ code: 1, message: 'denied' } as GeolocationPositionError);
        }) as typeof navigator.geolocation.getCurrentPosition;
      });
      await located.getByRole('button', { name: '定位当前位置' }).click();
      await expect(located.getByRole('alert')).toContainText('定位权限被拒绝');
    } finally {
      await request.delete(`/api/nodes/${id}`);
    }
  });

  test('日历组件：公历农历干支、法定节假日调休与黄历详情', async ({ page, request }) => {
    const res = await request.post('/api/nodes', {
      data: { name: '日历', type: 'widget', widgetType: 'calendar', widgetConfig: { size: '2x2' } },
    });
    const id = ((await res.json()) as { id: string }).id;
    try {
      await page.goto('/');
      await expect(page.locator('[data-widget="calendar"][data-widget-size="2x2"]')).toContainText(/第\d+天 第\d+周/);
      await expect(page.locator('[data-widget="calendar"][data-widget-size="2x2"]')).toContainText(/十一月|腊月|正月|月/);

      await page.locator(`[data-tile="${id}"]`).click({ button: 'right' });
      await page.getByRole('menuitem', { name: '4×2' }).click();
      await expect(page.locator('[data-widget="calendar"][data-widget-size="4x2"]')).toBeVisible();
      await expect(page.locator('[data-widget="calendar"][data-widget-size="4x2"]')).toContainText('一');

      await page.locator(`[data-tile="${id}"]`).click();
      const detail = page.getByRole('dialog', { name: '日历' });
      await expect(detail).toBeVisible();
      await expect(detail).toContainText('生肖');
      await expect(detail).toContainText('星座');
      await expect(detail).toContainText('宜');
      await expect(detail).toContainText('忌');
      await expect(detail).toContainText('月相');
      await expect(detail).toContainText('物候');

      // 今天标识：只保留蓝色圆底，不再显示「今天」文字角标；并可通过「返回今天」从其它月份跳回
      const today = new Date();
      const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      const todayCell = detail.locator(`[data-day-cell="${todayKey}"]`);
      await expect(todayCell).toHaveAttribute('aria-current', 'date');
      await expect(todayCell.locator('[data-today-badge]')).toHaveCount(0);
      await expect(todayCell).not.toContainText('今天');
      // 年、月均可通过下拉框直接选择
      const prevYear = today.getFullYear() - 1;
      await detail.locator('[data-year-select]').selectOption(String(prevYear));
      await expect(detail.locator(`[data-day-cell="${todayKey}"]`)).toHaveCount(0);
      await detail.locator('[data-month-select]').selectOption(String((today.getMonth() % 12) + 1));
      await expect(detail.locator('[data-month-select]')).toHaveValue(String((today.getMonth() % 12) + 1));
      await detail.locator('[data-back-today]').click();
      await expect(detail.locator(`[data-day-cell="${todayKey}"]`)).toHaveAttribute('aria-current', 'date');
      await expect(detail.locator('[data-year-select]')).toHaveValue(String(today.getFullYear()));
      await expect(detail.locator('[data-month-select]')).toHaveValue(String(today.getMonth() + 1));
      // 今天格只保留蓝色圆底背景（不再有「今/天」文字角标）
      await expect(await todayCell.textContent()).not.toMatch(/今/);
      await expect(todayCell.locator('span.rounded-full')).toHaveCSS('background-color', 'rgb(47, 124, 246)');

      await detail.getByRole('button', { name: '全年放假安排' }).click();
      await expect(detail).toContainText('法定节假日与调休安排');
      await expect(detail).toContainText('休 02-15 ~ 02-23');
      await expect(detail).toContainText('班 02-14、02-28');
    } finally {
      await request.delete(`/api/nodes/${id}`);
    }
  });

  test('自由布局：4×2 组件按显式占位排布，不挤乱图标与空位，拖拽落点准确', async ({ page, request }) => {
    type NodeRow = { id: string; type: string; orderIndex: number; parentId: string | null };
    type GroupRow = { id: string; name: string };
    const listNodes = async () => (await (await request.get('/api/nodes')).json()) as NodeRow[];
    const created: string[] = [];
    // 使用独立分组隔离测试数据，避免受其它用例残留节点影响
    const testGroupId = 'e2e-free-layout';
    const settingsBefore = (await (await request.get('/api/settings')).json()) as { groups?: GroupRow[] };
    const originalGroups = settingsBefore.groups ?? [{ id: 'default', name: '主页' }];
    await request.put('/api/settings', {
      data: {
        freeLayout: true,
        groups: [...originalGroups, { id: testGroupId, name: '自由布局测试' }],
        icons: { size: 64, gapX: 8, gapY: 8, maxWidth: 1400, maxWidthUnit: 'px' },
      },
    });
    await page.addInitScript((gid) => {
      window.localStorage.setItem('roamtab:active-group', gid);
    }, testGroupId);
    await page.route('**/api/widgets/weather**', (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
    );
    try {
      // 先放 20 个图标（槽位 0~19），删除槽位 2 留出空位
      const links: NodeRow[] = [];
      for (let i = 0; i < 20; i++) {
        const res = await request.post('/api/nodes', {
          data: { name: `自由${i}`, type: 'link', url: `https://free-${i}.example.com`, groupId: testGroupId },
        });
        const node = (await res.json()) as NodeRow;
        links.push(node);
        created.push(node.id);
      }
      await request.delete(`/api/nodes/${links[2]!.id}`);
      // 4×2 组件接在槽位 20（第二行第 5 列），再追加 4 个图标验证避让
      const wres = await request.post('/api/nodes', {
        data: {
          name: '天气',
          type: 'widget',
          widgetType: 'weather',
          widgetConfig: { size: '4x2', city: '北京', latitude: 39.9, longitude: 116.4 },
          groupId: testGroupId,
        },
      });
      const widget = (await wres.json()) as NodeRow;
      created.push(widget.id);
      expect(widget.orderIndex).toBe(20);
      const tails: NodeRow[] = [];
      for (let i = 0; i < 4; i++) {
        const res = await request.post('/api/nodes', {
          data: {
            name: `尾部${i}`,
            type: 'link',
            url: `https://tail-${i}.example.com`,
            groupId: testGroupId,
          },
        });
        const node = (await res.json()) as NodeRow;
        tails.push(node);
        created.push(node.id);
      }

      await page.setViewportSize({ width: 1600, height: 900 });
      await page.goto('/');
      const gridItem = (id: string) => page.locator(`[data-grid-item="${id}"]`);
      await expect(gridItem(widget.id)).toBeVisible();
      // 1600 宽视口 + 1400 最大宽度 + 64px 图标下固定 14 列，便于断言具体落位
      await expect
        .poll(async () =>
          page.evaluate(() => {
            const el = document.querySelector<HTMLElement>('[data-grid="root"]');
            return el ? getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length : 0;
          }),
        )
        .toBe(14);
      // 组件保持 4×2，占槽位 20（第二行第 7~10 列）
      await expect(page.locator(`[data-widget-tile="${widget.id}"]`)).toHaveAttribute('data-widget-span', '4x2');
      await expect(gridItem(widget.id)).toHaveCSS('grid-column-start', '7');
      await expect(gridItem(widget.id)).toHaveCSS('grid-row-start', '2');
      // 第一行图标不受影响，槽位 2 的空位保留（槽位 3 的图标仍在第一行第 4 列）
      await expect(gridItem(links[0]!.id)).toHaveCSS('grid-column-start', '1');
      await expect(gridItem(links[0]!.id)).toHaveCSS('grid-row-start', '1');
      await expect(gridItem(links[3]!.id)).toHaveCSS('grid-column-start', '4');
      await expect(gridItem(links[3]!.id)).toHaveCSS('grid-row-start', '1');
      // 被组件覆盖的槽位 21~24 顺延到组件右侧（第二行第 11~14 列）
      for (let i = 0; i < tails.length; i++) {
        await expect(gridItem(tails[i]!.id)).toHaveCSS('grid-column-start', String(11 + i));
        await expect(gridItem(tails[i]!.id)).toHaveCSS('grid-row-start', '2');
      }
      // 图标/组件之间零重叠
      const overlaps = await page.evaluate(() => {
        const rects = [...document.querySelectorAll('[data-grid-item]')].map((el) => el.getBoundingClientRect());
        let count = 0;
        for (let i = 0; i < rects.length; i++) {
          for (let j = i + 1; j < rects.length; j++) {
            const a = rects[i]!;
            const b = rects[j]!;
            if (a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1) count++;
          }
        }
        return count;
      });
      expect(overlaps).toBe(0);

      // 删除槽位 22 的尾部图标，其余图标重新避让且仍零重叠
      await request.delete(`/api/nodes/${tails[1]!.id}`);
      await expect(gridItem(tails[1]!.id)).toHaveCount(0);
      await expect(gridItem(tails[0]!.id)).toHaveCSS('grid-column-start', '11');
      await expect(gridItem(tails[2]!.id)).toHaveCSS('grid-column-start', '12');
      await expect(gridItem(tails[3]!.id)).toHaveCSS('grid-column-start', '13');

      // 把 4×2 组件拖到第三行第一列的空白格：落点准确且仍无重叠
      const box = await page.locator(`[data-tile="${widget.id}"]`).boundingBox();
      expect(box).toBeTruthy();
      const target = await page.evaluate(() => {
        const el = document.querySelector<HTMLElement>('[data-grid="root"]')!;
        const cs = getComputedStyle(el);
        const tracks = cs.gridTemplateColumns.split(' ').map((v) => parseFloat(v));
        const colW = tracks[0]!;
        const colGap = parseFloat(cs.columnGap) || 0;
        const rowH = parseFloat(cs.gridAutoRows);
        const rowGap = parseFloat(cs.rowGap) || 0;
        const r = el.getBoundingClientRect();
        const totalW = tracks.length * colW + (tracks.length - 1) * colGap;
        const offsetX = Math.max(0, (r.width - totalW) / 2);
        const col = 0;
        const row = 2;
        return {
          x: r.left + offsetX + col * (colW + colGap) + colW / 2,
          y: r.top + row * (rowH + rowGap) + rowH / 2,
        };
      });
      const from = { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + 12, from.y, { steps: 3 });
      await page.mouse.move(target.x, target.y, { steps: 10 });
      await page.waitForTimeout(120);
      // 拖拽浮层显示组件卡片本体（不是默认图标），尺寸与组件实际占格一致；原位显示灰色占位块
      const ghost = page.locator('[data-widget-drag-ghost]');
      await expect(ghost).toBeVisible();
      // 该用例天气接口固定返回 500，浮层应呈现组件自身的错误卡片，而不是普通链接的默认图标
      await expect(ghost).toContainText('500 Internal Server Error');
      await expect(ghost.locator('[data-icon-box]')).toHaveCount(0);
      const ghostBox = await ghost.boundingBox();
      expect(ghostBox!.width).toBeGreaterThan(220);
      await expect(page.locator(`[data-widget-tile="${widget.id}"] [data-drag-source]`)).toBeVisible();
      await page.mouse.up();
      await expect
        .poll(async () => (await listNodes()).find((n) => n.id === widget.id)?.orderIndex)
        .toBe(28);
      await expect(gridItem(widget.id)).toHaveCSS('grid-column-start', '1');
      await expect(gridItem(widget.id)).toHaveCSS('grid-row-start', '3');
      // 组件移走后，尾部图标回到各自槽位（21→第 8 列、22 空位保留、23→第 10 列、24→第 11 列）
      await expect(gridItem(tails[0]!.id)).toHaveCSS('grid-column-start', '8');
      await expect(gridItem(tails[2]!.id)).toHaveCSS('grid-column-start', '10');
      await expect(gridItem(tails[3]!.id)).toHaveCSS('grid-column-start', '11');
      await expect(gridItem(tails[0]!.id)).toHaveCSS('grid-row-start', '2');
      // 拖拽后仍然零重叠
      const overlapsAfter = await page.evaluate(() => {
        const rects = [...document.querySelectorAll('[data-grid-item]')].map((el) => el.getBoundingClientRect());
        let count = 0;
        for (let i = 0; i < rects.length; i++) {
          for (let j = i + 1; j < rects.length; j++) {
            const a = rects[i]!;
            const b = rects[j]!;
            if (a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1) count++;
          }
        }
        return count;
      });
      expect(overlapsAfter).toBe(0);
    } finally {
      for (const id of created) await request.delete(`/api/nodes/${id}`);
      await request.put('/api/settings', {
        data: {
          freeLayout: true,
          groups: originalGroups,
          icons: { size: 46, gapX: 8, gapY: 8, maxWidth: 1100, maxWidthUnit: 'px' },
        },
      });
    }
  });
});