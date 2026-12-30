import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  CalendarDays,
  Check,
  ChevronDown,
  Cloud,
  Compass,
  ExternalLink,
  LayoutGrid,
  Loader2,
  PencilLine,
  Plus,
  Search,
  SearchX,
  Sparkles,
  X,
} from 'lucide-react';
import { DEFAULT_GROUP_ID, detectNetworkScope, type IconGroup, type WidgetType } from '@roamtab/shared';
import { useAppStore } from '../store/useAppStore';
import { Modal } from './Modal';
import { BuiltinIcon } from './BuiltinIcon';
import {
  HOT_SITES,
  SITE_CATALOG,
  SITE_CATEGORIES,
  searchSites,
  type CatalogSite,
  type SiteCategory,
} from '../lib/site-catalog';

interface Props {
  open: boolean;
  onClose: () => void;
  /** 切到「自定义图标」（手动填写名称、地址与图标） */
  onCustom: () => void;
  /** 添加天气 / 日历小组件 */
  onAddWidget: (kind: WidgetType) => void;
}

/** 比较站点是否已添加：忽略协议、www 前缀与末尾斜杠 */
function siteKey(raw: string): string {
  try {
    const u = new URL(raw);
    return `${u.hostname.replace(/^www\./i, '')}${u.pathname.replace(/\/+$/, '')}`.toLowerCase();
  } catch {
    return raw.trim().toLowerCase();
  }
}

interface GroupSelectProps {
  groups: IconGroup[];
  value: string;
  onChange: (id: string) => void;
}

/** 「添加到：分组」下拉：透明背景 + 自定义箭头，与截图顶部一致 */
function GroupSelect({ groups, value, onChange }: GroupSelectProps) {
  return (
    <label className="relative flex shrink-0 items-center gap-1.5 text-xs text-slate-500">
      <span className="whitespace-nowrap">添加到</span>
      <span className="relative inline-flex items-center">
        <select
          aria-label="添加到分组"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-9 max-w-[118px] cursor-pointer appearance-none rounded-full bg-white/75 py-0 pl-3 pr-7 text-[13px] font-medium text-slate-700 outline-none ring-1 ring-white/80 transition focus:ring-2 focus:ring-accent/40 sm:h-8"
        >
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
        <ChevronDown
          size={14}
          strokeWidth={2.1}
          className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400"
        />
      </span>
    </label>
  );
}

const WIDGET_CARDS: Array<{ kind: WidgetType; name: string; desc: string }> = [
  { kind: 'weather', name: '天气', desc: 'Open-Meteo 实时天气、空气质量、逐小时与 7 日预报，可切换城市' },
  { kind: 'calendar', name: '日历', desc: '公历、农历、干支生肖、节假日调休、节气与黄历宜忌详情' },
];

export function AddIconDialog({ open, onClose, onCustom, onAddWidget }: Props) {
  const nodes = useAppStore((s) => s.nodes);
  const addNode = useAppStore((s) => s.addNode);
  const clearError = useAppStore((s) => s.clearError);
  const groups = useAppStore((s) => s.settings.groups);
  const activeGroupId = useAppStore((s) => s.activeGroupId);

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<SiteCategory>('热门');
  const [section, setSection] = useState<'sites' | 'widgets'>('sites');
  const [targetGroupId, setTargetGroupId] = useState(activeGroupId || DEFAULT_GROUP_ID);
  const [pending, setPending] = useState<Set<string>>(() => new Set());
  const [status, setStatus] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const statusTimerRef = useRef<number | null>(null);
  const tabRefs = useRef<Partial<Record<SiteCategory, HTMLButtonElement | null>>>({});
  const searchRef = useRef<HTMLInputElement>(null);

  const clearStatusTimer = () => {
    if (statusTimerRef.current !== null) {
      window.clearTimeout(statusTimerRef.current);
      statusTimerRef.current = null;
    }
  };

  const flashStatus = (text: string, tone: 'ok' | 'error') => {
    clearStatusTimer();
    setStatus({ tone, text });
    statusTimerRef.current = window.setTimeout(() => {
      statusTimerRef.current = null;
      setStatus(null);
    }, 2400);
  };

  // 每次打开重置为「热门」并定位到当前分组
  useEffect(() => {
    if (!open) return;
    setQuery('');
    setCategory('热门');
    setSection('sites');
    setTargetGroupId(activeGroupId || DEFAULT_GROUP_ID);
    setPending(new Set());
    setStatus(null);
    clearError();
    return () => {
      clearStatusTimer();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeGroupId]);

  // 已存在的链接地址集合：同一网站不重复添加
  const existingKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const n of nodes) {
      if (n.type !== 'link') continue;
      if (n.url) keys.add(siteKey(n.url));
      for (const url of Object.values(n.urls ?? {})) {
        if (url) keys.add(siteKey(url));
      }
    }
    return keys;
  }, [nodes]);

  const isSearching = query.trim().length > 0;
  const searchResults = useMemo(() => (isSearching ? searchSites(query) : []), [isSearching, query]);
  const shownSites = useMemo<CatalogSite[]>(() => {
    if (isSearching) return searchResults;
    if (category === '热门') return HOT_SITES;
    return SITE_CATALOG.filter((s) => s.category === category);
  }, [isSearching, searchResults, category]);

  if (!open) return null;

  const effectiveTargetGroupId = groups.some((g) => g.id === targetGroupId)
    ? targetGroupId
    : groups[0]?.id ?? DEFAULT_GROUP_ID;
  const targetGroupName = groups.find((g) => g.id === effectiveTargetGroupId)?.name ?? '当前分组';

  const pickCategory = (next: SiteCategory, el: HTMLButtonElement | null) => {
    setCategory(next);
    setQuery('');
    // 让点击的分类标签在横向滚动条里居中可见
    window.requestAnimationFrame(() => {
      tabRefs.current[next]?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      el?.blur();
    });
  };

  const addSite = async (site: CatalogSite) => {
    if (pending.has(site.id) || existingKeys.has(siteKey(site.url))) return;
    setPending((prev) => new Set(prev).add(site.id));
    const ok = await addNode({
      name: site.name,
      type: 'link',
      url: site.url,
      network: detectNetworkScope(site.url),
      iconType: 'builtin',
      iconName: site.brand,
      groupId: effectiveTargetGroupId,
    });
    setPending((prev) => {
      const next = new Set(prev);
      next.delete(site.id);
      return next;
    });
    if (ok) {
      flashStatus(`已将「${site.name}」添加到 ${targetGroupName}`, 'ok');
    } else {
      flashStatus(useAppStore.getState().error ?? '添加失败，请稍后重试', 'error');
    }
  };

  const openCategory = (next: SiteCategory) => (e: MouseEvent<HTMLButtonElement>) =>
    pickCategory(next, e.currentTarget);

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="add-icon-dialog-title"
      panelClassName="relative flex h-[calc(100dvh-1.5rem)] w-full max-w-[1040px] animate-pop-in flex-col overflow-hidden rounded-[24px] bg-[linear-gradient(155deg,#edf4ff_0%,#f7f9fd_46%,#eef2ff_100%)] shadow-2xl sm:h-[min(750px,calc(100dvh-2rem))]"
    >
      {/* 顶部：标题 / 搜索 / 分组选择 / 关闭 */}
      <div className="shrink-0 px-3 pt-[max(0.8rem,env(safe-area-inset-top))] sm:px-5 sm:pt-4">
        <div className="flex items-center gap-2.5">
          <h2
            id="add-icon-dialog-title"
            className="hidden shrink-0 text-[17px] font-semibold tracking-tight text-slate-800 sm:block"
          >
            添加图标
          </h2>
          <div className="relative min-w-0 flex-1 sm:max-w-[340px]">
            <Search
              size={16}
              strokeWidth={2}
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              ref={searchRef}
              data-autofocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="输入并搜索"
              type="text"
              inputMode="search"
              enterKeyHint="search"
              autoComplete="off"
              spellCheck={false}
              aria-label="搜索网站"
              className="h-10 w-full rounded-full border-0 bg-white/80 py-0 pl-9 pr-9 text-[14px] text-slate-800 shadow-sm ring-1 ring-white/90 outline-none transition placeholder:text-slate-400 focus:bg-white focus:ring-2 focus:ring-accent/35 sm:h-9"
            />
            {query && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => {
                  setQuery('');
                  searchRef.current?.focus();
                }}
                className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-600"
              >
                <X size={13} />
              </button>
            )}
          </div>
          <div className="hidden sm:block">
            <GroupSelect groups={groups} value={effectiveTargetGroupId} onChange={setTargetGroupId} />
          </div>
          <div className="ml-auto" />
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/60 text-slate-500 ring-1 ring-white/80 transition hover:bg-white hover:text-slate-800 active:scale-95 sm:h-9 sm:w-9"
          >
            <X size={18} />
          </button>
        </div>

        {/* 手机端第二行：导航切换 + 添加到分组 */}
        <div className="mt-2 flex flex-wrap items-center gap-2 sm:hidden">
          <div className="flex min-w-[170px] flex-1 gap-1 rounded-full bg-white/55 p-1 ring-1 ring-white/75">
            <button
              type="button"
              aria-current={section === 'sites' ? 'page' : undefined}
              onClick={() => setSection('sites')}
              className={`flex h-8 flex-1 items-center justify-center gap-1.5 rounded-full text-[12px] font-medium transition ${
                section === 'sites' ? 'bg-white text-accent shadow-sm' : 'text-slate-600 active:bg-white/60'
              }`}
            >
              <Compass size={14} strokeWidth={2.1} />
              网址导航
            </button>
            <button
              type="button"
              aria-current={section === 'widgets' ? 'page' : undefined}
              onClick={() => setSection('widgets')}
              className={`flex h-8 flex-1 items-center justify-center gap-1.5 rounded-full text-[12px] font-medium transition ${
                section === 'widgets' ? 'bg-white text-accent shadow-sm' : 'text-slate-600 active:bg-white/60'
              }`}
            >
              <LayoutGrid size={14} strokeWidth={2} />
              小组件
            </button>
            <button
              type="button"
              onClick={onCustom}
              className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-full text-[12px] font-medium text-slate-600 transition active:bg-white/60"
            >
              <PencilLine size={14} strokeWidth={1.9} />
              自定义
            </button>
          </div>
          <GroupSelect groups={groups} value={effectiveTargetGroupId} onChange={setTargetGroupId} />
        </div>
      </div>

      {/* 主体：侧栏导航 + 分类标签 + 站点卡片 */}
      <div className="flex min-h-0 flex-1 overflow-hidden pt-2 sm:px-5 sm:pt-3">
        <aside className="hidden w-[126px] shrink-0 flex-col gap-1 pr-2 sm:flex">
          <button
            type="button"
            aria-current={section === 'sites' ? 'page' : undefined}
            onClick={() => setSection('sites')}
            className={`flex h-10 items-center gap-2 rounded-xl px-3 text-[13px] font-medium transition ${
              section === 'sites'
                ? 'bg-white text-accent shadow-[0_4px_14px_-8px_rgba(15,23,42,0.35)] ring-1 ring-white'
                : 'text-slate-600 hover:bg-white/65 hover:text-slate-900'
            }`}
          >
            <Compass size={16} strokeWidth={2.1} />
            网址导航
          </button>
          <button
            type="button"
            aria-current={section === 'widgets' ? 'page' : undefined}
            onClick={() => setSection('widgets')}
            className={`flex h-10 items-center gap-2 rounded-xl px-3 text-[13px] font-medium transition ${
              section === 'widgets'
                ? 'bg-white text-accent shadow-[0_4px_14px_-8px_rgba(15,23,42,0.35)] ring-1 ring-white'
                : 'text-slate-600 hover:bg-white/65 hover:text-slate-900'
            }`}
          >
            <LayoutGrid size={16} strokeWidth={2} />
            小组件
          </button>
          <button
            type="button"
            onClick={onCustom}
            className="flex h-10 items-center gap-2 rounded-xl px-3 text-[13px] font-medium text-slate-600 transition hover:bg-white/65 hover:text-slate-900"
          >
            <PencilLine size={16} strokeWidth={1.9} />
            自定义图标
          </button>
          <div className="mt-auto mb-3 rounded-xl bg-white/45 px-2.5 py-2 text-[11px] leading-relaxed text-slate-400 ring-1 ring-white/60">
            <span className="flex items-center gap-1 font-medium text-slate-500">
              <Sparkles size={12} className="shrink-0 text-amber-400" />
              离线可用
            </span>
            <span className="mt-0.5 block">内置 {SITE_CATALOG.length} 个站点</span>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* 分类标签条：横向滚动，隐藏滚动条；搜索时跨分类检索，收起标签 */}
          {!isSearching && section === 'sites' && (
            <div className="hide-scrollbar flex shrink-0 gap-1.5 overflow-x-auto px-3 pb-2.5 sm:gap-1 sm:px-0">
              {SITE_CATEGORIES.map((cat) => {
                const active = category === cat;
                return (
                  <button
                    key={cat}
                    ref={(el) => {
                      tabRefs.current[cat] = el;
                    }}
                    type="button"
                    aria-pressed={active}
                    onClick={openCategory(cat)}
                    className={`h-8 shrink-0 whitespace-nowrap rounded-full px-3.5 text-[13px] font-medium transition active:scale-95 sm:px-2.5 sm:text-xs ${
                      active
                        ? 'bg-accent text-white shadow-[0_8px_18px_-10px_var(--accent)]'
                        : 'bg-white/55 text-slate-600 ring-1 ring-white/75 hover:bg-white hover:text-slate-900'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          )}

          {/* 卡片滚动区 */}
          <div className="nice-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:px-0 sm:pb-4">
            {isSearching && (
              <p className="mb-2.5 mt-1 flex items-center gap-1.5 text-[12px] text-slate-500">
                <Search size={13} className="text-slate-400" />
                搜索「{query.trim()}」共找到 {shownSites.length} 个网站
              </p>
            )}

            {section === 'widgets' && !isSearching ? (
              <div className="grid grid-cols-1 gap-3 pb-2 min-[560px]:grid-cols-2">
                {WIDGET_CARDS.map((card) => (
                  <article
                    key={card.kind}
                    className="flex min-h-[156px] flex-col rounded-[20px] border border-white/80 bg-white/70 p-4 shadow-[0_6px_20px_-16px_rgba(15,23,42,0.4)] backdrop-blur-xl transition hover:-translate-y-0.5 hover:bg-white/95"
                  >
                    <div className="flex items-start gap-3">
                      <span
                        className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-[14px] text-white shadow-sm ${
                          card.kind === 'weather' ? 'bg-[#5d7c92]' : 'bg-[#f45b5b]'
                        }`}
                      >
                        {card.kind === 'weather' ? <Cloud size={24} /> : <CalendarDays size={24} />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <h3 className="text-[15px] font-semibold text-slate-800">{card.name}组件</h3>
                        <p className="mt-1 text-[12px] leading-[1.55] text-slate-500">{card.desc}</p>
                        <p className="mt-1.5 text-[11px] text-slate-400">支持 1×1 / 2×2 / 4×2，添加后右键可随时调整尺寸</p>
                      </div>
                    </div>
                    <div className="mt-auto flex justify-end pt-3">
                      <button
                        type="button"
                        data-add-widget={card.kind}
                        onClick={() => {
                          onAddWidget(card.kind);
                          onClose();
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-full bg-accent px-4 text-xs font-medium text-white shadow-[0_6px_14px_-8px_var(--accent)] transition hover:brightness-110 active:scale-95"
                      >
                        <Plus size={14} strokeWidth={2.2} />
                        添加{card.name}组件
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            ) : shownSites.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-[22px] border border-dashed border-slate-300/80 bg-white/40 px-6 py-14 text-center">
                <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white/85 text-slate-400 shadow-sm">
                  <SearchX size={26} strokeWidth={1.7} />
                </span>
                <p className="mt-4 text-sm font-medium text-slate-700">
                  没有找到与「{query.trim()}」相关的网站
                </p>
                <p className="mt-1 text-xs text-slate-400">换个关键词试试，或者直接自定义添加</p>
                <button
                  type="button"
                  onClick={onCustom}
                  className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-full bg-accent px-4 text-xs font-medium text-white shadow-[0_8px_18px_-10px_var(--accent)] transition hover:brightness-110 active:scale-95"
                >
                  <Plus size={14} strokeWidth={2.2} />
                  自定义添加
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 pb-2 min-[560px]:grid-cols-2 lg:grid-cols-3">
                {!isSearching && category === '热门' && (
                  <article className="flex min-h-[118px] flex-col rounded-[18px] border border-dashed border-accent/35 bg-white/55 p-3.5 shadow-[0_6px_20px_-16px_rgba(15,23,42,0.35)] backdrop-blur-xl transition hover:-translate-y-0.5 hover:border-accent/55 hover:bg-white/85 sm:p-4">
                    <div className="flex items-start gap-3">
                      <span className="flex h-[43px] w-[43px] shrink-0 items-center justify-center rounded-[13px] bg-accent text-white shadow-[0_8px_18px_-8px_var(--accent)]">
                        <Plus size={22} strokeWidth={2} />
                      </span>
                      <div className="min-w-0 flex-1 pt-0.5">
                        <h3 className="truncate text-[14px] font-semibold text-slate-800">自定义图标</h3>
                        <p className="mt-1 line-clamp-2 text-[12px] leading-[1.55] text-slate-500">
                          没找到想要的网站？手动填写名称、访问地址与图标
                        </p>
                      </div>
                    </div>
                    <div className="mt-auto flex justify-end pt-3">
                      <button
                        type="button"
                        onClick={onCustom}
                        className="h-7 min-w-[62px] rounded-full bg-accent px-3.5 text-xs font-medium text-white shadow-[0_6px_14px_-8px_var(--accent)] transition hover:brightness-110 active:scale-95"
                      >
                        自定义
                      </button>
                    </div>
                  </article>
                )}

                {shownSites.map((site) => {
                  const added = existingKeys.has(siteKey(site.url));
                  const adding = pending.has(site.id);
                  return (
                    <article
                      key={site.id}
                      className="group flex min-h-[118px] flex-col rounded-[18px] border border-white/75 bg-white/65 p-3.5 shadow-[0_6px_20px_-16px_rgba(15,23,42,0.4)] backdrop-blur-xl transition duration-200 hover:-translate-y-0.5 hover:border-white hover:bg-white/90 hover:shadow-[0_14px_28px_-18px_rgba(15,23,42,0.45)] sm:p-4"
                    >
                      <div className="flex items-start gap-3">
                        <BuiltinIcon
                          name={site.name}
                          iconType="builtin"
                          iconName={site.brand}
                          size={43}
                          radius={13}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1">
                            <h3 className="min-w-0 flex-1 truncate text-[14px] font-semibold text-slate-800">
                              {site.name}
                            </h3>
                            <a
                              href={site.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={`在新标签页打开 ${site.name}`}
                              aria-label={`访问 ${site.name}`}
                              className="-mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-900/[0.06] hover:text-slate-700"
                            >
                              <ExternalLink size={13} strokeWidth={2} />
                            </a>
                          </div>
                          <p className="mt-0.5 line-clamp-2 text-[12px] leading-[1.55] text-slate-500">
                            {site.desc}
                          </p>
                        </div>
                      </div>
                      <div className="mt-auto flex justify-end pt-3">
                        <button
                          type="button"
                          onClick={() => void addSite(site)}
                          disabled={added || adding}
                          aria-label={added ? `${site.name} 已添加` : `添加 ${site.name}`}
                          className={`inline-flex h-7 min-w-[62px] items-center justify-center gap-1 rounded-full px-3 text-xs font-medium transition active:scale-95 ${
                            added
                              ? 'cursor-default bg-emerald-50 text-emerald-600 ring-1 ring-emerald-200/80'
                              : 'bg-slate-900/[0.055] text-slate-700 ring-1 ring-transparent hover:bg-accent hover:text-white hover:shadow-[0_6px_14px_-8px_var(--accent)] disabled:cursor-wait disabled:opacity-70'
                          }`}
                        >
                          {added ? (
                            <>
                              <Check size={13} strokeWidth={2.4} />
                              已添加
                            </>
                          ) : adding ? (
                            <>
                              <Loader2 size={13} className="animate-spin" />
                              添加中
                            </>
                          ) : (
                            '添加'
                          )}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 轻提示：添加成功 / 失败 */}
      <div
        aria-live="polite"
        className="pointer-events-none absolute inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-20 flex justify-center px-4"
      >
        {status && (
          <div
            role={status.tone === 'error' ? 'alert' : 'status'}
            className={`animate-pop-in max-w-full truncate rounded-full px-4 py-2 text-xs font-medium shadow-lg backdrop-blur-xl ${
              status.tone === 'error'
                ? 'bg-red-500/95 text-white'
                : 'bg-slate-900/85 text-white'
            }`}
          >
            {status.text}
          </div>
        )}
      </div>
    </Modal>
  );
}
