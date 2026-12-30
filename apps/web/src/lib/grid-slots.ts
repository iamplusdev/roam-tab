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

export interface RootGridInput {
  id: string;
  orderIndex: number;
  /** 横向跨列数（普通图标为 1，组件按尺寸与最小可读尺寸换算） */
  cols: number;
  rows: number;
}

export interface RootGridPlacement {
  id: string;
  /** 0 起始列 */
  col: number;
  /** 0 起始行 */
  row: number;
  cols: number;
  rows: number;
}

export interface RootGridPlan {
  /** 实际渲染列数（不超过可容纳列数；内容较少时收窄并居中） */
  cols: number;
  placements: RootGridPlacement[];
  /** “添加图标”按钮位置（0 起始） */
  addTile: { col: number; row: number };
}

/**
 * 根级网格占位规划：把 orderIndex 当作逻辑槽位（空位保留），换算成显式物理位置。
 * 普通图标按槽位线性映射到格子；多格组件（1×1/2×2/4×2）优先占据锚点附近的完整矩形，
 * 被组件覆盖到的普通图标向后顺延到下一个空格，从而不会因为组件跨格把自由布局整体挤乱。
 */
export function planRootGrid(items: RootGridInput[], maxCols: number): RootGridPlan {
  const limit = Math.max(1, Math.floor(maxCols) || 1);
  const sorted = [...items].sort((a, b) => a.orderIndex - b.orderIndex || a.id.localeCompare(b.id));
  // 与 buildGridSlots 一致：保留空位，处理重复/非法 orderIndex
  let last = -1;
  const normalized = sorted.map((item) => {
    let idx = Number.isInteger(item.orderIndex) && item.orderIndex >= 0 ? item.orderIndex : last + 1;
    if (idx <= last) idx = last + 1;
    if (idx > MAX_SLOTS) idx = last + 1;
    last = idx;
    return { ...item, anchor: idx };
  });
  const spans = normalized.map((item) => ({
    ...item,
    w: Math.max(1, Math.min(limit, Math.floor(item.cols) || 1)),
    h: Math.max(1, Math.floor(item.rows) || 1),
  }));

  // 列数：内容较少时收窄居中；多格组件尽量并排，不因槽位少被压成单列
  const widgetCols = spans.reduce((sum, it) => sum + (it.w > 1 || it.h > 1 ? it.w : 0), 0);
  const widest = spans.reduce((max, it) => Math.max(max, it.w), 1);
  const cols = Math.min(limit, Math.max(1, last + 2, widgetCols, widest));

  const occupied = new Set<number>();
  const cellKey = (row: number, col: number) => row * 4096 + col;
  const fits = (row: number, col: number, w: number, h: number): boolean => {
    if (col < 0 || col + w > cols) return false;
    for (let r = row; r < row + h; r++) {
      for (let c = col; c < col + w; c++) {
        if (occupied.has(cellKey(r, c))) return false;
      }
    }
    return true;
  };
  const occupy = (row: number, col: number, w: number, h: number) => {
    for (let r = row; r < row + h; r++) {
      for (let c = col; c < col + w; c++) occupied.add(cellKey(r, c));
    }
  };
  /** 从期望位置开始逐行扫描第一个能放下 w×h 的位置（同一行放不下时换到下一行从最左开始） */
  const findFree = (preferRow: number, preferCol: number, w: number, h: number) => {
    const startRow = Math.max(0, preferRow);
    const startCol = Math.min(Math.max(0, preferCol), Math.max(0, cols - w));
    for (let r = startRow; ; r++) {
      const from = r === startRow ? startCol : 0;
      for (let c = from; c + w <= cols; c++) {
        if (fits(r, c, w, h)) return { row: r, col: c };
      }
    }
  };

  const placed = new Map<string, RootGridPlacement>();
  const place = (item: (typeof spans)[number]) => {
    const preferRow = Math.floor(item.anchor / cols);
    const preferCol = item.anchor % cols;
    const { row, col } = findFree(preferRow, preferCol, item.w, item.h);
    occupy(row, col, item.w, item.h);
    placed.set(item.id, { id: item.id, col, row, cols: item.w, rows: item.h });
  };
  // 先放多格组件（完整矩形优先），再放普通图标（目标格被组件占用时向后顺延）
  spans.filter((it) => it.w > 1 || it.h > 1).forEach(place);
  spans.filter((it) => it.w === 1 && it.h === 1).forEach(place);

  // 添加图标：位于所有逻辑槽位之后的下一个空格
  const addSlot = last + 1;
  const addRow = Math.floor(addSlot / cols);
  const addCol = addSlot % cols;
  const addTile = occupied.has(cellKey(addRow, addCol))
    ? findFree(addRow, addCol, 1, 1)
    : { row: addRow, col: addCol };

  return { cols, placements: normalized.map((it) => placed.get(it.id)!), addTile };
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

/** 某个格子的视口位置与尺寸（可超出当前已渲染的行；span 用于多格组件的落点占位块） */
export function gridCellRect(
  el: HTMLElement,
  slot: number,
  span?: { cols?: number; rows?: number },
): { left: number; top: number; width: number; height: number } | null {
  const m = gridMetrics(el);
  if (!m || slot < 0 || slot > MAX_SLOTS) return null;
  const col = slot % m.cols;
  const row = Math.floor(slot / m.cols);
  const spanCols = Math.max(1, Math.min(m.cols - col, Math.floor(span?.cols ?? 1) || 1));
  const spanRows = Math.max(1, Math.floor(span?.rows ?? 1) || 1);
  return {
    left: m.left + m.offsetX + col * (m.colW + m.colGap),
    top: m.top + row * (m.rowH + m.rowGap),
    width: spanCols * m.colW + (spanCols - 1) * m.colGap,
    height: spanRows * m.rowH + (spanRows - 1) * m.rowGap,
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
