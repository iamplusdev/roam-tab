/**
 * 网格占位布局：按节点的 orderIndex 作为“格子”序号，返回从 0 到最大格子的数组，
 * 空位用 null 表示。删除/移走图标后原格子保持为空，后续图标不会自动往前补位。
 */
export interface SlotItem {
  id: string;
  orderIndex: number;
}

/** 防止历史脏数据（超大 orderIndex）把网格撑爆 */
const MAX_SLOTS = 400;

export function buildGridSlots<T extends SlotItem>(items: T[]): Array<T | null> {
  const sorted = [...items].sort((a, b) => a.orderIndex - b.orderIndex || a.id.localeCompare(b.id));
  const slots: Array<T | null> = [];
  let last = -1;
  for (const item of sorted) {
    let idx = Number.isInteger(item.orderIndex) && item.orderIndex >= 0 ? item.orderIndex : last + 1;
    if (idx <= last) idx = last + 1;
    if (idx > MAX_SLOTS) idx = last + 1;
    while (slots.length <= idx) slots.push(null);
    slots[idx] = item;
    last = idx;
  }
  return slots;
}

/**
 * 根据指针坐标计算落在网格容器（CSS Grid，gridAutoRows 固定行高、列等宽）的哪个格子。
 * 超出容器范围返回 null；行可以超过当前已渲染的行（大网格空白区也能落点）。
 */
export function gridSlotAtPoint(el: HTMLElement, x: number, y: number): number | null {
  const rect = el.getBoundingClientRect();
  if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return null;
  const cs = getComputedStyle(el);
  const tracks = cs.gridTemplateColumns
    .split(' ')
    .map((v) => parseFloat(v))
    .filter((n) => Number.isFinite(n) && n > 0);
  const rowH = parseFloat(cs.gridAutoRows);
  if (tracks.length === 0 || !Number.isFinite(rowH) || rowH <= 0) return null;
  const cols = tracks.length;
  const colGap = parseFloat(cs.columnGap) || 0;
  const rowGap = parseFloat(cs.rowGap) || 0;
  const colW = tracks[0];
  // 内容不足一整行时网格轨道整体居中（justify-content: center），需要扣掉左侧留白再换算列号
  const totalW = cols * colW + (cols - 1) * colGap;
  const offsetX = Math.max(0, (rect.width - totalW) / 2);
  const col = Math.min(cols - 1, Math.max(0, Math.floor((x - rect.left - offsetX) / (colW + colGap))));
  const row = Math.max(0, Math.floor((y - rect.top) / (rowH + rowGap)));
  return Math.min(MAX_SLOTS, row * cols + col);
}
