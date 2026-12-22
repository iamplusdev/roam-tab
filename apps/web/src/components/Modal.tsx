import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface Props {
  open: boolean;
  onClose: () => void;
  /** 标题元素 id，用于 aria-labelledby */
  labelledBy?: string;
  /** 展示形式：center 居中弹窗 / drawer 右侧抽屉 */
  variant?: 'center' | 'drawer';
  /** 面板自定义样式（默认 w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl） */
  panelClassName?: string;
  children: ReactNode;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** 当前打开的弹窗栈：嵌套弹窗（如在设置抽屉里再打开固定弹窗）只有最上层响应 ESC 与 Tab 循环 */
const modalStack: symbol[] = [];

function visibleFocusables(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.offsetParent !== null,
  );
}

/**
 * 通用弹窗容器：负责 ESC 关闭、点击遮罩关闭、aria 语义、初始焦点与 Tab 焦点循环。
 */
export function Modal({ open, onClose, labelledBy, variant = 'center', panelClassName, children }: Props) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const token = Symbol('roamtab-modal');
    modalStack.push(token);
    const isTop = () => modalStack[modalStack.length - 1] === token;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;

    // 初始焦点：优先保留已由 autoFocus 聚焦的元素，否则聚焦第一个可交互元素
    if (panel && !panel.contains(document.activeElement)) {
      const target =
        panel.querySelector<HTMLElement>('[data-autofocus]') ?? visibleFocusables(panel)[0] ?? panel;
      target.focus();
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (!isTop()) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const current = panelRef.current;
      if (!current) return;
      const items = visibleFocusables(current);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === first || !current.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !current.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      const idx = modalStack.lastIndexOf(token);
      if (idx >= 0) modalStack.splice(idx, 1);
      previouslyFocused?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  const isDrawer = variant === 'drawer';

  // 通过 Portal 挂到 body：避免抽屉面板的 transform / overflow 裁剪内部嵌套弹窗
  return createPortal(
    <div
      className={`fixed inset-0 z-50 flex animate-fade-in bg-slate-950/40 backdrop-blur-sm ${
        isDrawer ? 'justify-end' : 'items-center justify-center p-3 sm:p-4'
      }`}
      onClick={(e) => {
        // 在 click 阶段关闭遮罩：不会在 pointerdown 时就卸载弹窗，避免同一手势穿透点到下方图标/时钟
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className={
          panelClassName ??
          (isDrawer
            ? 'h-full w-full max-w-xl animate-drawer-in overflow-hidden bg-white shadow-2xl'
            : 'max-h-[calc(100dvh-1.5rem)] w-full max-w-md animate-pop-in overflow-y-auto overscroll-contain rounded-[22px] bg-white p-5 shadow-2xl sm:max-h-[calc(100dvh-2rem)] sm:p-6')
        }
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}
