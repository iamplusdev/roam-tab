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

interface GridMetrics {
  left: number;
  top: number;
  cols: number;
  colW: number;
  colGap: number;
  rowH: number;
  rowGap: number;
  offsetX: number;
}

/** 读取 CSS Grid 的实际轨道尺寸（含轨道居中时的左侧偏移） */
function gridMetrics(el: HTMLElement): GridMetrics | null {
  const rect = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const tracks = cs.gridTemplateColumns
    .split(' ')
    .map((v) => parseFloat(v))
    .filter((n) => Number.isFinite(n) && n > 0);
  const rowH = parseFloat(cs.gridAutoRows);
  if (tracks.length === 0 || !Number.isFinite(rowH) || rowH <= 0) return null;
  const colW = tracks[0];
  const colGap = parseFloat(cs.columnGap) || 0;
  const rowGap = parseFloat(cs.rowGap) || 0;
  const totalW = tracks.length * colW + (tracks.length - 1) * colGap;
  // 内容不足一整行时根网格轨道整体居中（justify-content: center），文件夹面板是左对齐
  const centered = /center|space-around|space-evenly/.test(cs.justifyContent);
  const offsetX = centered ? Math.max(0, (rect.width - totalW) / 2) : 0;
  return { left: rect.left, top: rect.top, cols: tracks.length, colW, colGap, rowH, rowGap, offsetX };
}

/** 某个格子在视口中的位置与尺寸（可超出当前已渲染的行，用于绘制拖拽落点占位块） */
export function gridCellRect(
  el: HTMLElement,
  slot: number,
): { left: number; top: number; width: number; height: number } | null {
  const m = gridMetrics(el);
  if (!m || slot < 0 || slot > MAX_SLOTS) return null;
  const col = slot % m.cols;
  const row = Math.floor(slot / m.cols);
  return {
    left: m.left + m.offsetX + col * (m.colW + m.colGap),
    top: m.top + row * (m.rowH + m.rowGap),
    width: m.colW,
    height: m.rowH,
  };
}

/**
 * 根据指针坐标计算落在网格容器（CSS Grid，gridAutoRows 固定行高、列等宽）的哪个格子。
 * 超出容器范围返回 null；行可以超过当前已渲染的行（大网格空白区也能落点）。
 */
export function gridSlotAtPoint(el: HTMLElement, x: number, y: number): number | null {
  const rect = el.getBoundingClientRect();
  if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return null;
  const m = gridMetrics(el);
  if (!m) return null;
  const col = Math.min(m.cols - 1, Math.max(0, Math.floor((x - m.left - m.offsetX) / (m.colW + m.colGap))));
  const row = Math.max(0, Math.floor((y - m.top) / (m.rowH + m.rowGap)));
  return Math.min(MAX_SLOTS, row * m.cols + col);
}
