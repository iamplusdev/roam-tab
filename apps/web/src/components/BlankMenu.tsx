import { useEffect, useRef, useState } from 'react';
import { Check, LayoutGrid, Move } from 'lucide-react';
import { Portal } from './Portal';

interface Props {
  x: number;
  y: number;
  onClose: () => void;
  /** 自动整理：消除空位，把图标按从左到右、从上到下紧凑排列 */
  onArrange: () => void;
  /** 自由布局：开启后图标可放在任意网格位置并保留空位 */
  freeLayout: boolean;
  onToggleFreeLayout: () => void;
}

/** 空白区域右键菜单（窄屏为底部操作面板） */
function BlankMenuInner({ x, y, onClose, onArrange, freeLayout, onToggleFreeLayout }: Props) {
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
    // 用 pointerdown 而非 mousedown：触摸端长按后抬手不会触发合成 mousedown 把菜单误关
    const close = (e: PointerEvent) => {
      if (ref.current?.contains(e.target as globalThis.Node)) return;
      // 在菜单外按下关闭时吞掉随后的 click，避免误触下方元素
      const swallow = (ev: MouseEvent) => {
        ev.stopPropagation();
        ev.preventDefault();
        window.removeEventListener('click', swallow, true);
      };
      window.addEventListener('click', swallow, true);
      window.setTimeout(() => window.removeEventListener('click', swallow, true), 400);
      onCloseRef.current();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc);
    if (!window.matchMedia('(max-width: 639px)').matches) {
      ref.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    }
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', esc);
    };
  }, []);

  const arrange = () => {
    onArrange();
    onClose();
  };
  const toggleFreeLayout = () => {
    onToggleFreeLayout();
    onClose();
  };

  if (compact) {
    return (
      <div className="animate-fade-in fixed inset-0 z-50 flex items-end" role="presentation">
        <div aria-hidden className="absolute inset-0 bg-slate-950/40 backdrop-blur-[2px]" />
        <div
          ref={ref}
          role="menu"
          aria-label="空白区域操作菜单"
          className="animate-sheet-up relative w-full overflow-hidden rounded-t-[26px] border-t border-white/60 bg-white/95 px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-2 text-slate-700 shadow-[0_-22px_60px_-24px_rgba(6,24,48,0.55)] backdrop-blur-2xl"
        >
          <div aria-hidden className="mx-auto mb-1.5 h-1 w-9 rounded-full bg-slate-300/90" />
          <div className="px-2 pb-2 pt-1 text-[16px] font-semibold tracking-tight text-slate-900">
            空白区域
          </div>
          <div className="overflow-hidden rounded-2xl bg-slate-100/80">
            <button
              type="button"
              role="menuitem"
              aria-pressed={freeLayout}
              onClick={toggleFreeLayout}
              className="flex min-h-[52px] w-full items-center gap-3 px-4 py-3 text-left text-[15px] text-slate-700 outline-none transition-colors focus-visible:bg-slate-200/70 active:bg-slate-200/70"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-white text-slate-600 shadow-[0_1px_2px_rgba(15,23,42,0.08)] ring-1 ring-slate-200/70">
                <Move size={16} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium leading-tight">自由布局</span>
                <span className="mt-0.5 block text-[11px] text-slate-400">
                  {freeLayout ? '可把图标拖到任意位置并保留空位' : '图标始终从左到右紧凑排列'}
                </span>
              </span>
              <span
                aria-hidden
                className={`flex h-[22px] w-[38px] shrink-0 items-center rounded-full p-0.5 transition-colors ${
                  freeLayout ? 'justify-end bg-accent' : 'justify-start bg-slate-300'
                }`}
              >
                <span className="h-[18px] w-[18px] rounded-full bg-white shadow-sm" />
              </span>
            </button>
            <div className="mx-4 h-px bg-slate-200/80" />
            <button
              type="button"
              role="menuitem"
              onClick={arrange}
              className="flex min-h-[52px] w-full items-center gap-3 px-4 py-3 text-left text-[15px] text-slate-700 outline-none transition-colors focus-visible:bg-slate-200/70 active:bg-slate-200/70"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-white text-slate-600 shadow-[0_1px_2px_rgba(15,23,42,0.08)] ring-1 ring-slate-200/70">
                <LayoutGrid size={16} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium leading-tight">自动整理</span>
                <span className="mt-0.5 block text-[11px] text-slate-400">消除空位，把图标按顺序紧凑排列</span>
              </span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const width = 208;
  const left = Math.max(8, Math.min(x, window.innerWidth - width - 8));
  const top = Math.max(8, Math.min(y, window.innerHeight - 112));

  return (
    <div
      ref={ref}
      style={{ left, top, width }}
      className="fixed z-50 rounded-xl border border-slate-200/80 bg-white/95 p-1.5 shadow-[0_18px_50px_-16px_rgba(15,23,42,0.4)] backdrop-blur-xl"
      role="menu"
      aria-label="空白区域操作菜单"
    >
      <button
        type="button"
        role="menuitem"
        aria-pressed={freeLayout}
        title={freeLayout ? '当前：图标可拖到任意位置并保留空位' : '当前：图标自动紧凑排列'}
        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-slate-700 transition-colors hover:bg-slate-100 focus:bg-slate-100 focus:outline-none"
        onClick={toggleFreeLayout}
      >
        <Move size={15} className="text-slate-400" />
        <span className="flex-1">自由布局</span>
        {freeLayout && <Check size={14} className="shrink-0 text-accent" />}
      </button>
      <div className="mx-2 my-1 h-px bg-slate-200/80" />
      <button
        type="button"
        role="menuitem"
        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-slate-700 transition-colors hover:bg-slate-100 focus:bg-slate-100 focus:outline-none"
        onClick={arrange}
      >
        <LayoutGrid size={15} className="text-slate-400" /> 自动整理
      </button>
    </div>
  );
}

export function BlankMenu(props: Props) {
  return (
    <Portal>
      <BlankMenuInner {...props} />
    </Portal>
  );
}
