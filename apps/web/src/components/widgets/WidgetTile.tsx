import { lazy, memo, Suspense } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { X } from 'lucide-react';
import type { Node, WidgetSize } from '@roamtab/shared';
import { useAppStore } from '../../store/useAppStore';

// 黄历算法库约 200KB（压缩后），只在页面实际放置了对应组件时才加载
const WeatherWidget = lazy(() => import('./WeatherWidget').then((m) => ({ default: m.WeatherWidget })));
const CalendarWidget = lazy(() => import('./CalendarWidget').then((m) => ({ default: m.CalendarWidget })));

interface Props {
  node: Node;
  isList: boolean;
  /** 由根级网格规划出的实际占格（组件按最小可读尺寸可能占多格） */
  span: { cols: number; rows: number };
  editMode: boolean;
  onContextMenu: (node: Node, x: number, y: number) => void;
  onQuickDelete: (node: Node) => void;
  onOpenDetail: (node: Node) => void;
}

export const WidgetTile = memo(function WidgetTile({
  node,
  isList,
  span,
  editMode,
  onContextMenu,
  onQuickDelete,
  onOpenDetail,
}: Props) {
  const { attributes, listeners, setNodeRef, isDragging } = useSortable({
    id: node.id,
    data: { type: 'node', node },
  });
  const size: WidgetSize = isList ? '1x1' : node.widgetConfig?.size ?? '1x1';
  const label = node.widgetType === 'calendar' ? '日历' : '天气';

  return (
    <div
      ref={setNodeRef}
      data-widget-tile={node.id}
      data-widget-type={node.widgetType}
      data-widget-span={`${span.cols}x${span.rows}`}
      style={{ touchAction: 'manipulation' }}
      className="relative h-full w-full min-h-0 min-w-0 select-none"
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        data-tile={node.id}
        aria-label={`${label}组件`}
        title={`${label}组件（拖动可移动，右键可调整尺寸或查看详情）`}
        onClick={() => {
          if (!editMode) onOpenDetail(node);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          onContextMenu(node, e.clientX, e.clientY);
        }}
        className="group relative flex h-full w-full cursor-grab items-stretch justify-stretch rounded-[18px] text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 active:cursor-grabbing"
      >
        {isDragging ? (
          // 原位：整格虚线边框 + 组件虚影，组件本体由 DragOverlay 浮起
          <div
            aria-hidden
            data-drag-source=""
            className="pointer-events-none relative block h-full w-full rounded-[18px] border-2 border-dashed border-white/90 bg-slate-900/20 p-1 shadow-[0_0_0_1px_rgba(15,23,42,0.35)]"
          >
            <span className="block h-full w-full rounded-[14px] bg-slate-500/30 backdrop-blur-sm" />
          </div>
        ) : (
          <Suspense
            fallback={
              <div className="flex h-full w-full items-center justify-center rounded-[18px] bg-[#567a92]/90 text-[11px] text-white/80">
                加载中…
              </div>
            }
          >
            {node.widgetType === 'calendar' ? (
              <CalendarWidget size={size} onOpenDetail={() => !editMode && onOpenDetail(node)} />
            ) : (
              <WeatherWidget node={node} size={size} />
            )}
          </Suspense>
        )}
      </button>

      {editMode && !isDragging && (
        <button
          type="button"
          data-quick-delete={node.id}
          aria-label={`快速删除 ${label}组件`}
          title="快速删除"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            onQuickDelete?.(node);
          }}
          onClick={(e) => {
            if (e.detail !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            onQuickDelete?.(node);
          }}
          className="absolute -right-1.5 -top-1.5 z-30 flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-white shadow-[0_2px_8px_rgba(0,0,0,0.35)] ring-2 ring-white/85 transition hover:bg-red-600 active:scale-90"
        >
          <X size={12} strokeWidth={3} />
        </button>
      )}
    </div>
  );
}
);

/**
 * 组件拖拽浮层：按组件真实尺寸渲染同样的组件卡片（与图标只浮起图标本身不同，
 * 组件本身就是卡片，直接显示默认图标会让人误以为在拖一个普通链接）。
 */
export function WidgetDragPreview({ node, mark = true }: { node: Node; mark?: boolean }) {
  const layout = useAppStore((s) => s.settings.layout);
  const isList = layout === 'list';
  const size: WidgetSize = isList ? '1x1' : node.widgetConfig?.size ?? '1x1';
  return (
    <div
      {...(mark ? { 'data-widget-drag-ghost': '' } : {})}
      className="pointer-events-none flex h-full w-full select-none items-center justify-center"
    >
      <div
        className={`overflow-hidden rounded-[18px] shadow-[0_26px_46px_-14px_rgba(4,18,38,0.55)] ring-1 ring-white/40 ${
          isList ? 'aspect-square h-full' : 'h-full w-full'
        }`}
      >
        <Suspense fallback={<div className="h-full w-full rounded-[18px] bg-[#567a92]/90" />}>
          {node.widgetType === 'calendar' ? (
            <CalendarWidget size={size} onOpenDetail={() => undefined} />
          ) : (
            <WeatherWidget node={node} size={size} />
          )}
        </Suspense>
      </div>
    </div>
  );
}
