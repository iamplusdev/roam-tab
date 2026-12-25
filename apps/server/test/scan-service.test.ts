import { afterEach, describe, expect, it } from 'vitest';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SCAN_NOT_CONFIGURED_ERROR,
  ScanService,
  normalizeSocketPath,
  parseContainers,
  rowToDiscovery,
  scanEndpointFromEnv,
} from '../src/services/scan-service.js';
import { createTestContext } from './helpers.js';

const openServers: Server[] = [];
const tempDirs: string[] = [];

function track(server: Server): Server {
  openServers.push(server);
  return server;
}

afterEach(async () => {
  await Promise.all(
    openServers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    ),
  );
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function listen(server: Server, target: { port: number; host: string } | string): Promise<void> {
  track(server);
  return new Promise((resolve) => server.listen(target as never, resolve));
}

async function startHttpProxy(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<{ url: string; server: Server }> {
  const server = createServer(handler);
  await listen(server, { port: 0, host: '127.0.0.1' });
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, server };
}

function listenSocket(server: Server, pipeName: string): Promise<void> {
  track(server);
  return new Promise((resolve) => server.listen(pipeName, resolve));
}

function makeSocketPath(): string {
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\roamtab-scan-test-${process.pid}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  }
  const dir = mkdtempSync(join(tmpdir(), 'roamtab-scan-'));
  tempDirs.push(dir);
  return join(dir, 'docker.sock');
}

const CONTAINERS = [
  {
    Id: 'abc123',
    Names: ['/web'],
    Ports: [
      { PrivatePort: 80, PublicPort: 8080, Type: 'tcp' },
      { PrivatePort: 80, PublicPort: 8080, Type: 'tcp' },
      { PrivatePort: 53, Type: 'udp' },
    ],
  },
  { Id: 'def456' },
];

describe('scanEndpointFromEnv', () => {
  it('都未配置时返回 null（扫描禁用）', () => {
    expect(scanEndpointFromEnv({})).toBeNull();
    expect(scanEndpointFromEnv({ ROAMTAB_DOCKER_PROXY_URL: '', ROAMTAB_DOCKER_SOCKET: '  ' })).toBeNull();
  });

  it('未配置 socket 时使用代理地址并去掉末尾斜杠', () => {
    expect(scanEndpointFromEnv({ ROAMTAB_DOCKER_PROXY_URL: ' http://docker-socket-proxy:2375/// ' })).toEqual({
      kind: 'proxy',
      url: 'http://docker-socket-proxy:2375',
    });
  });

  it('显式配置 ROAMTAB_DOCKER_SOCKET 时优先走 socket，支持 unix:// 前缀', () => {
    expect(scanEndpointFromEnv({ ROAMTAB_DOCKER_SOCKET: '/var/run/docker.sock' })).toEqual({
      kind: 'socket',
      path: '/var/run/docker.sock',
    });
    expect(
      scanEndpointFromEnv({
        ROAMTAB_DOCKER_SOCKET: 'unix:///var/run/docker.sock',
        ROAMTAB_DOCKER_PROXY_URL: 'http://docker-socket-proxy:2375',
      }),
    ).toEqual({ kind: 'socket', path: '/var/run/docker.sock' });
  });

  it('socket 仅有 unix:// 时退回代理配置', () => {
    expect(scanEndpointFromEnv({ ROAMTAB_DOCKER_SOCKET: 'unix://', ROAMTAB_DOCKER_PROXY_URL: 'http://p:2375' })).toEqual({
      kind: 'proxy',
      url: 'http://p:2375',
    });
  });

  it('normalizeSocketPath 处理空白、unix:// 前缀与 Windows 命名管道', () => {
    expect(normalizeSocketPath(undefined)).toBeNull();
    expect(normalizeSocketPath('   ')).toBeNull();
    expect(normalizeSocketPath('unix://')).toBeNull();
    expect(normalizeSocketPath(' /var/run/docker.sock ')).toBe('/var/run/docker.sock');
    expect(normalizeSocketPath('\\\\?\\pipe\\docker_engine')).toBe('\\\\?\\pipe\\docker_engine');
  });
});

describe('parseContainers', () => {
  it('解析名称、去重 IPv4/IPv6 重复端口并补全缺省值', () => {
    const items = parseContainers(CONTAINERS);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      containerId: 'abc123',
      name: 'web',
      ports: [
        { private: 80, public: 8080, type: 'tcp' },
        { private: 53, type: 'udp' },
      ],
    });
    // 无 Names 时回退容器 ID，无端口时为空数组
    expect(items[1]).toMatchObject({ containerId: 'def456', name: 'def456', ports: [] });
    expect(items[0].discoveredAt).toBeTypeOf('number');
  });

  it('rowToDiscovery 还原数据库行', () => {
    expect(
      rowToDiscovery({ containerId: 'c1', name: 'n1', portsJson: '[{"private":80,"type":"tcp"}]', discoveredAt: 5 }),
    ).toEqual({ containerId: 'c1', name: 'n1', ports: [{ private: 80, type: 'tcp' }], discoveredAt: 5 });
  });
});

describe('ScanService（未配置）', () => {
  it('扫描禁用时 cached 与 scan 都返回错误提示且不抛异常', async () => {
    const { db } = createTestContext();
    const service = new ScanService(db, null);
    expect(service.cached()).toEqual({
      ok: false,
      discoveredAt: null,
      items: [],
      error: SCAN_NOT_CONFIGURED_ERROR,
    });
    const result = await service.scan();
    expect(result.ok).toBe(false);
    expect(result.error).toBe(SCAN_NOT_CONFIGURED_ERROR);
  });
});

describe('ScanService（只读 HTTP 代理）', () => {
  it('扫描成功写入发现项，get 可查询，缓存读取不触发请求', async () => {
    const { db } = createTestContext();
    const urls: string[] = [];
    let mode: 'ok' | 'object' | 'badjson' | 'fail' | 'hang' = 'ok';
    const { url } = await startHttpProxy((req, res) => {
      urls.push(`${req.method} ${req.url}`);
      if (mode === 'hang') return;
      if (mode === 'fail') {
        res.writeHead(500, { 'content-type': 'text/plain' }).end('boom');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      if (mode === 'object') res.end(JSON.stringify({ message: 'not an array' }));
      else if (mode === 'badjson') res.end('{oops');
      else res.end(JSON.stringify(CONTAINERS));
    });
    const service = new ScanService(db, { kind: 'proxy', url: `${url}/` });

    const result = await service.scan();
    expect(result.ok).toBe(true);
    expect(result.discoveredAt).toBeTypeOf('number');
    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({ containerId: 'abc123', name: 'web' });
    expect(urls[0]).toBe('GET /containers/json?all=0');

    // 缓存读取不再发请求
    const before = urls.length;
    const cached = service.cached();
    expect(urls.length).toBe(before);
    expect(cached.ok).toBe(true);
    expect(cached.items).toHaveLength(2);
    expect(cached.discoveredAt).toBe(result.discoveredAt);
    expect(service.get('abc123')?.name).toBe('web');
    expect(service.get('missing')).toBeNull();

    // 代理失败：降级返回上次缓存
    mode = 'fail';
    const failed = await service.scan();
    expect(failed.ok).toBe(false);
    expect(failed.error).toContain('代理返回 HTTP 500');
    expect(failed.items).toHaveLength(2);

    // 返回非数组 / 非法 JSON
    mode = 'object';
    expect((await service.scan()).error).toBe('扫描失败：返回格式错误');
    mode = 'badjson';
    expect((await service.scan()).error?.startsWith('扫描失败：')).toBe(true);
  });

  it('代理超时与不可达时返回降级结果', async () => {
    const { db } = createTestContext();
    let mode: 'ok' | 'hang' = 'hang';
    const { url } = await startHttpProxy((_req, res) => {
      if (mode === 'ok') res.writeHead(200, { 'content-type': 'application/json' }).end('[]');
    });
    const service = new ScanService(db, { kind: 'proxy', url }, 120);
    const timedOut = await service.scan();
    expect(timedOut.ok).toBe(false);
    expect(timedOut.error?.startsWith('扫描失败：')).toBe(true);

    mode = 'ok';
    expect((await service.scan()).ok).toBe(true);
    // 指向关闭的端口
    const unreachable = new ScanService(db, { kind: 'proxy', url: 'http://127.0.0.1:1' }, 300);
    const down = await unreachable.scan();
    expect(down.ok).toBe(false);
    expect(down.error?.startsWith('扫描失败：')).toBe(true);
  });
});

describe('ScanService（Docker Unix Socket）', () => {
  it('直接连接 socket 读取运行中容器，并且只请求只读接口', async () => {
    const { db } = createTestContext();
    const socketPath = makeSocketPath();
    const urls: string[] = [];
    const server = createServer((req, res) => {
      urls.push(`${req.method} ${req.url}`);
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(CONTAINERS));
    });
    await listenSocket(server, socketPath);
    const service = new ScanService(db, { kind: 'socket', path: socketPath });

    const result = await service.scan();
    expect(result.ok).toBe(true);
    expect(result.items).toHaveLength(2);
    expect(result.items[1].name).toBe('def456');
    expect(urls).toEqual(['GET /containers/json?all=0']);
    expect(service.cached().ok).toBe(true);
    expect(service.get('abc123')?.ports).toEqual([
      { private: 80, public: 8080, type: 'tcp' },
      { private: 53, type: 'udp' },
    ]);
  });

  it('socket 返回错误状态、非法 JSON 或非数组时均降级并保留旧缓存', async () => {
    const { db } = createTestContext();
    const socketPath = makeSocketPath();
    let mode: 'fail' | 'badjson' | 'object' | 'ok' = 'fail';
    const server = createServer((_req, res) => {
      if (mode === 'fail') {
        res.writeHead(500, { 'content-type': 'text/plain' }).end('boom');
      } else if (mode === 'badjson') {
        res.writeHead(200).end('{oops');
      } else if (mode === 'object') {
        res.writeHead(200).end(JSON.stringify({ message: 'nope' }));
      } else {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(CONTAINERS));
      }
    });
    await listenSocket(server, socketPath);
    const service = new ScanService(db, { kind: 'socket', path: socketPath }, 300);

    expect((await service.scan()).error).toBe('扫描失败：Docker Socket 返回 HTTP 500');
    mode = 'badjson';
    expect((await service.scan()).error).toBe('扫描失败：返回格式错误');
    mode = 'object';
    expect((await service.scan()).error).toBe('扫描失败：返回格式错误');

    // 先写一条缓存，再验证降级时保留旧数据
    mode = 'ok';
    expect((await service.scan()).ok).toBe(true);
    mode = 'fail';
    const degraded = await service.scan();
    expect(degraded.ok).toBe(false);
    expect(degraded.items).toHaveLength(2);
  });

  it('socket 响应超过上限时返回响应过大降级', async () => {
    const { db } = createTestContext();
    const socketPath = makeSocketPath();
    const server = createServer((_req, res) => {
      res.on('error', () => {});
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('x'.repeat(3 * 1024 * 1024));
    });
    await listenSocket(server, socketPath);
    const service = new ScanService(db, { kind: 'socket', path: socketPath }, 1000);
    const result = await service.scan();
    expect(result.ok).toBe(false);
    expect(result.error).toBe('扫描失败：响应过大');
  });

  it('socket 路径不存在时返回降级错误', async () => {
    const { db } = createTestContext();
    const missingPath = process.platform === 'win32'
      ? `\\\\.\\pipe\\roamtab-scan-missing-${process.pid}-${Date.now()}`
      : join(tmpdir(), `roamtab-scan-missing-${process.pid}-${Date.now()}.sock`);
    const service = new ScanService(db, { kind: 'socket', path: missingPath }, 300);
    const result = await service.scan();
    expect(result.ok).toBe(false);
    expect(result.error?.startsWith('扫描失败：')).toBe(true);
  });

  it('socket 挂起超过超时时间后返回降级', async () => {
    const { db } = createTestContext();
    const socketPath = makeSocketPath();
    const server = createServer((_req, _res) => {
      // 故意不响应
    });
    await listenSocket(server, socketPath);
    const service = new ScanService(db, { kind: 'socket', path: socketPath }, 120);
    const result = await service.scan();
    expect(result.ok).toBe(false);
    expect(result.error).toBe('扫描失败：请求超时');
  });
});
