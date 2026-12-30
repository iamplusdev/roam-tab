/**
 * @roamtab/shared — 前后端共享领域类型
 * 对应《RoamTab 技术方案（v0.2 收敛版）》第 3 节
 */

/** 混合逻辑时钟：物理毫秒 + 逻辑计数 + 设备 ID，保证多端全序 */
export interface HLC {
  p: number;
  c: number;
  id: string;
}

export type NodeType = 'link' | 'folder' | 'widget';
export type IconType = 'favicon' | 'builtin' | 'upload';
/** 小组件类型：天气（Open-Meteo）/ 日历（公历农历干支黄历） */
export type WidgetType = 'weather' | 'calendar';
/** 小组件尺寸：1×1、2×2、4×2（单位：网格列 × 网格行） */
export type WidgetSize = '1x1' | '2x2' | '4x2';
export const WIDGET_SIZES: WidgetSize[] = ['1x1', '2x2', '4x2'];
export const WIDGET_SIZE_SPAN: Record<WidgetSize, { cols: number; rows: number }> = {
  '1x1': { cols: 1, rows: 1 },
  '2x2': { cols: 2, rows: 2 },
  '4x2': { cols: 4, rows: 2 },
};
export interface WidgetConfig {
  size?: WidgetSize;
  /** 天气城市名称（默认北京，可由城市搜索切换） */
  city?: string;
  latitude?: number;
  longitude?: number;
}

export function isWidgetType(value: unknown): value is WidgetType {
  return value === 'weather' || value === 'calendar';
}

/** 规范化组件配置：仅保留合法尺寸、城市名与经纬度 */
export function normalizeWidgetConfig(raw: unknown): WidgetConfig | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const out: WidgetConfig = {};
  if (WIDGET_SIZES.includes(obj.size as WidgetSize)) out.size = obj.size as WidgetSize;
  if (typeof obj.city === 'string' && obj.city.trim()) out.city = obj.city.trim().slice(0, 60);
  if (typeof obj.latitude === 'number' && Number.isFinite(obj.latitude) && Math.abs(obj.latitude) <= 90) {
    out.latitude = obj.latitude;
  }
  if (typeof obj.longitude === 'number' && Number.isFinite(obj.longitude) && Math.abs(obj.longitude) <= 180) {
    out.longitude = obj.longitude;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
/** 链接地址的网络范围：外网IPv4 / 外网IPv6 / 局域网 / 组网（Tailscale、ZeroTier 等） */
export type NetworkScope = 'public4' | 'public6' | 'lan' | 'mesh';
/** 旧版通用的“外网”范围：仅用于兼容历史数据与旧客户端，读取时按地址归类为 public4 / public6 */
export type LegacyNetworkScope = 'public';

/** 按网络范围保存的多地址表（每个范围最多一个地址） */
export type NodeUrls = Partial<Record<NetworkScope, string>>;

/** 设置中的网络配置：各网络范围下 NAS / 宿主机的访问基础地址（空串表示未配置） */
export type NetworkAddresses = Record<NetworkScope, string>;

/** 网络配置默认值（全部留空） */
export const DEFAULT_NETWORK_ADDRESSES: NetworkAddresses = {
  public4: '',
  public6: '',
  lan: '',
  mesh: '',
};

/** 图标分组（首页的一页图标）：一个分组对应一组根级图标，可用滚轮切换 */
export interface IconGroup {
  id: string;
  name: string;
}

export const DEFAULT_GROUP_ID = 'default';

export interface Node {
  id: string;
  type: NodeType;
  parentId: string | null;
  orderIndex: number;
  name: string;
  /** 所属图标分组（仅根级节点有意义；缺省视为默认分组） */
  groupId?: string;

  // link 专有 —— url 为当前主地址（单机打开时使用），urls 可同时保存多个网络范围的地址
  url?: string;
  /** 地址网络范围（仅作为录入提示与分类，不限制实际访问） */
  network?: NetworkScope;
  /** 同一图标的多范围地址：外网IPv4 / 外网IPv6 / 局域网 / 组网，可分别打开或复制 */
  urls?: NodeUrls;
  iconType?: IconType;
  iconUrl?: string;
  iconName?: string;
  iconRef?: string;

  // folder 专有
  isExpanded?: boolean;

  // widget 专有
  widgetType?: WidgetType;
  widgetConfig?: WidgetConfig;

  // 同步与生命周期
  hlc: HLC;
  createdAt: number;
  deleted?: boolean;
  deletedAt?: number;
}

export interface Discovery {
  containerId: string;
  name: string;
  ports: Array<{
    private: number;
    public?: number;
    type: 'tcp' | 'udp';
  }>;
  discoveredAt: number;
}

export interface FolderOrder {
  folderId: string;
  ids: string[];
  hlc: HLC;
}

export interface Tombstone {
  nodeId: string;
  hlc: HLC;
  deletedAt: number;
}

export interface ConflictLog {
  nodeId: string;
  field?: keyof Node;
  local: HLC;
  remote: HLC;
  resolution: 'local' | 'remote' | 'structure';
  detectedAt: number;
}

export interface SyncMeta {
  schemaVersion: 1;
  deviceId: string;
  hlc: HLC;
  baseETag?: string;
  lastSyncedAt?: number;
}

export interface SearchEngine {
  id: string;
  name: string;
  urlTemplate: string;
  icon?: string;
}

export interface WebDavSettings {
  url: string;
  username: string;
  remotePath: string;
  enabled: boolean;
}

export type WallpaperPreset = 'snow' | 'dawn' | 'dusk' | 'ocean' | 'plain';
export type IconShape = 'rounded' | 'circle';
/** 图标背景模式：auto 跟随各图标自带背景，custom 使用统一自定义背景（可调为透明） */
export type IconBackgroundMode = 'auto' | 'custom';
export type ClockFont = 'default' | 'harmony' | 'serif' | 'mono';
export type SidebarPosition = 'left' | 'right';

export const DEFAULT_WEBDAV: WebDavSettings = {
  url: '',
  username: '',
  remotePath: 'roamtab/nodes.json',
  enabled: false,
};

export interface Settings {
  activeEngineId: string;
  engines: SearchEngine[];
  theme: 'light' | 'dark' | 'system';
  /** 主题色（十六进制），用于主要交互控件 */
  accentColor: string;
  layout: 'grid' | 'list';
  /** 自由布局：允许把图标拖到任意空白格子并保留空位；关闭时图标始终紧凑排列 */
  freeLayout: boolean;
  /** 极简模式：隐藏图标网格，仅保留时钟与搜索框 */
  minimal: boolean;
  /** 底部显示一言 */
  showQuote: boolean;
  /** 底部显示分组切换（指示点与当前分组名） */
  showGroupSwitcher: boolean;
  /** 图标分组列表（至少包含一个分组；节点通过 groupId 归属，缺省为默认分组） */
  groups: IconGroup[];
  /** 新标签页打开行为 */
  open: {
    searchNewTab: boolean;
    iconNewTab: boolean;
  };
  search: {
    /** 显示搜索栏 */
    show: boolean;
    /** 是否显示搜索框左侧的引擎切换按钮 */
    showEngineSwitcher: boolean;
    /** 记录并展示搜索历史（仅本设备 localStorage） */
    showHistory: boolean;
    /** 搜索框最大宽度（px） */
    width: number;
    /** 搜索框高度（px） */
    height: number;
    /** 搜索框圆角（px） */
    radius: number;
    /** 搜索框背景不透明度（0.15–1） */
    opacity: number;
  };
  icons: {
    /** 图标边长（px） */
    size: number;
    shape: IconShape;
    /** 图标圆角（px，圆形形状时忽略） */
    radius: number;
    /** 图标不透明度（0.2–1） */
    opacity: number;
    /** 图标背景模式 */
    background: IconBackgroundMode;
    /** 自定义背景色（十六进制） */
    backgroundColor: string;
    /** 图标背景不透明度（0–1，0 表示完全透明） */
    backgroundOpacity: number;
    /** 图标横向间距（px） */
    gapX: number;
    /** 图标纵向间距（px） */
    gapY: number;
    /** 横纵间距同步 */
    gapSync: boolean;
    /** 是否显示图标名称 */
    showLabel: boolean;
    labelSize: number;
    labelColor: string;
    /** 图标区域最大宽度 */
    maxWidth: number;
    maxWidthUnit: 'px' | '%';
  };
  clock: {
    show: boolean;
    showMonthDay: boolean;
    showWeekday: boolean;
    showLunar: boolean;
    use24h: boolean;
    showSeconds: boolean;
    bold: boolean;
    size: number;
    font: ClockFont;
    /** 十六进制颜色或 'gradient' */
    color: string;
  };
  wallpaper: {
    preset: WallpaperPreset;
    /** 自定义背景图 URL（非空时优先于预设） */
    imageUrl: string;
    /** 遮罩浓度（0–80） */
    overlay: number;
    /** 模糊度（px，0–20） */
    blur: number;
  };
  sidebar: {
    show: boolean;
    position: SidebarPosition;
    autoHide: boolean;
    opacity: number;
    width: number;
  };
  /** 网络配置：各网络范围的 NAS / 宿主机基础地址，用于网络检测与添加图标自动补全 */
  network: NetworkAddresses;
  webdav?: WebDavSettings;
  sync: {
    intervalMs: number;
  };
}

/** 部分更新设置时的入参：嵌套字段可只传需要修改的键 */
export type SettingsPatch = Partial<
  Omit<Settings, 'search' | 'icons' | 'clock' | 'wallpaper' | 'sidebar' | 'sync' | 'webdav' | 'open' | 'network'>
> & {
  open?: Partial<Settings['open']>;
  search?: Partial<Settings['search']>;
  icons?: Partial<Settings['icons']>;
  clock?: Partial<Settings['clock']>;
  wallpaper?: Partial<Settings['wallpaper']>;
  sidebar?: Partial<Settings['sidebar']>;
  network?: Partial<NetworkAddresses>;
  sync?: Partial<Settings['sync']>;
  webdav?: Partial<WebDavSettings>;
  webdavPassword?: string;
};

/** 本地备份快照的摘要与内容 */
export interface BackupSummary {
  id: string;
  createdAt: number;
  nodeCount: number;
}

export interface BackupPayload {
  nodes: Node[];
  settings: Settings;
}

/** 同步快照（nodes.json 的内容） */
export interface SyncSnapshot {
  meta: SyncMeta;
  nodes: Node[];
  tombstones: Tombstone[];
  orders: FolderOrder[];
  conflicts: ConflictLog[];
}

/** 导入 / 导出文件格式 */
export interface ExportBundle {
  schemaVersion: 1;
  exportedAt: number;
  nodes: Node[];
  settings: Settings;
}

export const DEFAULT_SETTINGS: Settings = {
  activeEngineId: 'baidu',
  engines: [
    { id: 'baidu', name: '百度', urlTemplate: 'https://www.baidu.com/s?wd=%s' },
    { id: 'bing', name: '必应', urlTemplate: 'https://www.bing.com/search?q=%s' },
    { id: 'google', name: 'Google', urlTemplate: 'https://www.google.com/search?q=%s' },
  ],
  theme: 'light',
  accentColor: '#2f7cf6',
  layout: 'grid',
  freeLayout: true,
  minimal: false,
  showQuote: true,
  showGroupSwitcher: true,
  groups: [{ id: DEFAULT_GROUP_ID, name: '主页' }],
  open: { searchNewTab: true, iconNewTab: true },
  search: {
    show: true,
    showEngineSwitcher: true,
    showHistory: true,
    width: 460,
    height: 44,
    radius: 22,
    opacity: 0.4,
  },
  icons: {
    // 默认值按 iTab 的紧凑网格调校：46px 图标 + 8px 间距，1100px 宽下每行最多 16 个图标
    size: 46,
    shape: 'rounded',
    radius: 12,
    opacity: 1,
    background: 'auto',
    backgroundColor: '#ffffff',
    backgroundOpacity: 1,
    gapX: 8,
    gapY: 8,
    gapSync: true,
    showLabel: true,
    labelSize: 12,
    labelColor: '#ffffff',
    maxWidth: 1100,
    maxWidthUnit: 'px',
  },
  clock: {
    show: true,
    showMonthDay: true,
    showWeekday: true,
    showLunar: true,
    use24h: true,
    showSeconds: false,
    bold: false,
    size: 72,
    font: 'default',
    color: '#ffffff',
  },
  wallpaper: { preset: 'snow', imageUrl: '', overlay: 5, blur: 0 },
  sidebar: { show: true, position: 'right', autoHide: false, opacity: 1, width: 56 },
  network: { ...DEFAULT_NETWORK_ADDRESSES },
  sync: { intervalMs: 30_000 },
};

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const HEX_COLOR = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** 清洗设置补丁中的数值/枚举，防止越界或非法值写入 */
export function sanitizeSettingsPatch(patch: SettingsPatch): SettingsPatch {
  const out: SettingsPatch = { ...patch };

  if (out.open) {
    const next = { ...out.open };
    if (typeof next.searchNewTab !== 'boolean') delete next.searchNewTab;
    if (typeof next.iconNewTab !== 'boolean') delete next.iconNewTab;
    out.open = next;
  }

  if (out.search) {
    const next = { ...out.search };
    if (typeof next.show !== 'boolean') delete next.show;
    if (typeof next.showEngineSwitcher !== 'boolean') delete next.showEngineSwitcher;
    if (typeof next.showHistory !== 'boolean') delete next.showHistory;
    if (typeof next.width === 'number' && Number.isFinite(next.width)) next.width = clamp(Math.round(next.width), 280, 720);
    else delete next.width;
    if (typeof next.height === 'number' && Number.isFinite(next.height)) next.height = clamp(Math.round(next.height), 36, 64);
    else delete next.height;
    if (typeof next.radius === 'number' && Number.isFinite(next.radius)) next.radius = clamp(Math.round(next.radius), 0, 32);
    else delete next.radius;
    if (typeof next.opacity === 'number' && Number.isFinite(next.opacity)) next.opacity = round2(clamp(next.opacity, 0.15, 1));
    else delete next.opacity;
    out.search = next;
  }

  if (out.icons) {
    const next = { ...out.icons };
    if (typeof next.size === 'number' && Number.isFinite(next.size)) next.size = clamp(Math.round(next.size), 32, 96);
    else delete next.size;
    if (next.shape && !['rounded', 'circle'].includes(next.shape)) delete next.shape;
    if (typeof next.radius === 'number' && Number.isFinite(next.radius)) next.radius = clamp(Math.round(next.radius), 0, 32);
    else delete next.radius;
    if (typeof next.opacity === 'number' && Number.isFinite(next.opacity)) next.opacity = round2(clamp(next.opacity, 0.2, 1));
    else delete next.opacity;
    if (next.background && !['auto', 'custom'].includes(next.background)) delete next.background;
    if (typeof next.backgroundColor !== 'string' || !HEX_COLOR.test(next.backgroundColor)) delete next.backgroundColor;
    if (typeof next.backgroundOpacity === 'number' && Number.isFinite(next.backgroundOpacity)) {
      next.backgroundOpacity = round2(clamp(next.backgroundOpacity, 0, 1));
    } else {
      delete next.backgroundOpacity;
    }
    if (typeof next.gapX === 'number' && Number.isFinite(next.gapX)) next.gapX = clamp(Math.round(next.gapX), 4, 64);
    else delete next.gapX;
    if (typeof next.gapY === 'number' && Number.isFinite(next.gapY)) next.gapY = clamp(Math.round(next.gapY), 4, 64);
    else delete next.gapY;
    if (typeof next.gapSync !== 'boolean') delete next.gapSync;
    if (typeof next.showLabel !== 'boolean') delete next.showLabel;
    if (typeof next.labelSize === 'number' && Number.isFinite(next.labelSize)) next.labelSize = clamp(Math.round(next.labelSize), 10, 20);
    else delete next.labelSize;
    if (typeof next.labelColor !== 'string' || !HEX_COLOR.test(next.labelColor)) delete next.labelColor;
    if (typeof next.maxWidth === 'number' && Number.isFinite(next.maxWidth)) {
      const unit = next.maxWidthUnit === '%' ? '%' : 'px';
      next.maxWidth = unit === '%' ? clamp(Math.round(next.maxWidth), 30, 100) : clamp(Math.round(next.maxWidth), 400, 2400);
    } else {
      delete next.maxWidth;
    }
    if (next.maxWidthUnit && !['px', '%'].includes(next.maxWidthUnit)) delete next.maxWidthUnit;
    out.icons = next;
  }

  if (out.clock) {
    const next = { ...out.clock };
    for (const key of ['show', 'showMonthDay', 'showWeekday', 'showLunar', 'use24h', 'showSeconds', 'bold'] as const) {
      if (typeof next[key] !== 'boolean') delete next[key];
    }
    if (typeof next.size === 'number' && Number.isFinite(next.size)) next.size = clamp(Math.round(next.size), 44, 120);
    else delete next.size;
    if (next.font && !['default', 'harmony', 'serif', 'mono'].includes(next.font)) delete next.font;
    if (typeof next.color !== 'string' || (next.color !== 'gradient' && !HEX_COLOR.test(next.color))) delete next.color;
    // 旧版字段在归一化后不再保留
    delete (next as Record<string, unknown>).showDate;
    out.clock = next;
  }

  if (out.wallpaper) {
    const next = { ...out.wallpaper };
    if (next.preset && !['snow', 'dawn', 'dusk', 'ocean', 'plain'].includes(next.preset)) delete next.preset;
    if (typeof next.imageUrl !== 'string') delete next.imageUrl;
    if (typeof next.overlay === 'number' && Number.isFinite(next.overlay)) next.overlay = clamp(Math.round(next.overlay), 0, 80);
    else delete next.overlay;
    if (typeof next.blur === 'number' && Number.isFinite(next.blur)) next.blur = clamp(Math.round(next.blur), 0, 20);
    else delete next.blur;
    out.wallpaper = next;
  }

  if (out.sidebar) {
    const next = { ...out.sidebar };
    if (typeof next.show !== 'boolean') delete next.show;
    if (next.position && !['left', 'right'].includes(next.position)) delete next.position;
    if (typeof next.autoHide !== 'boolean') delete next.autoHide;
    if (typeof next.opacity === 'number' && Number.isFinite(next.opacity)) next.opacity = round2(clamp(next.opacity, 0.15, 1));
    else delete next.opacity;
    if (typeof next.width === 'number' && Number.isFinite(next.width)) next.width = clamp(Math.round(next.width), 48, 72);
    else delete next.width;
    out.sidebar = next;
  }

  if (out.layout && !['grid', 'list'].includes(out.layout)) delete out.layout;
  if (out.theme && !['light', 'dark', 'system'].includes(out.theme)) delete out.theme;
  if (out.accentColor !== undefined && (typeof out.accentColor !== 'string' || !HEX_COLOR.test(out.accentColor))) {
    delete out.accentColor;
  }
  if (out.minimal !== undefined && typeof out.minimal !== 'boolean') delete out.minimal;
  if (out.freeLayout !== undefined && typeof out.freeLayout !== 'boolean') delete out.freeLayout;
  if (out.showQuote !== undefined && typeof out.showQuote !== 'boolean') delete out.showQuote;
  if (out.showGroupSwitcher !== undefined && typeof out.showGroupSwitcher !== 'boolean') {
    delete out.showGroupSwitcher;
  }

  if (out.groups !== undefined) {
    if (Array.isArray(out.groups)) {
      const seen = new Set<string>();
      const groups: IconGroup[] = [];
      for (const raw of out.groups) {
        if (!raw || typeof raw !== 'object') continue;
        const id = typeof raw.id === 'string' ? raw.id.trim() : '';
        const name = typeof raw.name === 'string' ? raw.name.trim() : '';
        if (!id || !name || seen.has(id)) continue;
        seen.add(id);
        groups.push({ id: id.slice(0, 64), name: name.slice(0, 30) });
        if (groups.length >= 20) break;
      }
      if (groups.length > 0) out.groups = groups;
      else delete out.groups;
    } else {
      delete out.groups;
    }
  }

  if (out.network !== undefined) {
    if (out.network && typeof out.network === 'object' && !Array.isArray(out.network)) {
      const source = out.network as Record<string, unknown>;
      const next: Partial<NetworkAddresses> = {};
      for (const scope of NETWORK_SCOPES) {
        if (scope in source && typeof source[scope] === 'string') {
          next[scope] = (source[scope] as string).trim().slice(0, 300);
        }
      }
      out.network = next;
    } else {
      delete out.network;
    }
  }

  if (out.sync && typeof out.sync.intervalMs === 'number' && Number.isFinite(out.sync.intervalMs)) {
    out.sync = { ...out.sync, intervalMs: clamp(Math.round(out.sync.intervalMs), 10_000, 3_600_000) };
  }
  return out;
}

/** 兼容旧版设置字段（openMode / clock.showDate），转换为当前模型后再合并 */
export function normalizeLegacySettingsPatch(raw: unknown): SettingsPatch {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const copy = { ...(raw as Record<string, unknown>) };
  if (copy.openMode !== undefined && copy.open === undefined) {
    const newTab = copy.openMode === 'newTab';
    copy.open = { searchNewTab: newTab, iconNewTab: newTab };
  }
  const rawClock = copy.clock;
  if (rawClock && typeof rawClock === 'object' && !Array.isArray(rawClock)) {
    const clock = { ...(rawClock as Record<string, unknown>) };
    if (clock.showMonthDay === undefined && clock.showWeekday === undefined && typeof clock.showDate === 'boolean') {
      clock.showMonthDay = clock.showDate;
      clock.showWeekday = clock.showDate;
    }
    copy.clock = clock;
  }
  // 旧版把首个分组命名为「默认分组」，升级后统一显示为「主页」
  if (Array.isArray(copy.groups)) {
    copy.groups = (copy.groups as unknown[]).map((g) => {
      if (g && typeof g === 'object') {
        const group = { ...(g as Record<string, unknown>) };
        if (group.id === DEFAULT_GROUP_ID && group.name === '默认分组') group.name = '主页';
        return group;
      }
      return g;
    });
  }
  // 旧版 icons.size 范围 36–72、search.width 420 等均落在新范围内，无需转换
  return copy as SettingsPatch;
}

/** 以现有设置为基线合并补丁（嵌套对象逐键合并），前后端共用同一套语义 */
export function mergeSettings(current: Settings, rawPatch: SettingsPatch): Settings {
  const patch = sanitizeSettingsPatch(rawPatch);
  const obj = <T extends object>(v: unknown): Partial<T> =>
    v && typeof v === 'object' && !Array.isArray(v) ? (v as Partial<T>) : {};

  const next: Settings = {
    activeEngineId: patch.activeEngineId ?? current.activeEngineId,
    engines: Array.isArray(patch.engines) && patch.engines.length > 0 ? patch.engines : current.engines,
    theme: patch.theme ?? current.theme,
    accentColor: patch.accentColor ?? current.accentColor,
    layout: patch.layout ?? current.layout,
    minimal: patch.minimal ?? current.minimal,
    freeLayout: patch.freeLayout ?? current.freeLayout ?? true,
    showQuote: patch.showQuote ?? current.showQuote,
    showGroupSwitcher: patch.showGroupSwitcher ?? current.showGroupSwitcher ?? true,
    groups:
      Array.isArray(patch.groups) && patch.groups.length > 0
        ? patch.groups
        : Array.isArray(current.groups) && current.groups.length > 0
          ? current.groups
          : DEFAULT_SETTINGS.groups,
    open: { ...current.open, ...obj<Settings['open']>(patch.open) },
    search: { ...current.search, ...obj<Settings['search']>(patch.search) },
    icons: { ...current.icons, ...obj<Settings['icons']>(patch.icons) },
    clock: { ...current.clock, ...obj<Settings['clock']>(patch.clock) },
    wallpaper: { ...current.wallpaper, ...obj<Settings['wallpaper']>(patch.wallpaper) },
    sidebar: { ...current.sidebar, ...obj<Settings['sidebar']>(patch.sidebar) },
    network: {
      ...DEFAULT_NETWORK_ADDRESSES,
      ...(current.network ?? {}),
      ...obj<Partial<NetworkAddresses>>(patch.network),
    },
    sync: { ...current.sync, ...obj<Settings['sync']>(patch.sync) },
  };

  if (patch.webdav !== undefined) {
    const { password: _password, ...clean } = patch.webdav as Partial<WebDavSettings> & { password?: string };
    next.webdav = { ...(current.webdav ?? DEFAULT_WEBDAV), ...clean };
  } else if (current.webdav) {
    next.webdav = current.webdav;
  }

  if (!next.engines.some((e) => e.id === next.activeEngineId)) {
    next.activeEngineId = next.engines[0].id;
  }
  return next;
}

export const NETWORK_SCOPES: NetworkScope[] = ['public4', 'public6', 'lan', 'mesh'];

const KNOWN_SCOPES = new Set<string>(NETWORK_SCOPES);

/** 判断是否为当前版本支持的网络范围（不含已废弃的旧版 'public'） */
export function isNetworkScope(v: unknown): v is NetworkScope {
  return typeof v === 'string' && KNOWN_SCOPES.has(v);
}

/** 提取主机名（去掉 IPv6 字面量的方括号），解析失败返回空串 */
function hostnameOf(url: string): string {
  const text = url.trim();
  if (!text) return '';
  try {
    return new URL(/^[a-zA-Z][a-zA-Z\d+.-]*:\/\//.test(text) ? text : `http://${text}`)
      .hostname.toLowerCase()
      .replace(/^\[|\]$/g, '');
  } catch {
    return '';
  }
}

/** 是否 IPv6 字面量主机（去掉方括号后仍含冒号） */
function isIpv6Host(host: string): boolean {
  return host.includes(':');
}

/** 外网地址归属：IPv6 字面量归外网V6，其余（IPv4 / 域名）归外网V4 */
export function publicScopeOfUrl(url: string): 'public4' | 'public6' {
  return isIpv6Host(hostnameOf(url)) ? 'public6' : 'public4';
}

/**
 * 归一化网络范围：
 * - 新范围（public4 / public6 / lan / mesh）原样返回；
 * - 旧版通用外网 'public' 按地址归为 public4 / public6（无地址时归 public4）；
 * - 其他值返回 undefined。
 */
export function normalizeNetworkScope(v: unknown, url?: string): NetworkScope | undefined {
  if (isNetworkScope(v)) return v;
  if (v === 'public') return url ? publicScopeOfUrl(url) : 'public4';
  return undefined;
}

/**
 * 规范化链接地址：
 * - 缺少协议时按网络范围补全（外网V4 / 外网V6 默认 https://，局域网 / 组网默认 http://）
 * - 仅接受 http/https，校验失败返回 null
 */
export function normalizeLinkUrl(
  raw: string,
  scope: NetworkScope | LegacyNetworkScope = 'public4',
): string | null {
  let text = raw.trim();
  if (!text) return null;
  const privateScope = scope === 'lan' || scope === 'mesh';
  if (text.startsWith('//')) {
    text = `${privateScope ? 'http:' : 'https:'}${text}`;
  } else if (!/^[a-zA-Z][a-zA-Z\d+.-]*:\/\//.test(text)) {
    // 没有 "scheme://" 前缀时按范围补全（nas.local:5000、[240e::1]:8096 这类 host:port 也能正确识别）
    text = `${privateScope ? 'http://' : 'https://'}${text}`;
  }
  try {
    const u = new URL(text);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.hostname) return null;
    const href = u.href;
    const keepSlash = /\/$/.test(text) || Boolean(u.search) || Boolean(u.hash);
    if (!keepSlash && u.pathname === '/') return href.slice(0, -1);
    return href;
  } catch {
    return null;
  }
}

/** 根据主机名推断网络范围（用于编辑旧数据时的默认归类） */
export function detectNetworkScope(url: string): NetworkScope {
  const host = hostnameOf(url);
  if (!host) return 'public4';
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.lan') || host.endsWith('.home')) return 'lan';
  // Tailscale MagicDNS 或 CGNAT 100.64.0.0/10
  if (host.endsWith('.ts.net') || host.endsWith('.tailscale.net')) return 'mesh';
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 100 && b >= 64 && b <= 127) return 'mesh';
    if (a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254)) return 'lan';
    return 'public4';
  }
  if (isIpv6Host(host)) {
    // Tailscale IPv6 fd7a:115c:a1e0::/48；ULA / 链路本地视为内网，其余为公网 IPv6
    if (host.startsWith('fd7a:115c:a1e0:')) return 'mesh';
    if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) return 'lan';
    return 'public6';
  }
  return 'public4';
}

/** 清洗多范围地址表：丢弃空值与非法地址，按各范围规则补全协议；兼容旧版 public 键 */
export function normalizeNodeUrls(input: unknown): NodeUrls | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const source = input as Record<string, unknown>;
  const out: NodeUrls = {};
  for (const scope of NETWORK_SCOPES) {
    const raw = source[scope];
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const normalized = normalizeLinkUrl(raw, scope);
    if (normalized) out[scope] = normalized;
  }
  // 兼容旧数据：urls.public 按地址归入 public4 / public6，已有的新键优先
  const legacy = source.public;
  if (typeof legacy === 'string' && legacy.trim()) {
    const normalized = normalizeLinkUrl(legacy, 'public');
    if (normalized) {
      const scope = publicScopeOfUrl(normalized);
      if (!out[scope]) out[scope] = normalized;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** 把主地址写入其所属范围，返回完整地址表（没有任何地址时为 undefined） */
export function withPrimaryUrl(
  urls: NodeUrls | undefined,
  url: string | undefined,
  network: NetworkScope | LegacyNetworkScope | undefined,
): NodeUrls | undefined {
  const next: NodeUrls = { ...(normalizeNodeUrls(urls) ?? {}) };
  if (url) next[normalizeNetworkScope(network, url) ?? detectNetworkScope(url)] = url;
  return Object.keys(next).length > 0 ? next : undefined;
}

/** 解析图标可用的地址（按外网V4 → 外网V6 → 局域网 → 组网排序）；主地址与同范围项冲突时以主地址为准 */
export function resolveNodeAddresses(
  node: Pick<Node, 'url' | 'network' | 'urls'>,
): Array<{ scope: NetworkScope; url: string }> {
  const map = new Map<NetworkScope, string>();
  const rawUrls = node.urls as Partial<Record<string, unknown>> | undefined;
  if (rawUrls) {
    for (const scope of NETWORK_SCOPES) {
      const value = rawUrls[scope];
      if (typeof value === 'string' && value.trim()) map.set(scope, value.trim());
    }
    // 兼容旧数据：urls.public 按地址归入 public4 / public6
    const legacy = rawUrls.public;
    if (typeof legacy === 'string' && legacy.trim()) {
      const url = legacy.trim();
      const scope = publicScopeOfUrl(url);
      if (!map.has(scope)) map.set(scope, url);
    }
  }
  if (node.url) {
    map.set(normalizeNetworkScope(node.network, node.url) ?? detectNetworkScope(node.url), node.url);
  }
  return NETWORK_SCOPES.filter((scope) => map.has(scope)).map((scope) => ({ scope, url: map.get(scope)! }));
}

/**
 * 统一网络策略：局域网 → 外网V4 → 外网V6 → 组网（最后组网）。
 * 环境判定、探测顺序、地址选择、菜单展示共用这一份顺序，避免各处策略漂移。
 */
export const ADDRESS_PRIORITY: NetworkScope[] = ['lan', 'public4', 'public6', 'mesh'];

/**
 * 归一化网络配置中的基础访问地址：
 * - 缺少协议时按范围补全（外网默认 https://，局域网 / 组网默认 http://）；
 * - 裸 IPv6 地址自动补方括号；
 * - 去掉根路径末尾斜杠，非法地址返回 null。
 */
export function normalizeNetworkBase(raw: string, scope: NetworkScope): string | null {
  let text = raw.trim();
  if (!text) return null;
  if (!/^[a-zA-Z][a-zA-Z\d+.-]*:\/\//.test(text) && !text.startsWith('//')) {
    const slash = text.indexOf('/');
    const authority = slash === -1 ? text : text.slice(0, slash);
    const tail = slash === -1 ? '' : text.slice(slash);
    const colons = (authority.match(/:/g) ?? []).length;
    // 至少两个冒号视为裸 IPv6 字面量（host:port 只有一个冒号，不包裹）
    if (colons >= 2 && !authority.startsWith('[')) text = `[${authority}]${tail}`;
  }
  const normalized = normalizeLinkUrl(text, scope);
  if (!normalized) return null;
  try {
    const u = new URL(normalized);
    if (u.pathname === '/' && !u.search && !u.hash) return normalized.replace(/\/$/, '');
  } catch {
    return null;
  }
  return normalized;
}

/** 读取某网络范围配置的基础地址（归一化后），未配置或非法时返回空串 */
export function configuredNetworkBase(
  network: Partial<NetworkAddresses> | null | undefined,
  scope: NetworkScope,
): string {
  const raw = network?.[scope];
  if (typeof raw !== 'string' || !raw.trim()) return '';
  return normalizeNetworkBase(raw, scope) ?? '';
}

/** 默认选择范围时的优先级：局域网 → 组网 → 外网V4 → 外网V6 */
const CONFIGURED_SCOPE_ORDER: readonly NetworkScope[] = ['lan', 'mesh', 'public4', 'public6'];

/** 找出第一个已配置的网络范围；全部未配置时返回 null */
export function firstConfiguredScope(
  network: Partial<NetworkAddresses> | null | undefined,
): NetworkScope | null {
  for (const scope of CONFIGURED_SCOPE_ORDER) {
    if (configuredNetworkBase(network, scope)) return scope;
  }
  return null;
}

/** 是否填写了任意网络配置地址 */
export function hasNetworkConfig(network: Partial<NetworkAddresses> | null | undefined): boolean {
  return firstConfiguredScope(network) !== null;
}

/**
 * 用网络配置的基础地址与容器已发布端口生成访问地址：
 * - 外网V4 / 外网V6 走子域名反向代理，端口非必填且不自动追加/替换容器端口，配置地址原样返回；
 * - 局域网 / 组网按容器已发布端口补全或替换（端口为协议默认端口 http 80 / https 443 时省略），
 *   基础地址带路径 / 查询 / 锚点（反代场景）时原样返回，由用户继续补充；
 * - 未提供端口时只返回基础地址，剩余部分由用户手动补充。
 */
export function containerAddress(baseRaw: string, scope: NetworkScope, port?: number): string {
  const base = normalizeNetworkBase(baseRaw, scope);
  if (!base) return '';
  // 外网走子域名反代：配置地址本身就是完整访问入口，不要求也不自动拼接容器端口
  if (scope === 'public4' || scope === 'public6') return base;
  try {
    const u = new URL(base);
    if ((u.pathname && u.pathname !== '/') || u.search || u.hash) return base;
    if (!port) return base;
    const defaultPort = u.protocol === 'https:' ? 443 : 80;
    const targetPort = port === defaultPort ? '' : String(port);
    return `${u.protocol}//${u.hostname}${targetPort ? `:${targetPort}` : ''}`;
  } catch {
    return base;
  }
}

/**
 * 按网络配置中已填写的所有范围生成容器默认多网络地址表：
 * 每个范围都用对应配置地址 + 容器已发布端口生成，未配置的范围保持缺省。
 * 仅用于 Docker 容器扫描添加；自定义网址图标的四个范围默认为空。
 */
export function containerUrls(
  network: Partial<NetworkAddresses> | null | undefined,
  port?: number,
): NodeUrls | undefined {
  const out: NodeUrls = {};
  for (const scope of NETWORK_SCOPES) {
    const base = configuredNetworkBase(network, scope);
    if (!base) continue;
    const url = normalizeLinkUrl(containerAddress(base, scope, port), scope);
    if (url) out[scope] = url;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** 环境判定顺序与地址优先级保持一致 */
export const NETWORK_ENV_PRIORITY: readonly NetworkScope[] = ADDRESS_PRIORITY;

/** 各范围最近测得的最快往返延迟；有值的范围视为可达 */
export type NetworkReachability = Partial<Record<NetworkScope, number>>;

/** 按统一优先级，取第一个可达范围作为当前网络环境；全不可达时保守视作外网V4 */
export function detectNetworkEnv(
  reachability?: NetworkReachability | null,
  online = true,
): NetworkScope | 'offline' {
  if (!online) return 'offline';
  for (const scope of NETWORK_ENV_PRIORITY) {
    if (reachability?.[scope] !== undefined) return scope;
  }
  return 'public4';
}

/**
 * 按统一策略挑选图标要打开的地址，保证与当前检测到的网络环境一致：
 * 1. `preferred` 为当前生效的网络环境（手动指定或系统自动检测结果）且图标配置了该范围地址时，必定使用该地址；
 * 2. 已明确当前环境但该图标未配置对应地址时，回退到图标主地址（再按 局域网 → 外网V4 → 外网V6 → 组网 兜底），
 *    不再因为其它范围延迟更低而悄悄切到另一个网络环境；
 * 3. 仅在尚未确定环境（检测中 / 离线）时才按可达性延迟最低挑地址，延迟相同时按同一优先级兜底。
 */
export function pickNodeAddress(
  node: Pick<Node, 'url' | 'network' | 'urls'>,
  preferred?: NetworkScope | 'offline' | null,
  reachability?: NetworkReachability | null,
): { scope: NetworkScope; url: string } | null {
  const addresses = resolveNodeAddresses(node);
  if (addresses.length === 0) return null;

  const hasPreferred = isNetworkScope(preferred);
  if (hasPreferred) {
    const hit = addresses.find((a) => a.scope === preferred);
    if (hit) return hit;
  }

  if (!hasPreferred && reachability && Object.keys(reachability).length > 0) {
    const reachable = addresses
      .filter((a) => reachability![a.scope] !== undefined)
      .sort((a, b) => {
        const diff = reachability![a.scope]! - reachability![b.scope]!;
        return diff !== 0 ? diff : ADDRESS_PRIORITY.indexOf(a.scope) - ADDRESS_PRIORITY.indexOf(b.scope);
      });
    if (reachable.length > 0) return reachable[0]!;
  }

  if (hasPreferred) {
    const primaryScope =
      normalizeNetworkScope(node.network, node.url ?? '') ??
      (node.url ? detectNetworkScope(node.url) : undefined);
    if (primaryScope) {
      const hit = addresses.find((a) => a.scope === primaryScope);
      if (hit) return hit;
    }
  }
  for (const scope of ADDRESS_PRIORITY) {
    const hit = addresses.find((a) => a.scope === scope);
    if (hit) return hit;
  }
  return addresses[0] ?? null;
}

/** 解析 IPv4 为 4 段数字；非法返回 null */
function parseIPv4(text: string): [number, number, number, number] | null {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    nums.push(n);
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

/** 展开 IPv6 为 8 组数字；非法返回 null（支持 :: 压缩与内嵌 IPv4） */
function expandIPv6(text: string): number[] | null {
  if (!text.includes(':') || !/^[0-9a-f:.]+$/.test(text)) return null;
  let value = text;
  const lastColon = value.lastIndexOf(':');
  const embedded = parseIPv4(value.slice(lastColon + 1));
  if (embedded) {
    const hi = ((embedded[0] << 8) | embedded[1]).toString(16);
    const lo = ((embedded[2] << 8) | embedded[3]).toString(16);
    value = `${value.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const halves = value.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const total = head.length + tail.length;
  if (halves.length === 2) {
    if (total > 7) return null;
  } else if (total !== 8) {
    return null;
  }
  const groups = [...head, ...Array<string>(8 - total).fill('0'), ...tail];
  if (groups.length !== 8) return null;
  const out: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    out.push(parseInt(group, 16));
  }
  return out;
}

/** 规范化 IP 文本：去除方括号、端口、IPv4-mapped 前缀与区域 ID；非法返回 null */
export function normalizeIpAddress(raw: string): string | null {
  let text = raw.trim().toLowerCase();
  if (!text) return null;
  if (text.startsWith('[')) {
    const end = text.indexOf(']');
    if (end > 0) text = text.slice(1, end);
  } else if (text.includes(':')) {
    const idx = text.lastIndexOf(':');
    if (idx > 0 && /^\d+$/.test(text.slice(idx + 1)) && parseIPv4(text.slice(0, idx))) {
      text = text.slice(0, idx);
    }
  }
  const zone = text.indexOf('%');
  if (zone !== -1) text = text.slice(0, zone);
  if (text.startsWith('::ffff:')) {
    const mapped = parseIPv4(text.slice(7));
    if (mapped) return mapped.join('.');
  }
  const v4 = parseIPv4(text);
  if (v4) return v4.join('.');
  const v6 = expandIPv6(text);
  if (v6) return v6.map((g) => g.toString(16)).join(':');
  return null;
}

interface ParsedHostIp {
  version: 4 | 6;
  v4?: [number, number, number, number];
  v6?: number[];
}

function parseHostIp(raw: string): ParsedHostIp | null {
  const normalized = normalizeIpAddress(raw);
  if (!normalized) return null;
  const v4 = parseIPv4(normalized);
  if (v4) return { version: 4, v4 };
  const v6 = expandIPv6(normalized);
  if (v6) return { version: 6, v6 };
  return null;
}

/** 读取某范围网络配置中的主机 IP（域名或非法地址返回 null） */
function configuredHostIp(
  network: Partial<NetworkAddresses> | null | undefined,
  scope: NetworkScope,
): ParsedHostIp | null {
  const base = configuredNetworkBase(network, scope);
  if (!base) return null;
  try {
    return parseHostIp(new URL(base).hostname);
  } catch {
    return null;
  }
}

function sameLanIPv4(host: ParsedHostIp, octets: [number, number, number, number]): boolean {
  const h = host.v4;
  if (!h) return false;
  if (h[0] === 10 && octets[0] === 10) return true;
  if (h[0] === 172 && h[1] >= 16 && h[1] <= 31 && octets[0] === 172 && octets[1] === h[1]) return true;
  if (h[0] === 192 && h[1] === 168 && octets[0] === 192 && octets[1] === 168) return octets[2] === h[2];
  return false;
}

/**
 * 根据服务端观测到的客户端 IP 推断当前所处的网络范围：
 * - 与网络配置的局域网主机同网段的私有 IPv4 / IPv6 前缀 → lan；
 * - 100.64.0.0/10（Tailscale 等组网）且配置了组网地址 → mesh；
 * - 公网 IPv4 → public4，公网 IPv6 → public6；
 * - 回环、代理网桥、无法比对的私有地址 → null（回退到浏览器地址探测）。
 */
export function classifyClientIp(
  raw: string,
  network: Partial<NetworkAddresses> | null | undefined,
): NetworkScope | null {
  const normalized = normalizeIpAddress(raw);
  if (!normalized) return null;
  const lan = configuredHostIp(network, 'lan');
  const mesh = configuredHostIp(network, 'mesh');
  const v4 = parseIPv4(normalized);
  if (v4) {
    const [a, b] = v4;
    if (a === 127) return null;
    if (a === 100 && b >= 64 && b <= 127) {
      return configuredNetworkBase(network, 'mesh') ? 'mesh' : null;
    }
    const isPrivate = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
    if (isPrivate) {
      return lan && lan.version === 4 && sameLanIPv4(lan, v4) ? 'lan' : null;
    }
    return 'public4';
  }
  const v6 = expandIPv6(normalized);
  if (!v6) return null;
  if (v6.every((g, i) => (i < 7 ? g === 0 : g === 1))) return null;
  const lead = v6[0]!;
  const samePrefix64 = (host: ParsedHostIp | null): boolean =>
    Boolean(host?.v6 && host.v6.slice(0, 4).every((g, i) => g === v6[i]));
  if (lan && lan.version === 6 && samePrefix64(lan)) return 'lan';
  if (mesh && mesh.version === 6 && samePrefix64(mesh)) return 'mesh';
  if ((lead & 0xfe00) === 0xfc00) return null;
  if ((lead & 0xffc0) === 0xfe80) return configuredNetworkBase(network, 'lan') ? 'lan' : null;
  if ((lead & 0xe000) === 0x2000) return 'public6';
  return null;
}

/** 比较 HLC，返回负数 a<b、0 相等、正数 a>b */
export function cmpHlc(a: HLC, b: HLC): number {
  if (a.p !== b.p) return a.p - b.p;
  if (a.c !== b.c) return a.c - b.c;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export * from './merge-engine';
export * from './hot-sites';
export * from './bookmarks';
