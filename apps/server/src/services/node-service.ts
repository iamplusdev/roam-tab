import { and, asc, eq, isNull } from 'drizzle-orm';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type { DB } from '../db/index.js';
import { nodes, tombstones, folderOrders, opQueue } from '../db/schema.js';
import { HlcGenerator } from '../hlc.js';
import { HttpError } from '../http-error.js';
import {
  isWidgetType,
  normalizeNetworkScope,
  normalizeNodeUrls,
  normalizeWidgetConfig,
  withPrimaryUrl,
  NETWORK_SCOPES,
  type Node,
  type NetworkScope,
  type NodeUrls,
  type WidgetConfig,
  type WidgetType,
} from '@roamtab/shared';

type Executor = Pick<BetterSQLite3Database<typeof import('../db/schema.js')>, 'insert' | 'update' | 'delete' | 'select'>;

export interface ReorderItem {
  id: string;
  parentId: string | null;
  orderIndex: number;
}

function parseUrls(raw: string | null): NodeUrls | undefined {
  if (!raw) return undefined;
  try {
    return normalizeNodeUrls(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

function parseWidgetConfig(raw: string | null): WidgetConfig | undefined {
  if (!raw) return undefined;
  try {
    return normalizeWidgetConfig(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

function rowToNode(row: typeof nodes.$inferSelect): Node {
  return {
    id: row.id,
    type: row.type,
    parentId: row.parentId ?? null,
    orderIndex: row.orderIndex,
    name: row.name,
    groupId: row.groupId ?? undefined,
    url: row.url ?? undefined,
    network: normalizeNetworkScope(row.network, row.url ?? undefined),
    urls: parseUrls(row.urlsJson ?? null),
    iconType: row.iconType ?? undefined,
    iconUrl: row.iconUrl ?? undefined,
    iconName: row.iconName ?? undefined,
    iconRef: row.iconRef ?? undefined,
    isExpanded: row.isExpanded ?? undefined,
    widgetType: row.widgetType ?? undefined,
    widgetConfig: parseWidgetConfig(row.widgetConfigJson),
    hlc: { p: row.hlcP, c: row.hlcC, id: row.hlcId },
    createdAt: row.createdAt,
    deleted: row.deleted,
    deletedAt: row.deletedAt ?? undefined,
  };
}

function byOrder(a: Node, b: Node): number {
  return a.orderIndex - b.orderIndex || a.id.localeCompare(b.id);
}

/** null 视为“清空该可选字段”，undefined 视为“保持不变” */
function clearable(current: string | undefined, patch: unknown): string | undefined {
  if (patch === undefined) return current;
  if (patch === null) return undefined;
  return String(patch);
}

export class NodeService {
  constructor(
    private db: DB,
    private hlc: HlcGenerator,
    /** 工作区所有者：账号 id 或 LOCAL_OWNER（旧共享数据） */
    private readonly ownerId: string,
  ) {}

  list(): Node[] {
    const rows = this.db
      .select()
      .from(nodes)
      .where(and(eq(nodes.ownerId, this.ownerId), eq(nodes.deleted, false)))
      .orderBy(asc(nodes.orderIndex), asc(nodes.id))
      .all();
    return rows.map(rowToNode);
  }

  get(id: string): Node | null {
    const row = this.db
      .select()
      .from(nodes)
      .where(and(eq(nodes.id, id), eq(nodes.ownerId, this.ownerId)))
      .get();
    return row ? rowToNode(row) : null;
  }

  create(input: Partial<Node> & { name: string; type: Node['type'] }): Node {
    if (!input || (input.type !== 'link' && input.type !== 'folder' && input.type !== 'widget')) {
      throw new HttpError(400, 'type 必须为 link、folder 或 widget');
    }
    let widgetType: WidgetType | undefined;
    let widgetConfig: WidgetConfig | undefined;
    if (input.type === 'widget') {
      if (!isWidgetType(input.widgetType)) throw new HttpError(400, 'widgetType 必须为 weather 或 calendar');
      widgetType = input.widgetType;
      widgetConfig = normalizeWidgetConfig(input.widgetConfig);
    }
    if (typeof input.name !== 'string' || !input.name.trim()) {
      throw new HttpError(400, 'name 不能为空');
    }
    // 同 id 记录只剩软删除（墓碑）时允许重新创建：导入备份/重新添加会复活它，而不是被旧删除记录挡住
    const existing = input.id ? this.get(input.id) : null;
    if (existing && !existing.deleted) {
      throw new HttpError(409, '节点已存在');
    }

    const parentId = input.parentId ?? null;
    let groupId: string | undefined;
    if (input.groupId !== undefined && input.groupId !== null) {
      if (typeof input.groupId !== 'string') throw new HttpError(400, 'groupId 必须为字符串');
      const trimmed = input.groupId.trim();
      if (trimmed) groupId = trimmed;
    }
    if (parentId !== null) {
      const parent = this.get(parentId);
      this.assertValidParent(parentId, null);
      // 子节点跟随所属文件夹的分组
      groupId = parent?.groupId;
    }

    let network: NetworkScope | undefined;
    if (input.network !== undefined && input.network !== null) {
      const normalized = normalizeNetworkScope(
        input.network,
        typeof input.url === 'string' ? input.url : undefined,
      );
      if (!normalized) throw new HttpError(400, 'network 必须为 public4 / public6 / lan / mesh');
      network = normalized;
    }

    // 多范围地址：urls 决定主地址（优先使用与 network 同范围的地址，否则取第一个已配置范围）
    const rawUrls = (input as { urls?: unknown }).urls;
    let urls = normalizeNodeUrls(rawUrls);
    let url = input.url;
    if (urls) {
      if (network && urls[network]) {
        url = urls[network];
      } else {
        const first = NETWORK_SCOPES.find((s) => urls?.[s]);
        if (first) {
          network = first;
          url = urls[first];
        }
      }
    }
    urls = withPrimaryUrl(urls, url, network);

    const hlc = this.hlc.now();
    const node: Node = {
      id: input.id ?? crypto.randomUUID(),
      type: input.type,
      parentId,
      orderIndex: input.orderIndex ?? this.nextOrderIndex(parentId, groupId),
      name: input.name.trim(),
      groupId,
      url,
      network,
      urls,
      iconType: input.iconType ?? 'builtin',
      iconUrl: input.iconUrl,
      iconName: input.iconName,
      iconRef: input.iconRef,
      isExpanded: input.isExpanded ?? true,
      widgetType,
      widgetConfig,
      hlc,
      createdAt: input.createdAt ?? Date.now(),
    };

    const columnValues = {
      type: node.type,
      parentId: node.parentId,
      orderIndex: node.orderIndex,
      name: node.name,
      groupId: node.groupId ?? null,
      url: node.url ?? null,
      network: node.network ?? null,
      urlsJson: node.urls ? JSON.stringify(node.urls) : null,
      iconType: node.iconType ?? null,
      iconUrl: node.iconUrl ?? null,
      iconName: node.iconName ?? null,
      iconRef: node.iconRef ?? null,
      isExpanded: node.isExpanded ?? true,
      widgetType: node.widgetType ?? null,
      widgetConfigJson: node.widgetConfig ? JSON.stringify(node.widgetConfig) : null,
      hlcP: hlc.p,
      hlcC: hlc.c,
      hlcId: hlc.id,
      createdAt: node.createdAt,
      deleted: false,
      deletedAt: null,
    };

    if (existing) {
      // 复活软删除节点：覆盖全部业务字段、清掉本地墓碑，并用新的 HLC 在同步合并中压过旧删除记录
      const oldParent = existing.parentId ? this.get(existing.parentId) : null;
      this.db.transaction((tx) => {
        tx.update(nodes)
          .set(columnValues)
          .where(and(eq(nodes.id, node.id), eq(nodes.ownerId, this.ownerId)))
          .run();
        tx.delete(tombstones)
          .where(and(eq(tombstones.ownerId, this.ownerId), eq(tombstones.nodeId, node.id)))
          .run();
        this.enqueue('upsert', node.id, node, tx);
        if (oldParent && !oldParent.deleted) this.writeFolderOrder(tx, oldParent.id, node.hlc);
        this.writeFolderOrder(tx, 'root', node.hlc);
      });
      return node;
    }

    this.db
      .insert(nodes)
      .values({ id: node.id, ownerId: this.ownerId, ...columnValues })
      .run();

    this.enqueue('upsert', node.id, node);
    this.writeFolderOrder(this.db, node.parentId ?? 'root');
    return node;
  }

  /**
   * 合并式导入（不删除现有数据），尽量按备份还原布局：
   * - 已存在且未删除的节点按重复跳过；同 id 只剩软删除记录时由 create 复活
   * - 先处理文件夹再处理链接 / 小组件，子节点可挂回备份里的原文件夹（父文件夹缺失时回退根级）
   * - 保留分组与网格槽位（orderIndex）；槽位已被占用时回退到容器末尾，避免重叠
   */
  importNodes(rawNodes: unknown[]): { imported: number; skipped: number; total: number } {
    type Candidate = Partial<Node> & { id: string; name: string; type: Node['type'] };
    const candidates: Candidate[] = [];
    let skipped = 0;
    for (const raw of rawNodes) {
      if (!raw || typeof raw !== 'object') {
        skipped++;
        continue;
      }
      const n = raw as Record<string, unknown>;
      if (typeof n.id !== 'string' || !n.id) {
        skipped++;
        continue;
      }
      if (n.type !== 'link' && n.type !== 'folder' && n.type !== 'widget') {
        skipped++;
        continue;
      }
      if (typeof n.name !== 'string' || !n.name.trim()) {
        skipped++;
        continue;
      }
      candidates.push({ ...(n as Partial<Node>), id: n.id, name: n.name, type: n.type });
    }
    // 文件夹先于其它类型导入，保证子节点能找到父文件夹
    candidates.sort((a, b) => Number(b.type === 'folder') - Number(a.type === 'folder'));

    let imported = 0;
    for (const candidate of candidates) {
      const existing = this.get(candidate.id);
      if (existing && !existing.deleted) {
        skipped++;
        continue;
      }

      let parentId: string | null = null;
      if (candidate.type !== 'folder' && typeof candidate.parentId === 'string' && candidate.parentId !== candidate.id) {
        const parent = this.get(candidate.parentId);
        if (parent && !parent.deleted && parent.type === 'folder') parentId = parent.id;
      }
      const groupId =
        parentId || typeof candidate.groupId !== 'string' || !candidate.groupId.trim()
          ? undefined
          : candidate.groupId.trim();
      const desiredOrder =
        typeof candidate.orderIndex === 'number' && Number.isFinite(candidate.orderIndex)
          ? candidate.orderIndex
          : undefined;
      const orderIndex =
        desiredOrder !== undefined && !this.slotOccupied(parentId, groupId ?? null, desiredOrder)
          ? desiredOrder
          : undefined;

      try {
        this.create({ ...candidate, parentId, groupId, orderIndex });
        imported++;
      } catch {
        skipped++;
      }
    }
    return { imported, skipped, total: rawNodes.length };
  }

  /** 容器（根级按分组）里该槽位是否已被在用的节点占用 */
  private slotOccupied(parentId: string | null, rootGroupId: string | null, orderIndex: number): boolean {
    const rows = this.db
      .select({ id: nodes.id, groupId: nodes.groupId })
      .from(nodes)
      .where(
        and(
          eq(nodes.ownerId, this.ownerId),
          eq(nodes.deleted, false),
          parentId === null ? isNull(nodes.parentId) : eq(nodes.parentId, parentId),
          eq(nodes.orderIndex, orderIndex),
        ),
      )
      .all();
    if (parentId !== null) return rows.length > 0;
    return rows.some((r) => (r.groupId ?? null) === rootGroupId);
  }

  update(id: string, patch: Partial<Node> & Record<string, unknown>): Node | null {
    const existing = this.get(id);
    if (!existing || existing.deleted) return null;

    const type = (patch.type ?? existing.type) as Node['type'];
    if (type !== 'link' && type !== 'folder' && type !== 'widget') {
      throw new HttpError(400, 'type 必须为 link、folder 或 widget');
    }
    let widgetType: WidgetType | undefined;
    let widgetConfig: WidgetConfig | undefined;
    if (type === 'widget') {
      const nextType = patch.widgetType === undefined ? existing.widgetType : patch.widgetType;
      if (!isWidgetType(nextType)) throw new HttpError(400, 'widgetType 必须为 weather 或 calendar');
      widgetType = nextType;
      const configPatch = (patch as { widgetConfig?: unknown }).widgetConfig;
      widgetConfig =
        configPatch === undefined
          ? existing.widgetConfig
          : configPatch === null
            ? undefined
            : normalizeWidgetConfig(configPatch);
    }

    const name = patch.name !== undefined ? patch.name : existing.name;
    if (typeof name !== 'string' || !name.trim()) throw new HttpError(400, 'name 不能为空');

    const parentId = patch.parentId !== undefined ? (patch.parentId ?? null) : existing.parentId;
    if (parentId !== existing.parentId) {
      if (parentId !== null) this.assertValidParent(parentId, id);
    }

    if (type === 'link' && existing.type === 'folder' && this.listChildren(id).length > 0) {
      throw new HttpError(400, '文件夹内还有图标，无法改为链接');
    }

    let orderIndex =
      typeof patch.orderIndex === 'number' && Number.isFinite(patch.orderIndex)
        ? patch.orderIndex
        : existing.orderIndex;

    const iconType = patch.iconType === undefined ? existing.iconType : (patch.iconType as Node['iconType']);
    if (iconType !== undefined && iconType !== null && !['builtin', 'favicon', 'upload'].includes(iconType)) {
      throw new HttpError(400, 'iconType 非法');
    }

    let network = existing.network;
    const networkPatch = (patch as { network?: unknown }).network;
    if (networkPatch !== undefined) {
      if (networkPatch === null) network = undefined;
      else {
        const patchUrl =
          typeof (patch as { url?: unknown }).url === 'string'
            ? (patch as { url: string }).url
            : existing.url;
        const normalized = normalizeNetworkScope(networkPatch, patchUrl);
        if (!normalized) throw new HttpError(400, 'network 必须为 public4 / public6 / lan / mesh');
        network = normalized;
      }
    }

    let urls = existing.urls;
    const urlsPatch = (patch as { urls?: unknown }).urls;
    if (urlsPatch !== undefined) {
      if (urlsPatch === null) urls = undefined;
      else if (typeof urlsPatch === 'object' && !Array.isArray(urlsPatch)) urls = normalizeNodeUrls(urlsPatch);
      else throw new HttpError(400, 'urls 必须为对象');
    }

    let groupId = existing.groupId;
    const groupPatch = (patch as { groupId?: unknown }).groupId;
    if (groupPatch !== undefined) {
      if (groupPatch === null) groupId = undefined;
      else if (typeof groupPatch === 'string') groupId = groupPatch.trim() || undefined;
      else throw new HttpError(400, 'groupId 必须为字符串');
    }
    // 移入文件夹时跟随文件夹所属分组，保证文件夹删除后子项回到同一分组
    if (parentId !== null) {
      const parent = this.get(parentId);
      if (parent) groupId = parent.groupId;
    }

    // 跨容器移动且未显式指定序号时，追加到目标容器（根级按分组）末尾
    if (parentId !== existing.parentId && patch.orderIndex === undefined) {
      orderIndex = this.nextOrderIndex(parentId, groupId);
    }

    const nextUrl = clearable(existing.url, patch.url);
    // 地址表以主地址为准补全；文件夹不保留地址
    const nextUrls = type === 'folder' || type === 'widget' ? undefined : withPrimaryUrl(urls, nextUrl, network);

    const hlc = this.hlc.now();
    const merged: Node = {
      ...existing,
      type,
      parentId,
      orderIndex,
      name: name.trim(),
      groupId,
      url: nextUrl,
      network,
      urls: nextUrls,
      iconType: iconType ?? undefined,
      iconUrl: clearable(existing.iconUrl, patch.iconUrl),
      iconName: clearable(existing.iconName, patch.iconName),
      iconRef: clearable(existing.iconRef, patch.iconRef),
      isExpanded: patch.isExpanded === undefined ? existing.isExpanded : Boolean(patch.isExpanded),
      widgetType,
      widgetConfig,
      hlc,
    };

    this.db.transaction((tx) => {
      tx.update(nodes)
        .set({
          type: merged.type,
          parentId: merged.parentId,
          orderIndex: merged.orderIndex,
          name: merged.name,
          groupId: merged.groupId ?? null,
          url: merged.url ?? null,
          network: merged.network ?? null,
          urlsJson: merged.urls ? JSON.stringify(merged.urls) : null,
          iconType: merged.iconType ?? null,
          iconUrl: merged.iconUrl ?? null,
          iconName: merged.iconName ?? null,
          iconRef: merged.iconRef ?? null,
          isExpanded: merged.isExpanded ?? true,
          widgetType: merged.widgetType ?? null,
          widgetConfigJson: merged.widgetConfig ? JSON.stringify(merged.widgetConfig) : null,
          hlcP: hlc.p,
          hlcC: hlc.c,
          hlcId: hlc.id,
        })
        .where(and(eq(nodes.id, id), eq(nodes.ownerId, this.ownerId)))
        .run();
      this.enqueue('upsert', id, merged, tx);
      // 跨文件夹移动（PATCH parentId）时同步维护两端顺序
      if (parentId !== existing.parentId) {
        this.writeFolderOrder(tx, existing.parentId ?? 'root');
        if (parentId) this.writeFolderOrder(tx, parentId);
      }
    });

    return merged;
  }

  /**
   * 把根级图标（链接或文件夹）拖拽移动到另一个分组（单事务）：
   * - 追加到根级末尾，保证在目标分组中的顺序排在最后
   * - 文件夹会连同其子项一起迁移分组，保持分组归属一致
   */
  moveToGroup(id: string, groupId: string): Node[] {
    const node = this.get(id);
    if (!node || node.deleted) throw new HttpError(404, '节点不存在');
    if (node.parentId !== null) throw new HttpError(400, '文件夹内的图标不支持直接移动到其他分组');
    const targetGroupId = groupId.trim();
    if (!targetGroupId) throw new HttpError(400, 'groupId 不能为空');
    if ((node.groupId ?? undefined) === targetGroupId) return this.list();

    const nextIndex = this.nextOrderIndex(null, targetGroupId);
    const children = node.type === 'folder' ? this.listChildren(id) : [];

    this.db.transaction((tx) => {
      const stamp = this.hlc.now();
      const moved: Node = { ...node, groupId: targetGroupId, orderIndex: nextIndex, hlc: stamp };
      tx.update(nodes)
        .set({
          groupId: targetGroupId,
          orderIndex: nextIndex,
          hlcP: stamp.p,
          hlcC: stamp.c,
          hlcId: stamp.id,
        })
        .where(and(eq(nodes.id, id), eq(nodes.ownerId, this.ownerId)))
        .run();
      this.enqueue('upsert', id, moved, tx);

      for (const child of children) {
        const childStamp = this.hlc.now();
        tx.update(nodes)
          .set({ groupId: targetGroupId, hlcP: childStamp.p, hlcC: childStamp.c, hlcId: childStamp.id })
          .where(and(eq(nodes.id, child.id), eq(nodes.ownerId, this.ownerId)))
          .run();
        this.enqueue('upsert', child.id, { ...child, groupId: targetGroupId, hlc: childStamp }, tx);
      }
      this.writeFolderOrder(tx, 'root', stamp);
      if (node.type === 'folder') this.writeFolderOrder(tx, id, stamp);
    });

    return this.list();
  }

  /**
   * 释放分组（拆解文件夹，单事务）：
   * - 文件夹内图标按原顺序提升回根级，保留文件夹所属分组
   * - 优先占用原文件夹的格子及后续空位（占位模式，不挤压已有图标，也不自动补位）
   * - 文件夹本身软删除并写墓碑，同时清理其顺序表
   */
  ungroup(id: string): Node[] {
    const folder = this.get(id);
    if (!folder || folder.deleted) throw new HttpError(404, '节点不存在');
    if (folder.type !== 'folder') throw new HttpError(400, '只有文件夹可以释放分组');
    const children = this.listChildren(id);
    const groupId = folder.groupId ?? null;
    // 同分组根级已占用的格子（不含待删除文件夹自身）
    const occupied = new Set(
      this.listChildren(null)
        .filter((n) => n.id !== id && (n.groupId ?? null) === groupId)
        .map((n) => n.orderIndex),
    );
    let slot = Math.max(0, folder.orderIndex);
    const placements = children.map((child) => {
      while (occupied.has(slot)) slot++;
      occupied.add(slot);
      const placed = { child, slot };
      slot++;
      return placed;
    });

    this.db.transaction((tx) => {
      const stamp = this.hlc.now();
      const deletedAt = Date.now();

      for (const { child, slot: targetSlot } of placements) {
        tx.update(nodes)
          .set({
            parentId: null,
            orderIndex: targetSlot,
            groupId,
            hlcP: stamp.p,
            hlcC: stamp.c,
            hlcId: stamp.id,
          })
          .where(and(eq(nodes.id, child.id), eq(nodes.ownerId, this.ownerId)))
          .run();
        this.enqueue(
          'move',
          child.id,
          { id: child.id, parentId: null, orderIndex: targetSlot },
          tx,
        );
      }

      tx.update(nodes)
        .set({ deleted: true, deletedAt, hlcP: stamp.p, hlcC: stamp.c, hlcId: stamp.id })
        .where(and(eq(nodes.id, id), eq(nodes.ownerId, this.ownerId)))
        .run();
      tx.insert(tombstones)
        .values({ ownerId: this.ownerId, nodeId: id, hlcP: stamp.p, hlcC: stamp.c, hlcId: stamp.id, deletedAt })
        .onConflictDoUpdate({
          target: [tombstones.ownerId, tombstones.nodeId],
          set: { hlcP: stamp.p, hlcC: stamp.c, hlcId: stamp.id, deletedAt },
        })
        .run();
      this.enqueue('delete', id, undefined, tx);

      tx.delete(folderOrders)
        .where(and(eq(folderOrders.ownerId, this.ownerId), eq(folderOrders.folderId, id)))
        .run();
      this.writeFolderOrder(tx, folder.parentId ?? 'root', stamp);
    });

    return this.list();
  }

  /**
   * 软删除（写墓碑）。
   * 删除文件夹时，其直接子节点在同一事务内提升到根级末尾，避免出现孤儿；
   * 同时维护受影响容器的 FolderOrder。
   */
  remove(id: string): boolean {
    const existing = this.get(id);
    if (!existing || existing.deleted) return false;

    const children = existing.type === 'folder' ? this.listChildren(id) : [];

    this.db.transaction((tx) => {
      const hlc = this.hlc.now();
      const deletedAt = Date.now();

      if (children.length > 0) {
        let nextIndex = this.nextOrderIndex(null, existing.groupId ?? null);
        for (const child of children.sort(byOrder)) {
          tx.update(nodes)
            .set({
              parentId: null,
              orderIndex: nextIndex,
              // 保留原文件夹分组，删除文件夹后子项回到同一分组
              groupId: existing.groupId ?? null,
              hlcP: hlc.p,
              hlcC: hlc.c,
              hlcId: hlc.id,
            })
            .where(and(eq(nodes.id, child.id), eq(nodes.ownerId, this.ownerId)))
            .run();
          this.enqueue('move', child.id, { id: child.id, parentId: null, orderIndex: nextIndex }, tx);
          nextIndex++;
        }
      }

      tx.update(nodes)
        .set({ deleted: true, deletedAt, hlcP: hlc.p, hlcC: hlc.c, hlcId: hlc.id })
        .where(and(eq(nodes.id, id), eq(nodes.ownerId, this.ownerId)))
        .run();

      tx.insert(tombstones)
        .values({ ownerId: this.ownerId, nodeId: id, hlcP: hlc.p, hlcC: hlc.c, hlcId: hlc.id, deletedAt })
        .onConflictDoUpdate({
          target: [tombstones.ownerId, tombstones.nodeId],
          set: { hlcP: hlc.p, hlcC: hlc.c, hlcId: hlc.id, deletedAt },
        })
        .run();

      this.enqueue('delete', id, undefined, tx);

      // 被删文件夹自身的顺序记录作废；父级容器移除该 id
      tx.delete(folderOrders)
        .where(and(eq(folderOrders.ownerId, this.ownerId), eq(folderOrders.folderId, id)))
        .run();
      this.writeFolderOrder(tx, existing.parentId ?? 'root');
      if (children.length > 0) this.writeFolderOrder(tx, 'root');
    });

    return true;
  }

  /** 批量更新 parentId / orderIndex，并写 FolderOrder 整组版本 */
  reorder(items: ReorderItem[]): Node[] {
    if (!Array.isArray(items)) throw new HttpError(400, 'items 必须为数组');

    const seen = new Set<string>();
    for (const item of items) {
      if (!item || typeof item.id !== 'string' || !item.id) throw new HttpError(400, 'items 元素缺少 id');
      if (seen.has(item.id)) throw new HttpError(400, `重复的节点：${item.id}`);
      seen.add(item.id);
      if (!Number.isFinite(item.orderIndex)) throw new HttpError(400, 'orderIndex 必须为数字');
      if (item.parentId !== null && typeof item.parentId !== 'string') {
        throw new HttpError(400, 'parentId 必须为字符串或 null');
      }
      const node = this.get(item.id);
      if (!node || node.deleted) throw new HttpError(404, `节点不存在：${item.id}`);
    }

    // 基于“本次提交后的父子关系”做合法性检查：只能挂到文件夹、文件夹不能进文件夹、不能成环
    const proposedParent = new Map<string, string | null>();
    for (const item of items) proposedParent.set(item.id, item.parentId ?? null);
    const parentAfter = (id: string): string | null =>
      proposedParent.has(id) ? (proposedParent.get(id) ?? null) : (this.get(id)?.parentId ?? null);

    for (const item of items) {
      const node = this.get(item.id)!;
      const parentId = item.parentId ?? null;
      if (parentId !== null) {
        const parent = this.get(parentId);
        if (!parent || parent.deleted) throw new HttpError(400, '父节点不存在');
        if (parent.type !== 'folder') throw new HttpError(400, '只能移动到文件夹下');
        if (node.type === 'folder') throw new HttpError(400, '文件夹不能放入文件夹');
      }
      let cursor: string | null = parentId;
      let guard = 0;
      while (cursor) {
        if (cursor === item.id) throw new HttpError(400, '不能移动到自身或其子节点');
        cursor = parentAfter(cursor);
        if (++guard > 10_000) throw new HttpError(400, '父子关系存在循环');
      }
    }

    const affected = new Set<string>();
    const parentGroupOf = new Map<string, string | null | undefined>();
    for (const item of items) {
      affected.add(item.parentId ?? 'root');
      const oldParent = this.get(item.id)?.parentId ?? null;
      affected.add(oldParent ?? 'root');
      if (item.parentId !== null) {
        // 移入文件夹时同步跟随文件夹分组；根级节点保持原分组
        parentGroupOf.set(item.id, this.get(item.parentId)?.groupId ?? null);
      }
    }

    this.db.transaction((tx) => {
      const hlc = this.hlc.now();
      for (const item of items) {
        const nextGroup = parentGroupOf.get(item.id);
        tx.update(nodes)
          .set({
            parentId: item.parentId ?? null,
            orderIndex: item.orderIndex,
            ...(nextGroup !== undefined ? { groupId: nextGroup } : {}),
            hlcP: hlc.p,
            hlcC: hlc.c,
            hlcId: hlc.id,
          })
          .where(and(eq(nodes.id, item.id), eq(nodes.ownerId, this.ownerId)))
          .run();
        this.enqueue(
          'move',
          item.id,
          { id: item.id, parentId: item.parentId ?? null, orderIndex: item.orderIndex },
          tx,
        );
      }
      for (const key of affected) this.writeFolderOrder(tx, key, hlc);
    });

    return this.list();
  }

  /**
   * 将两个根级链接图标合并为一个新文件夹（单事务）：
   * - 新文件夹落在目标图标原来的位置，源图标原来的位置留空（占位模式，其余图标不前移）
   * - 两个图标按 [目标, 拖入项] 顺序进入新文件夹
   */
  groupNodes(sourceId: string, targetId: string, name?: string): { folder: Node; nodes: Node[] } {
    if (!sourceId || !targetId) throw new HttpError(400, 'sourceId 与 targetId 不能为空');
    if (sourceId === targetId) throw new HttpError(400, '不能与自身合并为文件夹');
    const source = this.get(sourceId);
    const target = this.get(targetId);
    if (!source || source.deleted || !target || target.deleted) throw new HttpError(404, '节点不存在');
    if (source.type !== 'link' || target.type !== 'link') throw new HttpError(400, '只有链接图标可以合并为文件夹');
    if (target.parentId !== null) throw new HttpError(400, '文件夹内的图标暂不支持再合并为文件夹');

    const folderName = typeof name === 'string' && name.trim() ? name.trim() : '文件夹';
    const folderId = crypto.randomUUID();
    const now = Date.now();
    const targetParent = target.parentId;
    const sourceParent = source.parentId;
    const targetOrder = target.orderIndex;
    const folder: Node = {
      id: folderId,
      type: 'folder',
      parentId: targetParent,
      // 文件夹占据目标图标原来的格子；源图标原来的格子留空（网格占位模式，其余图标不前移）
      orderIndex: targetOrder,
      name: folderName,
      groupId: target.groupId,
      iconType: 'builtin',
      isExpanded: true,
      hlc: { p: 0, c: 0, id: '' },
      createdAt: now,
    };

    this.db.transaction((tx) => {
      const stamp = this.hlc.now();
      folder.hlc = stamp;

      tx.insert(nodes)
        .values({
          id: folderId,
          ownerId: this.ownerId,
          type: 'folder',
          parentId: targetParent,
          orderIndex: targetOrder,
          name: folderName,
          groupId: target.groupId ?? null,
          url: null,
          network: null,
          iconType: 'builtin',
          iconUrl: null,
          iconName: null,
          iconRef: null,
          isExpanded: true,
          hlcP: stamp.p,
          hlcC: stamp.c,
          hlcId: stamp.id,
          createdAt: now,
          deleted: false,
          deletedAt: null,
        })
        .run();
      this.enqueue('upsert', folderId, folder, tx);

      // 两个图标进入新文件夹：目标在前，拖入项在后
      [target, source].forEach((child, idx) => {
        tx.update(nodes)
          .set({
            parentId: folderId,
            orderIndex: idx,
            groupId: target.groupId ?? null,
            hlcP: stamp.p,
            hlcC: stamp.c,
            hlcId: stamp.id,
          })
          .where(and(eq(nodes.id, child.id), eq(nodes.ownerId, this.ownerId)))
          .run();
        this.enqueue('move', child.id, { id: child.id, parentId: folderId, orderIndex: idx }, tx);
      });

      // 重写受影响容器的顺序表
      this.writeFolderOrder(tx, targetParent ?? 'root', stamp);
      if (sourceParent !== targetParent) this.writeFolderOrder(tx, sourceParent ?? 'root', stamp);
      this.writeFolderOrder(tx, folderId, stamp);
    });

    return { folder: this.get(folderId)!, nodes: this.list() };
  }

  /**
   * 从备份快照恢复节点集合：
   * - 快照外节点写墓碑删除（避免同步后远端复活）
   * - 快照内节点按原 id 覆盖写入，生成新的 HLC 以在同步中胜出
   * - 重建根级与各文件夹的 FolderOrder
   */
  restore(snapshotNodes: Node[]): Node[] {
    const valid = new Map<string, Node>();
    for (const raw of snapshotNodes) {
      if (!raw || typeof raw.id !== 'string' || !raw.id) continue;
      if (raw.type !== 'link' && raw.type !== 'folder' && raw.type !== 'widget') continue;
      if (typeof raw.name !== 'string' || !raw.name.trim()) continue;
      const rawGroupId = (raw as { groupId?: unknown }).groupId;
      const restoredUrl = typeof raw.url === 'string' && raw.url.trim() ? raw.url : undefined;
      const restoredNetwork = normalizeNetworkScope(raw.network, restoredUrl);
      valid.set(raw.id, {
        ...raw,
        name: raw.name.trim(),
        orderIndex: typeof raw.orderIndex === 'number' && Number.isFinite(raw.orderIndex) ? raw.orderIndex : 0,
        parentId: typeof raw.parentId === 'string' ? raw.parentId : null,
        groupId: typeof rawGroupId === 'string' && rawGroupId.trim() ? rawGroupId.trim() : undefined,
        url: restoredUrl,
        network: restoredNetwork,
        urls: withPrimaryUrl(normalizeNodeUrls((raw as { urls?: unknown }).urls), restoredUrl, restoredNetwork),
        widgetType: isWidgetType(raw.widgetType) ? raw.widgetType : undefined,
        widgetConfig: normalizeWidgetConfig(raw.widgetConfig),
        createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now(),
      });
    }

    // 修正父子指向：父节点必须是快照内文件夹、文件夹不能挂进文件夹、不能成环
    for (const node of valid.values()) {
      if (node.parentId === null) continue;
      const parent = valid.get(node.parentId);
      const parentId = node.parentId;
      let ok = !!parent && parent.type === 'folder' && node.type !== 'folder' && parentId !== node.id;
      if (ok) {
        let cursor: string | null = parent!.parentId;
        const walked = new Set<string>([node.id, parent!.id]);
        while (cursor) {
          const pNode = valid.get(cursor);
          if (!pNode || pNode.type !== 'folder' || walked.has(cursor)) {
            ok = false;
            break;
          }
          walked.add(cursor);
          cursor = pNode.parentId;
        }
      }
      if (!ok) node.parentId = null;
      else node.groupId = parent!.groupId;
    }

    this.db.transaction((tx) => {
      const current = this.list();
      // 含软删除行：同 id 可能只剩墓碑记录，此时应更新复活而不是插入（否则主键冲突）
      const allIds = new Set(
        tx
          .select({ id: nodes.id })
          .from(nodes)
          .where(eq(nodes.ownerId, this.ownerId))
          .all()
          .map((r) => r.id),
      );
      const targetIds = new Set(valid.keys());

      // 1) 快照中不存在的现有节点：软删除 + 墓碑
      for (const existing of current) {
        if (targetIds.has(existing.id)) continue;
        const hlc = this.hlc.now();
        const deletedAt = Date.now();
        tx.update(nodes)
          .set({ deleted: true, deletedAt, hlcP: hlc.p, hlcC: hlc.c, hlcId: hlc.id })
          .where(eq(nodes.id, existing.id))
          .run();
        tx.insert(tombstones)
          .values({ ownerId: this.ownerId, nodeId: existing.id, hlcP: hlc.p, hlcC: hlc.c, hlcId: hlc.id, deletedAt })
          .onConflictDoUpdate({
            target: [tombstones.ownerId, tombstones.nodeId],
            set: { hlcP: hlc.p, hlcC: hlc.c, hlcId: hlc.id, deletedAt },
          })
          .run();
        this.enqueue('delete', existing.id, undefined, tx);
      }

      // 2) 快照内节点：覆盖写入（保留原 id），重新生成 HLC
      for (const node of valid.values()) {
        const hlc = this.hlc.now();
        const restored: Node = { ...node, deleted: false, deletedAt: undefined, hlc };
        const updateValues = {
          type: restored.type,
          parentId: restored.parentId,
          orderIndex: restored.orderIndex,
          name: restored.name,
          groupId: restored.groupId ?? null,
          url: restored.url ?? null,
          network: restored.network ?? null,
          urlsJson: restored.urls ? JSON.stringify(restored.urls) : null,
          iconType: restored.iconType ?? 'builtin',
          iconUrl: restored.iconUrl ?? null,
          iconName: restored.iconName ?? null,
          iconRef: restored.iconRef ?? null,
          isExpanded: restored.isExpanded ?? true,
          widgetType: restored.widgetType ?? null,
          widgetConfigJson: restored.widgetConfig ? JSON.stringify(restored.widgetConfig) : null,
          hlcP: hlc.p,
          hlcC: hlc.c,
          hlcId: hlc.id,
          createdAt: restored.createdAt,
          deleted: false,
          deletedAt: null,
        };
        if (allIds.has(node.id)) {
          tx.update(nodes)
            .set(updateValues)
            .where(and(eq(nodes.id, node.id), eq(nodes.ownerId, this.ownerId)))
            .run();
        } else {
          tx.insert(nodes).values({ id: node.id, ownerId: this.ownerId, ...updateValues }).run();
        }
        // 恢复的节点不再保留本地墓碑（新 HLC 已压过旧删除，墓碑留着会和后续同步状态冲突）
        tx.delete(tombstones)
          .where(and(eq(tombstones.ownerId, this.ownerId), eq(tombstones.nodeId, node.id)))
          .run();
        this.enqueue('upsert', node.id, restored, tx);
      }

      // 3) 重建全部顺序表（仅当前工作区）
      tx.delete(folderOrders).where(eq(folderOrders.ownerId, this.ownerId)).run();
      const stamp = this.hlc.now();
      this.writeFolderOrder(tx, 'root', stamp);
      for (const node of valid.values()) {
        if (node.type === 'folder') this.writeFolderOrder(tx, node.id, stamp);
      }
    });

    return this.list();
  }

  // ---------- 内部辅助 ----------

  private listChildren(parentId: string | null): Node[] {
    const rows = this.db
      .select()
      .from(nodes)
      .where(
        and(
          eq(nodes.ownerId, this.ownerId),
          eq(nodes.deleted, false),
          parentId === null ? isNull(nodes.parentId) : eq(nodes.parentId, parentId),
        ),
      )
      .all();
    return rows.map(rowToNode).sort(byOrder);
  }

  /** 追加到容器末尾：根级节点按分组独立计数，文件夹内按文件夹计数 */
  private nextOrderIndex(parentId: string | null, groupId?: string | null): number {
    let list = this.listChildren(parentId);
    if (parentId === null) {
      const key = groupId ?? null;
      list = list.filter((n) => (n.groupId ?? null) === key);
    }
    return list.reduce((max, n) => Math.max(max, n.orderIndex), -1) + 1;
  }

  private assertValidParent(parentId: string, selfId: string | null): void {
    const parent = this.get(parentId);
    if (!parent || parent.deleted) throw new HttpError(400, '父节点不存在');
    if (parent.type !== 'folder') throw new HttpError(400, '只能放入文件夹');
    if (!selfId) return;
    let cursor: Node | null = parent;
    const walked = new Set<string>();
    while (cursor) {
      if (cursor.id === selfId) throw new HttpError(400, '不能移动到自身或其子节点');
      if (walked.has(cursor.id)) break;
      walked.add(cursor.id);
      cursor = cursor.parentId ? this.get(cursor.parentId) : null;
    }
  }

  /** 重写某个容器的完整有序子节点列表（folderId='root' 表示根级） */
  private writeFolderOrder(exec: Executor, key: string, hlc?: { p: number; c: number; id: string }): void {
    const parentId = key === 'root' ? null : key;
    const rows = exec
      .select()
      .from(nodes)
      .where(
        and(
          eq(nodes.ownerId, this.ownerId),
          eq(nodes.deleted, false),
          parentId === null ? isNull(nodes.parentId) : eq(nodes.parentId, parentId),
        ),
      )
      .all();
    const ids = rows
      .map(rowToNode)
      .sort(byOrder)
      .map((n) => n.id);
    const stamp = hlc ?? this.hlc.now();
    exec
      .insert(folderOrders)
      .values({
        ownerId: this.ownerId,
        folderId: key,
        idsJson: JSON.stringify(ids),
        hlcP: stamp.p,
        hlcC: stamp.c,
        hlcId: stamp.id,
      })
      .onConflictDoUpdate({
        target: [folderOrders.ownerId, folderOrders.folderId],
        set: { idsJson: JSON.stringify(ids), hlcP: stamp.p, hlcC: stamp.c, hlcId: stamp.id },
      })
      .run();
  }

  private enqueue(
    type: 'upsert' | 'move' | 'delete',
    nodeId: string,
    payload: unknown,
    executor: Executor = this.db,
  ): void {
    const hlc = this.hlc.now();
    executor
      .insert(opQueue)
      .values({
        id: crypto.randomUUID(),
        ownerId: this.ownerId,
        hlcP: hlc.p,
        hlcC: hlc.c,
        hlcId: hlc.id,
        type,
        nodeId,
        payloadJson: payload ? JSON.stringify(payload) : null,
        createdAt: Date.now(),
      })
      .run();
  }
}
