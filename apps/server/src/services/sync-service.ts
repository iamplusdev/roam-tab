import { and, desc, eq, inArray, lt } from 'drizzle-orm';
import type {
  Node, Tombstone, FolderOrder, ConflictLog, SyncSnapshot, SyncMeta, WidgetConfig,
} from '@roamtab/shared';
import { mergeSnapshot, normalizeNetworkScope, normalizeNodeUrls, normalizeWidgetConfig } from '@roamtab/shared';
import type { DB } from '../db/index.js';
import { nodes, tombstones, folderOrders, conflictLog, syncState, settings, opQueue } from '../db/schema.js';
import { HlcGenerator } from '../hlc.js';
import { WebDavClient, type DavProbe, type WebDavCredentials } from './webdav-client.js';
import type { SecretStore } from './secret-store.js';
import { webdavSecretKey } from '../owner.js';

const SYNC_KEY = 'nodes.json';
const CAPABILITIES_KEY = 'nodes.json:capabilities';
const MAX_PUSH_RETRIES = 3;
const MIN_INTERVAL_MS = 5_000;
const MAX_BACKOFF_MS = 5 * 60_000;
/** 冲突日志保留上限（保留最近 N 条） */
const MAX_CONFLICT_LOGS = 200;
/** 墓碑数量上限；仅在超限时清理 180 天前的最旧墓碑，避免破坏近期删除收敛 */
const MAX_TOMBSTONES = 10_000;
const TOMBSTONE_TTL_MS = 180 * 24 * 60 * 60 * 1000;

export interface SyncStatus {
  enabled: boolean;
  status: string | null;
  lastSyncedAt: number | null;
  lastError: string | null;
  etag: string | null;
  deviceId: string;
  capabilities: DavProbe | null;
  conflictCount: number;
  pendingOps: number;
}

export interface SyncOutcome {
  ok: boolean;
  action: 'pushed' | 'pulled' | 'merged' | 'unchanged' | 'skipped';
  conflicts: number;
  error?: string;
}

/**
 * 单个工作区的 WebDAV 同步：每个 owner 一个实例（见 app.ts 的 syncFor 缓存），
 * 配置、密码、远端快照、同步状态、冲突日志、待同步队列均按 owner 隔离。
 */
export class SyncService {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private backoffMs = MIN_INTERVAL_MS;

  constructor(
    private db: DB,
    private hlc: HlcGenerator,
    private secrets: SecretStore,
    private readonly ownerId: string,
    private onChange?: () => void,
  ) {}

  // ---------- 凭据与配置 ----------
  private getConfig(): { enabled: boolean; creds: WebDavCredentials | null; intervalMs: number } {
    const row = this.db
      .select()
      .from(settings)
      .where(and(eq(settings.ownerId, this.ownerId), eq(settings.key, 'main')))
      .get();
    let parsed: { webdav?: { url?: string; remotePath?: string; username?: string; enabled?: boolean }; sync?: { intervalMs?: number } } = {};
    try { parsed = row ? JSON.parse(row.valueJson) : {}; } catch { /* ignore */ }
    const wd = parsed.webdav;
    if (!wd?.enabled || !wd.url || !wd.remotePath) {
      return { enabled: false, creds: null, intervalMs: parsed.sync?.intervalMs ?? 30_000 };
    }
    return {
      enabled: true,
      creds: {
        url: wd.url,
        remotePath: wd.remotePath,
        username: wd.username,
        password: this.secrets.get(webdavSecretKey(this.ownerId)) ?? undefined,
      },
      intervalMs: parsed.sync?.intervalMs ?? 30_000,
    };
  }

  // ---------- 快照构建 / 落库 ----------
  private buildSnapshot(baseETag: string | null): SyncSnapshot {
    const allNodes = this.db.select().from(nodes).where(eq(nodes.ownerId, this.ownerId)).all().map(rowToNode);
    const allTombstones = this.db
      .select()
      .from(tombstones)
      .where(eq(tombstones.ownerId, this.ownerId))
      .all()
      .map(rowToTombstone);
    const allOrders = this.db
      .select()
      .from(folderOrders)
      .where(eq(folderOrders.ownerId, this.ownerId))
      .all()
      .map(rowToOrder);
    const meta: SyncMeta = {
      schemaVersion: 1,
      deviceId: this.hlc.deviceId,
      hlc: this.hlc.now(),
      ...(baseETag ? { baseETag } : {}),
      lastSyncedAt: this.readState(SYNC_KEY)?.lastSyncedAt ?? undefined,
    };
    return { meta, nodes: allNodes, tombstones: allTombstones, orders: allOrders, conflicts: [] };
  }

  /** 把合并结果写回当前工作区（事务内完成，避免中间态；其它账号数据不受影响） */
  private applySnapshot(snapshot: SyncSnapshot): void {
    const ownerId = this.ownerId;
    this.db.transaction((tx) => {
      tx.delete(nodes).where(eq(nodes.ownerId, ownerId)).run();
      for (const n of snapshot.nodes) {
        // 兼容旧版快照：network / urls 中的 'public' 统一归一化为 public4 / public6
        const network = normalizeNetworkScope(n.network, n.url) ?? null;
        const urls = normalizeNodeUrls(n.urls);
        tx.insert(nodes).values({
          id: n.id, ownerId, type: n.type, parentId: n.parentId, orderIndex: n.orderIndex, name: n.name,
          groupId: n.groupId ?? null,
          url: n.url, network, urlsJson: urls ? JSON.stringify(urls) : null, iconType: n.iconType, iconUrl: n.iconUrl, iconName: n.iconName,
          iconRef: n.iconRef, isExpanded: n.isExpanded ?? true,
          widgetType: n.widgetType ?? null,
          widgetConfigJson: n.widgetConfig ? JSON.stringify(n.widgetConfig) : null,
          hlcP: n.hlc.p, hlcC: n.hlc.c, hlcId: n.hlc.id,
          createdAt: n.createdAt, deleted: n.deleted ?? false, deletedAt: n.deletedAt ?? null,
        }).run();
      }
      tx.delete(tombstones).where(eq(tombstones.ownerId, ownerId)).run();
      for (const t of snapshot.tombstones) {
        tx.insert(tombstones).values({
          ownerId, nodeId: t.nodeId, hlcP: t.hlc.p, hlcC: t.hlc.c, hlcId: t.hlc.id, deletedAt: t.deletedAt,
        }).run();
      }
      tx.delete(folderOrders).where(eq(folderOrders.ownerId, ownerId)).run();
      for (const o of snapshot.orders) {
        tx.insert(folderOrders).values({
          ownerId, folderId: o.folderId, idsJson: JSON.stringify(o.ids), hlcP: o.hlc.p, hlcC: o.hlc.c, hlcId: o.hlc.id,
        }).run();
      }
    });
    this.trimTombstones();
  }

  /** 墓碑常态永久保留；仅在数量异常增长时清理 TTL 之外的最旧项 */
  private trimTombstones(): void {
    const count = this.db
      .select({ nodeId: tombstones.nodeId })
      .from(tombstones)
      .where(eq(tombstones.ownerId, this.ownerId))
      .all().length;
    if (count <= MAX_TOMBSTONES) return;
    this.db
      .delete(tombstones)
      .where(and(eq(tombstones.ownerId, this.ownerId), lt(tombstones.deletedAt, Date.now() - TOMBSTONE_TTL_MS)))
      .run();
  }

  private appendConflicts(conflicts: ConflictLog[]): void {
    for (const c of conflicts) {
      this.db.insert(conflictLog).values({
        ownerId: this.ownerId,
        nodeId: c.nodeId, field: c.field ?? null,
        localP: c.local.p, localC: c.local.c, localId: c.local.id,
        remoteP: c.remote.p, remoteC: c.remote.c, remoteId: c.remote.id,
        resolution: c.resolution, detectedAt: c.detectedAt,
      }).run();
    }
    this.trimConflictLog();
  }

  /** 冲突日志按检测时间保留最近 MAX_CONFLICT_LOGS 条（仅当前工作区） */
  private trimConflictLog(): void {
    const stale = this.db
      .select({ id: conflictLog.id })
      .from(conflictLog)
      .where(eq(conflictLog.ownerId, this.ownerId))
      .orderBy(desc(conflictLog.detectedAt), desc(conflictLog.id))
      .all()
      .slice(MAX_CONFLICT_LOGS);
    if (stale.length === 0) return;
    this.db.delete(conflictLog).where(inArray(conflictLog.id, stale.map((r) => r.id))).run();
  }

  // ---------- 合并落库 ----------
  /**
   * 用最新的本地状态与远端快照合并后落库。
   * 在 await 期间用户可能改动了本地数据，因此这里每次合并前都重新读取本地快照，
   * 让更新 HLC 的本地修改在记录级 LWW 中胜出，避免同步覆盖并发编辑。
   */
  private mergeIntoLocal(remote: SyncSnapshot): { snapshot: SyncSnapshot; conflicts: ConflictLog[] } {
    this.hlc.observe(remote.meta.hlc);
    const local = this.buildSnapshot(null);
    const result = mergeSnapshot(local, remote, this.hlc.now());
    this.applySnapshot(result.snapshot);
    this.appendConflicts(result.conflicts);
    return { snapshot: result.snapshot, conflicts: result.conflicts };
  }

  // ---------- 状态持久化 ----------
  private readState(key: string) {
    return this.db
      .select()
      .from(syncState)
      .where(and(eq(syncState.ownerId, this.ownerId), eq(syncState.key, key)))
      .get();
  }

  private writeState(patch: {
    etag?: string | null; lastSyncedAt?: number | null; status?: string; lastError?: string | null;
  }): void {
    const prev = this.readState(SYNC_KEY);
    const merged = {
      etag: patch.etag !== undefined ? patch.etag : prev?.etag ?? null,
      lastSyncedAt: patch.lastSyncedAt !== undefined ? patch.lastSyncedAt : prev?.lastSyncedAt ?? null,
      status: patch.status ?? prev?.status ?? null,
      lastError: patch.lastError !== undefined ? patch.lastError : prev?.lastError ?? null,
    };
    this.db.insert(syncState).values({
      ownerId: this.ownerId,
      key: SYNC_KEY, etag: merged.etag, lastSyncedAt: merged.lastSyncedAt,
      status: merged.status, lastError: merged.lastError,
    }).onConflictDoUpdate({
      target: [syncState.ownerId, syncState.key],
      set: {
        etag: merged.etag, lastSyncedAt: merged.lastSyncedAt,
        status: merged.status, lastError: merged.lastError,
      },
    }).run();
  }

  private writeCapabilities(probe: DavProbe): void {
    this.db.insert(syncState).values({
      ownerId: this.ownerId,
      key: CAPABILITIES_KEY, capabilitiesJson: JSON.stringify(probe),
    }).onConflictDoUpdate({
      target: [syncState.ownerId, syncState.key], set: { capabilitiesJson: JSON.stringify(probe) },
    }).run();
  }

  // ---------- 同步主流程 ----------
  /**
   * 执行一次同步。
   * 流程：能力探测 → 拉取 → 合并 → 落库 → 推送（412 时重新拉取合并重试，最多 3 次）。
   * 无 ETag 时降级：推送不带 If-Match，同步前强制拉取比对以缩短冲突窗口。
   */
  async sync(): Promise<SyncOutcome> {
    const config = this.getConfig();
    if (!config.creds) {
      return { ok: true, action: 'skipped', conflicts: 0, error: 'WebDAV 未启用' };
    }
    if (this.running) {
      return { ok: true, action: 'skipped', conflicts: 0, error: '同步正在进行中' };
    }
    this.running = true;
    this.writeState({ status: 'syncing' });

    try {
      const client = new WebDavClient(config.creds);
      const probe = await client.probe();
      this.writeCapabilities(probe);

      const fetched = await client.pull();
      const remote = fetched.snapshot;
      const remoteETag = fetched.etag ?? probe.etag;
      let baseETag = remoteETag;

      let mergedSnapshot: SyncSnapshot;
      let totalConflicts = 0;
      let action: SyncOutcome['action'];
      const hadPendingOps = this.db
        .select()
        .from(opQueue)
        .where(eq(opQueue.ownerId, this.ownerId))
        .all().length > 0;

      if (!remote) {
        // 远端不存在：以本地为准推送，并探测能力决定乐观锁
        mergedSnapshot = this.buildSnapshot(null);
        action = 'pushed';
      } else {
        const applied = this.mergeIntoLocal(remote);
        mergedSnapshot = applied.snapshot;
        totalConflicts += applied.conflicts.length;
        action = totalConflicts > 0 ? 'merged' : hadPendingOps ? 'pushed' : 'pulled';
      }

      // 推送：412 → 重新拉取合并 → 用新 ETag 重试
      let pushed = false;
      for (let attempt = 0; attempt < MAX_PUSH_RETRIES; attempt++) {
        const put = await client.push(mergedSnapshot, probe.etagSupported ? baseETag : null);
        if (put.ok) {
          pushed = true;
          baseETag = put.etag ?? baseETag;
          break;
        }
        if (!put.conflict) throw new Error('推送失败');

        // 冲突：拉取最新远端，按 HLC 合并，用新 ETag 重试
        const fresh = await client.pull();
        if (!fresh.snapshot) {
          // 远端文件已消失（404/空文件）：用本地快照无条件重建，不再带过期 If-Match
          baseETag = null;
          mergedSnapshot = this.buildSnapshot(null);
          continue;
        }
        const applied = this.mergeIntoLocal(fresh.snapshot);
        mergedSnapshot = applied.snapshot;
        totalConflicts += applied.conflicts.length;
        baseETag = fresh.etag ?? probe.etag;
        action = 'merged';
      }

      if (!pushed) {
        throw new Error(`推送冲突，重试 ${MAX_PUSH_RETRIES} 次后仍未成功`);
      }

      this.writeState({ status: 'ok', lastSyncedAt: Date.now(), etag: baseETag, lastError: null });
      // 本地写即落库，队列充当"未同步标记"；同步成功后清空当前工作区的队列
      this.db.delete(opQueue).where(eq(opQueue.ownerId, this.ownerId)).run();
      this.backoffMs = MIN_INTERVAL_MS;
      // 后台自动同步可能合并了远端数据，通知前端按需刷新（前端调用 /sync/* 时由 onResponse 广播）
      this.onChange?.();
      return { ok: true, action, conflicts: totalConflicts };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.writeState({ status: 'error', lastError: message });
      return { ok: false, action: 'skipped', conflicts: 0, error: message };
    } finally {
      this.running = false;
    }
  }

  // ---------- 自动触发 ----------
  /** 启动/重配定时轮询；未启用时仅清理已有定时器。失败指数退避至 5min。online 事件由前端监听并调用 sync() */
  startAutoSync(): void {
    this.stopAutoSync();
    this.backoffMs = MIN_INTERVAL_MS;
    const config = this.getConfig();
    if (!config.enabled) return;
    this.scheduleNext(config.intervalMs);
  }

  stopAutoSync(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private scheduleNext(intervalMs: number): void {
    if (this.timer) clearTimeout(this.timer);
    const delay = Math.min(Math.max(intervalMs, this.backoffMs), MAX_BACKOFF_MS);
    this.timer = setTimeout(async () => {
      if (this.getConfig().enabled) {
        const outcome = await this.sync();
        if (!outcome.ok) this.backoffMs = Math.min(this.backoffMs * 2, MAX_BACKOFF_MS);
      }
      const configNow = this.getConfig();
      if (configNow.enabled) this.scheduleNext(configNow.intervalMs);
      else this.timer = null;
    }, delay);
    // 允许进程退出
    this.timer.unref?.();
  }

  // ---------- 状态查询 ----------
  status(): SyncStatus {
    const config = this.getConfig();
    const state = this.readState(SYNC_KEY);
    const capRow = this.readState(CAPABILITIES_KEY);
    let capabilities: DavProbe | null = null;
    try { capabilities = capRow?.capabilitiesJson ? JSON.parse(capRow.capabilitiesJson) : null; } catch { /* ignore */ }
    return {
      enabled: config.enabled,
      status: state?.status ?? null,
      lastSyncedAt: state?.lastSyncedAt ?? null,
      lastError: state?.lastError ?? null,
      etag: state?.etag ?? null,
      deviceId: this.hlc.deviceId,
      capabilities,
      conflictCount: this.db
        .select()
        .from(conflictLog)
        .where(eq(conflictLog.ownerId, this.ownerId))
        .all().length,
      pendingOps: this.db
        .select()
        .from(opQueue)
        .where(eq(opQueue.ownerId, this.ownerId))
        .all().length,
    };
  }
}

// ---------- 行 ↔ 领域对象 ----------
function rowToNode(row: typeof nodes.$inferSelect): Node {
  return {
    id: row.id, type: row.type, parentId: row.parentId ?? null, orderIndex: row.orderIndex, name: row.name,
    groupId: row.groupId ?? undefined,
    url: row.url ?? undefined, network: normalizeNetworkScope(row.network, row.url ?? undefined),
    urls: (() => {
      if (!row.urlsJson) return undefined;
      try {
        return normalizeNodeUrls(JSON.parse(row.urlsJson));
      } catch {
        return undefined;
      }
    })(),
    iconType: row.iconType ?? undefined, iconUrl: row.iconUrl ?? undefined,
    iconName: row.iconName ?? undefined, iconRef: row.iconRef ?? undefined, isExpanded: row.isExpanded ?? undefined,
    widgetType: row.widgetType ?? undefined,
    widgetConfig: parseWidgetConfig(row.widgetConfigJson),
    hlc: { p: row.hlcP, c: row.hlcC, id: row.hlcId }, createdAt: row.createdAt,
    deleted: row.deleted, deletedAt: row.deletedAt ?? undefined,
  };
}

function parseWidgetConfig(raw: string | null): WidgetConfig | undefined {
  if (!raw) return undefined;
  try {
    return normalizeWidgetConfig(JSON.parse(raw));
  } catch {
    return undefined;
  }
}
function rowToTombstone(row: typeof tombstones.$inferSelect): Tombstone {
  return { nodeId: row.nodeId, hlc: { p: row.hlcP, c: row.hlcC, id: row.hlcId }, deletedAt: row.deletedAt };
}
function rowToOrder(row: typeof folderOrders.$inferSelect): FolderOrder {
  return { folderId: row.folderId, ids: JSON.parse(row.idsJson) as string[], hlc: { p: row.hlcP, c: row.hlcC, id: row.hlcId } };
}
