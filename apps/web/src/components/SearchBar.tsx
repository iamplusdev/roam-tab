import { useCallback, useEffect, useRef, useState } from 'react';
import { Search, ChevronDown, History, X } from 'lucide-react';
import { detectNetworkScope, normalizeLinkUrl } from '@roamtab/shared';
import { useAppStore } from '../store/useAppStore';
import { useIsDark } from '../lib/useIsDark';

const HISTORY_KEY = 'roamtab:search-history';
const MAX_HISTORY = 10;

function loadHistory(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]') as unknown;
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string').slice(0, MAX_HISTORY) : [];
  } catch {
    return [];
  }
}

function persistHistory(list: string[]): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, MAX_HISTORY)));
  } catch {
    // 隐私模式等场景忽略写入失败
  }
}

/** 域名、localhost、IPv4/IPv6 与 host:port 都视作可直接访问的地址 */
function looksLikeUrl(input: string): boolean {
  const text = input.trim();
  if (!text || /\s/.test(text)) return false;
  if (/^https?:\/\//i.test(text)) {
    try {
      return Boolean(new URL(text).hostname);
    } catch {
      return false;
    }
  }
  if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(text) && !/^[^:]+:\d+(\/|$)/.test(text)) return false;
  try {
    const u = new URL(`http://${text}`);
    const host = u.hostname;
    if (!host) return false;
    return host === 'localhost' || host.includes('.') || host.includes(':') || u.port !== '';
  } catch {
    return false;
  }
}

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return (
    el.tagName === 'INPUT' ||
    el.tagName === 'TEXTAREA' ||
    el.tagName === 'SELECT' ||
    el.isContentEditable
  );
}

export function SearchBar() {
  const settings = useAppStore((s) => s.settings);
  const setEngine = useAppStore((s) => s.setEngine);
  const getEngine = useAppStore((s) => s.getEngine);
  const dark = useIsDark();
  const search = settings.search;
  const [query, setQuery] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<string[]>(loadHistory);
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const engine = getEngine();
  const showSwitcher = search.showEngineSwitcher;

  // "/" 快捷聚焦：在输入框内、弹窗打开时或带修饰键时都不应劫持
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(e.target) || document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // 搜索框内按 Tab 轮流切换搜索引擎（仅在显示切换按钮时生效）
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!showSwitcher) return;
      if (e.key !== 'Tab' || document.activeElement !== inputRef.current) return;
      if (settings.engines.length <= 1) return;
      e.preventDefault();
      const idx = settings.engines.findIndex((x) => x.id === engine.id);
      const next = settings.engines[(idx + 1) % settings.engines.length];
      if (next) void setEngine(next.id);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [settings.engines, engine.id, setEngine, showSwitcher]);

  // 点击下拉菜单外部时收起引擎菜单与搜索历史
  useEffect(() => {
    if (!menuOpen && !historyOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as globalThis.Node)) {
        setMenuOpen(false);
        setHistoryOpen(false);
      }
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [menuOpen, historyOpen]);

  const rememberQuery = useCallback((q: string) => {
    setHistory((prev) => {
      const next = [q, ...prev.filter((x) => x !== q)].slice(0, MAX_HISTORY);
      persistHistory(next);
      return next;
    });
  }, []);

  const clearHistory = () => {
    setHistory([]);
    persistHistory([]);
    setHistoryOpen(false);
  };

  const openUrl = (href: string) => {
    if (settings.open.searchNewTab) {
      window.open(href, '_blank', 'noopener,noreferrer');
    } else {
      window.location.href = href;
    }
  };

  const runQuery = (raw: string) => {
    const q = raw.trim();
    if (!q) return;
    if (looksLikeUrl(q)) {
      // 外网默认 https，内网/组网地址自动补 http，并保留用户显式写的协议
      const href = normalizeLinkUrl(q, detectNetworkScope(q));
      if (href) {
        openUrl(href);
        return;
      }
    }
    if (search.showHistory) rememberQuery(q);
    openUrl(engine.urlTemplate.replaceAll('%s', encodeURIComponent(q)));
  };

  const submit = () => runQuery(query);

  // 浅色主题使用通透的白色磨砂胶囊（对齐 iTab），暗色主题沿用深色玻璃保证对比度
  // 背景保持较高不透明度且不做背景模糊：文字位于半透明磨砂层内会退化为灰度抗锯齿，
  // 在高分屏/125% 缩放下明显发虚；直接提高底色不透明度可让输入文字保持系统次像素渲染
  const alpha = dark
    ? Math.min(0.94, Math.max(0.5, 0.48 + search.opacity * 0.4))
    : Math.min(0.97, Math.max(0.84, 0.8 + search.opacity * 0.18));
  const actionSize = Math.max(28, Math.min(36, search.height - 10));

  return (
    <div ref={wrapRef} className="relative w-full" style={{ maxWidth: search.width }}>
      <div
        className={`flex items-center gap-1.5 border transition-all duration-200 ${
          dark
            ? focused
              ? 'border-white/45'
              : 'border-white/20 hover:border-white/35'
            : focused
              ? 'border-white/90'
              : 'border-white/65 hover:border-white/85'
        }`}
        style={{
          height: search.height,
          borderRadius: search.radius,
          paddingLeft: Math.max(8, Math.round(search.height * 0.18)),
          paddingRight: Math.max(6, Math.round(search.height * 0.14)),
          backgroundColor: dark ? `rgba(15, 23, 42, ${alpha})` : `rgba(255, 255, 255, ${alpha})`,
          boxShadow: dark
            ? focused
              ? '0 18px 50px -14px rgba(0,0,0,0.6), 0 0 0 3px rgba(255,255,255,0.09), inset 0 1px 0 rgba(255,255,255,0.12)'
              : '0 12px 36px -16px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.08)'
            : focused
              ? '0 16px 44px -16px rgba(15,50,90,0.4), 0 0 0 3px rgba(255,255,255,0.3), inset 0 1px 0 rgba(255,255,255,0.85)'
              : '0 10px 30px -14px rgba(15,50,90,0.32), inset 0 1px 0 rgba(255,255,255,0.78)',
        }}
      >
        {showSwitcher && (
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            className={`flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition ${
              dark
                ? 'bg-white/10 text-white/90 ring-1 ring-white/10 hover:bg-white/20'
                : 'bg-slate-900/[0.06] text-slate-600 ring-1 ring-slate-900/10 hover:bg-slate-900/10'
            }`}
            title="切换搜索引擎（在输入框内按 Tab）"
          >
            <span>{engine.name}</span>
            <ChevronDown size={12} className={`transition-transform ${menuOpen ? 'rotate-180' : ''}`} />
          </button>
        )}
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => {
            setFocused(true);
            if (!query && search.showHistory && history.length > 0) setHistoryOpen(true);
          }}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              setHistoryOpen(false);
              submit();
            }
            if (e.key === 'Escape') {
              setMenuOpen(false);
              setHistoryOpen(false);
            }
          }}
          placeholder="搜索或输入网址"
          className={`min-w-0 flex-1 bg-transparent px-2 text-base focus:outline-none ${
            dark ? 'text-white placeholder:text-white/45' : 'text-slate-800 placeholder:text-slate-400'
          }`}
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
              if (search.showHistory && history.length > 0) setHistoryOpen(true);
            }}
            aria-label="清空输入"
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition ${
              dark ? 'text-white/70 hover:bg-white/15 hover:text-white' : 'text-slate-400 hover:bg-slate-900/[0.06] hover:text-slate-600'
            }`}
          >
            <X size={14} />
          </button>
        )}
        <button
          type="button"
          onClick={submit}
          aria-label="搜索"
          title="搜索"
          className="flex shrink-0 items-center justify-center rounded-full text-white shadow-[0_4px_12px_-5px_rgba(15,40,90,0.55)] transition hover:brightness-110 active:scale-90"
          style={{ width: actionSize, height: actionSize, backgroundColor: 'var(--accent)' }}
        >
          <Search size={Math.round(actionSize * 0.5)} strokeWidth={2.1} />
        </button>
      </div>

      {menuOpen && showSwitcher && (
        <div
          className="absolute left-0 z-20 w-36 overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-1.5 text-slate-700 shadow-2xl"
          style={{ top: search.height + 8 }}
          role="listbox"
          aria-label="搜索引擎"
        >
          {settings.engines.map((e) => (
            <button
              key={e.id}
              type="button"
              role="option"
              aria-selected={e.id === engine.id}
              onClick={() => {
                void setEngine(e.id);
                setMenuOpen(false);
                inputRef.current?.focus();
              }}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm transition hover:bg-slate-100 sm:py-1.5 ${
                e.id === engine.id ? 'font-medium text-accent' : ''
              }`}
            >
              <span>{e.name}</span>
              {e.id === engine.id && <span className="h-1.5 w-1.5 rounded-full bg-accent" />}
            </button>
          ))}
        </div>
      )}

      {historyOpen && search.showHistory && history.length > 0 && (
        <div
          className="absolute inset-x-0 z-20 overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-1.5 text-slate-700 shadow-2xl"
          style={{ top: search.height + 8 }}
          role="listbox"
          aria-label="搜索历史"
        >
          <div className="flex items-center justify-between px-2.5 py-1 text-[11px] text-slate-400">
            <span className="flex items-center gap-1.5">
              <History size={12} /> 搜索历史
            </span>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={clearHistory}
              className="rounded-md px-1.5 py-0.5 text-slate-400 transition hover:bg-red-50 hover:text-red-500"
            >
              清空
            </button>
          </div>
          {history.map((item) => (
            <button
              key={item}
              type="button"
              role="option"
              aria-selected={false}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setQuery(item);
                setHistoryOpen(false);
                runQuery(item);
              }}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2.5 text-left text-sm transition hover:bg-slate-100 sm:py-1.5"
            >
              <History size={12} className="shrink-0 text-slate-400" />
              <span className="truncate">{item}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
