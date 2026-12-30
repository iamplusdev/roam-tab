import { WIDGET_SIZE_SPAN, type Settings, type WidgetSize } from '@roamtab/shared';

/**
 * 网格图标度量（参考 iTab 的紧凑排布）：
 * - 每个图标占一个接近正方形的格子，图标左右各留 6px 呼吸空间，默认 1100px 宽度下每行可放 16 个；
 * - 行数/列间距由设置里的 gapX / gapY 控制，默认值下横向节奏约为图标大小的 1.5 倍；
 * - 名称紧贴图标下方 4px，行高只包含图标 + 名称，不再额外叠加多余的空白。
 */
export const GRID_TILE_PAD_X = 6;
/** 每行最多展示的图标列数（超宽屏或小图标时也不会超过 16 列） */
export const MAX_GRID_COLUMNS = 16;
/** 图标与名称之间的间距 */
export const ICON_LABEL_GAP = 4;

export interface IconGridMetrics {
  isList: boolean;
  /** 单元格最小宽度（用于换算每行可容纳的图标个数） */
  cellMin: number;
  /** 单行高度（图标 + 名称，不含行间距） */
  rowH: number;
  colGap: number;
  rowGap: number;
}

export function getIconGridMetrics(
  icons: Settings['icons'],
  layout: Settings['layout'],
): IconGridMetrics {
  const isList = layout === 'list';
  // leading-tight = 1.25，与名称标签的 line-height 保持一致
  const labelBlock = icons.showLabel ? ICON_LABEL_GAP + Math.round(icons.labelSize * 1.25) : 0;
  return {
    isList,
    cellMin: isList ? 1 : icons.size + GRID_TILE_PAD_X * 2,
    rowH: isList ? icons.size + 16 : icons.size + labelBlock,
    colGap: isList ? 0 : icons.gapX,
    rowGap: isList ? 6 : icons.gapY,
  };
}

export interface WidgetGridSpan {
  cols: number;
  rows: number;
}

/** 组件最小可读尺寸（px）：低于该尺寸时按图标网格轨道扩展占格，避免随小图标缩瘪 */
const WIDGET_MIN_SIZE: Record<WidgetSize, { width: number; height: number }> = {
  '1x1': { width: 78, height: 78 },
  '2x2': { width: 160, height: 160 },
  '4x2': { width: 320, height: 160 },
};

/**
 * 计算组件在根级网格中的实际跨格数：
 * 图标尺寸 / 间距设置较小时，组件会自动多占几列几行，保证 1×1 ≈ 80px、2×2 ≈ 168px、4×2 ≈ 2:1 的可读尺寸；
 * 图标格子本身足够大时保持 1×1 / 2×2 / 4×2 基础占格。列表布局与未测量完成时回退基础占格。
 */
export function getWidgetGridSpan(
  size: WidgetSize,
  metrics: { trackW: number | null; rowH: number; colGap: number; rowGap: number; maxCols: number },
): WidgetGridSpan {
  const base = WIDGET_SIZE_SPAN[size];
  const { trackW, rowH, colGap, rowGap } = metrics;
  const maxCols = Math.max(1, metrics.maxCols);
  if (!trackW || trackW <= 0 || rowH <= 0) return base;

  const spansFor = (width: number) => {
    let n = 1;
    while (n * trackW + (n - 1) * colGap < width && n < maxCols) n++;
    return n;
  };
  const rowsFor = (height: number) => {
    let n = 1;
    while (n * rowH + (n - 1) * rowGap < height && n < 12) n++;
    return n;
  };

  if (size === '1x1') {
    // 保持正方形：宽高取同一跨格数，避免只扩宽或只扩高导致变形
    const unit = Math.min(maxCols, Math.max(base.cols, spansFor(WIDGET_MIN_SIZE['1x1'].width), rowsFor(WIDGET_MIN_SIZE['1x1'].height)));
    return { cols: unit, rows: unit };
  }
  if (size === '2x2') {
    const unit = Math.min(maxCols, Math.max(base.cols, spansFor(WIDGET_MIN_SIZE['2x2'].width), rowsFor(WIDGET_MIN_SIZE['2x2'].height)));
    return { cols: unit, rows: unit };
  }
  // 4×2：保持约 2:1 的宽高比，高度不足时高度多占一行、宽度同步补齐
  const rows = Math.max(base.rows, rowsFor(WIDGET_MIN_SIZE['4x2'].height));
  const neededCols = Math.max(
    base.cols,
    spansFor(WIDGET_MIN_SIZE['4x2'].width),
    Math.ceil((rows * WIDGET_MIN_SIZE['4x2'].width) / WIDGET_MIN_SIZE['4x2'].height),
  );
  return { cols: Math.min(maxCols, neededCols), rows };
}
