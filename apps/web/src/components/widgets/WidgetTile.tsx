import { lazy, Suspense } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { X } from 'lucide-react';
import { WIDGET_SIZE_SPAN, type Node, type WidgetSize } from '@roamtab/shared';

// 黄历算法库约 200KB（压缩后），只在页面实际放置了对应组件时才加载
const WeatherWidget = lazy(() => import('./WeatherWidget').then((m) => ({ default: m.WeatherWidget })));
const CalendarWidget = lazy(() => import('./CalendarWidget').then((m) => ({ default: m.CalendarWidget })));

interface Props {
  node: Node;
  isList: boolean;
  editMode: boolean;
  onContextMenu: (node: Node, x: number, y: number) => void;
  onQuickDelete: (node: Node) => void;
  onOpenDetail: (node: Node) => void;
}

export function WidgetTile({
  node,
  isList,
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
  const span = WIDGET_SIZE_SPAN[size];
  const cols = Math.min(16, span.cols);
  const label = node.widgetType === 'calendar' ? '日历' : '天气';

  return (
    <div
      ref={setNodeRef}
      data-widget-tile={node.id}
      data-widget-type={node.widgetType}
      style={{
        gridColumn: `span ${cols}`,
        gridRow: `span ${span.rows}`,
        touchAction: 'manipulation',
      }}
      className={`relative min-h-0 min-w-0 select-none ${isDragging ? 'opacity-60' : ''}`}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        data-tile={node.id}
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
        <Suspense
          fallback={
            <div className="flex h-full w-full items-center justify-center rounded-[18px] bg-[#5d7c92]/60 text-[11px] text-white/80 backdrop-blur-xl">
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
        <span
          style={{ textShadow: '0 1px 3px rgba(8,30,55,0.55), 0 2px 8px rgba(8,30,55,0.3)' }}
          className="pointer-events-none absolute -bottom-[17px] left-1/2 -translate-x-1/2 whitespace-nowrap text-[11px] font-medium text-white/90"
        >
          {label}
        </span>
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
