import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IconService } from '../src/services/icon-service.js';
import { IconFetchService } from '../src/services/icon-fetch-service.js';
import { HttpError } from '../src/http-error.js';
import { createTestContext } from './helpers.js';

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('fake-png-body'),
]);
const ICO = Buffer.from([0x00, 0x00, 0x01, 0x00, 0x01, 0x00]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>');

async function expectHttpError(promise: Promise<unknown>, status: number, message?: RegExp): Promise<void> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).statusCode).toBe(status);
    if (message) expect((err as HttpError).message).toMatch(message);
    return;
  }
  throw new Error('expected promise to reject');
}

function expectSyncError(fn: () => unknown, status: number, message?: RegExp): void {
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

const tempDirs: string[] = [];
function setup() {
  const ctx = createTestContext();
  const dir = mkdtempSync(join(tmpdir(), 'roamtab-icons-'));
  tempDirs.push(dir);
  const icons = new IconService(ctx.db, dir);
  const fetcher = new IconFetchService(icons);
  return { ...ctx, dir, icons, fetcher };
}

afterEach(() => {
  vi.unstubAllGlobals();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('IconService', () => {
  it('按内容哈希去重存储，元数据按 owner 隔离', () => {
    const { icons, sqlite } = setup();
    const a = icons.store('owner-a', PNG, 'image/png', 'site.png');
    expect(a).toEqual({ ref: expect.stringMatching(/^[a-f0-9]{64}\.png$/), mime: 'image/png', size: PNG.length });

    // 同 owner 重复上传同一内容不新增记录
    expect(icons.store('owner-a', PNG, 'image/png').ref).toBe(a.ref);
    const countOwned = (owner: string) =>
      (sqlite.prepare('SELECT COUNT(*) AS n FROM icon_files WHERE owner_id = ?').get(owner) as { n: number }).n;
    expect(countOwned('owner-a')).toBe(1);

    // 另一账号可复用同一磁盘文件，但拥有独立元数据且互相不可见
    const b = icons.store('owner-b', PNG, 'image/png', 'other.png');
    expect(b.ref).toBe(a.ref);
    expect(countOwned('owner-b')).toBe(1);
    expect(icons.read('owner-a', a.ref)?.body.equals(PNG)).toBe(true);
    expect(icons.read('owner-b', a.ref)?.mime).toBe('image/png');

    const c = icons.store('owner-c', ICO, 'image/x-icon');
    expect(icons.read('owner-a', c.ref)).toBeNull();
    expect(icons.read('owner-c', c.ref)?.mime).toBe('image/x-icon');
  });

  it('上传支持 data URL 前缀并校验 MIME、数据与大小', () => {
    const { icons } = setup();
    const dataUrl = `data:image/png;base64,${PNG.toString('base64')}`;
    const uploaded = icons.upload('owner-a', { filename: 'favicon', mime: 'image/png', data: dataUrl });
    expect(uploaded.ref.endsWith('.png')).toBe(true);
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]);
    expect(icons.upload('owner-a', { mime: 'image/jpeg', data: jpeg.toString('base64') }).ref.endsWith('.jpg')).toBe(true);
    const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.from('x')]);
    expect(icons.store('owner-a', webp, 'image/webp').ref.endsWith('.webp')).toBe(true);
    const gif = Buffer.from('GIF89a-body');
    expect(icons.store('owner-a', gif, 'image/gif').ref.endsWith('.gif')).toBe(true);
    const svg = icons.store('owner-a', SVG, 'image/svg+xml');
    expect(svg.ref.endsWith('.svg')).toBe(true);

    expectSyncError(() => icons.upload('owner-a', { mime: 'text/html', data: 'abc' }), 400, /仅支持/);
    expectSyncError(() => icons.upload('owner-a', { mime: 'image/png' }), 400, /缺少图标数据/);
    expectSyncError(() => icons.store('owner-a', Buffer.alloc(0), 'image/png'), 400, /图标大小/);
    expectSyncError(() => icons.store('owner-a', Buffer.alloc(512 * 1024 + 1), 'image/png'), 400, /图标大小/);
    expectSyncError(() => icons.store('owner-a', Buffer.from('not-image'), 'image/png'), 400, /内容与声明/);
    expectSyncError(() => icons.store('owner-a', Buffer.from('<svg><script>alert(1)</script></svg>'), 'image/svg+xml'), 400, /内容/);
    expectSyncError(() => icons.store('owner-a', Buffer.from('<svg onload="alert(1)"></svg>'), 'image/svg+xml'), 400, /内容/);
    expectSyncError(() => icons.store('owner-a', PNG, 'image/webp'), 400, /内容/);
    expectSyncError(() => icons.store('owner-a', Buffer.from([0x00, 0x01, 0x00, 0x00]), 'image/x-icon'), 400, /内容/);
  });

  it('拒绝非法 ref 与已丢失的磁盘文件', () => {
    const { icons, dir } = setup();
    expect(icons.read('owner-a', '../etc/passwd')).toBeNull();
    expect(icons.read('owner-a', `${'a'.repeat(64)}.png`)).toBeNull();
    const stored = icons.store('owner-a', PNG, 'image/png');
    rmSync(join(dir, stored.ref));
    expect(icons.read('owner-a', stored.ref)).toBeNull();
  });

  it('元数据还在但磁盘文件丢失时，重新上传/抓取同内容会补写文件', () => {
    const { icons, dir, sqlite } = setup();
    const stored = icons.store('owner-a', PNG, 'image/png');
    rmSync(join(dir, stored.ref));
    expect(icons.read('owner-a', stored.ref)).toBeNull();

    // 相同内容 hash 不变：ref 与之前一致，但必须把缺失的文件写回去
    const again = icons.store('owner-a', PNG, 'image/png', 'fetch:site.example.com');
    expect(again.ref).toBe(stored.ref);
    expect(icons.read('owner-a', again.ref)?.body.equals(PNG)).toBe(true);
    const count = (sqlite.prepare('SELECT COUNT(*) AS n FROM icon_files WHERE owner_id = ?').get('owner-a') as { n: number }).n;
    expect(count).toBe(1);
  });
});

function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => handler(String(input), init));
  vi.stubGlobal('fetch', fn);
  return fn;
}

function imgRes(body: Buffer, mime: string, status = 200): Response {
  return new Response(new Uint8Array(body), { status, headers: { 'content-type': mime } });
}

function htmlRes(html: string, status = 200): Response {
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
}

describe('IconFetchService', () => {
  it('按优先级选择 apple-touch-icon 并记录实际来源', async () => {
    const { fetcher, icons } = setup();
    const html = `<html><head>
      <link rel="icon" href="/favicon-32.png" sizes="32x32">
      <link rel="apple-touch-icon" sizes="180x180" href="/apple.png">
      <meta property="og:image" content="https://cdn.example.com/og.png">
    </head></html>`;
    const fetchFn = mockFetch((url) => {
      if (url === 'https://site.example.com/') return htmlRes(html);
      if (url === 'https://site.example.com/apple.png') return imgRes(PNG, 'image/png');
      return new Response('not found', { status: 404 });
    });

    const result = await fetcher.fetch('owner-a', 'https://site.example.com/');
    expect(result.sourceUrl).toBe('https://site.example.com/apple.png');
    expect(result.mime).toBe('image/png');
    expect(fetchFn.mock.calls.map((c) => String(c[0]))).toEqual([
      'https://site.example.com/',
      'https://site.example.com/apple.png',
    ]);
    expect(icons.read('owner-a', result.ref)?.body.equals(PNG)).toBe(true);
    expect(icons.read('owner-b', result.ref)).toBeNull();
  });

  it('大尺寸 icon 加分、og:image 与 /favicon.ico 兜底依次降级', async () => {
    const { fetcher } = setup();
    const html = `<link rel="icon" href="icon-192.png" sizes="192x192">
      <link rel="icon" href="icon-64.png" sizes="64x64">
      <meta name="twitter:image" content="https://cdn.example.com/tw.png">
      <link rel="icon" href="javascript:alert(1)">
      <link rel="stylesheet" href="/style.css">`;
    const fetchFn = mockFetch((url) => {
      if (url === 'https://site.example.com/start') return htmlRes(html, 200);
      if (url === 'https://site.example.com/icon-192.png') return imgRes(PNG, 'image/png');
      return new Response('', { status: 404 });
    });
    const result = await fetcher.fetch('owner-a', 'https://site.example.com/start');
    expect(result.sourceUrl).toBe('https://site.example.com/icon-192.png');
    // 命中第一个候选后不再请求后续来源
    expect(fetchFn.mock.calls).toHaveLength(2);
  });

  it('候选返回非图片类型或伪装图片时继续尝试，最终回退 favicon.ico', async () => {
    const { fetcher } = setup();
    const html = `<link rel="icon" href="/page.png"><meta property="og:image" content="/fake.png">`;
    const fetchFn = mockFetch((url) => {
      if (url === 'https://site.example.com/') return htmlRes(html);
      if (url === 'https://site.example.com/page.png') return htmlRes('<html>not an image</html>'); // Content-Type 不符
      if (url === 'https://site.example.com/fake.png') return imgRes(Buffer.from('not a png'), 'image/png'); // 魔数不符
      if (url === 'https://site.example.com/favicon.ico') return imgRes(ICO, 'image/x-icon');
      return new Response('', { status: 404 });
    });
    const result = await fetcher.fetch('owner-a', 'https://site.example.com/');
    expect(result.sourceUrl).toBe('https://site.example.com/favicon.ico');
    expect(result.ref.endsWith('.ico')).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(4);

    const none = mockFetch(() => new Response('', { status: 404 }));
    await expectHttpError(fetcher.fetch('owner-a', 'https://empty.example.com/'), 422, /未能从该网址获取到图标/);
    expect(none).toHaveBeenCalled();
  });

  it('页面本身获取失败时仍可回退抓取 /favicon.ico', async () => {
    const { fetcher } = setup();
    const fetchFn = mockFetch((url) => {
      if (url === 'https://no-page.example.com/') throw new Error('ECONNRESET');
      if (url === 'https://no-page.example.com/favicon.ico') return imgRes(PNG, 'image/png');
      return new Response('', { status: 404 });
    });
    const result = await fetcher.fetch('owner-a', 'https://no-page.example.com/');
    expect(result.sourceUrl).toBe('https://no-page.example.com/favicon.ico');
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('跟随有限次 http 重定向，重定向到云元数据地址被拒绝', async () => {
    const { fetcher } = setup();
    mockFetch((url) => {
      if (url === 'https://redirect.example.com/') {
        return new Response(null, { status: 302, headers: { location: 'https://final.example.com/home' } });
      }
      if (url === 'https://final.example.com/home') return htmlRes('<link rel="icon" href="/fav.png">');
      if (url === 'https://final.example.com/fav.png') return imgRes(PNG, 'image/png');
      return new Response('', { status: 404 });
    });
    const ok = await fetcher.fetch('owner-a', 'https://redirect.example.com/');
    expect(ok.sourceUrl).toBe('https://final.example.com/fav.png');

    mockFetch(() => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data' } }));
    await expectHttpError(fetcher.fetch('owner-a', 'https://evil.example.com/'), 400, /云元数据/);

    // 缺少 Location 的重定向按不可用处理
    mockFetch((url) => {
      if (url === 'https://noloc.example.com/') return new Response(null, { status: 302 });
      return new Response('', { status: 404 });
    });
    await expectHttpError(fetcher.fetch('owner-a', 'https://noloc.example.com/'), 422);
  });

  it('超过最大重定向次数后放弃', async () => {
    const { fetcher } = setup();
    let hops = 0;
    mockFetch((url) => {
      if (url.endsWith('/favicon.ico')) return new Response('', { status: 404 });
      hops += 1;
      return new Response(null, { status: 301, headers: { location: `/hop-${hops}` } });
    });
    await expectHttpError(fetcher.fetch('owner-a', 'https://loop.example.com/'), 422);
    expect(hops).toBe(5); // 初始请求 + MAX_REDIRECTS(4) 次重定向
  });

  it('拒绝非 http(s)、非法地址与云元数据端点', async () => {
    const { fetcher } = setup();
    await expectHttpError(fetcher.fetch('owner-a', 'not a url'), 400, /网址格式/);
    await expectHttpError(fetcher.fetch('owner-a', 'ftp://example.com'), 400, /仅支持 http/);
    await expectHttpError(fetcher.fetch('owner-a', 'file:///etc/passwd'), 400, /仅支持 http/);
    await expectHttpError(fetcher.fetch('owner-a', 'http://169.254.169.254/latest/meta-data'), 400, /云元数据/);
    await expectHttpError(fetcher.fetch('owner-a', 'http://[fd00:ec2::254]/'), 400, /云元数据/);
    await expectHttpError(fetcher.fetch('owner-a', 'http://metadata.google.internal/'), 400, /云元数据/);
    await expectHttpError(fetcher.fetch('owner-a', 'http://metadata.azure.com/'), 400, /云元数据/);
    await expectHttpError(fetcher.fetch('owner-a', 'http://100.100.100.200/'), 400, /云元数据/);
  });

  it('忽略非 2xx、超限与读取失败的候选响应', async () => {
    const { fetcher } = setup();
    mockFetch((url) => {
      if (url === 'https://big.example.com/') return htmlRes('<link rel="icon" href="/big.png">');
      if (url === 'https://big.example.com/big.png') {
        return new Response(new Uint8Array(PNG), {
          status: 200,
          headers: { 'content-type': 'image/png', 'content-length': String(1024 * 1024) },
        });
      }
      if (url === 'https://big.example.com/favicon.ico') return new Response('', { status: 403 });
      return new Response('', { status: 404 });
    });
    await expectHttpError(fetcher.fetch('owner-a', 'https://big.example.com/'), 422);
  });
});
