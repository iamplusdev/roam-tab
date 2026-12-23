import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebDavClient, type WebDavCredentials } from '../src/services/webdav-client.js';
import type { SyncSnapshot } from '@roamtab/shared';

const CREDS: WebDavCredentials = {
  url: 'https://dav.example.com/remote.php/dav/files/u/',
  remotePath: '/roam/nodes.json',
  username: 'alice',
  password: 'secret',
};

function snapshot(deviceId: string, nodes: SyncSnapshot['nodes'] = []): SyncSnapshot {
  return {
    meta: { schemaVersion: 1, deviceId, hlc: { p: 1, c: 0, id: deviceId } },
    nodes,
    tombstones: [],
    orders: [],
    conflicts: [],
  };
}

function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => handler(String(input), init));
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('WebDavClient', () => {
  it('拼接远端路径并合并鉴权头、If-Match 与 Content-Type', async () => {
    const fetchFn = mockFetch(() => new Response(null, { status: 201, headers: { etag: '"v2"' } }));
    const client = new WebDavClient(CREDS);
    const res = await client.push(snapshot('dev-a'), '"v1"');

    expect(res).toEqual({ ok: true, etag: '"v2"', conflict: false });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://dav.example.com/remote.php/dav/files/u/roam/nodes.json');
    expect(init.method).toBe('PUT');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Basic ${Buffer.from('alice:secret').toString('base64')}`);
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers['If-Match']).toBe('"v1"');
  });

  it('无凭据时不带 Authorization，无 ETag 时不带 If-Match', async () => {
    const fetchFn = mockFetch(() => new Response(null, { status: 201 }));
    const client = new WebDavClient({ url: 'https://dav.example.com', remotePath: 'nodes.json' });
    const res = await client.push(snapshot('dev-a'), null);
    expect(res).toEqual({ ok: true, etag: null, conflict: false });
    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://dav.example.com/nodes.json');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
    expect(headers['If-Match']).toBeUndefined();
  });

  it('probe 识别 ETag 能力与不存在状态', async () => {
    mockFetch(() => new Response(null, { status: 404 }));
    expect(await new WebDavClient(CREDS).probe()).toEqual({ etagSupported: false, etag: null, exists: false });

    mockFetch(() => new Response(null, { status: 200, headers: { etag: '"abc"' } }));
    expect(await new WebDavClient(CREDS).probe()).toEqual({ etagSupported: true, etag: '"abc"', exists: true });

    mockFetch(() => new Response(null, { status: 200 }));
    const noEtag = await new WebDavClient(CREDS).probe();
    expect(noEtag).toMatchObject({ etagSupported: false, etag: null, exists: true });
    expect(noEtag.note).toContain('未返回 ETag');
  });

  it('HEAD 不被支持（405 / 网络错误）时降级并给出原因', async () => {
    mockFetch(() => new Response(null, { status: 405 }));
    const res = await new WebDavClient(CREDS).probe();
    expect(res).toMatchObject({ etagSupported: false, etag: null, exists: false });
    expect(res.note).toContain('HEAD 探测失败');

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('ECONNREFUSED'); }));
    const down = await new WebDavClient(CREDS).probe();
    expect(down.etagSupported).toBe(false);
    expect(down.note).toContain('ECONNREFUSED');
  });

  it('pull 处理 404、空文件、合法快照与非法内容', async () => {
    mockFetch(() => new Response('', { status: 404 }));
    expect(await new WebDavClient(CREDS).pull()).toEqual({ snapshot: null, etag: null });

    mockFetch(() => new Response('   ', { status: 200, headers: { etag: '"e1"' } }));
    expect(await new WebDavClient(CREDS).pull()).toEqual({ snapshot: null, etag: '"e1"' });

    const snap = snapshot('dev-remote', []);
    mockFetch(() => new Response(JSON.stringify(snap), { status: 200, headers: { etag: '"e2"' } }));
    const pulled = await new WebDavClient(CREDS).pull();
    expect(pulled.etag).toBe('"e2"');
    expect(pulled.snapshot?.meta.deviceId).toBe('dev-remote');

    mockFetch(() => new Response('not-json', { status: 200 }));
    await expect(new WebDavClient(CREDS).pull()).rejects.toThrow('远端快照不是合法 JSON');

    mockFetch(() => new Response(JSON.stringify({ nodes: [] }), { status: 200 }));
    await expect(new WebDavClient(CREDS).pull()).rejects.toThrow('远端快照格式不正确');

    mockFetch(() => new Response('oops', { status: 500 }));
    await expect(new WebDavClient(CREDS).pull()).rejects.toThrow('GET 返回 HTTP 500');
  });

  it('push 将 412 识别为冲突，其它错误抛出', async () => {
    mockFetch(() => new Response(null, { status: 412 }));
    expect(await new WebDavClient(CREDS).push(snapshot('dev-a'), '"stale"')).toEqual({
      ok: false, etag: null, conflict: true,
    });

    mockFetch(() => new Response(null, { status: 507 }));
    await expect(new WebDavClient(CREDS).push(snapshot('dev-a'), '"stale"')).rejects.toThrow('PUT 返回 HTTP 507');
  });
});
