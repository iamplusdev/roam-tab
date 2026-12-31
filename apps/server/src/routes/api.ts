import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { DB } from '../db/index.js';
import { settings, conflictLog, backups } from '../db/schema.js';
import type { SecretStore } from '../services/secret-store.js';
import type { IconService } from '../services/icon-service.js';
import type { IconFetchService } from '../services/icon-fetch-service.js';
import type { WallpaperService } from '../services/wallpaper-service.js';
import type { WeatherService } from '../services/weather-service.js';
import type { RealtimeBus } from '../realtime.js';
import {
  settingsBody, nodeCreateBody, nodePatchBody, reorderBody, groupBody, groupIdBody, importBody, pinBody, iconUploadBody, iconFetchBody, wallpaperUploadBody,
} from './schemas.js';
import { NodeService } from '../services/node-service.js';
import { ScanService } from '../services/scan-service.js';
import { SyncService } from '../services/sync-service.js';
import { HttpError } from '../http-error.js';
import type { AccountService } from '../services/account-service.js';
import { ownerOf } from './auth.js';
import { webdavSecretKey } from '../owner.js';
import {
  DEFAULT_SETTINGS,
  normalizeNetworkScope,
  mergeSettings,
  normalizeLegacySettingsPatch,
  type Node,
  type NodeUrls,
  type Settings,
  type ExportBundle,
  type WebDavSettings,
  type BackupPayload,
  type BackupSummary,
} from '@roamtab/shared';

export interface ApiOptions {
  db: DB;
  accounts: AccountService;
  /** 按工作区取 NodeService（轻量缓存，见 app.ts） */
  nodeServiceFor: (ownerId: string) => NodeService;
  scanService: ScanService;
  /** 按工作区取 SyncService（每账号独立配置/状态/定时器，见 app.ts） */
  syncFor: (ownerId: string) => SyncService;
  secrets: SecretStore;
  iconService: IconService;
  iconFetchService: IconFetchService;
  wallpaperService: WallpaperService;
  weatherService: WeatherService;
  events: RealtimeBus;
  basePath: string;
}

/** 去掉任何密码字段，保证 API 响应与导出文件不携带明文密码 */
function publicSettings(s: Settings): Settings {
  if (!s.webdav) return s;
  const wd = s.webdav as WebDavSettings & { password?: string };
  const { password: _password, ...rest } = wd;
  return { ...s, webdav: rest };
}

/** 兼容旧版设置字段后再合并（新模型合并逻辑在 @roamtab/shared 中与前端共用） */
function mergeSettingsCompat(current: Settings, rawPatch: unknown): Settings {
  return mergeSettings(current, normalizeLegacySettingsPatch(rawPatch));
}

export async function registerApi(app: FastifyInstance, opts: ApiOptions) {
  const {
    db, accounts, nodeServiceFor, scanService, syncFor, secrets, iconService, iconFetchService, wallpaperService, weatherService, events, basePath,
  } = opts;
  const prefix = `${basePath}/api`.replace(/\/+/g, '/');

  /** 每个请求都按会话解析工作区，所有读写都被限制在当前账号自己的数据内 */
  const ownerIdOf = (request: FastifyRequest): string => ownerOf(accounts, request).ownerId;

  function readSettings(ownerId: string): Settings {
    const row = db
      .select()
      .from(settings)
      .where(and(eq(settings.ownerId, ownerId), eq(settings.key, 'main')))
      .get();
    if (!row) return { ...DEFAULT_SETTINGS };
    try {
      const stored = JSON.parse(row.valueJson) as unknown;
      return mergeSettingsCompat(DEFAULT_SETTINGS, stored);
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  function persistSettings(ownerId: string, next: Settings): void {
    const valueJson = JSON.stringify(next);
    db.insert(settings)
      .values({ ownerId, key: 'main', valueJson })
      .onConflictDoUpdate({ target: [settings.ownerId, settings.key], set: { valueJson } })
      .run();
  }

  // ---------- 实时变更推送（SSE） ----------
  app.get(`${prefix}/events`, async (request, reply) => {
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    raw.write(`data: ${JSON.stringify({ kind: 'connected', ts: Date.now() })}\n\n`);
    const unsubscribe = events.subscribe((payload) => { raw.write(`data: ${payload}\n\n`); });
    const heartbeat = setInterval(() => { raw.write(': ping\n\n'); }, 25_000);
    request.raw.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  // ---------- settings ----------
  app.get(`${prefix}/settings`, async (request) => publicSettings(readSettings(ownerIdOf(request))));

  app.put(`${prefix}/settings`, { schema: { body: settingsBody } }, async (request) => {
    const ownerId = ownerIdOf(request);
    const raw = (request.body ?? {}) as Record<string, unknown>;
    const rawWebdav = raw.webdav as { password?: string } | undefined;
    const password = (raw.webdavPassword as string | undefined) ?? rawWebdav?.password;
    if (typeof password === 'string' && password.length > 0) {
      // 加密存到 app_secrets（按账号分键），不写入 settings / sync_state，也不出现在导出与 API 响应中
      secrets.set(webdavSecretKey(ownerId), password);
    }

    const merged = mergeSettingsCompat(readSettings(ownerId), raw);
    persistSettings(ownerId, merged);
    // 同步配置可能变化：重新安排当前工作区的自动同步定时器（启用即生效、停用即取消）
    syncFor(ownerId).startAutoSync();
    return publicSettings(merged);
  });

  // ---------- nodes ----------
  app.get(`${prefix}/nodes`, async (request) => nodeServiceFor(ownerIdOf(request)).list());
  app.get(`${prefix}/nodes/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const node = nodeServiceFor(ownerIdOf(request)).get(id);
    if (!node || node.deleted) return reply.code(404).send({ error: '节点不存在' });
    return node;
  });

  app.post(`${prefix}/nodes`, { schema: { body: nodeCreateBody } }, async (request, reply) => {
    const body = (request.body ?? {}) as Partial<Node> & { name: string; type: Node['type'] };
    const node = nodeServiceFor(ownerIdOf(request)).create(body);
    reply.code(201);
    return node;
  });

  app.patch(`${prefix}/nodes/:id`, { schema: { body: nodePatchBody } }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as Partial<Node> & Record<string, unknown>;
    const node = nodeServiceFor(ownerIdOf(request)).update(id, body);
    if (!node) return reply.code(404).send({ error: '节点不存在' });
    return node;
  });

  app.delete(`${prefix}/nodes/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const ok = nodeServiceFor(ownerIdOf(request)).remove(id);
    if (!ok) return reply.code(404).send({ error: '节点不存在' });
    return { ok: true };
  });

  app.post(`${prefix}/nodes/reorder`, { schema: { body: reorderBody } }, async (request) => {
    const body = (request.body ?? {}) as { items: Array<{ id: string; parentId: string | null; orderIndex: number }> };
    if (!Array.isArray(body.items)) throw new HttpError(400, 'items 必须为数组');
    return nodeServiceFor(ownerIdOf(request)).reorder(body.items);
  });

  // 把根级图标拖拽到其他分组
  app.post(`${prefix}/nodes/:id/group`, { schema: { body: groupIdBody } }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { groupId?: unknown };
    if (typeof body.groupId !== 'string' || !body.groupId.trim()) {
      return reply.code(400).send({ error: 'groupId 必须为非空字符串' });
    }
    const nodes = nodeServiceFor(ownerIdOf(request)).moveToGroup(id, body.groupId);
    return { nodes };
  });

  // 释放分组：拆解文件夹，把子图标放回根级网格
  app.post(`${prefix}/nodes/:id/ungroup`, async (request) => {
    const { id } = request.params as { id: string };
    const nodes = nodeServiceFor(ownerIdOf(request)).ungroup(id);
    return { nodes };
  });

  // 两个根级链接合并为文件夹（拖拽成组）
  app.post(`${prefix}/nodes/group`, { schema: { body: groupBody } }, async (request, reply) => {
    const body = (request.body ?? {}) as { sourceId?: string; targetId?: string; name?: string };
    if (!body.sourceId || !body.targetId) throw new HttpError(400, '缺少 sourceId 或 targetId');
    const result = nodeServiceFor(ownerIdOf(request)).groupNodes(body.sourceId, body.targetId, body.name);
    reply.code(201);
    return result;
  });

  // ---------- export / import ----------
  app.get(`${prefix}/export`, async (request, reply) => {
    const ownerId = ownerIdOf(request);
    const bundle: ExportBundle = {
      schemaVersion: 1,
      exportedAt: Date.now(),
      nodes: nodeServiceFor(ownerId).list(),
      settings: publicSettings(readSettings(ownerId)),
    };
    reply.header('Content-Disposition', 'attachment; filename="roamtab-export.json"');
    return bundle;
  });

  app.post(`${prefix}/import`, { schema: { body: importBody } }, async (request, reply) => {
    const ownerId = ownerIdOf(request);
    const ns = nodeServiceFor(ownerId);
    const body = (request.body ?? {}) as ExportBundle;
    if (!body || body.schemaVersion !== 1 || !Array.isArray(body.nodes)) {
      return reply.code(400).send({ error: '导入文件格式不正确' });
    }
    let imported = 0;
    let skipped = 0;
    for (const node of body.nodes) {
      if (!node || typeof node.id !== 'string' || !node.id) {
        skipped++;
        continue;
      }
      const existing = ns.get(node.id);
      // 仅“仍然存在”的节点算重复；已删除（只剩软删除墓碑）的同 id 节点交由 create 复活，
      // 否则清空图标后重新导入同一份备份会被全部跳过
      if (existing && !existing.deleted) {
        skipped++;
        continue;
      }
      if (node.type !== 'link' && node.type !== 'folder' && node.type !== 'widget') {
        skipped++;
        continue;
      }
      try {
        ns.create({
          ...node,
          parentId: null, // 导入后统一挂到根级，避免依赖文件中已被跳过/不存在的父节点
          orderIndex: undefined,
        });
        imported++;
      } catch {
        skipped++;
      }
    }
    if (body.settings) {
      const merged = mergeSettingsCompat(readSettings(ownerId), body.settings);
      persistSettings(ownerId, merged);
      syncFor(ownerId).startAutoSync();
    }
    return { imported, skipped, total: body.nodes.length };
  });

  // ---------- 本地备份快照（立即备份 / 历史恢复，按账号隔离） ----------
  const toSummary = (row: { id: string; createdAt: number; nodeCount: number }): BackupSummary => ({
    id: row.id,
    createdAt: row.createdAt,
    nodeCount: row.nodeCount,
  });

  app.get(`${prefix}/backups`, async (request) => {
    const ownerId = ownerIdOf(request);
    return db
      .select({ id: backups.id, createdAt: backups.createdAt, nodeCount: backups.nodeCount })
      .from(backups)
      .where(eq(backups.ownerId, ownerId))
      .orderBy(desc(backups.createdAt))
      .all()
      .map(toSummary);
  });

  app.post(`${prefix}/backups`, async (request, reply) => {
    const ownerId = ownerIdOf(request);
    const payload: BackupPayload = {
      nodes: nodeServiceFor(ownerId).list(),
      settings: publicSettings(readSettings(ownerId)),
    };
    const id = crypto.randomUUID();
    const createdAt = Date.now();
    db.insert(backups)
      .values({
        id,
        ownerId,
        createdAt,
        nodeCount: payload.nodes.length,
        payloadJson: JSON.stringify(payload),
      })
      .run();
    // 每个工作区仅保留最近 20 份快照，避免 SQLite 无限增长
    const stale = db
      .select({ id: backups.id })
      .from(backups)
      .where(eq(backups.ownerId, ownerId))
      .orderBy(desc(backups.createdAt))
      .all()
      .slice(20);
    if (stale.length > 0) {
      db.delete(backups)
        .where(
          inArray(
            backups.id,
            stale.map((b) => b.id),
          ),
        )
        .run();
    }
    reply.code(201);
    return toSummary({ id, createdAt, nodeCount: payload.nodes.length });
  });

  app.delete(`${prefix}/backups/:id`, async (request, reply) => {
    const ownerId = ownerIdOf(request);
    const { id } = request.params as { id: string };
    const row = db
      .select()
      .from(backups)
      .where(and(eq(backups.id, id), eq(backups.ownerId, ownerId)))
      .get();
    if (!row) return reply.code(404).send({ error: '备份不存在' });
    db.delete(backups).where(and(eq(backups.id, id), eq(backups.ownerId, ownerId))).run();
    return { ok: true };
  });

  app.post(`${prefix}/backups/:id/restore`, async (request, reply) => {
    const ownerId = ownerIdOf(request);
    const { id } = request.params as { id: string };
    const row = db
      .select()
      .from(backups)
      .where(and(eq(backups.id, id), eq(backups.ownerId, ownerId)))
      .get();
    if (!row) return reply.code(404).send({ error: '备份不存在' });
    let payload: BackupPayload;
    try {
      payload = JSON.parse(row.payloadJson) as BackupPayload;
    } catch {
      return reply.code(400).send({ error: '备份数据已损坏' });
    }
    if (!payload || !Array.isArray(payload.nodes)) {
      return reply.code(400).send({ error: '备份数据格式不正确' });
    }
    const ns = nodeServiceFor(ownerId);
    ns.restore(payload.nodes);
    if (payload.settings) {
      const merged = mergeSettingsCompat(readSettings(ownerId), payload.settings);
      persistSettings(ownerId, merged);
      syncFor(ownerId).startAutoSync();
    }
    return { ok: true, nodes: ns.list(), settings: publicSettings(readSettings(ownerId)) };
  });

  // ---------- sync（每账号独立 WebDAV 配置、凭据与状态） ----------
  app.get(`${prefix}/sync/status`, async (request) => syncFor(ownerIdOf(request)).status());

  // pull / push 都执行一次完整同步（拉取+合并+推送），语义区分仅用于前端按钮文案
  app.post(`${prefix}/sync/pull`, async (request) => syncFor(ownerIdOf(request)).sync());
  app.post(`${prefix}/sync/push`, async (request) => syncFor(ownerIdOf(request)).sync());

  app.get(`${prefix}/sync/conflicts`, async (request) => {
    const ownerId = ownerIdOf(request);
    return db
      .select()
      .from(conflictLog)
      .where(eq(conflictLog.ownerId, ownerId))
      .all()
      .map((r) => ({
        nodeId: r.nodeId,
        field: r.field ?? undefined,
        local: { p: r.localP, c: r.localC, id: r.localId },
        remote: { p: r.remoteP, c: r.remoteC, id: r.remoteId },
        resolution: r.resolution,
        detectedAt: r.detectedAt,
      }));
  });

  // ---------- 发现项（RoamScan，Docker 容器属于宿主机全局，不按账号隔离） ----------
  // 默认返回缓存，?refresh=1 触发一次实时扫描
  app.get(`${prefix}/scan/containers`, async (request) => {
    const query = request.query as { refresh?: string };
    return query.refresh === '1' ? scanService.scan() : scanService.cached();
  });

  // 固定发现项为 Node：容器 ID 关联发现项，避免重复固定（在当前工作区内幂等）
  app.post(`${prefix}/discoveries/:id/pin`, { schema: { body: pinBody } }, async (request, reply) => {
    const ownerId = ownerIdOf(request);
    const ns = nodeServiceFor(ownerId);
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as {
      name?: string;
      url: string;
      network?: unknown;
      groupId?: unknown;
      iconName?: string;
      iconUrl?: string;
      iconType?: Node['iconType'];
    };
    const discovery = scanService.get(id);
    if (!discovery) return reply.code(404).send({ error: '发现项不存在，请先重新扫描' });
    if (!body?.url?.trim()) return reply.code(400).send({ error: '请填写访问地址' });

    // 已固定过则直接返回既有 Node（按容器 ID 幂等）
    const pinned = ns.list().find((n) => n.iconRef === `docker:${id}` && !n.deleted);
    if (pinned) return pinned;

    const iconType: Node['iconType'] =
      body.iconType === 'favicon' ? 'favicon' : 'builtin';

    const node = ns.create({
      name: body.name?.trim() || discovery.name,
      type: 'link',
      url: body.url.trim(),
      network: normalizeNetworkScope(body.network, body.url.trim()),
      urls: (body as { urls?: NodeUrls | null }).urls ?? undefined,
      groupId: typeof body.groupId === 'string' && body.groupId.trim() ? body.groupId.trim() : undefined,
      iconRef: `docker:${id}`,
      iconType,
      iconName: body.iconName?.trim() || undefined,
      iconUrl: body.iconUrl?.trim() || undefined,
      parentId: null,
    });
    reply.code(201);
    return node;
  });

  // ---------- 上传图标（本地资产，按账号隔离，不进入 WebDAV 快照） ----------
  app.post(`${prefix}/icons`, { schema: { body: iconUploadBody } }, async (request, reply) => {
    const result = iconService.upload(ownerIdOf(request), (request.body ?? {}) as Record<string, unknown>);
    reply.code(201);
    return result;
  });

  // 按网址抓取图标：解析站点 favicon / apple-touch-icon / og:image 并保存到当前账号的本地图标
  app.post(`${prefix}/icons/fetch`, { schema: { body: iconFetchBody } }, async (request) => {
    const { url } = request.body as { url: string };
    return iconFetchService.fetch(ownerIdOf(request), url);
  });

  app.get(`${basePath}/api-icons/:ref`, async (request, reply) => {
    const { ref } = request.params as { ref: string };
    const found = iconService.read(ownerIdOf(request), ref);
    if (!found) return reply.code(404).send({ error: '图标不存在' });
    reply.header('Cache-Control', 'private, max-age=31536000, immutable');
    reply.type(found.mime);
    return reply.send(found.body);
  });

  // ---------- 上传壁纸（本地资产，按账号隔离，不进入 WebDAV 快照） ----------
  app.post(
    `${prefix}/wallpapers`,
    { bodyLimit: 12 * 1024 * 1024, schema: { body: wallpaperUploadBody } },
    async (request, reply) => {
      const result = wallpaperService.upload(ownerIdOf(request), (request.body ?? {}) as Record<string, unknown>);
      reply.code(201);
      return { ...result, url: `${basePath}/api-wallpapers/${encodeURIComponent(result.ref)}` };
    },
  );

  app.get(`${basePath}/api-wallpapers/:ref`, async (request, reply) => {
    const { ref } = request.params as { ref: string };
    const found = wallpaperService.read(ownerIdOf(request), ref);
    if (!found) return reply.code(404).send({ error: '壁纸不存在' });
    reply.header('Cache-Control', 'private, max-age=31536000, immutable');
    reply.type(found.mime);
    return reply.send(found.body);
  });

  // ---------- 小组件：Open-Meteo 天气与城市搜索（服务端代理 + 缓存） ----------
  app.get(`${prefix}/widgets/weather`, async (request, reply) => {
    const { lat, lon } = request.query as { lat?: string; lon?: string };
    const latitude = Number(lat);
    const longitude = Number(lon);
    if (lat === undefined || lon === undefined || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      return reply.code(400).send({ error: '请提供合法的经纬度 lat 与 lon' });
    }
    return weatherService.getWeather(latitude, longitude);
  });

  app.get(`${prefix}/widgets/cities`, async (request) => {
    const { q } = request.query as { q?: string };
    return { cities: await weatherService.searchCities(q ?? '') };
  });

  app.get(`${prefix}/widgets/reverse-geocode`, async (request, reply) => {
    const { lat, lon } = request.query as { lat?: string; lon?: string };
    const latitude = Number(lat);
    const longitude = Number(lon);
    if (lat === undefined || lon === undefined || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      return reply.code(400).send({ error: '请提供合法的经纬度 lat 与 lon' });
    }
    return weatherService.reverseGeocode(latitude, longitude);
  });
}
