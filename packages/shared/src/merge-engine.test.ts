import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import type { HLC, Node, Tombstone, FolderOrder, SyncSnapshot } from './index';
import { cmpHlc } from './index';
import { mergeRecords, mergeOrders, applyTombstones, repairTree, mergeSnapshot } from './merge-engine';

// ---------- 测试工具 ----------
function hlc(p: number, c = 0, id = 'a'): HLC { return { p, c, id }; }
function node(id: string, h: HLC, patch: Partial<Node> = {}): Node {
  return {
    id, type: 'link', parentId: null, orderIndex: 0, name: id, hlc: h,
    createdAt: h.p, ...patch,
  };
}
function snapshot(partial: Partial<SyncSnapshot>): SyncSnapshot {
  return {
    meta: { schemaVersion: 1, deviceId: 'a', hlc: hlc(0) },
    nodes: [], tombstones: [], orders: [], conflicts: [],
    ...partial,
  };
}
/** 规范化快照用于比较（忽略 meta.hlc 与冲突日志的 detectedAt/顺序） */
function normalize(s: SyncSnapshot) {
  return {
    nodes: s.nodes.map((n) => ({ ...n })).sort((a, b) => a.id.localeCompare(b.id)),
    tombstones: s.tombstones.map((t) => ({ ...t })).sort((a, b) => a.nodeId.localeCompare(b.nodeId)),
    orders: s.orders.map((o) => ({ ...o })).sort((a, b) => a.folderId.localeCompare(b.folderId)),
  };
}

// ---------- 单测：纯函数基本性质 ----------
describe('cmpHlc', () => {
  it('按 p、c、id 字典序全序比较', () => {
    expect(cmpHlc(hlc(1), hlc(2))).toBeLessThan(0);
    expect(cmpHlc(hlc(2, 1), hlc(2, 0))).toBeGreaterThan(0);
    expect(cmpHlc(hlc(2, 0, 'a'), hlc(2, 0, 'b'))).toBeLessThan(0);
    expect(cmpHlc(hlc(2, 0, 'a'), hlc(2, 0, 'a'))).toBe(0);
  });
});

describe('mergeRecords', () => {
  it('按 id 取 HLC 大者整条覆盖', () => {
    const l = [node('n1', hlc(1), { name: 'local' })];
    const r = [node('n1', hlc(2), { name: 'remote', url: 'https://r' })];
    const out = mergeRecords(l, r, []);
    expect(out).toHaveLength(1);
    expect(out[0].name).toBe('remote');
    expect(out[0].url).toBe('https://r');
  });

  it('HLC 相等时不产生冲突日志（视为同一事件）', () => {
    const conflicts: ReturnType<typeof mergeRecords> extends never ? never : any[] = [];
    const h = hlc(5);
    mergeRecords([node('n1', h, { name: 'a' })], [node('n1', h, { name: 'a' })], conflicts);
    expect(conflicts).toHaveLength(0);
  });

  it('两端同时改同一节点不同字段 → 记录冲突', () => {
    const conflicts: any[] = [];
    const a = node('n1', hlc(1, 0, 'a'), { name: 'A' });
    const b = node('n1', hlc(1, 0, 'b'), { url: 'https://B' });
    mergeRecords([a], [b], conflicts);
    expect(conflicts.length).toBeGreaterThan(0);
  });
});

describe('mergeOrders', () => {
  it('HLC 不同时取大者', () => {
    const l: FolderOrder[] = [{ folderId: 'root', ids: ['a', 'b'], hlc: hlc(1) }];
    const r: FolderOrder[] = [{ folderId: 'root', ids: ['b', 'a'], hlc: hlc(2) }];
    const out = mergeOrders(l, r, []);
    expect(out[0].ids).toEqual(['b', 'a']);
  });
  it('HLC 相同时按 ids 字典序裁决（收敛）', () => {
    const h = hlc(1);
    const l: FolderOrder[] = [{ folderId: 'root', ids: ['b', 'a'], hlc: h }];
    const r: FolderOrder[] = [{ folderId: 'root', ids: ['a', 'b'], hlc: h }];
    const ab = mergeOrders(l, r, []);
    const ba = mergeOrders(r, l, []);
    expect(ab[0].ids).toEqual(ba[0].ids);
  });
});

describe('applyTombstones', () => {
  it('墓碑 HLC 严格大于节点 HLC → 判删', () => {
    const n = node('n1', hlc(1));
    const t: Tombstone = { nodeId: 'n1', hlc: hlc(2), deletedAt: 100 };
    const out = applyTombstones([n], [t], []);
    expect(out.nodes).toHaveLength(0);
    expect(out.tombstones).toHaveLength(1);
  });
  it('墓碑 HLC 不大于节点 HLC → 节点保留，败者墓碑丢弃', () => {
    const n = node('n1', hlc(3));
    const t: Tombstone = { nodeId: 'n1', hlc: hlc(2), deletedAt: 100 };
    const out = applyTombstones([n], [t], []);
    expect(out.nodes).toHaveLength(1);
    expect(out.tombstones).toHaveLength(0);
  });
  it('孤儿墓碑保留（防迟到旧节点复活）', () => {
    const t: Tombstone = { nodeId: 'gone', hlc: hlc(5), deletedAt: 100 };
    const out = applyTombstones([], [t], []);
    expect(out.tombstones).toHaveLength(1);
  });
});

// ---------- 单测：repairTree 修复项 ----------
describe('repairTree', () => {
  it('孤儿挂回根级', () => {
    const n = node('orphan', hlc(1), { parentId: 'missing' });
    const out = repairTree([n], []);
    expect(out.nodes[0].parentId).toBeNull();
  });
  it('非 folder 作为父级 → 挂回根级', () => {
    const parent = node('link1', hlc(1));
    const child = node('child', hlc(1), { parentId: 'link1' });
    const out = repairTree([parent, child], []);
    expect(out.nodes.find((n) => n.id === 'child')!.parentId).toBeNull();
  });
  it('环断开：自环与互环', () => {
    const a = node('a', hlc(1), { type: 'folder', parentId: 'b' });
    const b = node('b', hlc(1), { type: 'folder', parentId: 'a' });
    const self = node('c', hlc(1), { type: 'folder', parentId: 'c' });
    const out = repairTree([a, b, self], []);
    const byId = new Map(out.nodes.map((n) => [n.id, n]));
    expect(byId.get('a')!.parentId === null || byId.get('b')!.parentId === null).toBe(true);
    expect(byId.get('c')!.parentId).toBeNull();
  });
  it('orderIndex 规整为连续整数', () => {
    const list = [
      node('a', hlc(1), { orderIndex: 7 }),
      node('b', hlc(1), { orderIndex: 2 }),
      node('c', hlc(1), { orderIndex: 2 }),
    ];
    const out = repairTree(list, []);
    expect(out.nodes.map((n) => n.orderIndex).sort()).toEqual([0, 1, 2]);
  });
  it('悬空 upload 图标降级为 builtin', () => {
    const n = node('n', hlc(1), { iconType: 'upload' });
    const out = repairTree([n], []);
    expect(out.nodes[0].iconType).toBe('builtin');
  });
});

// ---------- 属性测试：收敛性 ----------
describe('mergeSnapshot 属性测试', () => {
  // 生成器：随机的合法 Node（保证 parentId 只有 null 或指向 folder 之一）
  const nodeArb = fc.record({
    id: fc.constantFrom('n1', 'n2', 'n3', 'n4'),
    p: fc.integer({ min: 1, max: 10 }),
    c: fc.integer({ min: 0, max: 3 }),
    dev: fc.constantFrom('a', 'b'),
    name: fc.string({ minLength: 1, maxLength: 5 }),
    type: fc.constantFrom<Node['type']>('link', 'folder'),
  }).map((r) => node(r.id, hlc(r.p, r.c, r.dev), { name: r.name, type: r.type, parentId: null }));

  const snapshotArb = fc.record({
    nodes: fc.array(nodeArb, { maxLength: 4 }),
    hasTomb: fc.boolean(),
    tombP: fc.integer({ min: 1, max: 12 }),
    tombId: fc.constantFrom('n1', 'n2', 'n3'),
  }).map((r) => {
    const t: Tombstone[] = r.hasTomb
      ? [{ nodeId: r.tombId, hlc: hlc(r.tombP, 0, 'a'), deletedAt: 100 }]
      : [];
    return snapshot({ nodes: r.nodes, tombstones: t });
  });

  it('任意快照：merge(A,B) 与 merge(B,A) 收敛到同一状态', () => {
    fc.assert(
      fc.property(snapshotArb, snapshotArb, (a, b) => {
        const m1 = mergeSnapshot(a, b, hlc(999));
        const m2 = mergeSnapshot(b, a, hlc(999));
        expect(normalize(m1.snapshot)).toEqual(normalize(m2.snapshot));
      }),
      { numRuns: 200 },
    );
  });

  it('墓碑不复活：已删节点不会被 HLC 更小的迟到更新复活', () => {
    fc.assert(
      fc.property(fc.integer({ min: 3, max: 10 }), fc.integer({ min: 1, max: 2 }), (delP, staleP) => {
        const deleted = node('x', hlc(delP));
        const t: Tombstone = { nodeId: 'x', hlc: hlc(delP, 1), deletedAt: 100 };
        const stale = node('x', hlc(staleP), { name: 'stale' });
        const local = snapshot({ nodes: [deleted], tombstones: [t] });
        const remote = snapshot({ nodes: [stale] });
        const merged = mergeSnapshot(local, remote, hlc(999)).snapshot;
        expect(merged.nodes.find((n) => n.id === 'x')).toBeUndefined();
        expect(merged.tombstones.find((t2) => t2.nodeId === 'x')).toBeDefined();
      }),
      { numRuns: 100 },
    );
  });

  it('修复后树无孤儿、无环、orderIndex 连续', () => {
    fc.assert(
      fc.property(snapshotArb, snapshotArb, (a, b) => {
        const merged = mergeSnapshot(a, b, hlc(999)).snapshot;
        const byId = new Map(merged.nodes.map((n) => [n.id, n]));
        for (const n of merged.nodes) {
          if (n.parentId === null) continue;
          const parent = byId.get(n.parentId);
          expect(parent).toBeDefined();
          expect(parent!.type).toBe('folder');
          // 无环
          const seen = new Set([n.id]);
          let cursor: string | null = n.parentId;
          while (cursor) {
            expect(seen.has(cursor)).toBe(false);
            seen.add(cursor);
            cursor = byId.get(cursor)?.parentId ?? null;
          }
        }
        // 每个父级下 orderIndex 连续
        const groups = new Map<string, number[]>();
        for (const n of merged.nodes) {
          const key = n.parentId ?? 'root';
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key)!.push(n.orderIndex);
        }
        for (const idxs of groups.values()) {
          expect(idxs.sort((x, y) => x - y)).toEqual(idxs.map((_, i) => i));
        }
      }),
      { numRuns: 150 },
    );
  });
});
