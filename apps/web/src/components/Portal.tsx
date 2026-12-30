import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';

/**
 * 把 fixed 浮层（右键菜单、文件夹面板、拖拽提示等）挂到 body：
 * 网格滚动区会裁切 / 滚动内容，浮层留在滚动容器内会被裁切或随内容滚动偏移。
 */
export function Portal({ children }: { children: ReactNode }) {
  if (typeof document === 'undefined') return null;
  return createPortal(children, document.body);
}
