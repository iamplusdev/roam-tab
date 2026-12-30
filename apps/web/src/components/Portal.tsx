import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';

/**
 * 把 fixed 浮层（右键菜单、文件夹面板、拖拽提示等）挂到 body：
 * 网格滚动区带边缘渐隐遮罩，浮层留在滚动容器内会被遮罩/裁切影响。
 */
export function Portal({ children }: { children: ReactNode }) {
  if (typeof document === 'undefined') return null;
  return createPortal(children, document.body);
}
