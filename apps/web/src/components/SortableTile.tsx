import { useSortable } from '@dnd-kit/sortable';
import { Folder, FolderPlus, MoreHorizontal } from 'lucide-react';
import type { Node } from '@roamtab/shared';
import { useAppStore } from '../store/useAppStore';
import { BuiltinIcon, hexToRgba, type IconBackgroundOverride } from './BuiltinIcon';

export type TileDropState = 'group' | 'candidate' | 'into' | 'folder-candidate' | null;

interface Props {
  node: Node;
  /** 文件夹的子节点（用于在文件夹图标上以 2×2 迷你网格预览） */
  childNodes?: Node[];
  /** 位于展开的文件夹玻璃面板内：使用深色文字保证可读性 */
  onGlass?: boolean;
  onOpen: (node: Node) => void;
  onToggleFolder: (id: string) => void;
  onContextMenu: (node: Node, x: number, y: number) => void;
  dropState?: TileDropState;
  /** 铺满所在的网格单元格（网格布局下使用） */
  fill?: boolean;
}

export function TileContent({
  node,
  childNodes,
  onGlass = false,
  onToggleFolder,
  dragging = false,
  fluid = false,
  iconOnly = false,
}: Omit<Props, 'onOpen' | 'onContextMenu' | 'dropState'> & {
  dragging?: boolean;
  /** 铺满网格单元格：宽度随单元格自适应，名称最多可借用两侧间距避免过早截断 */
  fluid?: boolean;
  /** 只显示图标方块（拖拽浮层用，与 iTab 拖动时只浮起图标一致） */
  iconOnly?: boolean;
}) {
  const layout = useAppStore((s) => s.settings.layout);
  const { icons } = useAppStore((s) => s.settings);
  const isFolder = node.type === 'folder';
  const isList = layout === 'list';
  const size = icons.size;
  const boxRadius = icons.shape === 'circle' ? size / 2 : icons.radius;
  // 文件夹图标上的迷你子图标（最多 4 个，2×2 排列）
  const preview = childNodes?.slice(0, 4) ?? [];
  const miniSize = Math.max(14, Math.round(size * 0.33));
  const miniGap = Math.max(2, Math.round(size * 0.06));
  const miniPad = Math.round(size * 0.13);
  const miniRadius = icons.shape === 'circle' ? miniSize / 2 : Math.max(4, Math.round(miniSize * 0.26));
  // 图标背景自定义：统一底色与不透明度（0 即透明）；auto 时各图标保持自带背景
  const bgOverride: IconBackgroundOverride | undefined =
    icons.background === 'custom' ? { color: icons.backgroundColor, opacity: icons.backgroundOpacity } : undefined;
  const folderBgStyle = bgOverride
    ? {
        background: hexToRgba(bgOverride.color, bgOverride.opacity),
        borderColor: bgOverride.opacity > 0 ? 'rgba(255,255,255,0.6)' : 'transparent',
        boxShadow: bgOverride.opacity > 0 ? '0 10px 26px -10px rgba(0,0,0,0.45)' : 'none',
        backdropFilter: bgOverride.opacity > 0 ? 'blur(16px)' : undefined,
      }
    : undefined;

  const iconBox = (
    <div
      data-icon-box=""
      className="relative shrink-0 transition-transform duration-200 group-hover:scale-[1.04]"
      style={{ opacity: icons.opacity }}
    >
      {isFolder ? (
        <div
          style={folderBgStyle ? { width: size, height: size, borderRadius: boxRadius, ...folderBgStyle } : { width: size, height: size, borderRadius: boxRadius }}
          className={`relative flex items-center justify-center overflow-hidden border ${
            bgOverride
              ? ''
              : 'border-white/60 bg-gradient-to-br from-white/60 via-white/40 to-white/20 shadow-[0_10px_26px_-10px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.55)] backdrop-blur-xl'
          }`}
          onClick={(e) => {
            e.stopPropagation();
            onToggleFolder(node.id);
          }}
        >
          {preview.length > 0 ? (
            <div
              className={
                preview.length === 1
                  ? 'flex h-full w-full items-center justify-center'
                  : 'grid h-full w-full content-start justify-start'
              }
              style={
                preview.length === 1
                  ? undefined
                  : {
                      gridTemplateColumns: `repeat(2, ${miniSize}px)`,
                      gap: miniGap,
                      padding: miniPad,
                    }
              }
            >
              {preview.map((child) => (
                <BuiltinIcon
                  key={child.id}
                  name={child.name}
                  iconName={child.iconName}
                  iconType={child.iconType}
                  iconUrl={child.iconUrl}
                  iconRef={child.iconRef}
                  siteUrl={child.url}
                  size={miniSize}
                  radius={miniRadius}
                  background={bgOverride}
                />
              ))}
            </div>
          ) : (
            <Folder size={Math.round(size * 0.46)} strokeWidth={1.7} fill="rgba(255,255,255,0.35)" />
          )}
        </div>
      ) : (
        <BuiltinIcon
          name={node.name}
          iconName={node.iconName}
          iconType={node.iconType}
          iconUrl={node.iconUrl}
          iconRef={node.iconRef}
          siteUrl={node.url}
          size={size}
          radius={boxRadius}
          background={bgOverride}
        />
      )}
    </div>
  );

  const labelStyle = onGlass
    ? {
        fontSize: icons.labelSize,
        color: '#0f172a',
      }
    : {
        fontSize: icons.labelSize,
        color: icons.labelColor,
        textShadow: '0 1px 3px rgba(8,30,55,0.5), 0 2px 8px rgba(8,30,55,0.28)',
      };

  if (isList) {
    return (
      <div className="relative flex w-full flex-row items-center gap-3">
        {iconBox}
        {icons.showLabel && !iconOnly && (
          <span style={labelStyle} className="min-w-0 flex-1 truncate text-left font-medium">
            {node.name}
          </span>
        )}
        {dragging && <span className="sr-only">正在拖动 {node.name}</span>}
      </div>
    );
  }

  if (fluid) {
    return (
      <div className="relative flex w-full min-w-0 flex-col items-center">
        {iconBox}
        {icons.showLabel && !iconOnly && (
          <span
            style={{ ...labelStyle, maxWidth: `calc(100% + ${icons.gapX + 2}px)` }}
            className="mt-1 truncate text-center font-medium leading-tight"
          >
            {node.name}
          </span>
        )}
        {dragging && <span className="sr-only">正在拖动 {node.name}</span>}
      </div>
    );
  }

  const tileWidth = iconOnly ? size : Math.max(80, Math.min(120, size + 16 + icons.gapX));
  return (
    <div className="relative flex flex-col items-center" style={{ width: tileWidth }}>
      {iconBox}
      {icons.showLabel && !iconOnly && (
        <span
          style={{ ...labelStyle, maxWidth: 'calc(100% + 12px)' }}
          className="mt-1 truncate text-center font-medium leading-tight"
        >
          {node.name}
        </span>
      )}
      {dragging && <span className="sr-only">正在拖动 {node.name}</span>}
    </div>
  );
}

export function SortableTile({
  node,
  childNodes,
  onGlass = false,
  onOpen,
  onToggleFolder,
  onContextMenu,
  dropState = null,
  fill = false,
}: Props) {
  const layout = useAppStore((s) => s.settings.layout);
  const { icons } = useAppStore((s) => s.settings);
  const iconSize = icons.size;
  const { attributes, listeners, setNodeRef, isDragging } = useSortable({
    id: node.id,
    data: { type: 'node', node },
  });

  // 拖拽时网格不实时位移（不使用 sortable 的 transform）：落点完全由指针命中的格子/图标决定，
  // 避免图标在拖动中互相挤动导致落点漂移、误触合并文件夹
  const style = {
    // 拖动中的图标本体由 DragOverlay 浮起，原位只留一块灰色磨砂占位（iTab 风格）
    opacity: 1,
    // 触摸端交给 TouchSensor（长按约 0.2s 才进入拖拽），平时保持页面可滚动
    touchAction: 'manipulation' as const,
  };

  const expanded = node.type === 'folder' && node.isExpanded && !onGlass;

  const layoutClass =
    layout === 'list'
      ? 'flex w-full cursor-grab items-center justify-start rounded-2xl border border-white/10 bg-white/[0.07] px-3 py-2 backdrop-blur-md transition-colors duration-200 hover:border-white/20 hover:bg-white/[0.13]'
      : `flex cursor-grab flex-col items-center justify-center rounded-2xl border p-0 transition-all duration-200 ${
          expanded
            ? 'border-white/40 bg-white/[0.16] shadow-[0_14px_34px_-18px_rgba(6,24,48,0.55),inset_0_1px_0_rgba(255,255,255,0.35)]'
            : 'border-transparent hover:border-white/15 hover:bg-white/[0.10]'
        }`;

  const dropClass =
    dropState === 'group'
      ? '!border-transparent bg-white/[0.16] shadow-[0_12px_32px_-10px_rgba(0,0,0,0.5)] ring-2 ring-accent'
      : dropState === 'into'
        ? '!border-transparent bg-white/[0.18] ring-2 ring-white/80'
        : dropState === 'candidate' || dropState === 'folder-candidate'
          ? '!border-white/40 bg-white/[0.14]'
          : '';

  const title =
    node.type === 'folder'
      ? `${node.name}（点击展开或收起，拖动可移动）`
      : `${node.name}（拖动排序；按住停留片刻可合并为文件夹）`;

  return (
    <div className={`relative ${fill ? 'h-full w-full' : 'w-full'}`}>
      <button
        ref={setNodeRef}
        style={style}
        type="button"
        {...attributes}
        {...listeners}
        onClick={() => onOpen(node)}
        onContextMenu={(e) => {
          e.preventDefault();
          onContextMenu(node, e.clientX, e.clientY);
        }}
        className={`group ${layoutClass} ${dropClass} ${fill ? 'h-full w-full' : ''} relative select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 active:cursor-grabbing`}
        title={title}
        data-folder-tile={node.type === 'folder' && !onGlass ? node.id : undefined}
        data-tile={node.id}
      >
        {dropState === 'group' && (
          <span className="animate-pop-in pointer-events-none absolute -top-2.5 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-accent px-2 py-0.5 text-[10px] font-medium text-white shadow-lg">
            <FolderPlus size={11} /> 松开合并为文件夹
          </span>
        )}
        {dropState === 'into' && (
          <span className="animate-pop-in pointer-events-none absolute -top-2.5 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-white px-2 py-0.5 text-[10px] font-medium text-slate-800 shadow-lg">
            <Folder size={11} /> 松开移入文件夹
          </span>
        )}
        {dropState === 'candidate' && (
          <span className="animate-pop-in pointer-events-none absolute -top-2.5 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-medium text-slate-600 shadow-lg">
            <FolderPlus size={11} /> 按住停留可合并
          </span>
        )}
        {dropState === 'folder-candidate' && (
          <span className="animate-pop-in pointer-events-none absolute -top-2.5 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-medium text-slate-600 shadow-lg">
            <Folder size={11} /> 按住停留可移入
          </span>
        )}
        {isDragging ? (
          <span
            aria-hidden
            data-drag-source=""
            className={`pointer-events-none block shrink-0 border border-white/25 bg-slate-500/40 shadow-[inset_0_1px_0_rgba(255,255,255,0.18)] backdrop-blur-sm ${
              layout === 'list' ? '' : 'mx-auto'
            }`}
            style={{
              width: iconSize,
              height: iconSize,
              borderRadius: icons.shape === 'circle' ? iconSize / 2 : icons.radius,
            }}
          />
        ) : (
          <TileContent
            node={node}
            childNodes={childNodes}
            onGlass={onGlass}
            onToggleFolder={onToggleFolder}
            fluid={fill}
          />
        )}
      </button>

      {/* 触摸设备上无法右键：在图标右上角叠一枚低调的更多操作按钮，点按打开同一份菜单（窄屏为底部操作面板） */}
      {!isDragging && (
        <button
          type="button"
          aria-label={`${node.name} 更多操作`}
          title="更多操作"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (window.navigator.vibrate) window.navigator.vibrate(8);
            const rect = e.currentTarget.getBoundingClientRect();
            const fallback = (e.currentTarget.parentElement ?? e.currentTarget).getBoundingClientRect();
            const left = Math.min(rect.right, window.innerWidth - 176);
            const top = Math.min((rect.height > 0 ? rect.bottom : fallback.bottom) + 4, window.innerHeight - 220);
            onContextMenu(node, Math.max(8, left), Math.max(8, top));
          }}
          style={
            layout === 'list'
              ? undefined
              : { left: `calc(50% + ${Math.round(iconSize / 2) - 14}px)`, top: -6 }
          }
          className={`touch-only absolute z-20 h-[18px] w-[18px] items-center justify-center rounded-full ring-1 backdrop-blur-md transition active:scale-90 ${
            layout === 'list' ? 'right-3 top-1/2 -translate-y-1/2' : ''
          } ${
            onGlass
              ? 'bg-white/85 text-slate-600 ring-slate-300/70'
              : 'bg-slate-900/35 text-white/95 ring-white/30'
          }`}
        >
          <MoreHorizontal size={12} strokeWidth={2.4} />
        </button>
      )}
    </div>
  );
}
