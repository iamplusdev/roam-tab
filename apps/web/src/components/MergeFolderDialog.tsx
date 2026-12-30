import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { Node } from '@roamtab/shared';
import { useAppStore } from '../store/useAppStore';
import { BuiltinIcon, type IconBackgroundOverride } from './BuiltinIcon';
import { Portal } from './Portal';

interface Props {
  /** 被合并的源图标：目标图标在前、源图标在后，合并后弹出命名弹窗 */
  source: Node;
  /** 可合并的其它根级链接图标 */
  candidates: Node[];
  onPick: (target: Node) => void;
  onClose: () => void;
}

/** 右键「合并为文件夹…」打开的图标选择弹窗（替代拖拽停留自动合并，避免拖拽挪位置时误合并） */
function MergeFolderDialogInner({ source, candidates, onPick, onClose }: Props) {
  const icons = useAppStore((s) => s.settings.icons);
  const bgOverride: IconBackgroundOverride | undefined =
    icons.background === 'custom' ? { color: icons.backgroundColor, opacity: icons.backgroundOpacity } : undefined;
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter((n) => `${n.name} ${n.url ?? ''}`.toLowerCase().includes(q));
  }, [candidates, query]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div aria-hidden className="absolute inset-0 bg-slate-950/40 backdrop-blur-[2px]" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="合并为文件夹"
        className="animate-pop-in relative flex max-h-[min(560px,82dvh)] w-full max-w-sm flex-col overflow-hidden rounded-2xl border border-white/60 bg-white/95 text-slate-700 shadow-[0_30px_80px_-28px_rgba(4,18,38,0.55)] backdrop-blur-2xl"
      >
        <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-4">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold tracking-tight text-slate-900">合并为文件夹</h2>
            <p className="mt-0.5 truncate text-xs text-slate-400">
              「{source.name}」将与所选图标合并为新文件夹，可在下一步命名
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 active:scale-90"
          >
            <X size={15} strokeWidth={2.2} />
          </button>
        </div>

        <div className="px-5 pb-3">
          <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent-ring">
            <Search size={14} className="shrink-0 text-slate-400" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索图标名称或地址"
              aria-label="搜索可合并的图标"
              className="min-w-0 flex-1 bg-transparent text-sm text-slate-700 outline-none placeholder:text-slate-400"
            />
          </div>
        </div>

        <div className="nice-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3">
          {filtered.length === 0 ? (
            <div className="flex h-32 items-center justify-center text-xs text-slate-400">
              {candidates.length === 0 ? '当前分组没有其它可合并的链接图标' : '没有匹配的图标'}
            </div>
          ) : (
            <div className="space-y-0.5">
              {filtered.map((candidate) => (
                <button
                  key={candidate.id}
                  type="button"
                  onClick={() => onPick(candidate)}
                  className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-slate-100 focus:bg-slate-100 focus:outline-none"
                >
                  <BuiltinIcon
                    name={candidate.name}
                    iconName={candidate.iconName}
                    iconType={candidate.iconType}
                    iconUrl={candidate.iconUrl}
                    iconRef={candidate.iconRef}
                    siteUrl={candidate.url}
                    size={34}
                    radius={10}
                    background={bgOverride}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-slate-800">
                      {candidate.name}
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] text-slate-400">
                      {candidate.url || '未设置地址'}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function MergeFolderDialog(props: Props) {
  return (
    <Portal>
      <MergeFolderDialogInner {...props} />
    </Portal>
  );
}
