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

  it('导入还原布局：保留文件夹层级、分组、网格槽位、组件配置与图标大小设置', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'roamtab-import-layout-'));
    const app = await buildApp({ dbPath: join(dir, 'test.db'), dev: true });
    try {
      const seed = (await (await app.inject({ method: 'GET', url: '/api/nodes' })).json()) as BundleNode[];
      for (const node of seed) await app.inject({ method: 'DELETE', url: `/api/nodes/${node.id}` });

      await app.inject({ method: 'PATCH', url: '/api/settings', payload: { icons: { size: 46 } } });
      const expectedSize = (
        (await (await app.inject({ method: 'GET', url: '/api/settings' })).json()) as { icons: { size: number } }
      ).icons.size;

      const folder = (
        await app.inject({
          method: 'POST',
          url: '/api/nodes',
          payload: { name: '工具', type: 'folder', groupId: 'default', isExpanded: true },
        })
      ).json() as { id: string };
      const child = (
        await app.inject({
          method: 'POST',
          url: '/api/nodes',
          payload: { name: '子图标', type: 'link', url: 'https://child.example', parentId: folder.id },
        })
      ).json() as { id: string };
      const link = (
        await app.inject({
          method: 'POST',
          url: '/api/nodes',
          payload: { name: '链接', type: 'link', url: 'https://link.example', groupId: 'default' },
        })
      ).json() as { id: string };
      const widgetPayload = {
        name: '天气',
        type: 'widget',
        widgetType: 'weather',
        widgetConfig: { size: '4x2', city: '厦门', latitude: 24.48, longitude: 118.08 },
        groupId: 'default',
      };
      const widget = (await app.inject({ method: 'POST', url: '/api/nodes', payload: widgetPayload })).json() as {
        id: string;
      };

      // 显式槽位：文件夹 3、链接 7、组件 12；文件夹内子图标 2
      await app.inject({
        method: 'POST',
        url: '/api/nodes/reorder',
        payload: {
          items: [
            { id: folder.id, parentId: null, orderIndex: 3 },
            { id: link.id, parentId: null, orderIndex: 7 },
            { id: widget.id, parentId: null, orderIndex: 12 },
            { id: child.id, parentId: folder.id, orderIndex: 2 },
          ],
        },
      });
      const before = (await (await app.inject({ method: 'GET', url: '/api/nodes' })).json()) as Array<
        BundleNode & {
          parentId: string | null;
          orderIndex: number;
          groupId?: string;
          widgetType?: string;
          widgetConfig?: Record<string, unknown>;
        }
      >;
      const bundle = (await app.inject({ method: 'GET', url: '/api/export' })).json() as {
        schemaVersion: number;
        nodes: typeof before;
        settings: { icons: { size: number } };
      };
      expect(bundle.settings.icons.size).toBe(expectedSize);
      const bundledWidget = bundle.nodes.find((n) => n.id === widget.id);
      expect(bundledWidget?.widgetType).toBe('weather');
      expect(bundledWidget?.widgetConfig).toEqual(widgetPayload.widgetConfig);

      // 清空并改掉设置，再导入同一份备份
      for (const node of before) await app.inject({ method: 'DELETE', url: `/api/nodes/${node.id}` });
      await app.inject({ method: 'PATCH', url: '/api/settings', payload: { icons: { size: 72 } } });

      const imported = await app.inject({
        method: 'POST',
        url: '/api/import',
        payload: { schemaVersion: bundle.schemaVersion, nodes: bundle.nodes, settings: bundle.settings },
      });
      expect(imported.json()).toEqual({ imported: 4, skipped: 0, total: 4 });

      const after = (await (await app.inject({ method: 'GET', url: '/api/nodes' })).json()) as typeof before;
      const pick = (list: typeof before) =>
        list
          .map((n) => ({
            id: n.id,
            parentId: n.parentId,
            orderIndex: n.orderIndex,
            groupId: n.groupId,
            widgetType: n.widgetType,
            widgetConfig: n.widgetConfig,
          }))
          .sort((a, b) => a.id.localeCompare(b.id));
      expect(pick(after)).toEqual(pick(before));
      expect(after.find((n) => n.id === child.id)?.parentId).toBe(folder.id);
      expect(after.find((n) => n.id === folder.id)?.orderIndex).toBe(3);
      expect(after.find((n) => n.id === widget.id)?.widgetConfig).toEqual(widgetPayload.widgetConfig);

      const settings = (await (await app.inject({ method: 'GET', url: '/api/settings' })).json()) as {
        icons: { size: number };
      };
      expect(settings.icons.size).toBe(expectedSize);
    } finally {
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('导入时槽位被占用回退末尾、父文件夹缺失回退根级，子节点先于文件夹列出也能挂回', () => {
    const { db, hlc } = createTestContext();
    const ns = new NodeService(db, hlc, 'local');
    ns.create({ id: 'exist', name: '现有', type: 'link', url: 'https://e.example', orderIndex: 0 });

    const result = ns.importNodes([
      { id: 'c1', name: '子', type: 'link', url: 'https://c.example', parentId: 'f1', orderIndex: 0 },
      { id: 'f1', name: '夹', type: 'folder', orderIndex: 0 },
      { id: 'x1', name: '占位', type: 'link', url: 'https://x.example', orderIndex: 0 },
      { id: 'o1', name: '孤儿', type: 'link', url: 'https://o.example', parentId: 'missing' },
    ]);
    expect(result).toEqual({ imported: 4, skipped: 0, total: 4 });
    // 子节点挂回先导入的文件夹（即使数组里文件夹排在后面）
    expect(ns.get('f1')?.orderIndex).toBe(1);
    expect(ns.get('c1')?.parentId).toBe('f1');
    expect(ns.get('c1')?.orderIndex).toBe(0);
    // 与现有节点冲突的槽位回退到末尾
    expect(ns.get('x1')?.orderIndex).toBe(2);
    // 父文件夹不存在时回退根级
    expect(ns.get('o1')?.parentId).toBeNull();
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
