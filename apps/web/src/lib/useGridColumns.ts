import { useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';

/**
 * 测量网格容器宽度并计算可容纳的列数（列等宽铺满容器）。
 * 返回的 ref 需挂在网格容器元素上；width 为容器实测宽度，供网格计算固定列宽使用。
 */
export function useGridColumns<T extends HTMLElement>(
  minCellWidth: number,
  gapX: number,
): { ref: MutableRefObject<T | null>; cols: number; width: number } {
  const ref = useRef<T | null>(null);
  const [size, setSize] = useState({ cols: 1, width: 0 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (w <= 0) return;
      const nextCols = Math.max(1, Math.floor((w + gapX) / (minCellWidth + gapX)));
      setSize((prev) => (prev.cols === nextCols && prev.width === w ? prev : { cols: nextCols, width: w }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [minCellWidth, gapX]);

  return { ref, cols: size.cols, width: size.width };
}
