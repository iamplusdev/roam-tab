import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  KeyboardSensor,
  KeyboardCode,
  useDroppable,
  useSensor,
  useSensors,
  closestCenter,
  pointerWithin,
  rectIntersection,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type DragMoveEvent,
} from '@dnd-kit/core';
import { SortableContext, rectSortingStrategy, arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { Move, Plus } from 'lucide-react';
import {
  DEFAULT_GROUP_ID,
  pickNodeAddress,
  type IconGroup,
  type Node,
  type WidgetSize,
  type WidgetType,
} from '@roamtab/shared';
import { useAppStore } from '../store/useAppStore';
import { useCurrentNetworkScope, useNetworkReachability } from '../lib/network-env';
import { SortableTile, TileContent, type TileDropState } from './SortableTile';
import { FolderGroup } from './FolderGroup';
import { ContextMenu } from './ContextMenu';
import { GroupDialog } from './GroupDialog';
import { MergeFolderDialog } from './MergeFolderDialog';
import { GroupDropBar, GROUP_DROP_PREFIX } from './GroupDropBar';
import { planRootGrid, gridSlotAtPoint, gridCellRect, type RootGridPlan } from '../lib/grid-slots';
import { useGridColumns } from '../lib/useGridColumns';
import { BlankMenu } from './BlankMenu';
import { getIconGridMetrics, getWidgetGridSpan, MAX_GRID_COLUMNS } from '../lib/icon-grid';
import { WidgetDragPreview, WidgetTile } from './widgets/WidgetTile';
import { WidgetContextMenu } from './widgets/WidgetContextMenu';
import { Portal } from './Portal';

// 详情弹窗按需加载（日历详情含黄历算法库，不进入首屏主包）
const WeatherDetailDialog = lazy(() =>
  import('./widgets/WeatherDetailDialog').then((m) => ({ default: m.WeatherDetailDialog })),
);
const CalendarDetailDialog = lazy(() =>
  import('./widgets/CalendarDetailDialog').then((m) => ({ default: m.CalendarDetailDialog })),
);

// 网址导航目录（约 31KB 站点数据）与编辑弹窗只在用户打开时加载，不占首屏
const AddIconDialog = lazy(() =>
  import('./AddIconDialog').then((m) => ({ default: m.AddIconDialog })),
);
const NodeDialog = lazy(() =>
  import('./NodeDialog').then((m) => ({ default: m.NodeDialog })),
);

interface MenuState {
  node: Node;
  x: number;
  y: number;
}

const FOLDER_CONTAINER_PREFIX = 'folder:';
const ROOT_GRID_ID = 'grid:root';

/** 拖拽事件的指针坐标（优先取初始指针 + 位移；键盘拖拽回退到浮层中心） */
function dragPointer(event: DragMoveEvent | DragOverEvent | DragEndEvent): { x: number; y: number } | null {
  const ae = event.activatorEvent as Partial<PointerEvent> | null | undefined;
  if (ae && typeof ae.clientX === 'number' && typeof ae.clientY === 'number') {
    return { x: ae.clientX + event.delta.x, y: ae.clientY + event.delta.y };
  }
  const rect = event.active.rect.current.translated;
  if (rect) return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  return null;
}

/**
 * 碰撞检测：
 * 1. 指针命中具体图标（Node）时优先按图标解析，保证文件夹内/跨文件夹的精确插入位置；
 * 2. 只命中容器（根网格 / 文件夹面板 / 分组胶囊）时，把容器作为落点（空白格子或移入文件夹）；
 * 3. 回退到矩形相交 / 中心距离（键盘拖拽没有指针坐标）。
 */
const collisionDetection: CollisionDetection = (args) => {
  const pointer = pointerWithin(args);
  if (pointer.length > 0) {
    // 文件夹面板展开时，指针在面板内只考虑面板内的图标与容器，避免命中下层根网格图标
    const p = args.pointerCoordinates;
    const panel = p ? document.querySelector<HTMLElement>('[data-folder-panel]') : null;
    if (p && panel) {
      const rect = panel.getBoundingClientRect();
      if (p.x >= rect.left && p.x <= rect.right && p.y >= rect.top && p.y <= rect.bottom) {
        const panelId = panel.dataset.folderPanel;
        const ids = new Set<string>([`${FOLDER_CONTAINER_PREFIX}${panelId}`]);
        panel.querySelectorAll<HTMLElement>('[data-tile]').forEach((el) => {
          if (el.dataset.tile) ids.add(el.dataset.tile);
        });
        const inPanel = pointer.filter((c) => ids.has(String(c.id)));
        if (inPanel.length > 0) {
          const nodesHit = inPanel.filter((c) => !String(c.id).startsWith(FOLDER_CONTAINER_PREFIX));
          const others = nodesHit.filter((c) => c.id !== args.active.id);
          if (others.length > 0) return others;
          if (nodesHit.length > 0) return nodesHit;
          return inPanel;
        }
      }
    }
    // 拖拽时底部出现的分组胶囊优先作为落点
    const groupHits = pointer.filter((c) => String(c.id).startsWith(GROUP_DROP_PREFIX));
    if (groupHits.length > 0) return groupHits;
    const nodesHit = pointer.filter(
      (c) =>
        !String(c.id).startsWith(FOLDER_CONTAINER_PREFIX) &&
        !String(c.id).startsWith('grid:') &&
        !String(c.id).startsWith(GROUP_DROP_PREFIX),
    );
    if (nodesHit.length > 0) {
      // 自己的占位不作为落点（拖回原位等同于取消）
      const others = nodesHit.filter((c) => c.id !== args.active.id);
      return others.length > 0 ? others : nodesHit;
    }
    // 容器落点：文件夹面板优先于根网格
    const folderHits = pointer.filter((c) => String(c.id).startsWith(FOLDER_CONTAINER_PREFIX));
    if (folderHits.length > 0) return folderHits;
    return [pointer[0]];
  }
  const intersects = rectIntersection(args);
  if (intersects.length > 0) return intersects;
  return closestCenter(args);
};

function byOrder(a: Node, b: Node): number {
  return a.orderIndex - b.orderIndex || a.id.localeCompare(b.id);
}

/** 为新分组生成一个不重名的默认名称（分组 2、分组 3 …） */
function nextGroupName(groups: IconGroup[]): string {
  const names = new Set(groups.map((g) => g.name));
  for (let i = groups.length + 1; ; i++) {
    const candidate = `分组 ${i}`;
    if (!names.has(candidate)) return candidate;
  }
}

interface RootGridProps {
  gridRef: React.MutableRefObject<HTMLDivElement | null>;
  /** 实际渲染列数（与占位规划一致，避免自由布局按列换算时错位） */
  cols: number;
  /** 单列轨道宽度（未测量完成或列表布局时为 null，回退等分列） */
  trackW: number | null;
  colGap: number;
  rowGap: number;
  rowH: number;
  isList: boolean;
  outerClassName: string;
  outerStyle?: React.CSSProperties;
  onContextMenu: (e: React.MouseEvent) => void;
  children: React.ReactNode;
}

/**
 * 根级图标网格容器：既是 CSS Grid 容器，也是 dnd-kit 的落点（grid:root），
 * 拖动到空白格子时由指针坐标换算目标格子序号。
 * 每个子元素由占位规划显式指定 grid 起点与跨度，不依赖自动流排布，组件跨格不会挤乱其它图标。
 * 必须渲染在 DndContext 内部，才能注册 droppable。
 */
function RootGrid({
  gridRef,
  cols,
  trackW,
  colGap,
  rowGap,
  rowH,
  isList,
  outerClassName,
  outerStyle,
  onContextMenu,
  children,
}: RootGridProps) {
  const { setNodeRef } = useDroppable({ id: ROOT_GRID_ID });
  const setRef = useCallback(
    (el: HTMLDivElement | null) => {
      gridRef.current = el;
      setNodeRef(el);
    },
    [gridRef, setNodeRef],
  );
  const columns = Math.max(1, cols);
  const columnsTemplate =
    trackW === null ? `repeat(${columns}, minmax(0, 1fr))` : `repeat(${columns}, ${trackW.toFixed(2)}px)`;
  return (
    <div className={outerClassName} style={outerStyle}>
      <div
        ref={setRef}
        data-grid="root"
        onContextMenu={onContextMenu}
        className="grid w-full"
        style={{
          gridTemplateColumns: columnsTemplate,
          justifyContent: isList ? undefined : 'center',
          columnGap: colGap,
          rowGap,
          gridAutoRows: `${rowH}px`,
          // 至少铺满固定高度的图标盒子，但不再按视口写死最小高度，图标少时不会出现无意义滚动
          minHeight: isList ? undefined : '100%',
        }}
      >
        {children}
      </div>
    </div>
  );
}

export function IconGrid() {
  // 逐项订阅：避免同步状态、扫描结果等与图标网格无关的状态变更触发整棵网格重渲染
  const nodes = useAppStore((s) => s.nodes);
  const removeNode = useAppStore((s) => s.removeNode);
  const reorderNodes = useAppStore((s) => s.reorderNodes);
  const groupNodes = useAppStore((s) => s.groupNodes);
  const moveNodeToGroup = useAppStore((s) => s.moveNodeToGroup);
  const ungroupFolder = useAppStore((s) => s.ungroupFolder);
  const saveSettings = useAppStore((s) => s.saveSettings);
  const addNode = useAppStore((s) => s.addNode);
  const editNode = useAppStore((s) => s.editNode);
  const currentNetwork = useCurrentNetworkScope();
  const reachability = useNetworkReachability();
  const layout = useAppStore((s) => s.settings.layout);
  const freeLayout = useAppStore((s) => s.settings.freeLayout);
  const icons = useAppStore((s) => s.settings.icons);
  const openNewTab = useAppStore((s) => s.settings.open.iconNewTab);
  const showQuote = useAppStore((s) => s.settings.showQuote);
  const showGroupSwitcher = useAppStore((s) => s.settings.showGroupSwitcher);
  const showSidebar = useAppStore((s) => s.settings.sidebar.show);
  const groups = useAppStore((s) => s.settings.groups);
  const activeGroupId = useAppStore((s) => s.activeGroupId);
  const setActiveGroup = useAppStore((s) => s.setActiveGroup);
  const addGroup = useAppStore((s) => s.addGroup);
  const renameGroup = useAppStore((s) => s.renameGroup);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [editing, setEditing] = useState<Node | null>(null);
  const [merging, setMerging] = useState<Node | null>(null);
  const [adding, setAdding] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  /** 编辑模式：拖动图标快速调整位置，图标右上角 × 快速删除，点击不打开链接 */
  const [editMode, setEditMode] = useState(false);
  const [groupDialog, setGroupDialog] = useState<{ mode: 'create' } | { mode: 'rename'; group: IconGroup } | null>(null);
  const [blankMenu, setBlankMenu] = useState<
    { x: number; y: number; scope: 'root' } | { x: number; y: number; scope: 'folder'; folder: Node } | null
  >(null);
  const [weatherDetail, setWeatherDetail] = useState<Node | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calendarInitialDate, setCalendarInitialDate] = useState<Date | undefined>(undefined);

  // 网格布局参数：图标 + 两侧呼吸留白组成单元格，列数由容器宽度与 gapX 自适应（参考 iTab 紧凑排布）
  const { isList, cellMin, rowH, colGap, rowGap } = getIconGridMetrics(icons, layout);
  const gridAreaRef = useRef<HTMLDivElement>(null);
  /** 根级网格占位方案（拖拽落点占位块据此读取组件跨格尺寸） */
  const rootPlanRef = useRef<RootGridPlan | null>(null);
  const dropIconRef = useRef({ size: icons.size, radius: icons.radius });
  dropIconRef.current = { size: icons.size, radius: icons.shape === 'circle' ? icons.size / 2 : icons.radius };
  const isListRef = useRef(isList);
  isListRef.current = isList;
  const wheelAccumRef = useRef(0);
  // 用 -Infinity 而非 0：performance.now() 从导航开始计时，页面打开后 420ms 内的第一次滚轮会被误判为连发
  const lastSwitchRef = useRef(Number.NEGATIVE_INFINITY);

  // 拖拽悬停状态：用于高亮当前指针所在的目标图标（链接=移动位置，文件夹=移入）
  const [hoverOverId, setHoverOverId] = useState<string | null>(null);

  const resetDropState = useCallback(() => {
    setHoverOverId(null);
  }, []);

  /**
   * 拖拽落点提示：在目标位置画出整格虚线边框（盒子大小）与图标虚影（图标在格中的位置），
   * 直接改 DOM 样式，避免每次 pointermove 触发整棵网格重渲染。
   */
  const dropHintRef = useRef<HTMLDivElement>(null);
  const dropGhostRef = useRef<HTMLDivElement>(null);
  const hideDropHint = useCallback(() => {
    if (dropHintRef.current) dropHintRef.current.style.opacity = '0';
  }, []);
  const updateDropHint = useCallback((event: DragMoveEvent | DragOverEvent) => {
    const hint = dropHintRef.current;
    if (!hint) return;
    const overId = event.over ? String(event.over.id) : null;
    if (!overId || overId.startsWith(GROUP_DROP_PREFIX)) {
      hint.style.opacity = '0';
      return;
    }
    const activeId = String(event.active.id);
    let rect: { left: number; top: number; width: number; height: number } | null = null;
    let span: { cols: number; rows: number } | undefined;
    if (overId === ROOT_GRID_ID || overId.startsWith(FOLDER_CONTAINER_PREFIX)) {
      const gridKey = overId === ROOT_GRID_ID ? 'root' : overId;
      const el = document.querySelector<HTMLElement>(`[data-grid="${gridKey}"]`);
      const p = dragPointer(event);
      if (!el || !p) {
        hint.style.opacity = '0';
        return;
      }
      const slot = gridSlotAtPoint(el, p.x, p.y);
      const activePlacement =
        overId === ROOT_GRID_ID
          ? rootPlanRef.current?.placements.find((it) => it.id === activeId)
          : undefined;
      span =
        activePlacement && (activePlacement.cols > 1 || activePlacement.rows > 1)
          ? { cols: activePlacement.cols, rows: activePlacement.rows }
          : undefined;
      rect = slot === null ? null : gridCellRect(el, slot, span);
    } else {
      // 落在具体图标 / 组件上：框出该图标所在格子，虚影落在格子中的图标位置
      const tileEl = document.querySelector<HTMLElement>(`[data-tile="${CSS.escape(overId)}"]`);
      if (tileEl) {
        const itemEl = tileEl.closest<HTMLElement>('[data-grid-item]') ?? tileEl;
        const r = itemEl.getBoundingClientRect();
        rect = { left: r.left, top: r.top, width: r.width, height: r.height };
      }
    }
    if (!rect) {
      hint.style.opacity = '0';
      return;
    }
    hint.style.left = `${rect.left}px`;
    hint.style.top = `${rect.top}px`;
    hint.style.width = `${rect.width}px`;
    hint.style.height = `${rect.height}px`;
    hint.style.opacity = '1';
    const ghost = dropGhostRef.current;
    if (ghost) {
      const activeNode = useAppStore.getState().nodes.find((n) => n.id === activeId);
      if (span || activeNode?.type === 'widget') {
        // 组件：虚影占满整个跨格区域
        ghost.style.left = '0px';
        ghost.style.top = '0px';
        ghost.style.width = '100%';
        ghost.style.height = '100%';
      } else {
        const { size, radius } = dropIconRef.current;
        ghost.style.width = `${size}px`;
        ghost.style.height = `${size}px`;
        ghost.style.borderRadius = `${radius}px`;
        if (isListRef.current) {
          ghost.style.left = '12px';
          ghost.style.top = `${Math.max(0, (rect.height - size) / 2)}px`;
        } else {
          ghost.style.left = `${Math.max(0, (rect.width - size) / 2)}px`;
          ghost.style.top = '0px';
        }
      }
    }
  }, []);

  const sensors = useSensors(
    // 鼠标：移动超过 6px 才进入拖拽（编辑模式 2px，方便快速移动）；触摸：长按约 0.2s 后拖动图标
    useSensor(MouseSensor, { activationConstraint: { distance: editMode ? 2 : 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: editMode ? 80 : 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      // Space 启动键盘拖拽；Enter 留给按钮默认行为（打开链接 / 展开文件夹）
      keyboardCodes: {
        start: [KeyboardCode.Space],
        cancel: [KeyboardCode.Esc],
        end: [KeyboardCode.Space, KeyboardCode.Enter, KeyboardCode.Tab],
      },
    }),
  );

  useEffect(() => {
    if (!editMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setEditMode(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editMode]);

  useEffect(() => {
    const handler = () => setPickerOpen(true);
    window.addEventListener('roamtab:add-node', handler);
    return () => window.removeEventListener('roamtab:add-node', handler);
  }, []);

  // 侧栏「添加分组」入口
  useEffect(() => {
    const handler = () => setGroupDialog({ mode: 'create' });
    window.addEventListener('roamtab:add-group', handler);
    return () => window.removeEventListener('roamtab:add-group', handler);
  }, []);

  // 侧栏「双击重命名分组」入口
  useEffect(() => {
    const handler = (e: Event) => {
      const id = (e as CustomEvent<{ id?: string } | undefined>).detail?.id;
      const group = useAppStore.getState().settings.groups.find((g) => g.id === id);
      if (group) setGroupDialog({ mode: 'rename', group });
    };
    window.addEventListener('roamtab:rename-group', handler);
    return () => window.removeEventListener('roamtab:rename-group', handler);
  }, []);

  const fallbackGroupId = groups[0]?.id ?? DEFAULT_GROUP_ID;
  const knownGroupIds = useMemo(() => new Set(groups.map((g) => g.id)), [groups]);
  /** 节点所属分组：未知/缺省分组统一回落到第一个分组，避免导入或跨端数据丢失不可见 */
  const groupOf = useCallback(
    (node: Node) => (node.groupId && knownGroupIds.has(node.groupId) ? node.groupId : fallbackGroupId),
    [knownGroupIds, fallbackGroupId],
  );
  const activeGroup = groups.find((g) => g.id === activeGroupId) ?? groups[0];
  const activeGroupKey = activeGroup?.id ?? DEFAULT_GROUP_ID;

  const roots = useMemo(
    () => nodes.filter((n) => n.parentId === null && groupOf(n) === activeGroupKey).sort(byOrder),
    [nodes, groupOf, activeGroupKey],
  );
  // 根级网格测量：列数、固定列宽与每个节点（含组件）的实际占格
  const { ref: rootGridRef, cols: measuredCols, width: gridWidth } = useGridColumns<HTMLDivElement>(
    isList ? 1 : cellMin,
    colGap,
  );
  const maxCols = isList ? 1 : Math.min(MAX_GRID_COLUMNS, measuredCols);
  // 固定列宽与“满行”时保持一致：图标不足一整行时列宽不会被拉大，整组轨道居中排布
  const trackW = !isList && gridWidth > 0 && maxCols > 0 ? (gridWidth - (maxCols - 1) * colGap) / maxCols : null;
  // 占位规划：orderIndex 作逻辑槽位（空位保留），组件按最小可读尺寸占多格时其余图标顺序避让
  const rootPlan = useMemo(
    () =>
      planRootGrid(
        roots.map((node) => {
          if (node.type === 'widget' && !isList) {
            const span = getWidgetGridSpan(node.widgetConfig?.size ?? '1x1', {
              trackW,
              rowH,
              colGap,
              rowGap,
              maxCols,
            });
            return { id: node.id, orderIndex: node.orderIndex, cols: span.cols, rows: span.rows };
          }
          return { id: node.id, orderIndex: node.orderIndex, cols: 1, rows: 1 };
        }),
        maxCols,
      ),
    [roots, isList, trackW, rowH, colGap, rowGap, maxCols],
  );
  rootPlanRef.current = rootPlan;
  const nodeById = useMemo(() => new Map(roots.map((n) => [n.id, n])), [roots]);
  // 右键「合并为文件夹」的可选目标：同分组其它根级链接
  const mergeCandidates = merging ? roots.filter((n) => n.type === 'link' && n.id !== merging.id) : [];

  // 鼠标滚轮在页面任意位置切换分组（带节流与方向判定，避免触控板惯性连翻多页）；
  // 弹窗/输入框内的滚动保留原生行为，拖拽图标时暂不切换
  useEffect(() => {
    if (groups.length <= 1) return;
    const onWheel = (e: WheelEvent) => {
      if (activeId || editMode) return;
      const target = e.target instanceof Element ? e.target : null;
      if (
        target?.closest(
          '[role="dialog"], [role="menu"], input, textarea, select, [contenteditable="true"], [data-wheel-ignore]',
        )
      ) {
        return;
      }
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      // 图标盒子固定高度且不滚动，滚轮仅用于切换分组
      e.preventDefault();
      const now = performance.now();
      if (now - lastSwitchRef.current < 420) {
        wheelAccumRef.current = 0;
        return;
      }
      wheelAccumRef.current += e.deltaY;
      if (Math.abs(wheelAccumRef.current) < 36) return;
      const dir = wheelAccumRef.current > 0 ? 1 : -1;
      wheelAccumRef.current = 0;
      lastSwitchRef.current = now;
      const currentIdx = Math.max(0, groups.findIndex((g) => g.id === activeGroupKey));
      const next = groups[(currentIdx + dir + groups.length) % groups.length];
      if (next) setActiveGroup(next.id);
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => window.removeEventListener('wheel', onWheel);
  }, [groups, activeGroupKey, setActiveGroup, activeId, editMode]);
  const childrenOf = useMemo(() => {
    const map = new Map<string, Node[]>();
    for (const n of nodes) {
      if (n.parentId === null) continue;
      if (!map.has(n.parentId)) map.set(n.parentId, []);
      map.get(n.parentId)!.push(n);
    }
    for (const list of map.values()) list.sort(byOrder);
    return map;
  }, [nodes]);

  const activeNode = activeId ? nodes.find((n) => n.id === activeId) ?? null : null;
  // 有文件夹展开时隐藏底部分组切换条，避免与悬浮面板重叠（切换分组仍可用滚轮/关闭面板后点按）
  const hasExpandedFolder = roots.some((n) => n.type === 'folder' && n.isExpanded);

  const openLinkUrl = useCallback(
    (url: string) => {
      if (openNewTab) {
        window.open(url, '_blank', 'noopener,noreferrer');
      } else {
        window.location.href = url;
      }
    },
    [openNewTab],
  );

  /** 展开某个文件夹时先收起其它文件夹，避免多个悬浮面板互相遮挡 */
  const toggleFolderSolo = useCallback((id: string) => {
    const state = useAppStore.getState();
    const target = state.nodes.find((n) => n.id === id);
    if (target && !target.isExpanded) {
      state.nodes
        .filter((n) => n.id !== id && n.type === 'folder' && n.isExpanded)
        .forEach((n) => void state.toggleFolder(n.id));
    }
    void state.toggleFolder(id);
  }, []);

  const openWidgetDetail = useCallback(
    (node: Node) => {
      if (editMode) return;
      if (node.widgetType === 'calendar') {
        setCalendarInitialDate(new Date());
        setCalendarOpen(true);
      } else {
        setWeatherDetail(node);
      }
    },
    [editMode],
  );

  const addWidget = async (kind: WidgetType) => {
    await addNode({
      name: kind === 'calendar' ? '日历' : '天气',
      type: 'widget',
      widgetType: kind,
      widgetConfig: { size: '2x2' },
      groupId: activeGroupKey,
    });
  };

  const updateWidgetConfig = useCallback(
    (node: Node, patch: { size?: WidgetSize; city?: string; latitude?: number; longitude?: number }) => {
      void editNode(node.id, { widgetConfig: { ...node.widgetConfig, ...patch } });
    },
    [editNode],
  );

  const openNode = useCallback(
    (node: Node) => {
      if (editMode) return;
      if (node.type === 'widget') {
        openWidgetDetail(node);
        return;
      }
      if (node.type === 'folder') {
        toggleFolderSolo(node.id);
        return;
      }
      // 统一策略：与当前检测到的网络环境（或手动指定）保持一致；未配置该环境地址时回退到图标主地址
      const picked = pickNodeAddress(node, currentNetwork, reachability);
      if (!picked) return;
      openLinkUrl(picked.url);
    },
    [editMode, openWidgetDetail, toggleFolderSolo, currentNetwork, reachability, openLinkUrl],
  );

  const openTileMenu = useCallback((n: Node, x: number, y: number) => {
    setMenu({ node: n, x, y });
  }, []);

  const handleDragStart = ({ active }: DragStartEvent) => {
    setActiveId(String(active.id));
    hideDropHint();
    resetDropState();
  };

  const handleDragOver = useCallback(
    (event: DragOverEvent) => {
      updateDropHint(event);
      setHoverOverId(event.over ? String(event.over.id) : null);
    },
    [updateDropHint],
  );

  const handleDragMove = useCallback(
    (event: DragMoveEvent) => {
      updateDropHint(event);
    },
    [updateDropHint],
  );

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveId(null);
    hideDropHint();
    resetDropState();
    if (!over) return;

    const activeNode = nodes.find((n) => n.id === active.id);
    if (!activeNode) return;
    const overId = String(over.id);
    if (overId === activeNode.id) return;

    // 拖到底部分组胶囊并松手 → 把根级图标（链接或整个文件夹）移入该分组
    if (overId.startsWith(GROUP_DROP_PREFIX)) {
      if (activeNode.parentId !== null) return;
      const targetGroupId = overId.slice(GROUP_DROP_PREFIX.length);
      if (targetGroupId === groupOf(activeNode)) return;
      void moveNodeToGroup(activeNode.id, targetGroupId);
      return;
    }

    const slotAtGrid = (key: string): number | null => {
      const el = Array.from(document.querySelectorAll<HTMLElement>('[data-grid]')).find(
        (node) => node.dataset.grid === key,
      );
      const p = dragPointer(event);
      if (!el || !p) return null;
      return gridSlotAtPoint(el, p.x, p.y);
    };

    const activeIsFolder = activeNode.type === 'folder';
    let targetParent: string | null;
    let overNode: Node | undefined;
    /** 落在空白格子时的目标格子序号 */
    let explicitSlot: number | null = null;

    if (overId === ROOT_GRID_ID) {
      targetParent = null;
      explicitSlot = slotAtGrid('root');
    } else if (overId.startsWith(FOLDER_CONTAINER_PREFIX)) {
      targetParent = overId.slice(FOLDER_CONTAINER_PREFIX.length);
      // 文件夹不能放进文件夹；拖到自己所在的容器空白区视为不移动
      if (activeIsFolder || targetParent === activeNode.id) return;
      explicitSlot = slotAtGrid(overId);
    } else {
      overNode = nodes.find((n) => n.id === overId);
      if (!overNode) return;
      if (overNode.type === 'folder') {
        // 落在文件夹图标上 → 直接移入该文件夹末尾（文件夹本身不允许嵌套）
        if (activeIsFolder) return;
        targetParent = overNode.id;
      } else {
        // 落在另一个链接图标上 → 仅移动/排序，不再自动合并为文件夹（合并改为右键菜单显式操作）
        targetParent = overNode.parentId;
      }
    }

    // 组件只支持放在根级网格：拖到文件夹上不移动，避免进入无法渲染的面板
    if (activeNode.type === 'widget' && targetParent !== null) return;

    if (targetParent !== null) {
      const parent = nodes.find((n) => n.id === targetParent);
      if (!parent || parent.type !== 'folder') return;
    }

    // 防止把文件夹拖进自己或其后代（合并后修复前的提前规避）
    if (activeIsFolder) {
      let cursor: string | null = targetParent;
      const walked = new Set<string>();
      while (cursor) {
        if (cursor === activeNode.id || walked.has(cursor)) return;
        walked.add(cursor);
        cursor = nodes.find((n) => n.id === cursor)?.parentId ?? null;
      }
    }

    // 根级排序只在当前分组内进行（orderIndex 按分组独立计数），避免把其它分组的图标算进格子集合
    const childrenSorted = (parentId: string | null): Node[] =>
      nodes
        .filter((n) => n.parentId === parentId && (parentId !== null || groupOf(n) === activeGroupKey))
        .sort(byOrder);

    const oldParent = activeNode.parentId;
    const sameParent = oldParent === targetParent;
    const items: Array<{ id: string; parentId: string | null; orderIndex: number }> = [];

    if (sameParent) {
      if (explicitSlot !== null) {
        // 拖到空白格子：原格子留空，图标直接放入目标格；目标格被占用时按占用顺序置换
        if (explicitSlot === activeNode.orderIndex) return;
        const list = childrenSorted(targetParent);
        const occupant = list.find((n) => n.orderIndex === explicitSlot && n.id !== activeNode.id);
        if (!occupant) {
          items.push({ id: activeNode.id, parentId: targetParent, orderIndex: explicitSlot });
        } else {
          const from = list.findIndex((n) => n.id === activeNode.id);
          const to = list.findIndex((n) => n.id === occupant.id);
          if (from < 0 || to < 0 || from === to) return;
          const moved = arrayMove(list, from, to);
          const slotSet = list.map((n) => n.orderIndex).sort((a, b) => a - b);
          moved.forEach((n, i) => {
            const slot = slotSet[i];
            if (n.orderIndex !== slot) items.push({ id: n.id, parentId: targetParent, orderIndex: slot });
          });
        }
      } else {
        // 同级调整：占用格子的集合保持不变，被拖拽图标与落点图标之间交换所占的格子，空位仍为空位
        if (overId.startsWith(FOLDER_CONTAINER_PREFIX)) {
          // 落到自己所在容器的空白区：保持原位置不动
          return;
        } else if (overNode && overNode.type === 'folder') {
          return; // 同级文件夹图标不会作为“同级排序”的落点（已在上面转成移入文件夹）
        } else if (!overNode) {
          return;
        }
        const list = childrenSorted(targetParent);
        const from = list.findIndex((n) => n.id === activeNode.id);
        const to = list.findIndex((n) => n.id === overNode.id);
        if (from < 0 || to < 0 || from === to) return;
        const moved = arrayMove(list, from, to);
        const slotSet = list.map((n) => n.orderIndex).sort((a, b) => a - b);
        moved.forEach((n, i) => {
          const slot = slotSet[i];
          if (n.orderIndex !== slot) items.push({ id: n.id, parentId: targetParent, orderIndex: slot });
        });
      }
    } else {
      // 跨容器：源容器其余图标保持原格子（空位保留，不自动前移补位）；
      // 目标容器直接放入空白格子，或占用格子上按落点位置插入、后续图标顺延到下一个格子
      const targetList = childrenSorted(targetParent).filter((n) => n.id !== activeNode.id);
      const targetSlots = targetList.map((n) => n.orderIndex).sort((a, b) => a - b);
      const slotFree = explicitSlot !== null && !targetList.some((n) => n.orderIndex === explicitSlot);
      if (slotFree) {
        items.push({ id: activeNode.id, parentId: targetParent, orderIndex: explicitSlot! });
      } else {
        let insertAt = targetList.length;
        if (explicitSlot !== null) {
          insertAt = targetList.filter((n) => n.orderIndex < explicitSlot!).length;
        } else if (overNode && overNode.parentId === targetParent && overNode.type !== 'folder') {
          const overIdx = targetList.findIndex((n) => n.id === overNode!.id);
          if (overIdx >= 0) {
            // 根据被拖拽图标中心与目标图标中心的相对位置决定插在目标前还是后
            const draggedRect = active.rect.current.translated;
            const after = draggedRect
              ? draggedRect.left + draggedRect.width / 2 > over.rect.left + over.rect.width / 2
              : false;
            insertAt = overIdx + (after ? 1 : 0);
          }
        }
        const nextSlot = targetSlots.length > 0 ? targetSlots[targetSlots.length - 1] + 1 : 0;
        const slotSet = [...targetSlots, nextSlot];
        const ordered = [...targetList];
        ordered.splice(insertAt, 0, activeNode);
        ordered.forEach((n, i) => {
          const slot = slotSet[i];
          if (n.id === activeNode.id || n.orderIndex !== slot) {
            items.push({ id: n.id, parentId: targetParent, orderIndex: slot });
          }
        });
      }
    }

    // 紧凑布局（关闭自由布局）时，按最终归属把相关容器重新紧凑编号，拖拽后不留空位
    let finalItems = items;
    if (!freeLayout) {
      const movedParent = new Map<string, string | null>();
      const finalOrder = new Map<string, number>();
      for (const it of items) {
        movedParent.set(it.id, it.parentId);
        finalOrder.set(it.id, it.orderIndex);
      }
      const parents = Array.from(new Set<string | null>([oldParent, targetParent]));
      const compacted = new Map<string, { id: string; parentId: string | null; orderIndex: number }>();
      for (const p of parents) {
        const list = nodes
          .filter(
            (n) =>
              (movedParent.get(n.id) ?? n.parentId) === p &&
              (p !== null || groupOf(n) === activeGroupKey),
          )
          .sort(
            (a, b) =>
              (finalOrder.get(a.id) ?? a.orderIndex) - (finalOrder.get(b.id) ?? b.orderIndex) ||
              a.id.localeCompare(b.id),
          );
        list.forEach((n, i) => compacted.set(n.id, { id: n.id, parentId: p, orderIndex: i }));
      }
      finalItems = [...compacted.values()].filter((it) => {
        const n = nodes.find((x) => x.id === it.id);
        return !n || n.orderIndex !== it.orderIndex || n.parentId !== it.parentId;
      });
    }

    if (finalItems.length > 0) void reorderNodes(finalItems);
  };

  const dropStateFor = (node: Node): TileDropState => {
    if (!activeNode || activeNode.id === node.id) return null;
    if (hoverOverId !== node.id || activeNode.type !== 'link' || node.parentId !== null) return null;
    if (node.type === 'folder') return 'into';
    if (node.type === 'link') return 'candidate';
    return null;
  };

  // 关闭自由布局时立即整理所有容器（当前分组根级与各文件夹内），消除已有空位
  const prevFreeLayoutRef = useRef(freeLayout);
  useEffect(() => {
    if (prevFreeLayoutRef.current === freeLayout) return;
    prevFreeLayoutRef.current = freeLayout;
    if (freeLayout) return;
    const state = useAppStore.getState();
    const known = new Set(state.settings.groups.map((g) => g.id));
    const fallback = state.settings.groups[0]?.id ?? DEFAULT_GROUP_ID;
    const groupKeyOf = (n: Node) => (n.groupId && known.has(n.groupId) ? n.groupId : fallback);
    const byParent = new Map<string, { parentId: string | null; list: Node[] }>();
    for (const n of state.nodes) {
      // 根级按分组独立整理（orderIndex 按分组计数），文件夹内按所属文件夹
      const key = n.parentId === null ? `root:${groupKeyOf(n)}` : n.parentId;
      const bucket = byParent.get(key) ?? { parentId: n.parentId, list: [] };
      bucket.list.push(n);
      byParent.set(key, bucket);
    }
    const items: Array<{ id: string; parentId: string | null; orderIndex: number }> = [];
    for (const { parentId, list } of byParent.values()) {
      list.sort(byOrder).forEach((n, i) => {
        if (n.orderIndex !== i) items.push({ id: n.id, parentId, orderIndex: i });
      });
    }
    if (items.length > 0) void state.reorderNodes(items);
  }, [freeLayout]);

  const closeMenu = useCallback(() => setMenu(null), []);
  const quickDelete = useCallback(
    (node: Node) => {
      void removeNode(node.id);
    },
    [removeNode],
  );
  // 仅在图标集合 / 顺序变化时更新 SortableContext 的 items 引用，避免编辑单个图标时所有图标重新渲染
  const rootIdsKey = roots.map((n) => n.id).join('\u0001');
  const rootItems = useMemo(() => (rootIdsKey ? rootIdsKey.split('\u0001') : []), [rootIdsKey]);

  // 自动整理：把容器内的图标按当前顺序紧凑地重新占据 0..n-1 格子（消除空位）
  const arrangeList = (list: Node[], parentId: string | null) => {
    const sorted = [...list].sort(byOrder);
    const items = sorted
      .map((n, i) => ({ id: n.id, parentId, orderIndex: i }))
      .filter((it, i) => sorted[i].orderIndex !== it.orderIndex);
    if (items.length === 0) return;
    void reorderNodes(items);
  };

  // 收起当前所有已展开的文件夹（点击空白处或切换分组时调用）
  const collapseExpandedFolders = useCallback(() => {
    const state = useAppStore.getState();
    state.nodes
      .filter((n) => n.type === 'folder' && n.isExpanded)
      .forEach((n) => void state.toggleFolder(n.id));
  }, []);

  // 点击空白处收起展开的文件夹；文件夹面板/文件夹图标/弹窗/菜单/分组切换条内点击不处理
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const target = e.target instanceof Element ? e.target : null;
      if (
        target?.closest(
          '[data-folder-panel], [data-tile], [role="dialog"], [role="menu"], [data-folder-ignore]',
        )
      ) {
        return;
      }
      collapseExpandedFolders();
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [collapseExpandedFolders]);

  // 切换分组时自动收起文件夹（首次挂载不处理）
  const prevGroupKeyRef = useRef(activeGroupKey);
  useEffect(() => {
    if (prevGroupKeyRef.current === activeGroupKey) return;
    prevGroupKeyRef.current = activeGroupKey;
    collapseExpandedFolders();
  }, [activeGroupKey, collapseExpandedFolders]);

  // 触摸端长按空白区域（页面空白、网格间隙、文件夹面板空白）打开对应空白菜单（自动整理）
  useEffect(() => {
    let timer: number | null = null;
    let start: { x: number; y: number } | null = null;
    const cancel = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      start = null;
    };
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' || e.button !== 0) return;
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      if (
        target.closest(
          '[data-tile], button, a, input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]',
        )
      ) {
        return;
      }
      const panel = target.closest<HTMLElement>('[data-folder-panel]');
      const x = e.clientX;
      const y = e.clientY;
      cancel();
      start = { x, y };
      timer = window.setTimeout(() => {
        timer = null;
        if (window.navigator.vibrate) window.navigator.vibrate(10);
        if (panel) {
          const folder = useAppStore.getState().nodes.find((n) => n.id === panel.dataset.folderPanel);
          if (folder) {
            setMenu(null);
            setBlankMenu({ x, y, scope: 'folder', folder });
          }
        } else {
          setMenu(null);
          setBlankMenu({ x, y, scope: 'root' });
        }
      }, 520);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!start) return;
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) cancel();
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', cancel);
    window.addEventListener('pointercancel', cancel);
    return () => {
      cancel();
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', cancel);
      window.removeEventListener('pointercancel', cancel);
    };
  }, []);

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={handleDragStart}
      onDragMove={handleDragMove}
      onDragOver={handleDragOver}
      onDragCancel={() => {
        setActiveId(null);
        hideDropHint();
        resetDropState();
      }}
      onDragEnd={(event) => void handleDragEnd(event)}
    >
      <div ref={gridAreaRef} data-edit-mode={editMode ? '' : undefined} className="h-full">
        {editMode && (
          <Portal>
            <div
              data-edit-bar=""
              role="status"
              className="fixed left-1/2 top-[max(0.75rem,env(safe-area-inset-top))] z-40 flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/25 bg-slate-900/55 px-3 py-1.5 text-xs font-medium text-white shadow-[0_10px_28px_-12px_rgba(6,24,48,0.65)] backdrop-blur-xl"
            >
              <Move size={14} className="shrink-0" />
              <span className="whitespace-nowrap">编辑模式</span>
              <span className="hidden whitespace-nowrap text-white/70 sm:inline">
                拖动图标调整位置 · 点右上角 × 快速删除
              </span>
              <button
                type="button"
                onClick={() => setEditMode(false)}
                className="ml-1 shrink-0 rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-medium text-slate-800 transition hover:bg-white active:scale-95"
              >
                完成
              </button>
            </div>
          </Portal>
        )}
        <SortableContext items={rootItems} strategy={rectSortingStrategy}>
          <RootGrid
            gridRef={rootGridRef}
            cols={rootPlan.cols}
            trackW={trackW}
            colGap={colGap}
            rowGap={rowGap}
            rowH={rowH}
            isList={isList}
            outerClassName={isList ? 'mx-auto h-full w-full max-w-[620px] px-2 sm:px-6' : 'mx-auto h-full w-full px-2 sm:px-6'}
            outerStyle={
              isList
                ? undefined
                : { maxWidth: icons.maxWidthUnit === '%' ? `${icons.maxWidth}%` : `${icons.maxWidth}px` }
            }
            onContextMenu={(e) => {
              const target = e.target as Element | null;
              if (target?.closest('[data-tile], button')) return;
              e.preventDefault();
              setMenu(null);
              setBlankMenu({ x: e.clientX, y: e.clientY, scope: 'root' });
            }}
          >
            {rootPlan.placements.map((placement) => {
              const node = nodeById.get(placement.id);
              if (!node) return null;
              return (
                <div
                  key={node.id}
                  data-grid-item={node.id}
                  style={{
                    gridColumn: `${placement.col + 1} / span ${placement.cols}`,
                    gridRow: `${placement.row + 1} / span ${placement.rows}`,
                  }}
                  className="min-h-0 min-w-0"
                >
                  {node.type === 'widget' ? (
                    <WidgetTile
                      node={node}
                      isList={isList}
                      span={{ cols: placement.cols, rows: placement.rows }}
                      editMode={editMode}
                      onContextMenu={openTileMenu}
                      onQuickDelete={quickDelete}
                      onOpenDetail={openWidgetDetail}
                    />
                  ) : (
                    <SortableTile
                      node={node}
                      fill
                      childNodes={childrenOf.get(node.id)}
                      dropState={dropStateFor(node)}
                      onOpen={openNode}
                      onToggleFolder={toggleFolderSolo}
                      onContextMenu={openTileMenu}
                      editMode={editMode}
                      onQuickDelete={quickDelete}
                    />
                  )}
                </div>
              );
            })}

            <button
              type="button"
              data-add-tile
              onClick={() => setPickerOpen(true)}
              title="添加图标"
              style={{
                gridColumn: `${rootPlan.addTile.col + 1}`,
                gridRow: `${rootPlan.addTile.row + 1}`,
              }}
              className={`group flex h-full w-full min-h-0 min-w-0 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 ${
                isList
                  ? 'items-center justify-start gap-3 rounded-2xl border border-dashed border-white/25 px-3 hover:border-white/40 hover:bg-white/[0.10]'
                  : 'flex-col items-center justify-center gap-0 rounded-2xl p-0 hover:bg-white/[0.08]'
              }`}
            >
              <span
                className={`flex shrink-0 items-center justify-center border border-dashed border-white/60 bg-white/15 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35)] backdrop-blur-xl transition group-hover:border-white/85 group-hover:bg-white/25 group-active:scale-95 ${
                  isList ? 'h-12 w-12 rounded-[14px]' : ''
                }`}
                style={
                  isList
                    ? undefined
                    : { width: icons.size, height: icons.size, borderRadius: icons.radius }
                }
              >
                <Plus size={isList ? 22 : Math.round(icons.size * 0.42)} strokeWidth={1.9} />
              </span>
              {isList ? (
                <span className="text-xs font-medium text-white/80">添加图标</span>
              ) : (
                <span
                  style={{
                    fontSize: icons.labelSize,
                    maxWidth: `calc(100% + ${icons.gapX + 2}px)`,
                    textShadow: '0 1px 2px rgba(8,30,55,0.6)',
                  }}
                  className="mt-1 truncate text-center font-medium leading-tight text-white/85"
                >
                  添加图标
                </span>
              )}
            </button>
          </RootGrid>
        </SortableContext>

        {/* 拖动根级图标时显示目标分组栏；否则显示常规分组切换条（可在设置中关闭） */}
        {activeNode && activeNode.parentId === null && groups.length > 1 ? (
          <Portal>
            <GroupDropBar
              groups={groups}
              sourceGroupId={groupOf(activeNode)}
              bottomClass={
                showQuote
                  ? 'bottom-[calc(4.75rem+env(safe-area-inset-bottom))] sm:bottom-20'
                  : 'bottom-[calc(2rem+env(safe-area-inset-bottom))] sm:bottom-8'
              }
            />
          </Portal>
        ) : showGroupSwitcher && groups.length > 1 && !hasExpandedFolder ? (
          <Portal>
            <div
              className={`pointer-events-none fixed inset-x-0 z-20 flex justify-center px-3 sm:px-6 ${
                showSidebar ? 'md:hidden' : ''
              } ${
                showQuote
                  ? 'bottom-[calc(4.75rem+env(safe-area-inset-bottom))] sm:bottom-20'
                  : 'bottom-[calc(2rem+env(safe-area-inset-bottom))] sm:bottom-8'
              }`}
              aria-label="图标分组"
            >
              <div
                data-folder-ignore
                className="pointer-events-auto flex items-center gap-1 rounded-full border border-white/25 bg-slate-900/45 p-1.5 pl-2 pr-3 shadow-[0_10px_28px_-14px_rgba(6,24,48,0.6),inset_0_1px_0_rgba(255,255,255,0.16)]"
              >
                {groups.map((g) => {
                  const active = g.id === activeGroupKey;
                  return (
                    <button
                      key={g.id}
                      type="button"
                      title={`${g.name}（双击重命名）`}
                      aria-label={g.name}
                      aria-current={active ? 'true' : undefined}
                      onClick={() => setActiveGroup(g.id)}
                      onDoubleClick={() => setGroupDialog({ mode: 'rename', group: g })}
                      className="group flex h-5 items-center justify-center rounded-full px-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                    >
                      <span
                        className={`block h-1.5 rounded-full transition-all duration-300 ${
                          active
                            ? 'w-6 bg-white shadow-[0_1px_6px_rgba(15,40,70,0.5)]'
                            : 'w-1.5 bg-white/45 group-hover:bg-white/85'
                        }`}
                      />
                    </button>
                  );
                })}
                <span className="ml-1.5 text-xs font-medium tracking-wide text-white [text-shadow:0_1px_2px_rgba(8,30,55,0.65)]">
                  {activeGroup?.name}
                </span>
              </div>
            </div>
          </Portal>
        ) : null}
      </div>

      {/* 展开的文件夹以悬浮面板形式锚定在图标附近，不占用网格/页面布局 */}
      {roots
        .filter((n) => n.type === 'folder' && n.isExpanded)
        .map((folder) => (
          <FolderGroup
            key={folder.id}
            folder={folder}
            children={childrenOf.get(folder.id) ?? []}
            onOpen={openNode}
            onToggleFolder={toggleFolderSolo}
            onContextMenu={(n, x, y) => setMenu({ node: n, x, y })}
            onBlankContextMenu={(f, x, y) => {
              setMenu(null);
              setBlankMenu({ x, y, scope: 'folder', folder: f });
            }}
            editMode={editMode}
            onQuickDelete={quickDelete}
          />
        ))}

      {/* 拖拽落点提示：整格虚线边框（盒子大小）+ 图标虚影（图标位置） */}
      <Portal>
        <div
          ref={dropHintRef}
          aria-hidden
          data-drop-hint=""
          className="pointer-events-none fixed z-[60] transition-opacity duration-150"
          style={{ left: -9999, top: -9999, opacity: 0 }}
        >
          <div
            data-drop-hint-frame=""
            className="absolute inset-0 rounded-2xl border-2 border-dashed border-white/90 bg-slate-900/20 shadow-[0_0_0_1px_rgba(15,23,42,0.35),inset_0_0_0_1px_rgba(15,23,42,0.2)]"
          />
          <div ref={dropGhostRef} data-drop-hint-ghost="" className="absolute opacity-40">
            {activeNode &&
              (activeNode.type === 'widget' ? (
                <WidgetDragPreview node={activeNode} mark={false} />
              ) : (
                <TileContent
                  node={activeNode}
                  childNodes={childrenOf.get(activeNode.id)}
                  onToggleFolder={() => undefined}
                  iconOnly
                />
              ))}
          </div>
        </div>
      </Portal>

      <Portal>
        <DragOverlay dropAnimation={null}>
          {activeNode &&
            (activeNode.type === 'widget' ? (
              // 组件：浮起与组件真实尺寸一致的卡片本体，而不是默认图标
              <WidgetDragPreview node={activeNode} />
            ) : (
              // 普通图标：浮起的本体同样带整格虚线边框（盒子大小 = 图标 + 名称区域），
              // 配合原位与落点的虚影，拖动全程都能看清盒子边界与图标在盒中的位置
              <div
                data-drag-ghost=""
                className={`pointer-events-none flex h-full w-full rounded-2xl border-2 border-dashed border-white/90 bg-slate-900/20 shadow-[0_18px_30px_-14px_rgba(4,18,38,0.65),0_0_0_1px_rgba(15,23,42,0.3)] ${
                  isList ? 'items-center justify-start px-3' : 'items-start justify-center'
                }`}
              >
                <TileContent
                  node={activeNode}
                  childNodes={childrenOf.get(activeNode.id)}
                  onToggleFolder={() => undefined}
                  iconOnly
                  dragging
                />
              </div>
            ))}
        </DragOverlay>
      </Portal>

      {menu && menu.node.type === 'widget' ? (
        <WidgetContextMenu
          node={menu.node}
          x={menu.x}
          y={menu.y}
          editMode={editMode}
          onClose={closeMenu}
          onSetSize={(size) => updateWidgetConfig(menu.node, { size })}
          onOpenDetail={() => openWidgetDetail(menu.node)}
          onDelete={() => void removeNode(menu.node.id)}
          onToggleEditMode={() => {
            setEditMode((v) => !v);
            setMenu(null);
          }}
        />
      ) : menu && (
        <ContextMenu
          node={menu.node}
          x={menu.x}
          y={menu.y}
          onClose={closeMenu}
          onEdit={() => {
            setEditing(menu.node);
            setMenu(null);
          }}
          editMode={editMode}
          onToggleEditMode={() => {
            setEditMode((v) => !v);
            setMenu(null);
          }}
          onOpenUrl={openLinkUrl}
          onUngroup={
            menu.node.type === 'folder'
              ? () => {
                  void ungroupFolder(menu.node.id);
                  setMenu(null);
                }
              : undefined
          }
          onMergeFolder={
            menu.node.type === 'link' &&
            menu.node.parentId === null &&
            roots.some((n) => n.type === 'link' && n.id !== menu.node.id)
              ? () => {
                  setMerging(menu.node);
                  setMenu(null);
                }
              : undefined
          }
          onDelete={() => {
            // 子节点由服务端在同一事务内提升到根级并重排，避免孤儿或部分成功
            void removeNode(menu.node.id);
            setMenu(null);
          }}
        />
      )}

      {blankMenu && (
        <BlankMenu
          x={blankMenu.x}
          y={blankMenu.y}
          freeLayout={freeLayout}
          onToggleFreeLayout={() => void saveSettings({ freeLayout: !freeLayout })}
          onClose={() => setBlankMenu(null)}
          onArrange={() => {
            if (blankMenu.scope === 'root') arrangeList(roots, null);
            else arrangeList(childrenOf.get(blankMenu.folder.id) ?? [], blankMenu.folder.id);
          }}
        />
      )}

      {pickerOpen && (
        <Suspense fallback={null}>
          <AddIconDialog
            open
            onClose={() => setPickerOpen(false)}
            onCustom={() => {
              setPickerOpen(false);
              setAdding(true);
            }}
            onAddWidget={(kind) => void addWidget(kind)}
          />
        </Suspense>
      )}
      {adding && (
        <Suspense fallback={null}>
          <NodeDialog
            open
            onClose={() => setAdding(false)}
            onBrowse={() => {
              setAdding(false);
              setPickerOpen(true);
            }}
          />
        </Suspense>
      )}
      {editing && (
        <Suspense fallback={null}>
          <NodeDialog open node={editing} onClose={() => setEditing(null)} />
        </Suspense>
      )}
      <GroupDialog
        open={groupDialog !== null}
        mode={groupDialog?.mode === 'rename' ? 'rename' : 'create'}
        initialName={
          groupDialog?.mode === 'rename' ? groupDialog.group.name : nextGroupName(groups)
        }
        onConfirm={async (name) => {
          if (groupDialog?.mode === 'rename') return renameGroup(groupDialog.group.id, name);
          const id = await addGroup(name);
          return id !== null;
        }}
        onClose={() => setGroupDialog(null)}
      />
      {weatherDetail && nodes.some((n) => n.id === weatherDetail.id) && (
        <Suspense fallback={null}>
          <WeatherDetailDialog
            open
            onClose={() => setWeatherDetail(null)}
            node={nodes.find((n) => n.id === weatherDetail.id)!}
            onUpdateConfig={(config) => updateWidgetConfig(weatherDetail, config)}
          />
        </Suspense>
      )}
      {calendarOpen && (
        <Suspense fallback={null}>
          <CalendarDetailDialog
            open
            initialDay={calendarInitialDate}
            onClose={() => setCalendarOpen(false)}
          />
        </Suspense>
      )}
      {merging && (
        <MergeFolderDialog
          source={merging}
          candidates={mergeCandidates}
          onClose={() => setMerging(null)}
          onPick={(target) => {
            const source = merging;
            setMerging(null);
            void (async () => {
              const folder = await groupNodes(source.id, target.id);
              if (folder) setEditing(folder);
            })();
          }}
        />
      )}
    </DndContext>
  );
}
