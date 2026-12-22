/**
 * WebDAV 四阶段合并引擎（v0.2 方案 5.2）
 *
 * 纯函数、无副作用、无 I/O，便于属性测试。
 * 四条不变量：
 *   1. 不丢失已提交的变更（记录级 LWW 取 HLC 大者）
 *   2. 多端收敛到同一状态（HLC 的 id 兜底保证全序）
 *   3. 树结构始终合法（repairTree 修复孤儿/环/悬空引用）
 *   4. 删除不会被旧状态复活（墓碑 HLC 严格大于节点 HLC 才判删）
 */
import type { HLC, Node, Tombstone, FolderOrder, ConflictLog, SyncSnapshot } from './index';
import { cmpHlc } from './index';

export interface MergeResult {
  snapshot: SyncSnapshot;
  conflicts: ConflictLog[];
}

/** 阶段 1：记录合并——按 id 取 HLC 大者，整条覆盖，不做字段级合并 */
export function mergeRecords(
  local: Node[],
  remote: Node[],
  conflicts: ConflictLog[],
): Node[] {
  const map = new Map<string, Node>();
  const index = (list: Node[]) => new Map(list.map((n) => [n.id, n]));
  const li = index(local);
  const ri = index(remote);
  const allIds = new Set([...li.keys(), ...ri.keys()]);

  for (const id of allIds) {
    const l = li.get(id);
    const r = ri.get(id);
    if (!l) { map.set(id, r!); continue; }
    if (!r) { map.set(id, l); continue; }
    const cmp = cmpHlc(l.hlc, r.hlc);
    if (cmp === 0) {
      // HLC 完全相同：按内容确定性裁决，保证 merge(A,B) === merge(B,A)（收敛性）
      map.set(id, stablePick(l, r));
      continue;
    }
    const winner = cmp > 0 ? l : r;
    const loser = cmp > 0 ? r : l;
    map.set(id, winner);
    // 记录级 LWW 的代价：同时改同一节点的不同字段会丢一边，记入冲突日志
    if (hasFieldConflict(winner, loser)) {
      conflicts.push({
        nodeId: id,
        local: l.hlc,
        remote: r.hlc,
        resolution: cmp > 0 ? 'local' : 'remote',
        detectedAt: Date.now(),
      });
    }
  }
  return [...map.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * 确定性 tiebreaker：当 HLC 完全相同时，按内容的稳定序列化字典序取大者。
 * 保证 merge(A,B) 与 merge(B,A) 结果一致——这是收敛性的必要条件。
 */
function stablePick<T>(a: T, b: T): T {
  return JSON.stringify(a) >= JSON.stringify(b) ? a : b;
}

/** 判断两个节点是否在"非 HLC"字段上有实质差异（用于冲突日志） */
function hasFieldConflict(a: Node, b: Node): boolean {
  const fields: Array<keyof Node> = ['name', 'url', 'network', 'urls', 'groupId', 'iconType', 'iconUrl', 'iconName', 'iconRef', 'parentId', 'orderIndex'];
  return fields.some((f) => JSON.stringify(a[f]) !== JSON.stringify(b[f]));
}

/** 阶段 2：结构合并——按 folderId 取 HLC 大者整组采用；HLC 相同时按 ids 字典序裁决 */
export function mergeOrders(local: FolderOrder[], remote: FolderOrder[], conflicts: ConflictLog[] = []): FolderOrder[] {
  const map = new Map<string, FolderOrder>();
  const li = new Map(local.map((o) => [o.folderId, o]));
  const ri = new Map(remote.map((o) => [o.folderId, o]));
  const allIds = new Set([...li.keys(), ...ri.keys()]);

  for (const id of allIds) {
    const l = li.get(id);
    const r = ri.get(id);
    if (!l) { map.set(id, r!); continue; }
    if (!r) { map.set(id, l); continue; }
    const cmp = cmpHlc(l.hlc, r.hlc);
    let winner: FolderOrder;
    if (cmp > 0) winner = l;
    else if (cmp < 0) winner = r;
    else {
      // HLC 相同：按 ids 字典序裁决，保证两端收敛到同一结果
      const ls = JSON.stringify(l.ids);
      const rs = JSON.stringify(r.ids);
      winner = ls >= rs ? l : r;
    }
    map.set(id, winner);
    if (JSON.stringify(l.ids) !== JSON.stringify(r.ids)) {
      conflicts.push({
        nodeId: `folder:${id}`,
        local: l.hlc,
        remote: r.hlc,
        resolution: 'structure',
        detectedAt: Date.now(),
      });
    }
  }
  return [...map.values()].sort((a, b) => a.folderId.localeCompare(b.folderId));
}

/** 阶段 3：墓碑处理——墓碑 HLC 严格大于节点 HLC 才判删；败者墓碑丢弃，孤儿墓碑保留 */
export function applyTombstones(
  records: Node[],
  localT: Tombstone[],
  remoteT: Tombstone[],
): { nodes: Node[]; tombstones: Tombstone[] } {
  // 合并墓碑池：同 nodeId 取 HLC 大者
  const tombMap = new Map<string, Tombstone>();
  for (const t of [...localT, ...remoteT]) {
    const prev = tombMap.get(t.nodeId);
    if (!prev) { tombMap.set(t.nodeId, t); continue; }
    const cmp = cmpHlc(t.hlc, prev.hlc);
    if (cmp > 0 || (cmp === 0 && stablePick(prev, t) === t)) tombMap.set(t.nodeId, t);
  }

  const nodes: Node[] = [];
  const keptTombstones: Tombstone[] = [];
  for (const node of records) {
    const tomb = tombMap.get(node.id);
    if (tomb && cmpHlc(tomb.hlc, node.hlc) > 0) {
      // 墓碑胜出：节点判定删除，墓碑保留（永久墓碑防复活）
      keptTombstones.push(tomb);
      tombMap.delete(node.id);
    } else {
      // 节点胜出或并列：保留节点，败者墓碑丢弃（从池中移除，避免被误当孤儿墓碑保留）
      nodes.push(node);
      tombMap.delete(node.id);
    }
  }
  // 孤儿墓碑（没有对应节点）保留，防止迟到的旧节点复活
  for (const tomb of tombMap.values()) keptTombstones.push(tomb);

  return {
    nodes: nodes.sort((a, b) => a.id.localeCompare(b.id)),
    tombstones: keptTombstones.sort((a, b) => a.nodeId.localeCompare(b.nodeId)),
  };
}

export interface RepairResult {
  nodes: Node[];
  orders: FolderOrder[];
}

/**
 * 阶段 4：一致性修复——孤儿挂根、环断开、orderIndex 规整、悬空图标降级。
 * 纯函数：输入合法快照，输出合法树。
 */
export function repairTree(
  nodes: Node[],
  orders: FolderOrder[],
  conflicts: ConflictLog[] = [],
): RepairResult {
  const byId = new Map(nodes.map((n) => [n.id, { ...n }]));
  const folderIds = new Set(nodes.filter((n) => n.type === 'folder' && !n.deleted).map((n) => n.id));
  const aliveIds = new Set(nodes.filter((n) => !n.deleted).map((n) => n.id));

  // 1. 孤儿：parentId 指向不存在 / 非 folder / 已删除 → 挂回根级
  for (const node of byId.values()) {
    if (node.deleted) continue;
    if (node.parentId === null) continue;
    if (!folderIds.has(node.parentId)) {
      conflicts.push({
        nodeId: node.id,
        local: node.hlc,
        remote: node.hlc,
        resolution: 'structure',
        detectedAt: Date.now(),
      });
      node.parentId = null;
    }
  }

  // 2. 环：沿 parentId 链回溯，检测到自环/互环 → 断开并挂回根级
  for (const node of byId.values()) {
    if (node.deleted || node.parentId === null) continue;
    const seen = new Set<string>([node.id]);
    let cursor: string | null = node.parentId;
    let cycle = false;
    while (cursor) {
      if (seen.has(cursor)) { cycle = true; break; }
      seen.add(cursor);
      cursor = byId.get(cursor)?.parentId ?? null;
    }
    if (cycle) {
      node.parentId = null;
      conflicts.push({
        nodeId: node.id,
        local: node.hlc,
        remote: node.hlc,
        resolution: 'structure',
        detectedAt: Date.now(),
      });
    }
  }

  // 3. orderIndex 规整：按 orders 的 ids 顺序重排，补洞去重为连续整数
  const orderMap = new Map(orders.map((o) => [o.folderId, o]));
  const groups = new Map<string, Node[]>();
  for (const node of byId.values()) {
    if (node.deleted) continue;
    const key = node.parentId ?? 'root';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(node);
  }
  const repairedOrders: FolderOrder[] = [];
  for (const [folderId, list] of groups) {
    const preferred = orderMap.get(folderId)?.ids ?? [];
    const prefIndex = new Map(preferred.map((id, i) => [id, i]));
    list.sort((a, b) => {
      const ai = prefIndex.get(a.id);
      const bi = prefIndex.get(b.id);
      if (ai !== undefined && bi !== undefined) return ai - bi;
      if (ai !== undefined) return -1;
      if (bi !== undefined) return 1;
      return a.orderIndex - b.orderIndex || a.id.localeCompare(b.id);
    });
    list.forEach((n, i) => { n.orderIndex = i; });
    // 结构版本按组内节点的 HLC 取大者（整组版本）
    const groupHlc = list.reduce<HLC>((max, n) => (cmpHlc(n.hlc, max) > 0 ? n.hlc : max), { p: 0, c: 0, id: '' });
    repairedOrders.push({ folderId, ids: list.map((n) => n.id), hlc: groupHlc });
  }

  // 4. 悬空图标降级：iconType=upload 但 iconRef 未在有效图标集合中 → 降级为首字母
  //    （上传图标的 ref 集合由调用方通过 validIconRefs 提供；此处只处理明显的空引用）
  for (const node of byId.values()) {
    if (node.deleted) continue;
    if (node.iconType === 'upload' && !node.iconRef) {
      node.iconType = 'builtin';
      node.iconRef = undefined;
    }
  }

  // 清理 groups 里引用了已删/不存在节点的 orders（保留孤儿墓碑对应的结构无关紧要）
  const finalNodes = [...byId.values()].filter((n) => aliveIds.has(n.id) || n.deleted);
  return {
    nodes: finalNodes.sort((a, b) => a.id.localeCompare(b.id)),
    orders: repairedOrders.sort((a, b) => a.folderId.localeCompare(b.folderId)),
  };
}

/**
 * 四阶段合并总入口：顺序固定，合并后必跑 repairTree。
 * meta.hlc 由调用方在观察远端后生成并传入（保持引擎纯函数，不依赖 HLCState）。
 */
export function mergeSnapshot(
  local: SyncSnapshot,
  remote: SyncSnapshot,
  newMetaHlc: HLC,
): MergeResult {
  const conflicts: ConflictLog[] = [];
  const records = mergeRecords(local.nodes, remote.nodes, conflicts);
  const orders = mergeOrders(local.orders, remote.orders, conflicts);
  const { nodes, tombstones } = applyTombstones(records, local.tombstones, remote.tombstones);
  const tree = repairTree(nodes, orders, conflicts);

  return {
    snapshot: {
      meta: { ...remote.meta, hlc: newMetaHlc },
      nodes: tree.nodes,
      tombstones,
      orders: tree.orders,
      conflicts,
    },
    conflicts,
  };
}
