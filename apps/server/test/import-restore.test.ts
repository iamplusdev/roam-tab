import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cmpHlc } from '@roamtab/shared';
import { buildApp } from '../src/app.js';
import { NodeService } from '../src/services/node-service.js';
import { HttpError } from '../src/http-error.js';
import { countRows, createTestContext } from './helpers.js';

type BundleNode = { id: string; type: string; name: string };

describe('导入与恢复：软删除墓碑不再挡住同 id 节点', () => {
  it('同 id 已软删除时 create 复活节点：覆盖字段、清理墓碑、HLC 更新', () => {
    const { db, hlc, sqlite } = createTestContext();
    const ns = new NodeService(db, hlc, 'local');
    const first = ns.create({ id: 'n1', name: '旧名称', type: 'link', url: 'https://a.example' });

    expect(ns.remove('n1')).toBe(true);
    expect(ns.list()).toHaveLength(0);
    expect(countRows(sqlite, 'tombstones', 'node_id = ?', 'n1')).toBe(1);

    const revived = ns.create({ id: 'n1', name: '新名称', type: 'link', url: 'https://b.example' });
    expect(revived.id).toBe('n1');
    expect(revived.name).toBe('新名称');
    expect(revived.url).toBe('https://b.example');
    expect(cmpHlc(revived.hlc, first.hlc)).toBeGreaterThan(0);
    expect(ns.list().map((n) => n.id)).toEqual(['n1']);
    expect(countRows(sqlite, 'tombstones', 'node_id = ?', 'n1')).toBe(0);

    // 仍然存在的节点重复创建依旧按重复处理
    expect(() => ns.create({ id: 'n1', name: '重复', type: 'link' })).toThrow(HttpError);
  });

  it('清空全部图标后重新导入同一份备份：全部复活而不被跳过，再次导入才判重复', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'roamtab-import-'));
    const app = await buildApp({ dbPath: join(dir, 'test.db'), dev: true });
    try {
      const before = (await (await app.inject({ method: 'GET', url: '/api/nodes' })).json()) as BundleNode[];
      expect(before.length).toBeGreaterThan(0);
      const bundle = (await app.inject({ method: 'GET', url: '/api/export' })).json() as {
        schemaVersion: number;
        nodes: BundleNode[];
      };

      for (const node of before) {
        const res = await app.inject({ method: 'DELETE', url: `/api/nodes/${node.id}` });
        expect(res.statusCode).toBe(200);
      }
      expect((await app.inject({ method: 'GET', url: '/api/nodes' })).json()).toEqual([]);

      const imported = await app.inject({
        method: 'POST',
        url: '/api/import',
        payload: { schemaVersion: bundle.schemaVersion, nodes: bundle.nodes },
      });
      expect(imported.statusCode).toBe(200);
      expect(imported.json()).toEqual({ imported: bundle.nodes.length, skipped: 0, total: bundle.nodes.length });

      const after = (await (await app.inject({ method: 'GET', url: '/api/nodes' })).json()) as BundleNode[];
      expect(after.map((n) => n.id).sort()).toEqual(bundle.nodes.map((n) => n.id).sort());
      expect(after.map((n) => n.name).sort()).toEqual(bundle.nodes.map((n) => n.name).sort());

      // 现在节点都还在：再导入一次应全部跳过
      const again = await app.inject({
        method: 'POST',
        url: '/api/import',
        payload: { schemaVersion: bundle.schemaVersion, nodes: bundle.nodes },
      });
      expect(again.json()).toEqual({ imported: 0, skipped: bundle.nodes.length, total: bundle.nodes.length });
    } finally {
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('删除节点后从包含它的本地备份恢复：不冲突且节点复活、墓碑清空', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'roamtab-restore-'));
    const app = await buildApp({ dbPath: join(dir, 'test.db'), dev: true });
    try {
      const before = (await (await app.inject({ method: 'GET', url: '/api/nodes' })).json()) as BundleNode[];
      const target = before[0];
      const backup = (await app.inject({ method: 'POST', url: '/api/backups' })).json() as { id: string };

      expect((await app.inject({ method: 'DELETE', url: `/api/nodes/${target.id}` })).statusCode).toBe(200);
      const restored = await app.inject({ method: 'POST', url: `/api/backups/${backup.id}/restore` });
      expect(restored.statusCode).toBe(200);

      const after = (await (await app.inject({ method: 'GET', url: '/api/nodes' })).json()) as BundleNode[];
      expect(after.map((n) => n.id).sort()).toEqual(before.map((n) => n.id).sort());
    } finally {
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('restore 复活软删除节点时清理墓碑', () => {
    const { db, hlc, sqlite } = createTestContext();
    const ns = new NodeService(db, hlc, 'local');
    ns.create({ id: 'a', name: 'A', type: 'link', url: 'https://a.example' });
    ns.create({ id: 'b', name: 'B', type: 'link', url: 'https://b.example' });
    const snapshot = ns.list();

    ns.remove('a');
    expect(countRows(sqlite, 'tombstones', 'node_id = ?', 'a')).toBe(1);

    const restored = ns.restore(snapshot);
    expect(restored.map((n) => n.id).sort()).toEqual(['a', 'b']);
    expect(countRows(sqlite, 'tombstones')).toBe(0);
  });
});
