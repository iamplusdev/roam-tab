import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  X,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Info,
  ShieldCheck,
  MousePointerClick,
  Search,
  LayoutGrid,
  Clock3,
  Palette,
  Rows3,
  PanelRight,
  DatabaseBackup,
  RotateCcw,
  Plus,
  Trash2,
  Download,
  Upload,
  Check,
  History,
  Container,
  Network,
} from 'lucide-react';
import type {
  BackupSummary,
  ExportBundle,
  SearchEngine,
  SettingsPatch,
  WallpaperPreset,
} from '@roamtab/shared';
import { DEFAULT_SETTINGS, parseBookmarkHtml } from '@roamtab/shared';
import { useAppStore } from '../store/useAppStore';
import { api } from '../lib/api';
import { WALLPAPER_PRESETS } from './Backdrop';
import { Modal } from './Modal';
import { BuiltinIcon } from './BuiltinIcon';
import { DockerDiscovery } from './DockerDiscovery';
import { NetworkSettings } from './NetworkSettings';
import webPkg from '../../package.json';

interface Props {
  open: boolean;
  onClose: () => void;
  /** 打开时直接定位到的分区（如 #dock / 侧边栏容器入口） */
  initialSection?: SettingsSection;
}

export type SettingsSection =
  | 'open'
  | 'search'
  | 'icons'
  | 'clock'
  | 'appearance'
  | 'layout'
  | 'sidebar'
  | 'network'
  | 'docker'
  | 'backup'
  | 'reset'
  | 'about';

/** 跟随 Vite base path，支持反代子路径部署 */
const LOGO_URL = `${(import.meta.env.BASE_URL || '/').replace(/\/?$/, '/')}logo.svg`;

const NAV: Array<{ id: SettingsSection; label: string; desc: string; icon: typeof Search }> = [
  { id: 'open', label: '打开方式', desc: '图标、搜索结果的打开方式', icon: MousePointerClick },
  { id: 'search', label: '搜索栏', desc: '搜索栏样式、搜索引擎与历史', icon: Search },
  { id: 'icons', label: '图标', desc: '图标样式、图标间距、宽度', icon: LayoutGrid },
  { id: 'clock', label: '时间/日期', desc: '时间显示内容、字体样式', icon: Clock3 },
  { id: 'appearance', label: '主题/壁纸', desc: '深色模式、主题色与壁纸', icon: Palette },
  { id: 'layout', label: '布局', desc: '极简模式、一言与图标排列', icon: Rows3 },
  { id: 'sidebar', label: '侧边栏', desc: '侧边栏位置、是否隐藏、宽度', icon: PanelRight },
  { id: 'network', label: '网络配置', desc: '各网络范围的访问地址，用于探测与添加图标', icon: Network },
  { id: 'docker', label: '容器发现', desc: '发现运行中的 Docker 服务并固定为图标', icon: Container },
  { id: 'backup', label: '备份与恢复', desc: '本地备份、导入导出与 WebDAV 同步', icon: DatabaseBackup },
  { id: 'reset', label: '重置设置', desc: '恢复成默认设置', icon: RotateCcw },
  { id: 'about', label: '关于', desc: 'RoamTab 版本与运行信息', icon: Info },
];

const PRESET_LIST: Array<{ id: WallpaperPreset; label: string }> = [
  { id: 'snow', label: '雪山' },
  { id: 'dawn', label: '晨曦' },
  { id: 'dusk', label: '暮色' },
  { id: 'ocean', label: '深海' },
  { id: 'plain', label: '纯色' },
];

const ACCENT_COLORS = ['#2f7cf6', '#f5b82e', '#ef4444', '#22c55e', '#06b6d4', '#8b5cf6', '#f97316', '#ec4899'];
const LABEL_COLORS = ['#ffffff', '#22c55e', '#06b6d4', '#a855f7', '#facc15', '#fb923c', '#ef4444'];
const ICON_BG_COLORS = ['#ffffff', '#0f172a', '#2f7cf6', '#f5b82e', '#ef4444', '#22c55e'];
const CLOCK_COLORS = ['#ffffff', '#7dd3fc', '#f4a7c3', '#c4b5fd', '#fde68a', '#86efac', 'gradient'];

const ACTION_LABEL: Record<string, string> = {
  pushed: '已推送',
  pulled: '已拉取',
  merged: '已合并',
  unchanged: '无变化',
  skipped: '已跳过',
};

function fmtTime(ts: number | null): string {
  return ts ? new Date(ts).toLocaleString() : '从未';
}

function errMsg(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function presetGradient(preset: WallpaperPreset): string {
  const s = WALLPAPER_PRESETS[preset] ?? WALLPAPER_PRESETS.snow;
  return `linear-gradient(180deg, ${s.from} 0%, ${s.via} 55%, ${s.to} 100%)`;
}

function triggerDownload(blob: Blob, filename: string): void {
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(href);
}

const HEX_COLOR = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/** 滑块类设置：本地即时跟随拖动，结束后防抖提交，避免拖动过程中频繁请求 */
function useDebouncedSetting(value: number, commit: (v: number) => void, delay = 300) {
  const [draft, setDraft] = useState(value);
  const timer = useRef<number | null>(null);
  const commitRef = useRef(commit);
  commitRef.current = commit;

  useEffect(() => {
    setDraft(value);
  }, [value]);

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  const onChange = (v: number) => {
    setDraft(v);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => commitRef.current(v), delay);
  };

  return [draft, onChange] as const;
}

function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="rounded-[18px] border border-slate-200/70 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_10px_28px_-24px_rgba(15,23,42,0.3)] sm:rounded-2xl sm:p-5">
      {title && <h3 className="mb-3 text-sm font-semibold text-slate-800">{title}</h3>}
      {children}
    </section>
  );
}

function Toggle({
  checked,
  onChange,
  disabled = false,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-[26px] w-[44px] shrink-0 items-center rounded-full shadow-[inset_0_1px_2px_rgba(15,23,42,0.12)] transition-colors duration-200 disabled:opacity-40 ${
        checked ? 'bg-accent' : 'bg-slate-300'
      }`}
    >
      <span
        className={`inline-block rounded-full bg-white shadow-[0_1px_3px_rgba(15,23,42,0.28)] transition-transform duration-200 ${
          checked ? 'translate-x-[21px]' : 'translate-x-[3px]'
        }`}
        style={{ width: 20, height: 20 }}
      />
    </button>
  );
}

function Row({
  label,
  desc,
  children,
  stack = false,
}: {
  label: string;
  desc?: string;
  children: ReactNode;
  /** 窄屏下把控件换到下一行（用于颜色色板等较宽的控件，避免挤压说明文字） */
  stack?: boolean;
}) {
  if (stack) {
    return (
      <div className="flex flex-col gap-2.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:py-2">
        <div className="min-w-0">
          <div className="text-sm text-slate-700">{label}</div>
          {desc && <div className="mt-0.5 text-xs leading-relaxed text-slate-400">{desc}</div>}
        </div>
        <div className="shrink-0">{children}</div>
      </div>
    );
  }
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 sm:gap-4 sm:py-2">
      <div className="min-w-0">
        <div className="text-sm text-slate-700">{label}</div>
        {desc && <div className="mt-0.5 text-xs leading-relaxed text-slate-400">{desc}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function Slider({
  min,
  max,
  step = 1,
  value,
  onChange,
  label,
  disabled = false,
}: {
  min: number;
  max: number;
  step?: number;
  value: number;
  onChange: (v: number) => void;
  label: string;
  disabled?: boolean;
}) {
  const pct = max > min ? Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100)) : 0;
  return (
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(Number(e.target.value))}
      aria-label={label}
      style={
        { '--range-track': `linear-gradient(90deg, var(--accent) ${pct}%, #e5eaf1 ${pct}%)` } as CSSProperties
      }
      className="w-32 disabled:cursor-not-allowed disabled:opacity-40 sm:w-40"
    />
  );
}

function Swatches({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  options: string[];
}) {
  const customValue = HEX_COLOR.test(value) ? value : '#ffffff';
  return (
    <div className="flex flex-wrap items-center gap-2">
      {options.map((opt) => {
        const isGradient = opt === 'gradient';
        const active = value === opt;
        return (
          <button
            key={opt}
            type="button"
            title={isGradient ? '渐变' : opt}
            aria-label={isGradient ? '渐变' : `颜色 ${opt}`}
            aria-pressed={active}
            onClick={() => onChange(opt)}
            className={`h-5 w-5 rounded-full ring-offset-2 transition hover:scale-110 ${
              active ? 'ring-2 ring-slate-400' : ''
            }`}
            style={{
              background: isGradient ? 'linear-gradient(90deg,#7dd3fc,#c084fc,#f0abfc,#fda4af)' : opt,
              boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.1)',
            }}
          />
        );
      })}
      <label
        title="自定义颜色"
        className="relative h-5 w-5 cursor-pointer overflow-hidden rounded-full ring-1 ring-slate-200"
        style={{ background: 'conic-gradient(#ef4444,#eab308,#22c55e,#3b82f6,#a855f7,#ef4444)' }}
      >
        <input
          type="color"
          value={customValue}
          onChange={(e) => onChange(e.target.value)}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          aria-label="自定义颜色"
        />
      </label>
    </div>
  );
}

function OptionCard({
  active,
  title,
  desc,
  onClick,
}: {
  active: boolean;
  title: string;
  desc: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`flex-1 rounded-xl border p-4 text-left transition ${
        active
          ? 'border-accent bg-slate-50 ring-1 ring-accent'
          : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
      }`}
    >
      <div className="flex items-center justify-between">
        <span className={`text-sm font-medium ${active ? 'text-accent' : 'text-slate-700'}`}>{title}</span>
        <span
          className={`flex h-4 w-4 items-center justify-center rounded-full border ${
            active ? 'border-accent bg-accent text-white' : 'border-slate-300 bg-white'
          }`}
        >
          {active && <Check size={11} strokeWidth={3} />}
        </span>
      </div>
      <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{desc}</p>
    </button>
  );
}

function Pill({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`rounded-xl border px-3 py-2 text-xs transition ${
        active
          ? 'border-accent font-medium text-accent ring-1 ring-accent'
          : 'border-slate-200 text-slate-500 hover:border-slate-300 hover:bg-slate-50'
      }`}
    >
      {label}
    </button>
  );
}

export function SettingsDialog({ open, onClose, initialSection }: Props) {
  const {
    settings,
    saveSettings,
    resetSettings,
    importBundle,
    syncStatus,
    conflicts,
    syncing,
    lastSyncOutcome,
    refreshSync,
    syncNow,
    loadConflicts,
    error: storeError,
    clearError,
  } = useAppStore();

  const [section, setSection] = useState<SettingsSection>(initialSection ?? 'open');
  const navRef = useRef<HTMLElement>(null);

  // 每次打开时定位到调用方指定的分区（例如侧边栏「容器」入口 → 容器发现）
  useEffect(() => {
    if (open) setSection(initialSection ?? 'open');
  }, [open, initialSection]);

  // 移动端顶部标签栏：切换分区后把当前标签平滑滚动到可视区域中间
  useEffect(() => {
    if (!open) return;
    const raf = requestAnimationFrame(() => {
      navRef.current?.querySelector<HTMLElement>('[data-active-tab="true"]')?.scrollIntoView({
        inline: 'center',
        block: 'nearest',
        behavior: 'smooth',
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [section, open]);

  // WebDAV 表单
  const [url, setUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [remotePath, setRemotePath] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [savingWebdav, setSavingWebdav] = useState(false);
  const [webdavNotice, setWebdavNotice] = useState<string | null>(null);
  const [showConflicts, setShowConflicts] = useState(false);

  // 备份 / 恢复
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const bookmarkInputRef = useRef<HTMLInputElement>(null);
  const [importingBookmarks, setImportingBookmarks] = useState(false);
  const [backups, setBackups] = useState<BackupSummary[]>([]);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  // 自定义搜索引擎
  const [addingEngine, setAddingEngine] = useState(false);
  const [engineName, setEngineName] = useState('');
  const [engineTemplate, setEngineTemplate] = useState('');
  const [engineError, setEngineError] = useState<string | null>(null);

  // 壁纸
  const [wallpaperUrl, setWallpaperUrl] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [wallpaperNotice, setWallpaperNotice] = useState<string | null>(null);
  const [uploadingWallpaper, setUploadingWallpaper] = useState(false);
  const wallpaperFileInputRef = useRef<HTMLInputElement>(null);

  // 重置
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const [iconResetNotice, setIconResetNotice] = useState<string | null>(null);

  const update = (patch: SettingsPatch) => {
    void saveSettings(patch);
  };

  // 滑块草稿（打开时保持响应，拖动结束后防抖提交）
  const [searchWidth, changeSearchWidth] = useDebouncedSetting(settings.search.width, (v) =>
    update({ search: { width: v } }),
  );
  const [searchHeight, changeSearchHeight] = useDebouncedSetting(settings.search.height, (v) =>
    update({ search: { height: v } }),
  );
  const [searchRadius, changeSearchRadius] = useDebouncedSetting(settings.search.radius, (v) =>
    update({ search: { radius: v } }),
  );
  const [searchOpacity, changeSearchOpacity] = useDebouncedSetting(settings.search.opacity, (v) =>
    update({ search: { opacity: v } }),
  );
  const [iconSize, changeIconSize] = useDebouncedSetting(settings.icons.size, (v) => update({ icons: { size: v } }));
  const [iconRadius, changeIconRadius] = useDebouncedSetting(settings.icons.radius, (v) =>
    update({ icons: { radius: v } }),
  );
  const [iconOpacity, changeIconOpacity] = useDebouncedSetting(settings.icons.opacity, (v) =>
    update({ icons: { opacity: v } }),
  );
  const [iconBgOpacity, changeIconBgOpacity] = useDebouncedSetting(settings.icons.backgroundOpacity, (v) =>
    update({ icons: { backgroundOpacity: v } }),
  );
  const iconBgOverride =
    settings.icons.background === 'custom'
      ? { color: settings.icons.backgroundColor, opacity: iconBgOpacity }
      : undefined;
  const [gapX, changeGapX] = useDebouncedSetting(settings.icons.gapX, (v) =>
    update({ icons: settings.icons.gapSync ? { gapX: v, gapY: v } : { gapX: v } }),
  );
  const [gapY, changeGapY] = useDebouncedSetting(settings.icons.gapY, (v) => update({ icons: { gapY: v } }));
  const [labelSize, changeLabelSize] = useDebouncedSetting(settings.icons.labelSize, (v) =>
    update({ icons: { labelSize: v } }),
  );
  const [maxWidth, changeMaxWidth] = useDebouncedSetting(settings.icons.maxWidth, (v) =>
    update({ icons: { maxWidth: v } }),
  );
  const [clockSize, changeClockSize] = useDebouncedSetting(settings.clock.size, (v) => update({ clock: { size: v } }));
  const [overlay, changeOverlay] = useDebouncedSetting(settings.wallpaper.overlay, (v) =>
    update({ wallpaper: { overlay: v } }),
  );
  const [blur, changeBlur] = useDebouncedSetting(settings.wallpaper.blur, (v) => update({ wallpaper: { blur: v } }));
  const [sideOpacity, changeSideOpacity] = useDebouncedSetting(settings.sidebar.opacity, (v) =>
    update({ sidebar: { opacity: v } }),
  );
  const [sideWidth, changeSideWidth] = useDebouncedSetting(settings.sidebar.width, (v) =>
    update({ sidebar: { width: v } }),
  );

  const refreshBackups = async () => {
    try {
      setBackups(await api.getBackups());
    } catch {
      // 备份列表获取失败不阻塞其它功能
    }
  };

  const syncWebdavForm = () => {
    const next = useAppStore.getState().settings;
    setUrl(next.webdav?.url ?? '');
    setUsername(next.webdav?.username ?? '');
    setRemotePath(next.webdav?.remotePath ?? 'roamtab/nodes.json');
    setEnabled(next.webdav?.enabled ?? false);
    setWallpaperUrl(next.wallpaper.imageUrl);
  };

  // 打开时初始化表单与同步状态；仅初始化一次，避免打断输入
  useEffect(() => {
    if (!open) return;
    const s = useAppStore.getState().settings;
    setUrl(s.webdav?.url ?? '');
    setUsername(s.webdav?.username ?? '');
    setRemotePath(s.webdav?.remotePath ?? 'roamtab/nodes.json');
    setEnabled(s.webdav?.enabled ?? false);
    setPassword('');
    setWebdavNotice(null);
    setBackupNotice(null);
    setResetNotice(null);
    setIconResetNotice(null);
    setConfirmReset(false);
    setAddingEngine(false);
    setEngineError(null);
    setWallpaperUrl(s.wallpaper.imageUrl);
    setPickerOpen(false);
    setWallpaperNotice(null);
    setConfirmRestoreId(null);
    clearError();
    void refreshSync();
    void loadConflicts();
    void refreshBackups();
  }, [open, refreshSync, loadConflicts, clearError]);

  // 进入备份与恢复分区时刷新同步状态与备份列表
  useEffect(() => {
    if (!open || section !== 'backup') return;
    void refreshSync();
    void loadConflicts();
    void refreshBackups();
  }, [open, section, refreshSync, loadConflicts]);

  if (!open) return null;

  const active = NAV.find((n) => n.id === section) ?? NAV[0];

  // ---------- WebDAV ----------
  const saveWebdav = async () => {
    if (savingWebdav) return;
    setSavingWebdav(true);
    setWebdavNotice(null);
    const ok = await saveSettings({
      webdav: { url: url.trim(), username: username.trim(), remotePath: remotePath.trim() || 'roamtab/nodes.json', enabled },
      ...(password ? { webdavPassword: password } : {}),
    });
    setSavingWebdav(false);
    if (ok) {
      setPassword('');
      setWebdavNotice('同步设置已保存');
      await refreshSync();
    }
  };

  // ---------- 搜索引擎 ----------
  const selectEngine = (id: string) => {
    if (id === settings.activeEngineId) return;
    update({ activeEngineId: id });
  };

  const removeEngine = (id: string) => {
    const remaining = settings.engines.filter((e) => e.id !== id);
    if (remaining.length === 0) return;
    update({
      engines: remaining,
      activeEngineId: settings.activeEngineId === id ? remaining[0].id : settings.activeEngineId,
    });
  };

  const addEngine = () => {
    const name = engineName.trim();
    const template = engineTemplate.trim();
    if (!name) {
      setEngineError('请填写引擎名称');
      return;
    }
    if (!/^https?:\/\//i.test(template)) {
      setEngineError('搜索地址需以 http:// 或 https:// 开头');
      return;
    }
    if (!template.includes('%s')) {
      setEngineError('搜索地址中需要包含 %s 作为搜索词占位符');
      return;
    }
    const engine: SearchEngine = { id: `custom-${Date.now().toString(36)}`, name, urlTemplate: template };
    update({ engines: [...settings.engines, engine], activeEngineId: engine.id });
    setEngineName('');
    setEngineTemplate('');
    setEngineError(null);
    setAddingEngine(false);
  };

  // ---------- 备份 / 导入 ----------
  const exportData = async () => {
    setExporting(true);
    setBackupNotice(null);
    try {
      const bundle = await api.exportBundle();
      triggerDownload(
        new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' }),
        `roamtab-backup-${new Date().toISOString().slice(0, 10)}.json`,
      );
      setBackupNotice(`已导出 ${bundle.nodes.length} 个图标（不含 WebDAV 密码）`);
    } catch (err) {
      setBackupNotice(`导出失败：${errMsg(err, '未知错误')}`);
    } finally {
      setExporting(false);
    }
  };

  const onPickImportFile = async (file: File | undefined) => {
    if (!file) return;
    setImporting(true);
    setBackupNotice(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as ExportBundle;
      if (!parsed || parsed.schemaVersion !== 1 || !Array.isArray(parsed.nodes)) {
        setBackupNotice('导入失败：文件格式不正确');
        return;
      }
      const result = await importBundle(parsed);
      if (result) {
        setBackupNotice(`导入完成：新增 ${result.imported} 个图标，跳过 ${result.skipped} 个已存在项`);
        syncWebdavForm();
      } else {
        setBackupNotice('导入失败，请查看页面顶部的错误提示');
      }
    } catch (err) {
      setBackupNotice(`导入失败：${errMsg(err, '文件不是有效的 JSON')}`);
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  /** 从浏览器导出的书签 HTML 批量导入为图标：生成合并式导入包，复用现有导入接口 */
  const onPickBookmarksFile = async (file: File | undefined) => {
    if (!file) return;
    setImportingBookmarks(true);
    setBackupNotice(null);
    try {
      const html = await file.text();
      const bookmarks = parseBookmarkHtml(html);
      if (bookmarks.length === 0) {
        setBackupNotice('未在文件中找到可导入的网页书签（支持 Chrome / Edge / Firefox 导出的 HTML 文件）');
        return;
      }
      const now = Date.now();
      const bundle: ExportBundle = {
        schemaVersion: 1,
        exportedAt: now,
        nodes: bookmarks.map((b) => ({
          id: crypto.randomUUID(),
          type: 'link',
          parentId: null,
          orderIndex: 0,
          name: b.title,
          url: b.url,
          iconType: 'favicon',
          hlc: { p: 0, c: 0, id: '' },
          createdAt: now,
          deleted: false,
        })),
        settings,
      };
      const result = await importBundle(bundle);
      if (result) {
        setBackupNotice(`书签导入完成：新增 ${result.imported} 个图标，跳过 ${result.skipped} 个`);
        syncWebdavForm();
      } else {
        setBackupNotice('书签导入失败，请查看页面顶部的错误提示');
      }
    } catch (err) {
      setBackupNotice(`书签导入失败：${errMsg(err, '文件无法读取')}`);
    } finally {
      setImportingBookmarks(false);
      if (bookmarkInputRef.current) bookmarkInputRef.current.value = '';
    }
  };

  const createBackup = async () => {
    if (creatingBackup) return;
    setCreatingBackup(true);
    setBackupNotice(null);
    try {
      const created = await api.createBackup();
      setBackups((prev) => [created, ...prev].slice(0, 20));
      setBackupNotice('已创建本地备份');
    } catch (err) {
      setBackupNotice(`备份失败：${errMsg(err, '未知错误')}`);
    } finally {
      setCreatingBackup(false);
    }
  };

  const restoreBackup = async (id: string) => {
    if (restoringId) return;
    setRestoringId(id);
    setBackupNotice(null);
    try {
      await api.restoreBackup(id);
      const store = useAppStore.getState();
      await store.load({ silent: true });
      await store.refreshSync();
      void store.loadConflicts();
      syncWebdavForm();
      setConfirmRestoreId(null);
      setBackupNotice('已恢复到所选备份');
    } catch (err) {
      setBackupNotice(`恢复失败：${errMsg(err, '未知错误')}`);
    } finally {
      setRestoringId(null);
    }
  };

  const deleteBackup = async (id: string) => {
    setBackupNotice(null);
    try {
      await api.deleteBackup(id);
      setBackups((prev) => prev.filter((b) => b.id !== id));
      if (confirmRestoreId === id) setConfirmRestoreId(null);
    } catch (err) {
      setBackupNotice(`删除备份失败：${errMsg(err, '未知错误')}`);
    }
  };

  // ---------- 壁纸 ----------
  const wallpaperPreviewStyle = settings.wallpaper.imageUrl.trim()
    ? {
        backgroundImage: `url("${settings.wallpaper.imageUrl.trim()}")`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }
    : { background: presetGradient(settings.wallpaper.preset) };
  const previewBlur = settings.wallpaper.blur;

  const onPickWallpaperFile = async (file: File | undefined) => {
    if (!file) return;
    const allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'image/svg+xml'];
    if (!allowed.includes(file.type)) {
      setWallpaperNotice('仅支持 PNG / JPEG / WebP / GIF / AVIF / SVG 图片');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setWallpaperNotice('图片大小不能超过 8MB');
      return;
    }
    setUploadingWallpaper(true);
    setWallpaperNotice(null);
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('读取文件失败'));
        reader.readAsDataURL(file);
      });
      const result = await api.uploadWallpaper({ filename: file.name, mime: file.type, data });
      setWallpaperUrl(result.url);
      update({ wallpaper: { imageUrl: result.url } });
      setWallpaperNotice('壁纸已上传并应用（图片仅保存在本机；其它设备缺少该文件时会自动回退预设壁纸）');
    } catch (err) {
      setWallpaperNotice(`上传失败：${errMsg(err, '未知错误')}`);
    } finally {
      setUploadingWallpaper(false);
      if (wallpaperFileInputRef.current) wallpaperFileInputRef.current.value = '';
    }
  };

  const downloadWallpaper = async () => {
    setWallpaperNotice(null);
    const image = settings.wallpaper.imageUrl.trim();
    if (image) {
      try {
        const res = await fetch(image);
        if (!res.ok) throw new Error('fetch failed');
        const blob = await res.blob();
        const ext = (image.split('?')[0].match(/\.(png|jpe?g|webp|gif|avif)$/i)?.[1] ?? 'jpg').toLowerCase();
        triggerDownload(blob, `roamtab-wallpaper.${ext}`);
        setWallpaperNotice('壁纸已开始下载');
      } catch {
        window.open(image, '_blank', 'noopener,noreferrer');
      }
      return;
    }
    const preset = settings.wallpaper.preset;
    const spec = WALLPAPER_PRESETS[preset] ?? WALLPAPER_PRESETS.snow;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 1920 1080">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${spec.from}"/><stop offset="0.55" stop-color="${spec.via}"/><stop offset="1" stop-color="${spec.to}"/></linearGradient></defs>
<rect width="1920" height="1080" fill="url(#g)"/>
<polygon points="0,700 160,560 320,640 520,380 700,520 880,270 1060,470 1220,340 1400,600 1560,430 1760,580 1920,500 1920,1080 0,1080" fill="rgba(58,78,94,0.55)"/>
<polygon points="0,820 240,650 460,790 660,560 900,760 1140,600 1360,800 1580,640 1780,830 1920,730 1920,1080 0,1080" fill="rgba(28,42,54,0.85)"/>
</svg>`;
    triggerDownload(new Blob([svg], { type: 'image/svg+xml' }), `roamtab-wallpaper-${preset}.svg`);
    setWallpaperNotice('已下载当前预设壁纸（SVG）');
  };

  const cap = syncStatus?.capabilities;
  const latestBackup = backups[0];

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="settings-dialog-title"
      variant="drawer"
      panelClassName="flex h-full w-full max-w-[840px] animate-drawer-in flex-col overflow-hidden bg-white shadow-2xl min-[860px]:rounded-l-3xl sm:flex-row"
    >
      {/* 左侧导航：移动端变为顶部横向滚动的分区标签栏 */}
      <aside className="relative flex w-full shrink-0 flex-col border-b border-slate-200/70 bg-white sm:w-44 sm:border-b-0 sm:border-r md:w-52">
        <div className="hidden px-5 pb-4 pt-5 sm:block">
          <h2 id="settings-dialog-title" className="text-base font-semibold tracking-tight text-slate-900">
            设置中心
          </h2>
          <p className="mt-1 text-[11px] text-slate-400">个性化你的漫游起始页</p>
        </div>
        <nav
          ref={navRef}
          className="hide-scrollbar flex flex-1 gap-1.5 overflow-x-auto px-3 pb-2.5 pt-[max(0.65rem,env(safe-area-inset-top))] sm:block sm:space-y-1 sm:overflow-y-auto sm:px-3 sm:pb-4 sm:pt-0"
          aria-label="设置分区"
        >
          {NAV.map(({ id, label, icon: Icon }) => {
            const isActive = section === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setSection(id)}
                aria-current={isActive ? 'page' : undefined}
                data-autofocus={isActive ? '' : undefined}
                data-active-tab={isActive ? 'true' : undefined}
                style={isActive ? { backgroundColor: 'var(--accent-soft, #eef4ff)' } : undefined}
                className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-2 text-left text-[13px] transition active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-ring sm:w-full sm:gap-2.5 sm:rounded-xl sm:px-3 sm:py-2 sm:text-sm sm:active:scale-100 ${
                  isActive
                    ? 'font-semibold text-accent'
                    : 'text-slate-500 active:bg-slate-100 sm:hover:bg-slate-50 sm:hover:text-slate-800'
                }`}
              >
                <Icon size={16} strokeWidth={1.9} className={isActive ? 'text-accent' : 'text-slate-400'} />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>
        {/* 右侧渐隐：提示标签栏可横向滑动（仅移动端） */}
        <div
          aria-hidden
          className="pointer-events-none absolute bottom-0 right-0 top-0 w-10 bg-gradient-to-l from-white via-white/80 to-transparent sm:hidden"
        />
        <div className="hidden border-t border-slate-100 px-5 py-3 text-[10px] text-slate-400 sm:block">
          RoamTab · 无订阅 · 数据自持
        </div>
      </aside>

      {/* 右侧内容 */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-[#f2f4f7]">
        <div className="flex items-start justify-between gap-3 px-4 pb-3 pt-4 sm:px-7 sm:pb-3 sm:pt-5">
          <div className="min-w-0">
            <h3 className="text-[22px] font-semibold leading-tight tracking-tight text-slate-900 sm:text-lg">
              {active.label}
            </h3>
            <p className="mt-1 text-[12.5px] leading-relaxed text-slate-500 sm:text-xs">{active.desc}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭设置"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-slate-500 shadow-[0_1px_2px_rgba(15,23,42,0.06)] ring-1 ring-slate-200/70 transition hover:bg-slate-50 hover:text-slate-700 active:scale-90 sm:h-8 sm:w-8"
          >
            <X size={18} />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto overscroll-contain px-4 pb-[calc(2.5rem+env(safe-area-inset-bottom))] sm:space-y-4 sm:px-7 sm:pb-7">
          {/* ---------------- 打开方式 ---------------- */}
          {section === 'open' && (
            <>
              <Card>
                <Row label="新标签页打开搜索结果" desc="搜索词与在搜索框输入的网址在新标签页中打开">
                  <Toggle
                    label="新标签页打开搜索结果"
                    checked={settings.open.searchNewTab}
                    onChange={(v) => update({ open: { searchNewTab: v } })}
                  />
                </Row>
              </Card>
              <Card>
                <Row label="新标签页打开图标" desc="点击图标时保留起始页，在新标签页中打开链接">
                  <Toggle
                    label="新标签页打开图标"
                    checked={settings.open.iconNewTab}
                    onChange={(v) => update({ open: { iconNewTab: v } })}
                  />
                </Row>
              </Card>
            </>
          )}

          {/* ---------------- 搜索栏 ---------------- */}
          {section === 'search' && (
            <>
              <Card title="搜索栏样式">
                <Row label="显示搜索栏">
                  <Toggle
                    label="显示搜索栏"
                    checked={settings.search.show}
                    onChange={(v) => update({ search: { show: v } })}
                  />
                </Row>
                <div className={settings.search.show ? '' : 'pointer-events-none opacity-40'}>
                  <Row label="搜索栏高度" desc={`${searchHeight} px`}>
                    <Slider min={36} max={64} value={searchHeight} onChange={changeSearchHeight} label="搜索栏高度" />
                  </Row>
                  <Row label="搜索栏圆角" desc={`${searchRadius} px`}>
                    <Slider min={0} max={32} value={searchRadius} onChange={changeSearchRadius} label="搜索栏圆角" />
                  </Row>
                  <Row label="搜索栏透明" desc={searchOpacity.toFixed(2)}>
                    <Slider
                      min={0.15}
                      max={1}
                      step={0.05}
                      value={searchOpacity}
                      onChange={changeSearchOpacity}
                      label="搜索栏透明"
                    />
                  </Row>
                  <Row label="搜索框宽度" desc={`${searchWidth} px（280–720）`}>
                    <Slider min={280} max={720} step={10} value={searchWidth} onChange={changeSearchWidth} label="搜索框宽度" />
                  </Row>
                </div>
              </Card>

              <Card title="搜索行为">
                <Row label="搜索历史" desc="仅记录在当前浏览器，最多保留 10 条搜索词">
                  <Toggle
                    label="搜索历史"
                    checked={settings.search.showHistory}
                    onChange={(v) => update({ search: { showHistory: v } })}
                  />
                </Row>
                <Row label="显示搜索引擎切换按钮" desc="关闭后搜索框左侧不再显示下拉按钮，Tab 快捷键也会停用">
                  <Toggle
                    label="显示搜索引擎切换按钮"
                    checked={settings.search.showEngineSwitcher}
                    onChange={(v) => update({ search: { showEngineSwitcher: v } })}
                  />
                </Row>
                <p className="mt-1 flex items-start gap-1.5 rounded-lg bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-400">
                  <Info size={13} className="mt-0.5 shrink-0" />
                  自托管网页无法读取浏览器标签页，也不内置网页翻译，因此“全页签搜索 / 翻译”不在支持范围内。
                </p>
              </Card>

              <Card title="默认搜索引擎">
                <div className="space-y-1.5">
                  {settings.engines.map((engine) => {
                    const isActive = engine.id === settings.activeEngineId;
                    return (
                      <div
                        key={engine.id}
                        className={`flex items-center gap-2 rounded-xl border px-3 py-2 transition ${
                          isActive ? 'border-accent bg-slate-50' : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => selectEngine(engine.id)}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                          aria-pressed={isActive}
                        >
                          <span
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                              isActive ? 'border-accent bg-accent text-white' : 'border-slate-300 bg-white'
                            }`}
                          >
                            {isActive && <Check size={11} strokeWidth={3} />}
                          </span>
                          <span className={`truncate text-sm ${isActive ? 'font-medium text-accent' : 'text-slate-700'}`}>
                            {engine.name}
                          </span>
                          <span className="hidden min-w-0 flex-1 truncate text-[11px] text-slate-400 sm:block">
                            {engine.urlTemplate}
                          </span>
                        </button>
                        {settings.engines.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeEngine(engine.id)}
                            aria-label={`删除搜索引擎 ${engine.name}`}
                            title="删除"
                            className="rounded-md p-1 text-slate-400 transition hover:bg-red-50 hover:text-red-500"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                {addingEngine ? (
                  <div className="mt-3 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <input
                      value={engineName}
                      onChange={(e) => setEngineName(e.target.value)}
                      placeholder="引擎名称，例如 DuckDuckGo"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[15px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-accent focus:ring-4 focus:ring-accent-ring sm:text-sm"
                    />
                    <input
                      value={engineTemplate}
                      onChange={(e) => setEngineTemplate(e.target.value)}
                      placeholder="搜索地址，例如 https://duckduckgo.com/?q=%s"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[15px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-accent focus:ring-4 focus:ring-accent-ring sm:text-sm"
                    />
                    {engineError && <p className="text-xs text-red-600">{engineError}</p>}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setAddingEngine(false);
                          setEngineError(null);
                        }}
                        className="rounded-lg px-3 py-1.5 text-xs text-slate-500 transition hover:bg-slate-200/60"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        onClick={addEngine}
                        className="rounded-lg bg-accent px-3 py-1.5 text-xs text-white transition hover:brightness-110"
                      >
                        添加
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAddingEngine(true)}
                    className="mt-3 flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-accent transition hover:bg-slate-50"
                  >
                    <Plus size={14} /> 添加自定义搜索引擎
                  </button>
                )}
              </Card>
            </>
          )}

          {/* ---------------- 图标 ---------------- */}
          {section === 'icons' && (
            <>
              <Card title="图标样式">
                <div className="mb-3 flex gap-3">
                  {(
                    [
                      { id: 'rounded', label: '默认' },
                      { id: 'circle', label: '圆形' },
                    ] as Array<{ id: 'rounded' | 'circle'; label: string }>
                  ).map((o) => {
                    const isActive = settings.icons.shape === o.id;
                    return (
                      <button
                        key={o.id}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => update({ icons: { shape: o.id } })}
                        className="flex flex-col items-center gap-1.5"
                      >
                        <span
                          className={`flex h-16 w-16 items-center justify-center rounded-2xl border bg-white transition ${
                            isActive ? 'border-accent ring-1 ring-accent' : 'border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          <BuiltinIcon
                            name="示例"
                            iconName="github"
                            size={34}
                            radius={o.id === 'circle' ? 17 : Math.min(12, Math.round(34 * (settings.icons.radius / Math.max(1, settings.icons.size))))}
                            background={iconBgOverride}
                          />
                        </span>
                        <span className={`text-xs ${isActive ? 'font-medium text-accent' : 'text-slate-500'}`}>{o.label}</span>
                      </button>
                    );
                  })}
                </div>

                <Row label="图标大小" desc={`${iconSize} px`}>
                  <Slider min={32} max={96} step={2} value={iconSize} onChange={changeIconSize} label="图标大小" />
                </Row>
                <Row label="图标圆角" desc={settings.icons.shape === 'circle' ? '圆形形状下忽略圆角' : `${iconRadius} px`}>
                  <Slider
                    min={0}
                    max={32}
                    value={iconRadius}
                    onChange={changeIconRadius}
                    label="图标圆角"
                    disabled={settings.icons.shape === 'circle'}
                  />
                </Row>
                <Row label="不透明度" desc={iconOpacity.toFixed(2)}>
                  <Slider
                    min={0.2}
                    max={1}
                    step={0.05}
                    value={iconOpacity}
                    onChange={changeIconOpacity}
                    label="图标不透明度"
                  />
                </Row>
              </Card>

              <Card title="图标背景">
                <Row label="背景样式" desc="跟随图标：保留各图标自带背景；自定义：所有图标统一背景色，可调为透明">
                  <div className="flex overflow-hidden rounded-lg border border-slate-200 text-xs">
                    {(['auto', 'custom'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={settings.icons.background === mode}
                        onClick={() => update({ icons: { background: mode } })}
                        className={`px-3 py-1.5 transition ${
                          settings.icons.background === mode
                            ? 'bg-accent text-white'
                            : 'bg-white text-slate-500 hover:bg-slate-50'
                        }`}
                      >
                        {mode === 'auto' ? '跟随图标' : '自定义'}
                      </button>
                    ))}
                  </div>
                </Row>
                {settings.icons.background === 'custom' && (
                  <>
                    <Row label="背景颜色" stack>
                      <Swatches
                        value={settings.icons.backgroundColor}
                        onChange={(v) => update({ icons: { backgroundColor: v } })}
                        options={ICON_BG_COLORS}
                      />
                    </Row>
                    <Row
                      label="背景不透明度"
                      desc={iconBgOpacity <= 0 ? '透明（仅显示图标图形）' : `${Math.round(iconBgOpacity * 100)}%`}
                    >
                      <div className="flex items-center gap-2">
                        <Slider
                          min={0}
                          max={1}
                          step={0.05}
                          value={iconBgOpacity}
                          onChange={changeIconBgOpacity}
                          label="图标背景不透明度"
                        />
                        <button
                          type="button"
                          aria-pressed={iconBgOpacity <= 0}
                          onClick={() => changeIconBgOpacity(0)}
                          className={`rounded-lg border px-2 py-1 text-[11px] transition ${
                            iconBgOpacity <= 0
                              ? 'border-accent bg-accent text-white'
                              : 'border-slate-200 text-slate-500 hover:bg-slate-50'
                          }`}
                        >
                          透明
                        </button>
                      </div>
                    </Row>
                  </>
                )}
              </Card>

              <Card title="间距">
                <Row label="横纵间距同步" desc="关闭后可分别设置横向与纵向间距">
                  <Toggle
                    label="横纵间距同步"
                    checked={settings.icons.gapSync}
                    onChange={(v) => update({ icons: { gapSync: v, ...(v ? { gapY: settings.icons.gapX } : {}) } })}
                  />
                </Row>
                <Row label={settings.icons.gapSync ? '图标间距' : '横向间距'} desc={`${gapX} px`}>
                  <Slider min={4} max={64} value={gapX} onChange={changeGapX} label="横向图标间距" />
                </Row>
                {!settings.icons.gapSync && (
                  <Row label="纵向间距" desc={`${gapY} px`}>
                    <Slider min={4} max={64} value={gapY} onChange={changeGapY} label="纵向图标间距" />
                  </Row>
                )}
              </Card>

              <Card title="名称">
                <Row label="图标名称">
                  <Toggle
                    label="图标名称"
                    checked={settings.icons.showLabel}
                    onChange={(v) => update({ icons: { showLabel: v } })}
                  />
                </Row>
                <div className={settings.icons.showLabel ? '' : 'pointer-events-none opacity-40'}>
                  <Row label="文字大小" desc={`${labelSize} px`}>
                    <Slider min={10} max={20} value={labelSize} onChange={changeLabelSize} label="图标名称文字大小" />
                  </Row>
                  <Row label="名称颜色" stack>
                    <Swatches
                      value={settings.icons.labelColor}
                      onChange={(v) => update({ icons: { labelColor: v } })}
                      options={LABEL_COLORS}
                    />
                  </Row>
                </div>
              </Card>

              <Card title="图标最大宽度">
                <Row label="单位">
                  <div className="flex overflow-hidden rounded-lg border border-slate-200 text-xs">
                    {(['px', '%'] as const).map((unit) => (
                      <button
                        key={unit}
                        type="button"
                        aria-pressed={settings.icons.maxWidthUnit === unit}
                        onClick={() =>
                          update({
                            icons: {
                              maxWidthUnit: unit,
                              maxWidth: unit === '%' ? 90 : 1100,
                            },
                          })
                        }
                        className={`px-3 py-1.5 transition ${
                          settings.icons.maxWidthUnit === unit
                            ? 'bg-accent text-white'
                            : 'bg-white text-slate-500 hover:bg-slate-50'
                        }`}
                      >
                        {unit}
                      </button>
                    ))}
                  </div>
                </Row>
                <Row
                  label="最大宽度"
                  desc={settings.icons.maxWidthUnit === '%' ? `${maxWidth} %` : `${maxWidth} px`}
                >
                  {settings.icons.maxWidthUnit === '%' ? (
                    <Slider min={30} max={100} step={5} value={maxWidth} onChange={changeMaxWidth} label="图标区域最大宽度百分比" />
                  ) : (
                    <Slider min={400} max={2400} step={20} value={maxWidth} onChange={changeMaxWidth} label="图标区域最大宽度" />
                  )}
                </Row>
                <div className="mt-3 flex items-center gap-4 rounded-xl bg-slate-50 px-4 py-3">
                  <span className="text-xs text-slate-400">实时预览</span>
                  <span
                    className="flex flex-col items-center"
                    style={{ opacity: settings.icons.opacity }}
                  >
                    <BuiltinIcon
                      name="GitHub"
                      iconName="github"
                      size={settings.icons.size}
                      radius={settings.icons.shape === 'circle' ? settings.icons.size / 2 : settings.icons.radius}
                      background={iconBgOverride}
                    />
                    {settings.icons.showLabel && (
                      <span
                        className="mt-1.5 font-medium"
                        style={{ fontSize: settings.icons.labelSize, color: settings.icons.labelColor }}
                      >
                        GitHub
                      </span>
                    )}
                  </span>
                </div>
              </Card>

              <button
                type="button"
                onClick={() => {
                  update({ icons: { ...DEFAULT_SETTINGS.icons } });
                  setIconResetNotice('已重置图标外观与布局');
                }}
                className="w-full rounded-2xl bg-white py-3 text-sm font-medium text-red-500 shadow-sm ring-1 ring-black/[0.03] transition hover:bg-red-50"
              >
                {iconResetNotice ?? '重置图标布局'}
              </button>
            </>
          )}

          {/* ---------------- 时间/日期 ---------------- */}
          {section === 'clock' && (
            <Card title="显示时间">
              <Row label="显示时钟" desc="关闭后首页顶部不显示时间与日期">
                <Toggle
                  label="显示时钟"
                  checked={settings.clock.show}
                  onChange={(v) => update({ clock: { show: v } })}
                />
              </Row>
              <div className={settings.clock.show ? '' : 'pointer-events-none opacity-40'}>
                <div className="grid grid-cols-3 gap-2 py-2">
                  <Pill active={settings.clock.showMonthDay} label="月日" onClick={() => update({ clock: { showMonthDay: !settings.clock.showMonthDay } })} />
                  <Pill active={settings.clock.showWeekday} label="周" onClick={() => update({ clock: { showWeekday: !settings.clock.showWeekday } })} />
                  <Pill active={settings.clock.showLunar} label="农历" onClick={() => update({ clock: { showLunar: !settings.clock.showLunar } })} />
                  <Pill active={settings.clock.use24h} label="24" onClick={() => update({ clock: { use24h: !settings.clock.use24h } })} />
                  <Pill active={settings.clock.showSeconds} label="秒" onClick={() => update({ clock: { showSeconds: !settings.clock.showSeconds } })} />
                  <Pill active={settings.clock.bold} label="粗体" onClick={() => update({ clock: { bold: !settings.clock.bold } })} />
                </div>

                <Row label="大小" desc={`${clockSize} px`}>
                  <Slider min={44} max={120} step={2} value={clockSize} onChange={changeClockSize} label="时钟字号" />
                </Row>
                <Row label="字体">
                  <select
                    value={settings.clock.font}
                    onChange={(e) => update({ clock: { font: e.target.value as typeof settings.clock.font } })}
                    className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-[13px] text-slate-700 outline-none transition focus:border-accent focus:ring-4 focus:ring-accent-ring"
                    aria-label="时钟字体"
                  >
                    <option value="default">默认</option>
                    <option value="harmony">HarmonyOS Sans 风格</option>
                    <option value="serif">衬线</option>
                    <option value="mono">等宽</option>
                  </select>
                </Row>
                <Row label="颜色" stack>
                  <Swatches
                    value={settings.clock.color}
                    onChange={(v) => update({ clock: { color: v } })}
                    options={CLOCK_COLORS}
                  />
                </Row>
              </div>
            </Card>
          )}

          {/* ---------------- 主题 / 壁纸 ---------------- */}
          {section === 'appearance' && (
            <>
              <Card title="外观">
                <div className="mb-3 flex gap-3">
                  {(
                    [
                      { id: 'light', label: '浅色', preview: 'from-[#4a9fd8] via-[#8fc4dd] to-[#d9e8ee]', dot: 'bg-white/80', text: 'text-white' },
                      { id: 'dark', label: '深色', preview: 'from-slate-800 via-slate-900 to-black', dot: 'bg-white/25', text: 'text-slate-200' },
                    ] as Array<{ id: 'light' | 'dark'; label: string; preview: string; dot: string; text: string }>
                  ).map((t) => {
                    const isActive = settings.theme === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => update({ theme: t.id })}
                        className="flex-1"
                      >
                        <span
                          className={`flex h-24 flex-col items-center justify-center gap-1.5 rounded-2xl border bg-gradient-to-b p-3 transition ${t.preview} ${
                            isActive ? 'border-accent ring-1 ring-accent' : 'border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          <span className={`text-sm font-light tracking-tight ${t.text}`}>18:14</span>
                          <span className="grid grid-cols-4 gap-1">
                            {Array.from({ length: 8 }).map((_, i) => (
                              <span key={i} className={`h-1.5 w-3 rounded-[2px] ${t.dot}`} />
                            ))}
                          </span>
                        </span>
                        <span className={`mt-1.5 block text-center text-xs ${isActive ? 'font-medium text-accent' : 'text-slate-500'}`}>
                          {t.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <Row label="跟随系统" desc="自动根据系统的明暗外观切换主题">
                  <Toggle
                    label="跟随系统"
                    checked={settings.theme === 'system'}
                    onChange={(v) => update({ theme: v ? 'system' : settings.theme === 'dark' ? 'dark' : 'light' })}
                  />
                </Row>
                <Row label="主题色" desc="作用于开关、滑块与选中态等主要控件" stack>
                  <Swatches
                    value={settings.accentColor}
                    onChange={(v) => update({ accentColor: v })}
                    options={ACCENT_COLORS}
                  />
                </Row>
              </Card>

              <Card title="壁纸">
                <div className="relative h-36 overflow-hidden rounded-xl" style={wallpaperPreviewStyle}>
                  <div
                    className="absolute inset-0"
                    style={previewBlur > 0 ? { backdropFilter: `blur(${previewBlur}px)`, transform: 'scale(1.08)' } : undefined}
                  />
                  <div
                    className="absolute inset-0"
                    style={{ background: `rgba(0,0,0,${Math.min(0.85, Math.max(0, settings.wallpaper.overlay / 100))})` }}
                  />
                  <div className="absolute inset-x-0 bottom-3 flex justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPickerOpen((v) => !v)}
                      className="rounded-lg bg-white/90 px-3 py-1.5 text-xs font-medium text-slate-700 shadow transition hover:bg-white"
                    >
                      {pickerOpen ? '收起壁纸' : '更换壁纸'}
                    </button>
                    <button
                      type="button"
                      disabled={uploadingWallpaper}
                      onClick={() => wallpaperFileInputRef.current?.click()}
                      className="rounded-lg bg-white/90 px-3 py-1.5 text-xs font-medium text-slate-700 shadow transition hover:bg-white disabled:opacity-60"
                    >
                      {uploadingWallpaper ? '上传中…' : '上传图片'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void downloadWallpaper()}
                      className="rounded-lg bg-white/90 px-3 py-1.5 text-xs font-medium text-slate-700 shadow transition hover:bg-white"
                    >
                      下载壁纸
                    </button>
                  </div>
                </div>
                <input
                  ref={wallpaperFileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif,image/avif,image/svg+xml"
                  aria-label="上传壁纸图片"
                  className="hidden"
                  onChange={(e) => void onPickWallpaperFile(e.target.files?.[0])}
                />
                {wallpaperNotice && <p className="mt-2 text-[11px] text-slate-500">{wallpaperNotice}</p>}

                {pickerOpen && (
                  <div className="mt-3 rounded-xl border border-slate-100 bg-slate-50/60 p-3">
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                      {PRESET_LIST.map((p) => {
                        const isActive = !settings.wallpaper.imageUrl.trim() && settings.wallpaper.preset === p.id;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            aria-pressed={isActive}
                            onClick={() => update({ wallpaper: { preset: p.id, imageUrl: '' } })}
                            className="text-left"
                          >
                            <span
                              className={`relative block h-14 w-full overflow-hidden rounded-lg ring-2 transition ${
                                isActive ? 'ring-accent' : 'ring-transparent hover:ring-slate-300'
                              }`}
                              style={{ background: presetGradient(p.id) }}
                            >
                              {isActive && (
                                <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-accent text-white">
                                  <Check size={11} strokeWidth={3} />
                                </span>
                              )}
                            </span>
                            <span className={`mt-1 block text-center text-[11px] ${isActive ? 'font-medium text-accent' : 'text-slate-500'}`}>
                              {p.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <label className="mt-3 block text-xs text-slate-600">
                      自定义图片地址（也可点击预览图下的「上传图片」，支持 ≤8MB 的 PNG / JPEG / WebP / GIF / AVIF / SVG）
                      <div className="mt-1.5 flex gap-2">
                        <input
                          value={wallpaperUrl}
                          onChange={(e) => setWallpaperUrl(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') update({ wallpaper: { imageUrl: wallpaperUrl.trim() } });
                          }}
                          placeholder="https://example.com/wallpaper.jpg"
                          className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-[13px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-accent focus:ring-4 focus:ring-accent-ring"
                        />
                        <button
                          type="button"
                          onClick={() => update({ wallpaper: { imageUrl: wallpaperUrl.trim() } })}
                          className="shrink-0 rounded-xl bg-accent px-3.5 py-2 text-[13px] font-medium text-white shadow-sm transition hover:brightness-110 active:scale-95"
                        >
                          应用
                        </button>
                        {settings.wallpaper.imageUrl && (
                          <button
                            type="button"
                            onClick={() => {
                              setWallpaperUrl('');
                              update({ wallpaper: { imageUrl: '' } });
                            }}
                            className="shrink-0 rounded-lg px-2 py-1.5 text-xs text-slate-500 transition hover:bg-slate-100"
                          >
                            清除
                          </button>
                        )}
                      </div>
                    </label>
                  </div>
                )}

                <Row label="遮罩浓度" desc={`${overlay} %`}>
                  <Slider min={0} max={80} value={overlay} onChange={changeOverlay} label="壁纸遮罩浓度" />
                </Row>
                <Row label="模糊度" desc={`${blur} px`}>
                  <Slider min={0} max={20} value={blur} onChange={changeBlur} label="壁纸模糊度" />
                </Row>
              </Card>
            </>
          )}

          {/* ---------------- 布局 ---------------- */}
          {section === 'layout' && (
            <>
              <Card title="极简模式">
                <p className="mb-3 text-xs text-slate-400">点击桌面时间也可以快速切换极简模式</p>
                <div className="flex flex-col gap-3 sm:flex-row">
                  <OptionCard
                    active={!settings.minimal}
                    title="组件"
                    desc="显示时钟、搜索栏与图标网格的完整起始页"
                    onClick={() => update({ minimal: false })}
                  />
                  <OptionCard
                    active={settings.minimal}
                    title="极简"
                    desc="隐藏图标网格，只保留时钟与搜索栏，点击时钟即可退出"
                    onClick={() => update({ minimal: true })}
                  />
                </div>
              </Card>

              <Card title="底部显示一言">
                <Row label="显示一言" desc="优先从一言接口获取，请求失败时使用内置句子">
                  <Toggle
                    label="底部显示一言"
                    checked={settings.showQuote}
                    onChange={(v) => update({ showQuote: v })}
                  />
                </Row>
              </Card>

              <Card title="分组切换">
                <Row
                  label="显示分组切换"
                  desc="在底部一言上方悬浮显示分组指示点与当前分组名，可点击切换、双击重命名；鼠标滚轮切换始终可用"
                >
                  <Toggle
                    label="显示分组切换"
                    checked={settings.showGroupSwitcher}
                    onChange={(v) => update({ showGroupSwitcher: v })}
                  />
                </Row>
              </Card>

              <Card title="自由布局">
                <Row
                  label="自由布局"
                  desc="开启后可把图标拖到网格任意位置并保留空位；关闭后图标始终紧凑排列，右键空白处也可快速切换"
                >
                  <Toggle
                    label="自由布局"
                    checked={settings.freeLayout}
                    onChange={(v) => update({ freeLayout: v })}
                  />
                </Row>
              </Card>

              <Card title="图标排列方式">
                <div className="flex flex-col gap-3 sm:flex-row">
                  <OptionCard
                    active={settings.layout === 'grid'}
                    title="网格"
                    desc="图标横向排列并自动换行，经典起始页风格"
                    onClick={() => update({ layout: 'grid' })}
                  />
                  <OptionCard
                    active={settings.layout === 'list'}
                    title="列表"
                    desc="图标单列纵向排列，名称居左，更紧凑"
                    onClick={() => update({ layout: 'list' })}
                  />
                </div>
              </Card>
            </>
          )}

          {/* ---------------- 侧边栏 ---------------- */}
          {section === 'sidebar' && (
            <Card title="侧边栏">
              <div className="mb-3 flex gap-3">
                {(
                  [
                    { id: 'left', label: '左侧' },
                    { id: 'right', label: '右侧' },
                  ] as Array<{ id: 'left' | 'right'; label: string }>
                ).map((p) => {
                  const isActive = settings.sidebar.position === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => update({ sidebar: { position: p.id } })}
                      className="flex-1"
                    >
                      <span
                        className={`relative block h-20 overflow-hidden rounded-xl border bg-slate-100 transition ${
                          isActive ? 'border-accent ring-1 ring-accent' : 'border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <span
                          className={`absolute inset-y-0 w-4 bg-slate-300/90 ${
                            p.id === 'left' ? 'left-0 border-r border-white/60' : 'right-0 border-l border-white/60'
                          }`}
                        >
                          <span className="absolute inset-x-1 top-2 h-0.5 rounded bg-white/70" />
                          <span className="absolute inset-x-1 top-4 h-0.5 rounded bg-white/70" />
                          <span className="absolute inset-x-1 top-6 h-0.5 rounded bg-white/70" />
                        </span>
                      </span>
                      <span className={`mt-1.5 block text-center text-xs ${isActive ? 'font-medium text-accent' : 'text-slate-500'}`}>
                        {p.label}
                      </span>
                    </button>
                  );
                })}
              </div>

              <Row label="显示侧边栏" desc="关闭后右下角仍保留一个小设置按钮，也可访问 #settings 打开设置">
                <Toggle
                  label="显示侧边栏"
                  checked={settings.sidebar.show}
                  onChange={(v) => update({ sidebar: { show: v } })}
                />
              </Row>
              <Row label="自动隐藏" desc="平时收起，鼠标移到屏幕边缘时滑出">
                <Toggle
                  label="自动隐藏侧边栏"
                  checked={settings.sidebar.autoHide}
                  onChange={(v) => update({ sidebar: { autoHide: v } })}
                />
              </Row>
              <Row label="透明度" desc={sideOpacity.toFixed(2)}>
                <Slider
                  min={0.15}
                  max={1}
                  step={0.05}
                  value={sideOpacity}
                  onChange={changeSideOpacity}
                  label="侧边栏透明度"
                />
              </Row>
              <Row label="宽度" desc={`${sideWidth} px`}>
                <Slider min={48} max={72} value={sideWidth} onChange={changeSideWidth} label="侧边栏宽度" />
              </Row>
            </Card>
          )}

          {/* ---------------- 网络配置 ---------------- */}
          {section === 'network' && <NetworkSettings />}

          {/* ---------------- 容器发现（Docker） ---------------- */}
          {section === 'docker' && <DockerDiscovery onOpenNetwork={() => setSection('network')} />}

          {/* ---------------- 备份与恢复 ---------------- */}
          {section === 'backup' && (
            <>
              <Card title="本地备份快照">
                <p className="text-xs leading-relaxed text-slate-500">
                  在当前设备保存图标与设置的快照，可随时恢复到该时间点（保留最近 20 份，不参与 WebDAV 同步）。
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => void createBackup()}
                    disabled={creatingBackup}
                    className="flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-2 text-xs text-white transition hover:brightness-110 disabled:opacity-50"
                  >
                    <DatabaseBackup size={14} /> {creatingBackup ? '备份中…' : '立即备份'}
                  </button>
                  <span className="text-[11px] text-slate-400">
                    上次备份：{latestBackup ? fmtTime(latestBackup.createdAt) : '暂无'}
                  </span>
                </div>

                {backups.length > 0 && (
                  <div className="mt-3 max-h-44 space-y-1.5 overflow-y-auto pr-1">
                    {backups.map((b) => (
                      <div
                        key={b.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-xs text-slate-700">{fmtTime(b.createdAt)}</div>
                          <div className="text-[10px] text-slate-400">{b.nodeCount} 个图标</div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {confirmRestoreId === b.id ? (
                            <>
                              <button
                                type="button"
                                onClick={() => void restoreBackup(b.id)}
                                disabled={restoringId === b.id}
                                className="rounded-md bg-red-600 px-2 py-1 text-[11px] text-white transition hover:bg-red-700 disabled:opacity-50"
                              >
                                {restoringId === b.id ? '恢复中…' : '确认恢复'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRestoreId(null)}
                                className="rounded-md px-2 py-1 text-[11px] text-slate-500 transition hover:bg-slate-200/60"
                              >
                                取消
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => setConfirmRestoreId(b.id)}
                                className="rounded-md px-2 py-1 text-[11px] text-accent transition hover:bg-white"
                              >
                                恢复
                              </button>
                              <button
                                type="button"
                                onClick={() => void deleteBackup(b.id)}
                                aria-label="删除备份"
                                title="删除备份"
                                className="rounded-md p-1 text-slate-400 transition hover:bg-red-50 hover:text-red-500"
                              >
                                <Trash2 size={13} />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card title="导出本地数据 / 导入备份数据">
                <p className="text-xs leading-relaxed text-slate-500">
                  导出文件包含全部图标、文件夹和设置（不含 WebDAV 密码）。导入采用合并方式：已存在的图标会被跳过，不会删除现有数据。
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void exportData()}
                    disabled={exporting}
                    className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Download size={14} /> {exporting ? '导出中…' : '导出本地数据'}
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={importing}
                    className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Upload size={14} /> {importing ? '导入中…' : '导入备份数据'}
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="application/json,.json"
                    className="hidden"
                    onChange={(e) => void onPickImportFile(e.target.files?.[0])}
                  />
                  {backupNotice && <span className="text-xs text-slate-500">{backupNotice}</span>}
                </div>
              </Card>

              <Card title="从浏览器导入书签">
                <p className="text-xs leading-relaxed text-slate-500">
                  支持 Chrome / Edge / Firefox 导出的 HTML 书签文件（书签管理器 → 导出书签）。导入后按根级图标追加，使用站点 favicon 显示，自动忽略非 http(s) 链接与文件内重复地址，单次最多 2000 条。
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => bookmarkInputRef.current?.click()}
                    disabled={importingBookmarks}
                    className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Upload size={14} /> {importingBookmarks ? '解析导入中…' : '选择书签 HTML 文件'}
                  </button>
                  <input
                    ref={bookmarkInputRef}
                    type="file"
                    accept="text/html,.html,.htm"
                    className="hidden"
                    onChange={(e) => void onPickBookmarksFile(e.target.files?.[0])}
                  />
                </div>
              </Card>

              <Card title="WebDAV 同步">
                <div className="mb-3 rounded-xl bg-slate-50 p-3.5">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                      <ShieldCheck size={14} /> 同步状态
                    </span>
                    <button
                      type="button"
                      onClick={() => void syncNow()}
                      disabled={syncing || !syncStatus?.enabled}
                      className="flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-[11px] text-white transition hover:brightness-110 disabled:opacity-50"
                    >
                      <RefreshCw size={12} className={syncing ? 'animate-spin' : ''} />
                      立即同步
                    </button>
                  </div>
                  <dl className="grid grid-cols-1 gap-y-1 text-[11px] text-slate-600 sm:grid-cols-2 sm:gap-x-6">
                    <div className="flex justify-between"><dt>启用</dt><dd>{syncStatus?.enabled ? '是' : '否'}</dd></div>
                    <div className="flex justify-between"><dt>状态</dt><dd>{syncStatus?.status ?? '未同步'}</dd></div>
                    <div className="flex justify-between"><dt>最近同步</dt><dd>{fmtTime(syncStatus?.lastSyncedAt ?? null)}</dd></div>
                    <div className="flex justify-between"><dt>待同步操作</dt><dd>{syncStatus?.pendingOps ?? 0}</dd></div>
                    <div className="flex justify-between gap-2 sm:col-span-2">
                      <dt className="shrink-0">设备 ID</dt>
                      <dd className="truncate" title={syncStatus?.deviceId}>{syncStatus?.deviceId ?? '—'}</dd>
                    </div>
                  </dl>
                  {cap && !cap.etagSupported && (
                    <div className="mt-2.5 flex items-start gap-2 rounded-lg bg-amber-100 px-3 py-2 text-[11px] text-amber-800">
                      <Info size={13} className="mt-0.5 shrink-0" />
                      <span>{cap.note ?? '该服务端不支持 ETag，同步保障较弱（拉取比对降级模式）'}</span>
                    </div>
                  )}
                  {syncStatus?.lastError && (
                    <div className="mt-2.5 flex items-start gap-2 rounded-lg bg-red-100 px-3 py-2 text-[11px] text-red-700">
                      <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                      <span>{syncStatus.lastError}</span>
                    </div>
                  )}
                  {lastSyncOutcome && (
                    <div
                      className={`mt-2.5 flex items-center gap-2 text-[11px] ${
                        lastSyncOutcome.ok && lastSyncOutcome.action !== 'skipped'
                          ? 'text-emerald-600'
                          : lastSyncOutcome.action === 'skipped'
                            ? 'text-amber-600'
                            : 'text-red-600'
                      }`}
                    >
                      {lastSyncOutcome.ok && lastSyncOutcome.action !== 'skipped' ? (
                        <CheckCircle2 size={13} />
                      ) : (
                        <AlertTriangle size={13} />
                      )}
                      <span>
                        {lastSyncOutcome.ok && lastSyncOutcome.action !== 'skipped'
                          ? `同步完成：${ACTION_LABEL[lastSyncOutcome.action] ?? lastSyncOutcome.action}${
                              lastSyncOutcome.conflicts ? `（${lastSyncOutcome.conflicts} 条冲突已自动合并）` : ''
                            }`
                          : lastSyncOutcome.error ?? '同步已跳过'}
                      </span>
                    </div>
                  )}
                </div>

                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                    className="h-4 w-4 [accent-color:var(--accent)]"
                  />
                  启用 WebDAV 同步
                </label>

                <div className="mt-3 space-y-3">
                  <label className="block text-sm text-slate-600">
                    WebDAV URL
                    <input
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="https://dav.example.com"
                      className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[15px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-accent focus:ring-4 focus:ring-accent-ring sm:text-sm"
                    />
                  </label>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block text-sm text-slate-600">
                      用户名
                      <input
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[15px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-accent focus:ring-4 focus:ring-accent-ring sm:text-sm"
                      />
                    </label>
                    <label className="block text-sm text-slate-600">
                      密码（仅后端保存）
                      <input
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={settings.webdav ? '留空则保持原密码' : '应用专用密码'}
                        className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[15px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-accent focus:ring-4 focus:ring-accent-ring sm:text-sm"
                      />
                    </label>
                  </div>
                  <label className="block text-sm text-slate-600">
                    远程路径
                    <input
                      value={remotePath}
                      onChange={(e) => setRemotePath(e.target.value)}
                      placeholder="roamtab/nodes.json"
                      className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[15px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-accent focus:ring-4 focus:ring-accent-ring sm:text-sm"
                    />
                  </label>
                  <p className="text-[11px] text-slate-400">
                    建议使用应用专用密码。凭据仅保存在后端，不会进入导出文件或同步快照。
                  </p>

                  <div className="flex items-center justify-end gap-3 pt-1">
                    {storeError ? (
                      <span className="text-xs text-red-600">{storeError}</span>
                    ) : webdavNotice ? (
                      <span className="text-xs text-slate-500">{webdavNotice}</span>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => void saveWebdav()}
                      disabled={savingWebdav}
                      className="rounded-lg bg-accent px-4 py-2 text-xs text-white transition hover:brightness-110 disabled:opacity-50"
                    >
                      {savingWebdav ? '保存中…' : '保存同步设置'}
                    </button>
                  </div>
                </div>
              </Card>

              <Card>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                    <History size={15} /> 冲突日志
                    {syncStatus?.conflictCount ? (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-normal text-amber-700">
                        {syncStatus.conflictCount}
                      </span>
                    ) : null}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setShowConflicts((v) => !v);
                      if (!showConflicts) void loadConflicts();
                    }}
                    className="text-xs text-accent transition hover:underline"
                  >
                    {showConflicts ? '收起' : '查看'}
                  </button>
                </div>
                {showConflicts && (
                  <div className="mt-3 space-y-2">
                    {conflicts.length === 0 ? (
                      <div className="py-6 text-center text-xs text-slate-400">暂无冲突记录</div>
                    ) : (
                      conflicts
                        .slice()
                        .reverse()
                        .map((c, i) => (
                          <div key={i} className="rounded-xl border border-slate-200 p-3">
                            <div className="mb-1 flex items-center justify-between gap-2">
                              <span className="truncate text-xs font-medium text-slate-700">{c.nodeId}</span>
                              <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] text-amber-700">
                                {c.resolution === 'structure' ? '结构' : c.resolution === 'local' ? '采用本地' : '采用远端'}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {c.field ? `字段 ${c.field} · ` : ''}
                              本地 {c.local.p}/{c.local.c}/{c.local.id} · 远端 {c.remote.p}/{c.remote.c}/{c.remote.id}
                            </div>
                            <div className="mt-1 text-[10px] text-slate-400">{new Date(c.detectedAt).toLocaleString()}</div>
                          </div>
                        ))
                    )}
                  </div>
                )}
              </Card>
            </>
          )}

          {/* ---------------- 重置设置 ---------------- */}
          {section === 'reset' && (
            <>
              <Card>
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-800">重置设置</div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-500">
                      重置成默认配置，如壁纸、布局、主题、时钟、搜索栏与侧边栏，但不会重置图标、网络配置与 WebDAV 同步配置。
                    </p>
                    {resetNotice && <p className="mt-1 text-xs text-emerald-600">{resetNotice}</p>}
                  </div>
                  {confirmReset ? (
                    <div className="flex shrink-0 flex-col gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await resetSettings();
                          setConfirmReset(false);
                          setResetNotice(ok ? '已恢复默认设置' : null);
                          setWallpaperUrl(useAppStore.getState().settings.wallpaper.imageUrl);
                        }}
                        className="rounded-lg bg-red-600 px-3 py-1.5 text-xs text-white transition hover:bg-red-700"
                      >
                        确认重置
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmReset(false)}
                        className="rounded-lg px-3 py-1.5 text-xs text-slate-500 transition hover:bg-slate-100"
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setResetNotice(null);
                        setConfirmReset(true);
                      }}
                      className="shrink-0 rounded-lg bg-accent px-4 py-1.5 text-xs text-white transition hover:brightness-110"
                    >
                      重置
                    </button>
                  )}
                </div>
              </Card>

              <Card>
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-800">重置图标外观</div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-500">
                      恢复默认的图标大小、形状、圆角、间距、透明度、背景、名称样式与最大宽度，不影响图标数据与排序。
                    </p>
                    {iconResetNotice && <p className="mt-1 text-xs text-emerald-600">{iconResetNotice}</p>}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      update({ icons: { ...DEFAULT_SETTINGS.icons } });
                      setIconResetNotice('已恢复默认图标外观');
                    }}
                    className="shrink-0 rounded-lg bg-accent px-4 py-1.5 text-xs text-white transition hover:brightness-110"
                  >
                    重置
                  </button>
                </div>
              </Card>
            </>
          )}

          {/* ---------------- 关于 ---------------- */}
          {section === 'about' && (
            <Card>
              <div className="flex items-center gap-4">
                <div className="h-14 w-14 shrink-0 overflow-hidden rounded-2xl shadow-md">
                  <img src={LOGO_URL} alt="RoamTab" draggable={false} className="h-full w-full" />
                </div>
                <div>
                  <div className="text-base font-semibold text-slate-800">RoamTab</div>
                  <div className="text-xs text-slate-500">网络漫游，一页归位 · v{webPkg.version}</div>
                </div>
              </div>
              <p className="mt-4 text-xs leading-relaxed text-slate-500">
                自托管浏览器起始页：图标网格与文件夹、拖拽排序、Docker 容器发现、WebDAV 多端同步。无账号体系、无订阅，所有数据保存在你自己的设备或 NAS 上。
              </p>
              <dl className="mt-4 space-y-2 border-t border-slate-100 pt-3 text-xs">
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-400">运行方式</dt>
                  <dd className="text-slate-600">自托管（Docker / Node.js）</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-400">数据存储</dt>
                  <dd className="text-slate-600">SQLite + WebDAV 快照（nodes.json）</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-400">前端</dt>
                  <dd className="text-slate-600">React 18 · Vite · Tailwind CSS · dnd-kit</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-400">后端</dt>
                  <dd className="text-slate-600">Fastify · better-sqlite3 · Drizzle ORM</dd>
                </div>
              </dl>
            </Card>
          )}
        </div>
      </div>
    </Modal>
  );
}
