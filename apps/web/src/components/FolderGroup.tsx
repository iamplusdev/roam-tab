import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext, rectSortingStrategy } from '@dnd-kit/sortable';
import { FolderOpen, X } from 'lucide-react';
import type { Node } from '@roamtab/shared';
import { useAppStore } from '../store/useAppStore';
import { SortableTile } from './SortableTile';
import { buildGridSlots } from '../lib/grid-slots';
import { getIconGridMetrics } from '../lib/icon-grid';

interface Props {
  folder: Node;
  children: Node[];
  onOpen: (node: Node) => void;
  onToggleFolder: (id: string) => void;
  onContextMenu: (node: Node, x: number, y: number) => void;
  /** 右键文件夹面板空白区域 */
  onBlankContextMenu?: (folder: Node, x: number, y: number) => void;
}

interface Anchor {
  left: number;
  top: number;
  width: number;
}

const PANEL_Z_INDEX = 40;

export function FolderGroup({
  folder,
  children,
  onOpen,
  onToggleFolder,
  onContextMenu,
  onBlankContextMenu,
}: Props) {
  const layout = useAppStore((s) => s.settings.layout);
  const icons = useAppStore((s) => s.settings.icons);
  const { setNodeRef, isOver } = useDroppable({
    id: `folder:${folder.id}`,
    data: { type: 'folder-container', folderId: folder.id },
  });

  const [viewportW, setViewportW] = useState(() =>
    typeof window === 'undefined' ? 1024 : window.innerWidth,
  );
  useEffect(() => {
    const onResize = () => setViewportW(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // 与首页网格共用同一套紧凑度量（图标 + 两侧呼吸留白、紧贴的名称行）
  const isList = layout === 'list';
  const compact = viewportW < 640;
  // 网格占位：空位保留为空格子，不自动往前补位
  const slots = useMemo(() => buildGridSlots(children), [children]);
  const { cellMin, rowH, colGap, rowGap } = getIconGridMetrics(icons, layout);
  // 面板不铺满视口，单元格取固定宽度（约为图标 1.5 倍，与 iTab 的图标/间距比例一致），保证名称不过度截断
  const panelCellMin = Math.max(cellMin, Math.round(icons.size * 1.5));
  // 面板内边距：移动端 px-3（12px），桌面 px-6（24px）
  const panelPad = compact ? 12 : 24;
  const maxPanelW = Math.max(200, viewportW - (compact ? 16 : 32));
  // 浮层列数按内容数量与屏幕宽度自适应，最多 4 列（手机端自动降为 2~3 列）
  const maxColsByWidth = Math.max(
    1,
    Math.floor((maxPanelW - panelPad * 2 - 2 + colGap) / (panelCellMin + colGap)),
  );
  const cols = isList ? 1 : Math.max(1, Math.min(slots.length || 2, 4, maxColsByWidth));
  const rows = isList ? Math.max(1, slots.length) : Math.max(1, Math.ceil(slots.length / cols));
  // 面板理想宽度（含左右内边距与边框）
  const idealWidth = isList
    ? Math.min(420, maxPanelW)
    : cols * panelCellMin + (cols - 1) * colGap + panelPad * 2 + 2;
  // 估算浮层高度（标题行 + 面板上下 padding + 网格行），用于判断向上还是向下展开
  const estimatedHeight = 30 + 12 + panelPad * 2 + rows * rowH + (rows - 1) * rowGap + 2;

  const [anchor, setAnchor] = useState<Anchor | null>(null);

  useLayoutEffect(() => {
    if (!folder.isExpanded) return;
    const measure = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const width = Math.min(idealWidth, vw - (compact ? 16 : 32));
      let left = vw / 2 - width / 2;
      let top = 16;

      const tile = document.querySelector<HTMLElement>(
        `[data-folder-tile="${folder.id}"]`,
      );
      if (tile) {
        const r = tile.getBoundingClientRect();
        left = r.left + r.width / 2 - width / 2;
        const gap = 14;
        const belowTop = r.bottom + gap;
        const aboveTop = r.top - gap - estimatedHeight;
        if (belowTop + estimatedHeight <= vh - 16) {
          top = belowTop;
        } else if (aboveTop >= 16) {
          top = aboveTop;
        } else {
          // 上下都放不下时尽量贴边并限制最大高度（内部滚动）
          top = Math.max(16, Math.min(belowTop, vh - 16 - estimatedHeight));
        }
      }
      left = Math.max(16, Math.min(left, vw - width - 16));
      setAnchor((prev) => {
        if (
          prev &&
          Math.abs(prev.left - left) < 0.5 &&
          Math.abs(prev.top - top) < 0.5 &&
          Math.abs(prev.width - width) < 0.5
        ) {
          return prev;
        }
        return { left, top, width };
      });
    };
    // 首屏字体/布局稳定前图标位置会变化，打开期间逐帧校准锚点，变化时才更新
    let raf = 0;
    const tick = () => {
      measure();
      raf = requestAnimationFrame(tick);
    };
    measure();
    raf = requestAnimationFrame(tick);
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', measure);
    };
  }, [folder.isExpanded, folder.id, idealWidth, estimatedHeight, compact]);

  if (!folder.isExpanded) return null;

  return (
    <>
      {/* 手机上展开文件夹时铺一层轻微遮罩，让悬浮面板从壁纸中剥离出来；点按任意空白处关闭 */}
      {compact && (
        <div
          aria-hidden
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            // 阻止点击穿透：避免遮罩移除后同一手势点到下方的时钟/图标
            e.stopPropagation();
            onToggleFolder(folder.id);
          }}
          className="animate-fade-in fixed inset-0 z-[39] cursor-default bg-slate-950/30 backdrop-blur-[2px] sm:hidden"
        />
      )}
      <div
        ref={setNodeRef}
        data-folder-panel={folder.id}
        style={{
          position: 'fixed',
          left: anchor?.left ?? -9999,
          top: anchor?.top ?? -9999,
          width: anchor?.width ?? Math.min(idealWidth, Math.max(200, window.innerWidth - (compact ? 16 : 32))),
          zIndex: PANEL_Z_INDEX,
          visibility: anchor ? 'visible' : 'hidden',
        }}
        className="animate-pop-in flex flex-col items-center"
      >
        {/* 标题悬浮在面板上方：深色半透明胶囊 + 数量 + 收起按钮，保证在浅色壁纸和玻璃面板上都清晰可读 */}
        <div className="mb-2 flex max-w-full justify-center px-3 sm:mb-3 sm:px-4">
          <div className="flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-white/20 bg-slate-900/65 py-1 pl-3.5 pr-1.5 text-white shadow-[0_10px_26px_-12px_rgba(0,0,0,0.7),inset_0_1px_0_rgba(255,255,255,0.18)] backdrop-blur-xl sm:pl-4 sm:pr-2">
            <span className="min-w-0 truncate text-xs font-semibold tracking-wide sm:text-sm">{folder.name}</span>
            <span className="shrink-0 rounded-full bg-white/15 px-1.5 py-px text-[10px] font-medium leading-tight text-white/85">
              {children.length}
            </span>
            <button
              type="button"
              aria-label="收起文件夹"
              title="收起"
              onClick={() => onToggleFolder(folder.id)}
              className="ml-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-white/85 transition hover:bg-white/20 hover:text-white active:scale-90"
            >
              <X size={13} strokeWidth={2.5} />
            </button>
          </div>
        </div>

        <div
          className={`relative w-full overflow-y-auto overscroll-contain rounded-[22px] border px-3 py-4 backdrop-blur-2xl transition-all duration-200 sm:rounded-[28px] sm:px-6 sm:py-6 ${
            isOver
              ? 'border-white/80 bg-white/80 shadow-[0_24px_60px_-22px_rgba(0,0,0,0.45)] ring-2 ring-white/50'
              : 'border-white/70 bg-white/70 shadow-[0_24px_64px_-24px_rgba(6,24,48,0.55),inset_0_1px_0_rgba(255,255,255,0.7)]'
          }`}
          style={{ maxHeight: 'calc(100dvh - 24px)' }}
        >
          {isOver && (
            <span className="animate-pop-in pointer-events-none absolute right-5 top-4 z-10 rounded-full bg-white px-2.5 py-0.5 text-[10px] font-medium text-slate-800 shadow">
              松开移入文件夹
            </span>
          )}

          <SortableContext items={children.map((n) => n.id)} strategy={rectSortingStrategy}>
            <div
              data-grid={`folder:${folder.id}`}
              onContextMenu={(e) => {
                const target = e.target as Element | null;
                if (target?.closest('[data-tile], button')) return;
                e.preventDefault();
                e.stopPropagation();
                onBlankContextMenu?.(folder, e.clientX, e.clientY);
              }}
              className="grid w-full"
              style={{
                gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                columnGap: colGap,
                rowGap,
                gridAutoRows: `${rowH}px`,
              }}
            >
              {slots.map((node, slot) =>
                node ? (
                  <SortableTile
                    key={node.id}
                    node={node}
                    onGlass
                    fill
                    onOpen={onOpen}
                    onToggleFolder={onToggleFolder}
                    onContextMenu={onContextMenu}
                  />
                ) : (
                  <div key={`gap-${slot}`} aria-hidden data-grid-gap={slot} className="pointer-events-none" />
                ),
              )}
              {children.length === 0 && (
                <div
                  style={{ gridColumn: '1 / -1' }}
                  className="flex h-full min-h-[84px] w-full flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-slate-400/45 bg-white/30 text-xs text-slate-500"
                >
                  <FolderOpen size={22} strokeWidth={1.6} className="text-slate-400" />
                  拖动图标到这里
                </div>
              )}
            </div>
          </SortableContext>
        </div>
      </div>
    </>
  );
}
