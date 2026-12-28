import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';

describe('客户端网络信息接口', () => {
  it('返回经反代转发的客户端 IP 候选并去重', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'roamtab-net-'));
    const app = await buildApp({ dbPath: join(dir, 'test.db'), dev: true });
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/network/client',
        headers: { 'x-forwarded-for': '192.168.2.50, 10.0.0.1', 'x-real-ip': '192.168.2.50' },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { ips: string[] };
      expect(body.ips[0]).toBe('192.168.2.50');
      expect(body.ips).toContain('10.0.0.1');
      expect(new Set(body.ips).size).toBe(body.ips.length);
    } finally {
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
