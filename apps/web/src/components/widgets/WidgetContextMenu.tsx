import { useEffect, useRef, useState } from 'react';
import { Check, Expand, Move, Trash2 } from 'lucide-react';
import { WIDGET_SIZES, type Node, type WidgetSize } from '@roamtab/shared';
import { Portal } from '../Portal';

interface Props {
  node: Node;
  x: number;
  y: number;
  editMode: boolean;
  onClose: () => void;
  onSetSize: (size: WidgetSize) => void;
  onOpenDetail: () => void;
  onDelete: () => void;
  onToggleEditMode: () => void;
}

/** 小组件右键菜单：尺寸切换、查看详情、删除、编辑模式 */
function WidgetContextMenuInner({
  node,
  x,
  y,
  editMode,
  onClose,
  onSetSize,
  onOpenDetail,
  onDelete,
  onToggleEditMode,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [compact, setCompact] = useState(() =>
    typeof window === 'undefined' ? false : window.matchMedia('(max-width: 639px)').matches,
  );

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const apply = () => setCompact(mq.matches);
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);

  useEffect(() => {
    const close = (e: PointerEvent) => {
      if (ref.current?.contains(e.target as globalThis.Node)) return;
      const swallow = (ev: MouseEvent) => {
        ev.stopPropagation();
        ev.preventDefault();
        window.removeEventListener('click', swallow, true);
      };
      window.addEventListener('click', swallow, true);
      window.setTimeout(() => window.removeEventListener('click', swallow, true), 400);
      onCloseRef.current();
    };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onCloseRef.current(); };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', esc);
    };
  }, []);

  const title = node.widgetType === 'calendar' ? '日历组件' : '天气组件';
  const currentSize = node.widgetConfig?.size ?? '1x1';
  const run = (fn: () => void) => { fn(); onClose(); };

  const body = (
    <>
      <div className="px-3 py-2 text-xs font-semibold text-slate-500">{title}</div>
      <button
        type="button"
        role="menuitem"
        onClick={() => run(onOpenDetail)}
        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-slate-700 transition-colors hover:bg-slate-100 focus:bg-slate-100 focus:outline-none"
      >
        <Expand size={15} className="text-slate-400" /> 查看详情
      </button>
      <div className="mx-2 my-1 h-px bg-slate-200/80" />
      <div className="px-2.5 py-1 text-[11px] text-slate-400">组件尺寸</div>
      <div className="flex gap-1 px-2 pb-1">
        {WIDGET_SIZES.map((size) => (
          <button
            key={size}
            type="button"
            role="menuitem"
            aria-pressed={currentSize === size}
            onClick={() => run(() => onSetSize(size))}
            className={`flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium transition ${
              currentSize === size
                ? 'bg-accent text-white shadow-sm'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {currentSize === size && <Check size={11} />}
            {size.replace('x', '×')}
          </button>
        ))}
      </div>
      <div className="mx-2 my-1 h-px bg-slate-200/80" />
      <button
        type="button"
        role="menuitem"
        onClick={() => run(onToggleEditMode)}
        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-slate-700 transition-colors hover:bg-slate-100 focus:bg-slate-100 focus:outline-none"
      >
        <Move size={15} className="text-slate-400" /> {editMode ? '完成编辑' : '编辑模式'}
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={() => run(onDelete)}
        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-red-600 transition-colors hover:bg-red-50 focus:bg-red-50 focus:outline-none"
      >
        <Trash2 size={15} /> 删除组件
      </button>
    </>
  );

  if (compact) {
    return (
      <div className="animate-fade-in fixed inset-0 z-50 flex items-end" role="presentation">
        <div aria-hidden className="absolute inset-0 bg-slate-950/40 backdrop-blur-[2px]" />
        <div
          ref={ref}
          role="menu"
          aria-label={`${title}操作菜单`}
          className="animate-sheet-up relative w-full rounded-t-[26px] border-t border-white/60 bg-white/95 px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-2 text-slate-700 shadow-2xl backdrop-blur-2xl"
        >
          <div aria-hidden className="mx-auto mb-1.5 h-1 w-9 rounded-full bg-slate-300/90" />
          {body}
        </div>
      </div>
    );
  }

  const width = 208;
  const left = Math.max(8, Math.min(x, window.innerWidth - width - 8));
  const top = Math.max(8, Math.min(y, window.innerHeight - 300));
  return (
    <div
      ref={ref}
      style={{ left, top, width }}
      className="fixed z-50 rounded-xl border border-slate-200/80 bg-white/95 p-1.5 shadow-[0_18px_50px_-16px_rgba(15,23,42,0.4)] backdrop-blur-xl"
      role="menu"
      aria-label={`${title}操作菜单`}
    >
      {body}
    </div>
  );
}

export function WidgetContextMenu(props: Props) {
  return (
    <Portal>
      <WidgetContextMenuInner {...props} />
    </Portal>
  );
}
