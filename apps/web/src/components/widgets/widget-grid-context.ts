import { createContext } from 'react';

export interface WidgetGridMetrics {
  /** 当前网格单列轨道宽度（未测量完成时为 null） */
  trackW: number | null;
  rowH: number;
  colGap: number;
  rowGap: number;
  maxCols: number;
}

/** 由根级网格提供，组件据此按最小可读尺寸换算实际跨格数 */
export const WidgetGridContext = createContext<WidgetGridMetrics | null>(null);
