import { useEffect, useRef, useState } from 'react';
import {
  Pencil,
  Trash2,
  Copy,
  ExternalLink,
  ChevronRight,
  ChevronLeft,
  Check,
  Globe,
  Globe2,
  Wifi,
  Network,
  FolderMinus,
  FolderPlus,
  Move,
} from 'lucide-react';
import {
  NETWORK_SCOPES,
  pickNodeAddress,
  resolveNodeAddresses,
  type Node,
  type NetworkScope,
} from '@roamtab/shared';
import { BuiltinIcon } from './BuiltinIcon';
import { Portal } from './Portal';
import {
  useCurrentNetworkScope,
  useNetworkEnvStore,
  useNetworkReachability,
  formatLatency,
} from '../lib/network-env';

interface Props {
  node: Node;
  x: number;
  y: number;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
  /** 仅文件夹：释放分组，把文件夹内图标拆开放回根级网格 */
  onUngroup?: () => void;
  /** 仅根级链接：打开「合并为文件夹」选择弹窗 */
  onMergeFolder?: () => void;
  /** 切换编辑模式（快速移动图标位置 + 右上角 × 快速删除） */
  editMode?: boolean;
  onToggleEditMode?: () => void;
  /** 打开链接（未提供时默认新标签页打开） */
  onOpenUrl?: (url: string) => void;
}

type SubmenuKind = 'open' | 'copy';

/** 桌面端右键菜单项 */
const ITEM =
  'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-slate-700 transition-colors hover:bg-slate-100 focus:bg-slate-100 focus:outline-none';
const SUB_ITEM =
  'flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-slate-700 transition-colors hover:bg-slate-100 focus:bg-slate-100 focus:outline-none disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent disabled:focus:bg-transparent';

/** 移动端底部操作面板：分组卡片里的行 */
const SHEET_ROW =
  'flex min-h-[52px] w-full items-center gap-3 px-4 py-3 text-left text-[15px] text-slate-700 transition-colors focus:outline-none focus-visible:bg-slate-200/70 active:bg-slate-200/70';
const DESKTOP_MENU_W = 184;

const SCOPE_LABEL: Record<NetworkScope, string> = {
  public4: '外网V4',
  public6: '外网V6',
  lan: '局域网',
  mesh: '组网',
};
const SCOPE_ICON: Record<NetworkScope, typeof Globe> = {
  public4: Globe,
  public6: Globe2,
  lan: Wifi,
  mesh: Network,
};

function fallbackCopy(text: string) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
  } catch {
    /* 忽略：浏览器不支持时静默失败 */
  }
  document.body.removeChild(ta);
}

function copyText(text: string) {
  try {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
      return;
    }
  } catch {
    /* 忽略：回退到 execCommand */
  }
  fallbackCopy(text);
}

function hostOf(url: string | null | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** 窄屏下使用底部操作面板（更贴近原生 App 的手势区与触控习惯） */
function useIsCompact(): boolean {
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
  return compact;
}

function ContextMenuInner({
  node,
  x,
  y,
  onClose,
  onEdit,
  onDelete,
  onUngroup,
  onMergeFolder,
  editMode = false,
  onToggleEditMode,
  onOpenUrl,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const compact = useIsCompact();
  /** 当前网络环境：在地址列表里标出默认会使用的那个地址 */
  const currentNetwork = useCurrentNetworkScope();
  const reachability = useNetworkReachability();
  const latencies = useNetworkEnvStore((s) => s.latencies);
  const [submenu, setSubmenu] = useState<SubmenuKind | null>(null);
  const submenuRef = useRef<SubmenuKind | null>(null);
  submenuRef.current = submenu;
  /** 移动端面板内的二级页面（选择打开 / 复制哪个网络范围的地址） */
  const [page, setPage] = useState<SubmenuKind | null>(null);
  const pageRef = useRef<SubmenuKind | null>(null);
  pageRef.current = page;
  const [copied, setCopied] = useState<NetworkScope | null>(null);
  const timerRef = useRef<number | null>(null);

  const addresses = node.type === 'link' ? resolveNodeAddresses(node) : [];
  const addrMap = new Map<NetworkScope, string>(addresses.map((a) => [a.scope, a.url]));

  useEffect(() => {
    // pointerdown 兼容鼠标与触摸，且不会在长按菜单打开后的抬手阶段被合成 mousedown 误关
    const close = (e: PointerEvent) => {
      if (ref.current?.contains(e.target as globalThis.Node)) return;
      // 在菜单外按下关闭时吞掉随后的 click，避免“点空白关闭菜单”同时误触下方的图标或时钟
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
      if (e.key !== 'Escape') return;
      if (pageRef.current) {
        setPage(null);
        return;
      }
      if (submenuRef.current) {
        const kind = submenuRef.current;
        setSubmenu(null);
        requestAnimationFrame(() => {
          ref.current?.querySelector<HTMLButtonElement>(`[data-submenu-parent="${kind}"]`)?.focus();
        });
        return;
      }
      onCloseRef.current();
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc);
    // 桌面端右键菜单打开时聚焦第一项，便于键盘操作；移动端底部面板不抢焦点，避免出现聚焦框
    if (!window.matchMedia('(max-width: 639px)').matches) {
      ref.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    }
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', esc);
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const focusSubmenuFirst = (kind: SubmenuKind) => {
    setSubmenu(kind);
    requestAnimationFrame(() => {
      ref.current
        ?.querySelector<HTMLButtonElement>(`[data-submenu="${kind}"] [role="menuitem"]:not([disabled])`)
        ?.focus();
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    const root = ref.current;
    if (!root) return;
    const sub = root.querySelector<HTMLElement>('[data-submenu]');
    const inSub = Boolean(sub && sub.contains(document.activeElement));
    const container = (inSub ? sub : root) as HTMLElement;
    const items = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])'),
    );
    const idx = items.indexOf(document.activeElement as HTMLButtonElement);
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        if (items.length) items[idx < 0 ? 0 : (idx + 1) % items.length].focus();
        break;
      case 'ArrowUp':
        e.preventDefault();
        if (items.length) items[idx < 0 ? items.length - 1 : (idx - 1 + items.length) % items.length].focus();
        break;
      case 'ArrowLeft':
        if (inSub && submenu) {
          e.preventDefault();
          e.stopPropagation();
          const kind = submenu;
          setSubmenu(null);
          requestAnimationFrame(() => {
            root.querySelector<HTMLButtonElement>(`[data-submenu-parent="${kind}"]`)?.focus();
          });
        } else if (compact && page) {
          e.preventDefault();
          setPage(null);
        }
        break;
      case 'Home':
        e.preventDefault();
        items[0]?.focus();
        break;
      case 'End':
        e.preventDefault();
        items[items.length - 1]?.focus();
        break;
      case 'Tab':
        e.preventDefault();
        onClose();
        break;
      default:
        break;
    }
  };

  const chooseAddress = (kind: SubmenuKind, scope: NetworkScope) => {
    const url = addrMap.get(scope);
    if (!url) return;
    if (kind === 'open') {
      if (onOpenUrl) onOpenUrl(url);
      else window.open(url, '_blank', 'noopener,noreferrer');
      onClose();
      return;
    }
    copyText(url);
    setCopied(scope);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => onCloseRef.current(), 650);
  };

  const scopeRows = NETWORK_SCOPES.map((s) => {
    const url = addrMap.get(s);
    const Icon = SCOPE_ICON[s];
    return { s, url, Icon };
  });

  /** 仅配置了一个网络地址时不需要多级菜单，直接打开/复制该地址 */
  const singleAddress = addresses.length === 1 ? addresses[0] : null;
  /** 与点击图标完全一致的地址选择：优先当前检测到的网络环境 */
  const picked = node.type === 'link' ? pickNodeAddress(node, currentNetwork, reachability) : null;
  const openPicked = () => {
    if (picked) chooseAddress('open', picked.scope);
  };

  // ---------------- 桌面端：悬浮右键菜单 ----------------
  const renderDesktopSubmenu = (kind: SubmenuKind) => (
    <div
      data-submenu={kind}
      role="menu"
      aria-label={kind === 'open' ? '选择要打开的地址' : '选择要复制的地址'}
      className={`absolute top-0 z-50 w-60 rounded-xl border border-slate-200/80 bg-white/95 p-1.5 shadow-[0_18px_50px_-16px_rgba(15,23,42,0.4)] backdrop-blur-xl ${
        flipLeft ? 'right-full mr-1' : 'left-full ml-1'
      }`}
    >
      {scopeRows.map(({ s, url, Icon }) => (
        <button
          key={s}
          type="button"
          role="menuitem"
          disabled={!url}
          title={url ?? `${SCOPE_LABEL[s]}地址未配置`}
          onClick={() => chooseAddress(kind, s)}
          className={SUB_ITEM}
        >
          <Icon size={15} className="mt-0.5 shrink-0 text-slate-400" />
          <span className="min-w-0 flex-1">
            <span className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5">
                {SCOPE_LABEL[s]}地址
                {currentNetwork === s && (
                  <span className="rounded-full bg-accent-soft px-1.5 py-px text-[10px] font-medium leading-tight text-accent">
                    当前网络
                  </span>
                )}
              </span>
              {kind === 'copy' && copied === s && <Check size={14} className="shrink-0 text-emerald-600" />}
            </span>
            <span className="mt-0.5 flex items-center justify-between gap-2">
              <span className="min-w-0 truncate text-[11px] leading-tight text-slate-400">
                {url ?? '未配置'}
              </span>
              {url && (
                <span className="shrink-0 text-[10px] tabular-nums text-slate-400">
                  {formatLatency(latencies[s])}
                </span>
              )}
            </span>
          </span>
        </button>
      ))}
    </div>
  );

  const renderDesktopParent = (kind: SubmenuKind, icon: React.ReactNode, label: string) => (
    <div
      className="relative"
      onPointerEnter={(e) => {
        if (e.pointerType !== 'touch') setSubmenu(kind);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== 'touch') setSubmenu((cur) => (cur === kind ? null : cur));
      }}
    >
      <button
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={submenu === kind}
        data-submenu-parent={kind}
        onFocus={() => setSubmenu((cur) => (cur === kind ? cur : null))}
        onClick={() => setSubmenu((cur) => (cur === kind ? null : kind))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            e.stopPropagation();
            focusSubmenuFirst(kind);
          }
        }}
        className={`${ITEM} justify-between`}
      >
        <span className="flex items-center gap-2.5">
          {icon} {label}
        </span>
        <ChevronRight size={14} className="text-slate-400" />
      </button>
      {submenu === kind && renderDesktopSubmenu(kind)}
    </div>
  );

  const isNarrow = window.innerWidth < 640;
  const menuWidth = isNarrow ? 192 : DESKTOP_MENU_W;
  const left = Math.max(8, Math.min(x, window.innerWidth - menuWidth - 8));
  const top = Math.max(8, Math.min(y, window.innerHeight - 250));
  const flipLeft = left + DESKTOP_MENU_W + 248 > window.innerWidth - 8;

  // ---------------- 移动端：底部操作面板 ----------------
  if (compact) {
    const pickedLatency = picked ? latencies[picked.scope] ?? null : null;
    const subtitle =
      node.type === 'folder'
        ? '文件夹'
        : `${hostOf(picked?.url ?? node.url) || '快捷链接'}${
            pickedLatency !== null ? ` · ${formatLatency(pickedLatency)}` : ''
          }`;
    const hasAddress = addresses.length > 0;

    const sheetRow = (
      icon: React.ReactNode,
      label: string,
      onClick: () => void,
      opts: { danger?: boolean; chevron?: boolean; desc?: string; key?: string } = {},
    ) => (
      <button
        key={opts.key ?? label}
        type="button"
        role="menuitem"
        onClick={onClick}
        className={`${SHEET_ROW} ${opts.danger ? 'text-red-600 active:bg-red-50' : ''}`}
      >
        <span
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] ${
            opts.danger ? 'bg-red-50 text-red-500' : 'bg-white text-slate-600 shadow-[0_1px_2px_rgba(15,23,42,0.08)] ring-1 ring-slate-200/70'
          }`}
        >
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium leading-tight">{label}</span>
          {opts.desc && <span className="mt-0.5 block text-[11px] font-normal text-slate-400">{opts.desc}</span>}
        </span>
        {opts.chevron && <ChevronRight size={17} className="shrink-0 text-slate-300" />}
      </button>
    );

    return (
      <div className="animate-fade-in fixed inset-0 z-50 flex items-end" role="presentation">
        <div aria-hidden className="absolute inset-0 bg-slate-950/40 backdrop-blur-[2px]" />
        <div
          ref={ref}
          role="menu"
          aria-label={`${node.name} 操作菜单`}
          onKeyDown={handleKeyDown}
          className="animate-sheet-up relative max-h-[84dvh] w-full overflow-y-auto overscroll-contain rounded-t-[26px] border-t border-white/60 bg-white/95 px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-2 text-slate-700 shadow-[0_-22px_60px_-24px_rgba(6,24,48,0.55)] backdrop-blur-2xl"
        >
          <div aria-hidden className="mx-auto mb-1.5 h-1 w-9 rounded-full bg-slate-300/90" />

          {page === null ? (
            <>
              <div className="flex items-center gap-3 px-2 pb-3 pt-1">
                <BuiltinIcon
                  name={node.name}
                  iconName={node.iconName}
                  iconType={node.iconType}
                  iconUrl={node.iconUrl}
                  iconRef={node.iconRef}
                  siteUrl={node.url}
                  size={38}
                  radius={11}
                />
                <div className="min-w-0">
                  <div className="truncate text-[16px] font-semibold tracking-tight text-slate-900">
                    {node.name}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-slate-400">{subtitle}</div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="overflow-hidden rounded-2xl bg-slate-100/80">
                  {sheetRow(<Pencil size={16} />, '编辑信息', onEdit)}
                  {onToggleEditMode &&
                    sheetRow(
                      <Move size={16} />,
                      editMode ? '完成编辑' : '编辑模式',
                      onToggleEditMode,
                      { desc: '拖动图标调整位置，右上角 × 快速删除' },
                    )}
                  {onMergeFolder &&
                    sheetRow(<FolderPlus size={16} />, '合并为文件夹…', onMergeFolder, {
                      desc: '选择另一个链接图标合并为新文件夹',
                    })}
                  {node.type === 'folder' &&
                    onUngroup &&
                    sheetRow(<FolderMinus size={16} />, '释放分组', onUngroup, {
                      desc: '拆开文件夹，把里面的图标放回网格',
                    })}
                </div>

                {hasAddress && (
                  <div className="overflow-hidden rounded-2xl bg-slate-100/80">
                    {singleAddress ? (
                      <>
                        {sheetRow(<ExternalLink size={16} />, '打开', () =>
                          chooseAddress('open', singleAddress.scope),
                        )}
                        <div className="mx-4 h-px bg-slate-200/80" />
                        {sheetRow(
                          <Copy size={16} />,
                          copied === singleAddress.scope ? '已复制' : '复制链接',
                          () => chooseAddress('copy', singleAddress.scope),
                          { key: 'copy' },
                        )}
                      </>
                    ) : (
                      <>
                        {sheetRow(<ExternalLink size={16} />, '打开', openPicked, {
                          desc: picked ? `按当前网络打开${SCOPE_LABEL[picked.scope]}地址` : undefined,
                          key: 'open-picked',
                        })}
                        {sheetRow(<ExternalLink size={16} />, '选择其他地址打开', () => setPage('open'), {
                          chevron: true,
                          key: 'open-other',
                        })}
                        <div className="mx-4 h-px bg-slate-200/80" />
                        {sheetRow(<Copy size={16} />, '复制链接', () => setPage('copy'), { chevron: true })}
                      </>
                    )}
                  </div>
                )}

                <div className="overflow-hidden rounded-2xl bg-slate-100/80">
                  {sheetRow(<Trash2 size={16} />, '删除', onDelete, { danger: true })}
                </div>
              </div>
            </>
          ) : (
            <div className="animate-pop-in">
              <div className="flex items-center gap-2 px-1 pb-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => setPage(null)}
                  className="-ml-1 flex items-center gap-1 rounded-full px-2 py-1.5 text-[13px] font-medium text-accent outline-none transition focus-visible:ring-2 focus-visible:ring-accent-ring active:scale-95 active:bg-accent-soft"
                >
                  <ChevronLeft size={17} /> 返回
                </button>
                <span className="text-[13px] font-semibold text-slate-800">
                  {page === 'open' ? '选择要打开的地址' : '选择要复制的地址'}
                </span>
              </div>
              <div className="overflow-hidden rounded-2xl bg-slate-100/80">
                {scopeRows.map(({ s, url, Icon }) => (
                  <button
                    key={s}
                    type="button"
                    role="menuitem"
                    disabled={!url}
                    onClick={() => chooseAddress(page, s)}
                    className={`flex w-full items-center gap-3 px-4 py-3 text-left outline-none transition-colors focus-visible:bg-slate-200/70 active:bg-slate-200/70 disabled:opacity-40 disabled:active:bg-transparent`}
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] bg-white text-slate-600 shadow-[0_1px_2px_rgba(15,23,42,0.08)] ring-1 ring-slate-200/70">
                      <Icon size={17} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 text-[15px] font-medium text-slate-800">
                        {SCOPE_LABEL[s]}地址
                        {currentNetwork === s && (
                          <span className="rounded-full bg-accent-soft px-1.5 py-px text-[10px] font-medium leading-tight text-accent">
                            当前网络
                          </span>
                        )}
                        {page === 'copy' && copied === s && (
                          <Check size={15} className="shrink-0 text-emerald-600" />
                        )}
                      </span>
                      <span className="mt-0.5 block truncate text-[12px] text-slate-400">
                        {url ?? '未配置'}
                      </span>
                    </span>
                    {url ? (
                      <span className="flex shrink-0 items-center gap-1.5">
                        <span className="text-[11px] tabular-nums text-slate-400">
                          {formatLatency(latencies[s])}
                        </span>
                        <ChevronRight size={16} className="text-slate-300" />
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
              <p className="px-2 pb-1 pt-2 text-[11px] leading-relaxed text-slate-400">
                {page === 'open'
                  ? '点击后将在浏览器中打开所选网络范围的地址，当前设备需能访问该地址。'
                  : '点击后复制到剪贴板，按当前网络环境粘贴使用。'}
              </p>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ---------------- 桌面端：悬浮右键菜单 ----------------
  return (
    <div
      ref={ref}
      style={{ left, top, width: DESKTOP_MENU_W }}
      className="fixed z-50 max-w-[calc(100vw-16px)] rounded-xl border border-slate-200/80 bg-white/95 p-1.5 shadow-[0_18px_50px_-16px_rgba(15,23,42,0.4)] backdrop-blur-xl"
      role="menu"
      aria-label={`${node.name} 操作菜单`}
      onKeyDown={handleKeyDown}
    >
      <button
        type="button"
        className={ITEM}
        onMouseEnter={() => setSubmenu(null)}
        onFocus={() => setSubmenu(null)}
        onClick={onEdit}
        role="menuitem"
      >
        <Pencil size={15} className="text-slate-400" /> 编辑信息
      </button>
      {onToggleEditMode && (
        <button
          type="button"
          className={ITEM}
          onMouseEnter={() => setSubmenu(null)}
          onFocus={() => setSubmenu(null)}
          onClick={onToggleEditMode}
          role="menuitem"
          title="编辑模式：拖动图标快速调整位置，右上角 × 快速删除"
        >
          <Move size={15} className="text-slate-400" /> {editMode ? '完成编辑' : '编辑模式'}
        </button>
      )}
      {onMergeFolder && (
        <button
          type="button"
          className={ITEM}
          onMouseEnter={() => setSubmenu(null)}
          onFocus={() => setSubmenu(null)}
          onClick={onMergeFolder}
          role="menuitem"
          title="选择另一个链接图标合并为新文件夹"
        >
          <FolderPlus size={15} className="text-slate-400" /> 合并为文件夹…
        </button>
      )}
      {node.type === 'folder' && onUngroup && (
        <button
          type="button"
          className={ITEM}
          onMouseEnter={() => setSubmenu(null)}
          onFocus={() => setSubmenu(null)}
          onClick={onUngroup}
          role="menuitem"
          title="拆开文件夹，把里面的图标放回网格"
        >
          <FolderMinus size={15} className="text-slate-400" /> 释放分组
        </button>
      )}
      {addresses.length > 0 && (
        <>
          <div className="my-1 h-px bg-slate-200/70" />
          {singleAddress ? (
            <>
              <button
                type="button"
                className={ITEM}
                onMouseEnter={() => setSubmenu(null)}
                onFocus={() => setSubmenu(null)}
                onClick={() => chooseAddress('open', singleAddress.scope)}
                role="menuitem"
                title={`${SCOPE_LABEL[singleAddress.scope]}地址 · ${singleAddress.url}`}
              >
                <ExternalLink size={15} className="text-slate-400" /> 打开
              </button>
              <button
                type="button"
                className={`${ITEM} justify-between`}
                onMouseEnter={() => setSubmenu(null)}
                onFocus={() => setSubmenu(null)}
                onClick={() => chooseAddress('copy', singleAddress.scope)}
                role="menuitem"
                title={`${SCOPE_LABEL[singleAddress.scope]}地址 · ${singleAddress.url}`}
              >
                <span className="flex items-center gap-2.5">
                  <Copy size={15} className="text-slate-400" /> {copied === singleAddress.scope ? '已复制' : '复制链接'}
                </span>
                {copied === singleAddress.scope && <Check size={14} className="shrink-0 text-emerald-600" />}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className={ITEM}
                onMouseEnter={() => setSubmenu(null)}
                onFocus={() => setSubmenu(null)}
                onClick={openPicked}
                role="menuitem"
                title={
                  picked
                    ? `按当前网络打开${SCOPE_LABEL[picked.scope]}地址 · ${picked.url}`
                    : '按当前网络打开'
                }
                data-open-picked=""
              >
                <ExternalLink size={15} className="text-slate-400" /> 打开
                {picked && (
                  <span className="ml-auto rounded-full bg-accent-soft px-1.5 py-px text-[10px] font-medium leading-tight text-accent">
                    {SCOPE_LABEL[picked.scope]}
                  </span>
                )}
              </button>
              {renderDesktopParent('open', <ExternalLink size={15} className="text-slate-400" />, '选择其他地址打开')}
              {renderDesktopParent('copy', <Copy size={15} className="text-slate-400" />, '复制链接')}
            </>
          )}
        </>
      )}
      <div className="my-1 h-px bg-slate-200/70" />
      <button
        type="button"
        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-red-600 transition-colors hover:bg-red-50 focus:bg-red-50 focus:outline-none"
        onMouseEnter={() => setSubmenu(null)}
        onFocus={() => setSubmenu(null)}
        onClick={onDelete}
        role="menuitem"
      >
        <Trash2 size={15} /> 删除
      </button>
    </div>
  );
}

export function ContextMenu(props: Props) {
  return (
    <Portal>
      <ContextMenuInner {...props} />
    </Portal>
  );
}
