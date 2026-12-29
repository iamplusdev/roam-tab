import type { Settings } from '@roamtab/shared';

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
