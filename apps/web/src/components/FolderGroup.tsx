import { useEffect, useMemo, useState } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext, rectSortingStrategy } from '@dnd-kit/sortable';
import { FolderOpen, X } from 'lucide-react';
import type { Node } from '@roamtab/shared';
import { useAppStore } from '../store/useAppStore';
import { SortableTile } from './SortableTile';
import { Portal } from './Portal';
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
  /** 编辑模式：显示快速删除按钮 */
  editMode?: boolean;
  onQuickDelete?: (node: Node) => void;
}

/** 参考 iTab：整个页面模糊压暗，中间浮一块大圆角磨砂面板，标题居中浮在面板上方 */
const MASK_Z_INDEX = 39;
const PANEL_Z_INDEX = 40;

function FolderGroupInner({
  folder,
  children,
  onOpen,
  onToggleFolder,
  onContextMenu,
  onBlankContextMenu,
  editMode = false,
  onQuickDelete,
}: Props) {
  const layout = useAppStore((s) => s.settings.layout);
  const icons = useAppStore((s) => s.settings.icons);
  const { setNodeRef, isOver } = useDroppable({
    id: `folder:${folder.id}`,
    data: { type: 'folder-container', folderId: folder.id },
  });

  const [viewport, setViewport] = useState(() => ({
    w: typeof window === 'undefined' ? 1024 : window.innerWidth,
    h: typeof window === 'undefined' ? 768 : window.innerHeight,
  }));
  useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onToggleFolder(folder.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [folder.id, onToggleFolder]);

  const compact = viewport.w < 640;
  const isList = layout === 'list';
  // 网格占位：空位保留为空格子，不自动往前补位
  const slots = useMemo(() => buildGridSlots(children), [children]);
  const { cellMin, rowH, colGap, rowGap } = getIconGridMetrics(icons, layout);
  // 面板内单元格取固定宽度（约为图标 1.5 倍），保证名称不过度截断
  const panelCellMin = Math.max(cellMin, Math.round(icons.size * 1.5));
  const panelPad = compact ? 18 : 28;
  const panelW = Math.min(760, viewport.w - (compact ? 24 : 48));
  const innerW = panelW - panelPad * 2;
  // 固定列宽 + 左对齐（iTab 的文件夹是从左上角开始排布，剩余区域留白）
  const maxCols = Math.max(1, Math.floor((innerW + colGap) / (panelCellMin + colGap)));
  const cols = isList ? 1 : Math.min(Math.max(2, slots.length || 2), maxCols);
  const rows = isList ? Math.max(1, slots.length) : Math.max(1, Math.ceil(slots.length / cols));
  const contentH = rows * rowH + (rows - 1) * rowGap;
  const panelH = Math.min(
    Math.max(compact ? 200 : 240, contentH + panelPad * 2),
    Math.round(viewport.h * 0.72),
  );

  if (!folder.isExpanded) return null;

  return (
    <>
      {/* 全屏模糊压暗，让文件夹面板从壁纸中剥离；点按空白处收起 */}
      <div
        aria-hidden
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          // 阻止点击穿透：避免遮罩移除后同一手势点到下方的时钟/图标
          e.stopPropagation();
          onToggleFolder(folder.id);
        }}
        className="animate-fade-in fixed inset-0 cursor-default bg-slate-950/30 backdrop-blur-[10px] sm:backdrop-blur-xl"
        style={{ zIndex: MASK_Z_INDEX }}
      />
      <div
        className="pointer-events-none fixed inset-0 flex flex-col items-center justify-center px-3"
        style={{ zIndex: PANEL_Z_INDEX }}
      >
        {/* 标题：白色无底色，居中浮在面板上方 */}
        <div className="mb-4 flex max-w-full items-center gap-2 px-4 text-white [text-shadow:0_2px_10px_rgba(8,30,55,0.55)] sm:mb-5">
          <span className="truncate text-[16px] font-medium tracking-wide sm:text-[17px]">{folder.name}</span>
          <span className="shrink-0 rounded-full bg-white/20 px-2 py-px text-[11px] font-medium leading-tight text-white/90">
            {children.length}
          </span>
        </div>

        <div
          ref={setNodeRef}
          data-folder-panel={folder.id}
          style={{ width: panelW, minHeight: panelH, maxHeight: 'calc(100dvh - 96px)' }}
          className={`animate-pop-in pointer-events-auto relative overflow-y-auto overscroll-contain rounded-[26px] border p-[18px] shadow-[0_30px_80px_-28px_rgba(4,18,38,0.55),inset_0_1px_0_rgba(255,255,255,0.6)] backdrop-blur-2xl transition-all duration-200 sm:rounded-[32px] sm:p-7 ${
            isOver
              ? 'border-white/80 bg-white/60 ring-2 ring-white/60'
              : 'border-white/50 bg-white/45'
          }`}
        >
          <button
            type="button"
            aria-label="收起文件夹"
            title="收起（Esc）"
            onClick={() => onToggleFolder(folder.id)}
            className="absolute right-3 top-3 flex h-7 w-7 items-center justify-center rounded-full bg-white/35 text-slate-600/80 transition hover:bg-white/70 hover:text-slate-900 active:scale-90 sm:right-4 sm:top-4"
          >
            <X size={14} strokeWidth={2.2} />
          </button>

          {isOver && (
            <span className="animate-pop-in pointer-events-none absolute right-16 top-4 z-10 rounded-full bg-white/85 px-2.5 py-0.5 text-[10px] font-medium text-slate-700 shadow">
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
              className="nice-scroll grid w-full"
              style={{
                gridTemplateColumns: `repeat(${cols}, ${panelCellMin}px)`,
                justifyContent: 'start',
                columnGap: colGap,
                rowGap,
                gridAutoRows: `${rowH}px`,
                minHeight: Math.max(0, panelH - panelPad * 2),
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
                    editMode={editMode}
                    onQuickDelete={onQuickDelete}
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

export function FolderGroup(props: Props) {
  return (
    <Portal>
      <FolderGroupInner {...props} />
    </Portal>
  );
}
