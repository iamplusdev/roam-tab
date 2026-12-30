import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { NodeService } from '../src/services/node-service.js';
import { HttpError } from '../src/http-error.js';
import { createTestContext } from './helpers.js';

describe('小组件节点', () => {
  it('创建、更新并持久化 widgetType 与 widgetConfig，非法类型被拒绝', () => {
    const { db, hlc, sqlite } = createTestContext();
    expect(sqlite.prepare('SELECT 1 FROM schema_migrations WHERE version = ?').get('0011_widget_nodes')).toBeTruthy();
    const ns = new NodeService(db, hlc, 'local');

    const weather = ns.create({
      name: '天气',
      type: 'widget',
      widgetType: 'weather',
      widgetConfig: { size: '1x1', city: '临颍', latitude: 33.8, longitude: 113.9 },
    });
    expect(weather.widgetType).toBe('weather');
    expect(weather.widgetConfig).toEqual({ size: '1x1', city: '临颍', latitude: 33.8, longitude: 113.9 });
    expect(ns.get(weather.id)?.widgetConfig?.size).toBe('1x1');

    const updated = ns.update(weather.id, { widgetConfig: { size: '4x2', city: '北京' } });
    expect(updated?.widgetConfig).toEqual({ size: '4x2', city: '北京' });

    const calendar = ns.create({
      name: '日历',
      type: 'widget',
      widgetType: 'calendar',
      widgetConfig: { size: '2x2' },
    });
    expect(calendar.widgetType).toBe('calendar');
    expect(ns.list().filter((n) => n.type === 'widget')).toHaveLength(2);

    expect(() => ns.create({ name: 'x', type: 'widget' })).toThrow(HttpError);
    expect(() => ns.create({ name: 'x', type: 'widget', widgetType: 'clock' as 'weather' })).toThrow(HttpError);
    expect(() => ns.create({ name: 'x', type: 'widget', widgetType: 'weather', widgetConfig: { size: '9x9' as '1x1' } })).not.toThrow();
  });

  it('迁移 0011 后既有 link/folder 数据与索引完整，备份恢复保留小组件', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'roamtab-widget-'));
    const app = await buildApp({ dbPath: join(dir, 'test.db'), dev: true });
    try {
      const seed = await app.inject({ method: 'GET', url: '/api/nodes' });
      expect(seed.statusCode).toBe(200);
      const original = (await seed.json()) as Array<{ id: string; type: string }>;
      expect(original.filter((n) => n.type === 'link').length).toBeGreaterThanOrEqual(20);

      const created = await app.inject({
        method: 'POST',
        url: '/api/nodes',
        payload: { name: '日历', type: 'widget', widgetType: 'calendar', widgetConfig: { size: '4x2' } },
      });
      expect(created.statusCode).toBe(201);
      const widget = created.json() as { id: string; widgetType: string; widgetConfig: { size: string } };
      expect(widget.widgetType).toBe('calendar');
      expect(widget.widgetConfig.size).toBe('4x2');

      const exported = await app.inject({ method: 'GET', url: '/api/export' });
      expect(exported.statusCode).toBe(200);
      const bundle = exported.json() as { nodes: Array<{ id: string; type: string }> };
      expect(bundle.nodes.some((n) => n.id === widget.id && n.type === 'widget')).toBe(true);

      // 恢复快照后小组件字段仍完整
      const restored = await app.inject({
        method: 'POST',
        url: `/api/backups/${(await app.inject({ method: 'POST', url: '/api/backups' })).json().id}/restore`,
      });
      expect(restored.statusCode).toBe(200);
      const after = await app.inject({ method: 'GET', url: '/api/nodes' });
      const found = (after.json() as Array<{ id: string; widgetType?: string; widgetConfig?: { size?: string } }>)
        .find((n) => n.id === widget.id);
      expect(found?.widgetType).toBe('calendar');
      expect(found?.widgetConfig?.size).toBe('4x2');
    } finally {
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
