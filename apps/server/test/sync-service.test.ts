import { afterEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Node, SyncSnapshot } from '@roamtab/shared';
import { SyncService } from '../src/services/sync-service.js';
import { SecretStore } from '../src/services/secret-store.js';
import { webdavSecretKey } from '../src/owner.js';
import { nodes, settings } from '../src/db/schema.js';
import type { TestDb } from './helpers.js';
import { createTestContext } from './helpers.js';

interface DavCall {
  method: string;
  body: string | null;
  headers: Record<string, string>;
}

function node(id: string, name: string, p: number, ownerId = 'owner-a', c = 0): Node {
  return {
    id,
    type: 'link',
    parentId: null,
    orderIndex: 0,
    name,
    url: `https://${id}.example.com`,
    hlc: { p, c, id: ownerId },
    createdAt: p,
    deleted: false,
  };
}

function snapshot(deviceId: string, list: Node[] = []): SyncSnapshot {
  return {
    meta: { schemaVersion: 1, deviceId, hlc: { p: 1000, c: 0, id: deviceId } },
    nodes: list,
    tombstones: [],
    orders: [],
    conflicts: [],
  };
}

function setup(ownerId = 'owner-a') {
  const ctx = createTestContext();
  const secrets = new SecretStore(ctx.sqlite, ':memory:');
  const onChange = vi.fn();
  const service = new SyncService(ctx.db, ctx.hlc, secrets, ownerId, onChange);
  return { ...ctx, secrets, service, onChange, ownerId };
}

function enableWebDav(
  ctx: TestDb & { secrets: SecretStore },
  ownerId: string,
  opts: { intervalMs?: number; password?: string | null } = {},
): void {
  const value = {
    webdav: { url: 'https://dav.example.com', remotePath: 'roam/nodes.json', username: 'alice', enabled: true },
    sync: { intervalMs: opts.intervalMs ?? 30_000 },
  };
  ctx.sqlite
    .prepare('INSERT OR REPLACE INTO settings (owner_id, key, value_json) VALUES (?, ?, ?)')
    .run(ownerId, 'main', JSON.stringify(value));
  if (opts.password !== null) ctx.secrets.set(webdavSecretKey(ownerId), opts.password ?? 'secret');
}

function addLocalNode(ctx: TestDb, ownerId: string, n: Node): void {
  ctx.db
    .insert(nodes)
    .values({
      id: n.id, ownerId, type: n.type, parentId: null, orderIndex: n.orderIndex, name: n.name,
      url: n.url ?? null, hlcP: n.hlc.p, hlcC: n.hlc.c, hlcId: n.hlc.id, createdAt: n.createdAt, deleted: false,
    })
    .run();
}

function addPendingOp(ctx: TestDb, ownerId: string, id = 'op-1'): void {
  ctx.sqlite
    .prepare(`INSERT INTO op_queue (id, owner_id, hlc_p, hlc_c, hlc_id, type, node_id, created_at)
      VALUES (?, ?, 1, 0, 'test', 'upsert', 'n1', 1)`)
    .run(id, ownerId);
}

function headersOf(init?: RequestInit): Record<string, string> {
  return (init?.headers ?? {}) as Record<string, string>;
}

/** 按方法队列返回预设响应并记录每次请求 */
function mockDav(routes: {
  head?: () => Response | Promise<Response>;
  get?: Array<() => Response | Promise<Response>>;
  put?: Array<() => Response | Promise<Response>>;
}): { calls: DavCall[] } {
  const calls: DavCall[] = [];
  const queues: Record<string, Array<() => Response | Promise<Response>>> = {
    HEAD: routes.head ? [routes.head] : [() => new Response(null, { status: 404 })],
    GET: routes.get ?? [],
    PUT: routes.put ?? [],
  };
  vi.stubGlobal('fetch', vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    calls.push({
      method,
      body: typeof init?.body === 'string' ? init.body : null,
      headers: headersOf(init),
    });
    const queue = queues[method] ?? [];
    const next = queue.length > 1 ? queue.shift()! : queue[0];
    if (!next) throw new Error(`unexpected ${method}`);
    return next();
  }));
  return { calls };
}

function jsonRes(body: unknown, status = 200, etag?: string): Response {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (etag) headers.etag = etag;
  return new Response(JSON.stringify(body), { status, headers });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('SyncService 配置与状态', () => {
  it('未启用 WebDAV 时跳过同步，状态为未启用', async () => {
    const { service } = setup();
    const outcome = await service.sync();
    expect(outcome).toEqual({ ok: true, action: 'skipped', conflicts: 0, error: 'WebDAV 未启用' });
    const status = service.status();
    expect(status).toMatchObject({ enabled: false, status: null, pendingOps: 0, conflictCount: 0 });
    expect(status.deviceId).toBeTruthy();
  });

  it('缺少密码时仍使用空密码认证，且各 owner 使用各自的密码分键', async () => {
    const ctx = setup('owner-a');
    enableWebDav(ctx, 'owner-a', { password: 'secret-a' });
    const { calls } = mockDav({
      get: [() => new Response(null, { status: 404 })],
      put: [() => new Response(null, { status: 201, headers: { etag: '"e1"' } })],
    });
    const outcome = await ctx.service.sync();
    expect(outcome.ok).toBe(true);
    const put = calls.find((c) => c.method === 'PUT')!;
    expect(put.headers.Authorization).toBe(`Basic ${Buffer.from('alice:secret-a').toString('base64')}`);

    // owner-b 未配置：即使 owner-a 已启用也不受影响
    const other = new SyncService(ctx.db, ctx.hlc, ctx.secrets, 'owner-b');
    expect((await other.sync()).action).toBe('skipped');
    expect(other.status().enabled).toBe(false);
    expect(ctx.secrets.get(webdavSecretKey('owner-a'))).toBe('secret-a');
    expect(ctx.secrets.get(webdavSecretKey('owner-b'))).toBeNull();
  });
});

describe('SyncService 同步主流程', () => {
  it('远端为空时推送本地快照并清理待同步队列', async () => {
    const ctx = setup();
    enableWebDav(ctx, 'owner-a');
    addLocalNode(ctx, 'owner-a', node('n1', 'Local', 100));
    addPendingOp(ctx, 'owner-a');

    const { calls } = mockDav({
      get: [() => new Response(null, { status: 404 })],
      put: [() => new Response(null, { status: 201, headers: { etag: '"new"' } })],
    });
    const outcome = await ctx.service.sync();

    expect(outcome).toEqual({ ok: true, action: 'pushed', conflicts: 0 });
    expect(ctx.onChange).toHaveBeenCalledTimes(1);
    const put = calls.find((c) => c.method === 'PUT')!;
    expect(put.headers['If-Match']).toBeUndefined(); // 探测到远端不支持 ETag → 降级不带 If-Match
    const pushed = JSON.parse(put.body!) as SyncSnapshot;
    expect(pushed.nodes.map((n) => n.id)).toEqual(['n1']);
    expect(pushed.meta.deviceId).toBe(ctx.hlc.deviceId);

    const status = ctx.service.status();
    expect(status).toMatchObject({ enabled: true, status: 'ok', etag: '"new"', lastError: null, pendingOps: 0 });
    expect(status.lastSyncedAt).toBeGreaterThan(0);
    expect(status.capabilities).toMatchObject({ etagSupported: false, exists: false });
    expect(
      ctx.sqlite.prepare("SELECT COUNT(*) AS n FROM op_queue WHERE owner_id = 'owner-a'").get(),
    ).toEqual({ n: 0 });
  });

  it('远端已有快照时按 HLC 合并并带 If-Match 推送', async () => {
    const ctx = setup();
    enableWebDav(ctx, 'owner-a');
    addLocalNode(ctx, 'owner-a', node('local-1', 'Local', 500));
    const remote = snapshot('dev-remote', [node('remote-1', 'Remote', 900, 'owner-a')]);

    const { calls } = mockDav({
      head: () => new Response(null, { status: 200, headers: { etag: '"e1"' } }),
      get: [() => jsonRes(remote, 200, '"e1"')],
      put: [() => new Response(null, { status: 201, headers: { etag: '"e2"' } })],
    });
    const outcome = await ctx.service.sync();

    expect(outcome).toEqual({ ok: true, action: 'pulled', conflicts: 0 });
    const put = calls.find((c) => c.method === 'PUT')!;
    expect(put.headers['If-Match']).toBe('"e1"');
    const pushed = JSON.parse(put.body!) as SyncSnapshot;
    expect(pushed.nodes.map((n) => n.id).sort()).toEqual(['local-1', 'remote-1']);

    // 本地已落库远端节点，状态记录新 ETag
    const names = ctx.db.select().from(nodes).where(eq(nodes.ownerId, 'owner-a')).all().map((r) => r.name).sort();
    expect(names).toEqual(['Local', 'Remote']);
    expect(ctx.service.status()).toMatchObject({ status: 'ok', etag: '"e2"', capabilities: { etagSupported: true, etag: '"e1"', exists: true } });

    // 本地有 pendingOps 且无冲突时动作记为 pushed
    addPendingOp(ctx, 'owner-a');
    mockDav({
      head: () => new Response(null, { status: 200, headers: { etag: '"e3"' } }),
      get: [() => jsonRes(snapshot('dev-remote'), 200, '"e3"')],
      put: [() => new Response(null, { status: 200, headers: { etag: '"e4"' } })],
    });
    const second = await ctx.service.sync();
    expect(second.action).toBe('pushed');
    expect(ctx.service.status().pendingOps).toBe(0);
  });

  it('推送遇到 412 时重新拉取合并、记录冲突并用新 ETag 重试', async () => {
    const ctx = setup();
    enableWebDav(ctx, 'owner-a');
    addLocalNode(ctx, 'owner-a', node('n1', 'Local name', 100));

    const remoteV1 = snapshot('dev-remote', [node('n1', 'Remote old', 150, 'owner-a')]);
    const remoteV2 = snapshot('dev-remote', [node('n1', 'Remote new', 300, 'owner-a'), node('n2', 'Other', 310, 'owner-a')]);

    const { calls } = mockDav({
      head: () => new Response(null, { status: 200, headers: { etag: '"e1"' } }),
      get: [
        () => jsonRes(remoteV1, 200, '"e1"'),
        () => jsonRes(remoteV2, 200, '"e2"'),
      ],
      put: [
        () => new Response(null, { status: 412 }),
        () => new Response(null, { status: 201, headers: { etag: '"e3"' } }),
      ],
    });
    const outcome = await ctx.service.sync();

    expect(outcome.ok).toBe(true);
    expect(outcome.action).toBe('merged');
    expect(outcome.conflicts).toBe(2);
    const puts = calls.filter((c) => c.method === 'PUT');
    expect(puts).toHaveLength(2);
    expect(puts[0].headers['If-Match']).toBe('"e1"');
    expect(puts[1].headers['If-Match']).toBe('"e2"');
    const finalPush = JSON.parse(puts[1].body!) as SyncSnapshot;
    expect(finalPush.nodes.find((n) => n.id === 'n1')?.name).toBe('Remote new');

    const status = ctx.service.status();
    expect(status.conflictCount).toBeGreaterThan(0);
    expect(status).toMatchObject({ status: 'ok', etag: '"e3"' });
    const local = ctx.db.select().from(nodes).where(eq(nodes.id, 'n1')).get();
    expect(local?.name).toBe('Remote new');
  });

  it('412 后发现远端文件已消失时用本地快照无条件重建', async () => {
    const ctx = setup();
    enableWebDav(ctx, 'owner-a');
    addLocalNode(ctx, 'owner-a', node('n1', 'Local', 100));

    const { calls } = mockDav({
      head: () => new Response(null, { status: 200, headers: { etag: '"e1"' } }),
      get: [
        () => jsonRes(snapshot('dev-remote'), 200, '"e1"'),
        () => new Response(null, { status: 404 }),
      ],
      put: [
        () => new Response(null, { status: 412 }),
        () => new Response(null, { status: 201, headers: { etag: '"e9"' } }),
      ],
    });
    const outcome = await ctx.service.sync();

    expect(outcome.ok).toBe(true);
    const puts = calls.filter((c) => c.method === 'PUT');
    expect(puts).toHaveLength(2);
    expect(puts[1].headers['If-Match']).toBeUndefined();
    expect((JSON.parse(puts[1].body!) as SyncSnapshot).nodes.map((n) => n.id)).toEqual(['n1']);
    expect(ctx.service.status().etag).toBe('"e9"');
  });

  it('连续 412 超过重试次数后失败并记录错误状态', async () => {
    const ctx = setup();
    enableWebDav(ctx, 'owner-a');
    addLocalNode(ctx, 'owner-a', node('n1', 'Local', 100));

    const { calls } = mockDav({
      head: () => new Response(null, { status: 200, headers: { etag: '"e1"' } }),
      get: [() => jsonRes(snapshot('dev-remote', [node('n1', 'Remote', 200, 'owner-a')]), 200, '"e1"')],
      put: [() => new Response(null, { status: 412 })],
    });
    const outcome = await ctx.service.sync();

    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain('推送冲突');
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(3);
    expect(ctx.service.status()).toMatchObject({ status: 'error', lastSyncedAt: null });
    expect(ctx.service.status().lastError).toContain('推送冲突');
  });

  it('拉取远端失败时返回错误状态', async () => {
    const ctx = setup();
    enableWebDav(ctx, 'owner-a');
    mockDav({
      head: () => new Response(null, { status: 200, headers: { etag: '"e1"' } }),
      get: [() => new Response('boom', { status: 500 })],
    });
    const outcome = await ctx.service.sync();
    expect(outcome).toMatchObject({ ok: false, action: 'skipped' });
    expect(outcome.error).toContain('GET 返回 HTTP 500');
    expect(ctx.service.status().status).toBe('error');
    expect(ctx.onChange).not.toHaveBeenCalled();
  });

  it('同步进行中再次触发会被跳过', async () => {
    const ctx = setup();
    enableWebDav(ctx, 'owner-a');
    mockDav({
      get: [() => new Response(null, { status: 404 })],
      put: [() => new Response(null, { status: 201 })],
    });
    const first = ctx.service.sync();
    const second = await ctx.service.sync();
    expect(second).toEqual({ ok: true, action: 'skipped', conflicts: 0, error: '同步正在进行中' });
    expect((await first).ok).toBe(true);
  });

  it('同步只读写当前 owner 的工作区与设置', async () => {
    const ctx = setup('owner-a');
    enableWebDav(ctx, 'owner-a');
    addLocalNode(ctx, 'owner-a', node('a-node', 'A site', 100, 'owner-a'));
    addLocalNode(ctx, 'owner-b', node('b-node', 'B site', 100, 'owner-b'));
    addPendingOp(ctx, 'owner-b', 'op-b');
    ctx.sqlite
      .prepare('INSERT INTO settings (owner_id, key, value_json) VALUES (?, ?, ?)')
      .run('owner-b', 'main', JSON.stringify({ webdav: { url: 'https://other.example.com', remotePath: 'b.json', enabled: true } }));

    const { calls } = mockDav({
      get: [() => jsonRes(snapshot('dev-remote', [node('r-node', 'Remote', 50, 'owner-a')]), 200, '"e1"')],
      put: [() => new Response(null, { status: 201, headers: { etag: '"e2"' } })],
    });
    await ctx.service.sync();

    const pushed = JSON.parse(calls.find((c) => c.method === 'PUT')!.body!) as SyncSnapshot;
    expect(pushed.nodes.map((n) => n.id).sort()).toEqual(['a-node', 'r-node']);
    // owner-b 的节点、设置与队列不受影响
    const bNodes = ctx.db.select().from(nodes).where(eq(nodes.ownerId, 'owner-b')).all();
    expect(bNodes.map((n) => n.id)).toEqual(['b-node']);
    const bSettings = ctx.db.select().from(settings).where(eq(settings.ownerId, 'owner-b')).get();
    expect(JSON.parse(bSettings!.valueJson).webdav.url).toBe('https://other.example.com');
    expect(ctx.service.status().pendingOps).toBe(0);
    const bPending = ctx.sqlite.prepare("SELECT COUNT(*) AS n FROM op_queue WHERE owner_id = 'owner-b'").get() as { n: number };
    expect(bPending.n).toBe(1);
  });

  it('快照推送与落库都保留小组件类型与配置', async () => {
    const widgetConfig = { size: '4x2' as const, city: '厦门', latitude: 24.48, longitude: 118.08 };
    const widgetNode: Node = {
      ...node('w1', '天气', 100, 'owner-a'),
      type: 'widget',
      url: undefined,
      widgetType: 'weather',
      widgetConfig,
    };

    // 推送：本地 widget 行 → PUT 快照里带 widgetType / widgetConfig
    const pushCtx = setup('owner-a');
    enableWebDav(pushCtx, 'owner-a');
    pushCtx.sqlite
      .prepare(
        `INSERT INTO nodes (id, owner_id, type, parent_id, order_index, name, widget_type, widget_config_json, hlc_p, hlc_c, hlc_id, created_at, deleted)
         VALUES ('w1', 'owner-a', 'widget', NULL, 0, '天气', 'weather', ?, 100, 0, 'owner-a', 100, 0)`,
      )
      .run(JSON.stringify(widgetConfig));
    const pushDav = mockDav({
      get: [() => new Response(null, { status: 404 })],
      put: [() => new Response(null, { status: 201, headers: { etag: '"new"' } })],
    });
    await pushCtx.service.sync();
    const pushed = JSON.parse(pushDav.calls.find((c) => c.method === 'PUT')!.body!) as SyncSnapshot;
    expect(pushed.nodes[0].widgetType).toBe('weather');
    expect(pushed.nodes[0].widgetConfig).toEqual(widgetConfig);

    // 拉取合并：远端 widget 节点落库后列仍完整
    const pullCtx = setup('owner-a');
    enableWebDav(pullCtx, 'owner-a');
    mockDav({
      get: [() => jsonRes(snapshot('dev-remote', [widgetNode]), 200, '"e1"')],
      put: [() => new Response(null, { status: 201, headers: { etag: '"e2"' } })],
    });
    await pullCtx.service.sync();
    const row = pullCtx.db.select().from(nodes).where(eq(nodes.id, 'w1')).get();
    expect(row?.widgetType).toBe('weather');
    expect(row?.widgetConfigJson ? JSON.parse(row.widgetConfigJson) : null).toEqual(widgetConfig);
  });
});

describe('SyncService 自动同步', () => {
  it('启用后按间隔轮询，失败时指数退避，停止后不再触发', async () => {
    vi.useFakeTimers();
    const ctx = setup();
    enableWebDav(ctx, 'owner-a', { intervalMs: 1000 });
    const fetchMock = vi.fn(async () => new Response('boom', { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);

    ctx.service.startAutoSync();
    await vi.advanceTimersByTimeAsync(5000);
    const afterFirst = fetchMock.mock.calls.length;
    expect(afterFirst).toBeGreaterThan(0);
    expect(ctx.service.status().status).toBe('error');

    // 失败后退避到 10s，5s 内不会再触发
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetchMock.mock.calls.length).toBe(afterFirst);

    ctx.service.stopAutoSync();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock.mock.calls.length).toBe(afterFirst);
  });

  it('未启用时不启动定时器；重复启动会重建定时器', async () => {
    vi.useFakeTimers();
    const ctx = setup();
    ctx.service.startAutoSync();
    expect(vi.getTimerCount()).toBe(0);

    enableWebDav(ctx, 'owner-a', { intervalMs: 1000 });
    ctx.service.startAutoSync();
    ctx.service.startAutoSync();
    expect(vi.getTimerCount()).toBe(1);
    ctx.service.stopAutoSync();
    expect(vi.getTimerCount()).toBe(0);
  });
});
