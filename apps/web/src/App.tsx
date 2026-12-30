import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { FolderPlus, Settings, UserRound, X } from 'lucide-react';
import { Backdrop } from './components/Backdrop';
import { Clock } from './components/Clock';
import { SearchBar } from './components/SearchBar';
import { IconGrid } from './components/IconGrid';
import { SideRail } from './components/SideRail';
import type { SettingsSection } from './components/SettingsDialog';
import { Quote } from './components/Quote';
import { NetworkBadge } from './components/NetworkBadge';
import { TokenDialog } from './components/TokenDialog';
import { AccountDialog, type AccountMode } from './components/AccountDialog';
import { OnboardingCard } from './components/OnboardingCard';
import { SESSION_REQUIRED_EVENT } from './lib/api';
import { useNetworkMonitor } from './lib/network-env';
import { subscribeRealtime } from './lib/realtime';
import { useAppStore } from './store/useAppStore';

// 设置中心约 80KB 源码且首屏不需要，打开时再加载
const SettingsDialog = lazy(() =>
  import('./components/SettingsDialog').then((m) => ({ default: m.SettingsDialog })),
);

/** 把主题色（#rrggbb）转成半透明色，生成浅底/描边等派生 CSS 变量 */
function hexToRgba(hex: string, alpha: number): string | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

const SECTION_IDS: SettingsSection[] = [
  'open',
  'search',
  'icons',
  'clock',
  'appearance',
  'layout',
  'sidebar',
  'network',
  'docker',
  'backup',
  'reset',
  'about',
];

export default function App() {
  const { load, loading, error, clearError, nodes, syncNow, refreshSync, settings, offline } = useAppStore();
  const [settingsOpen, setSettingsOpen] = useState(
    () => window.location.hash === '#settings' || window.location.hash === '#dock',
  );
  const [settingsSection, setSettingsSection] = useState<SettingsSection>(() =>
    window.location.hash === '#dock' ? 'docker' : 'open',
  );
  const [accountOpen, setAccountOpen] = useState(false);
  const [accountMode, setAccountMode] = useState<AccountMode>('login');
  const [accountDismissible, setAccountDismissible] = useState(true);
  const showSidebar = settings.sidebar.show;
  const sidebarLeft = settings.sidebar.position === 'left';
  // 侧边栏只占桌面/平板横向空间的留白，移动端隐藏侧栏并使用右上角快捷入口
  const sidePad = showSidebar ? (sidebarLeft ? 'md:pl-20' : 'md:pr-20') : '';
  // 网格滚动区：滚轮滚动时在上下边缘做渐隐遮罩，避免图标被硬边裁掉一部分
  const gridScrollRef = useRef<HTMLDivElement>(null);
  const [scrollFade, setScrollFade] = useState({ top: false, bottom: false });
  const updateScrollFade = useCallback(() => {
    const el = gridScrollRef.current;
    if (!el) return;
    const top = el.scrollTop > 1;
    const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
    setScrollFade((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
  }, []);
  useEffect(() => {
    updateScrollFade();
    const el = gridScrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(updateScrollFade);
    ro.observe(el);
    Array.from(el.children).forEach((child) => ro.observe(child));
    window.addEventListener('resize', updateScrollFade);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateScrollFade);
    };
  }, [updateScrollFade, nodes, loading, settings.minimal]);
  useEffect(() => {
    void load();
    void refreshSync();
    // PWA 离线缓存：仅生产构建注册，交由 sw.js 缓存静态资源
    if (import.meta.env.PROD && 'serviceWorker' in navigator) {
      const swUrl = `${(import.meta.env.BASE_URL || '/').replace(/\/?$/, '/')}sw.js`;
      void navigator.serviceWorker.register(swUrl).catch(() => { /* 不支持时忽略 */ });
    }
  }, [load, refreshSync]);

  // 服务端变更推送：多设备 / 后台 WebDAV 同步后按需刷新；
  // 连续操作（如批量删除）会重置去抖计时器，等这一批变更结束后只刷新一次
  useEffect(() => {
    let timer: number | null = null;
    const stop = subscribeRealtime(() => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        void load({ silent: true });
        void refreshSync();
      }, 300);
    });
    return () => {
      stop();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [load, refreshSync]);

  // 网络分析：启动后探测图标配置的局域网/组网地址，得出当前网络环境
  useNetworkMonitor();

  // 主题：light / dark / system；system 跟随系统并监听切换
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = settings.theme === 'dark' || (settings.theme === 'system' && mq.matches);
      document.documentElement.classList.toggle('dark', dark);
    };
    apply();
    if (settings.theme !== 'system') return;
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [settings.theme]);

  // 主题色写入 CSS 变量，供 bg-accent / text-accent / 浅色选中底等使用
  useEffect(() => {
    const root = document.documentElement.style;
    root.setProperty('--accent', settings.accentColor);
    root.setProperty('--accent-soft', hexToRgba(settings.accentColor, 0.12) ?? 'rgba(47,124,246,0.12)');
    root.setProperty('--accent-ring', hexToRgba(settings.accentColor, 0.24) ?? 'rgba(47,124,246,0.24)');
  }, [settings.accentColor]);

  useEffect(() => {
    const showSettings = (section?: SettingsSection) => {
      setSettingsSection(section ?? 'open');
      setSettingsOpen(true);
    };
    const onOpenSettings = (e: Event) => {
      const detail = (e as CustomEvent<{ section?: SettingsSection } | undefined>).detail;
      const section = detail?.section && SECTION_IDS.includes(detail.section) ? detail.section : 'open';
      showSettings(section);
    };
    const onOpenDock = () => showSettings('docker');
    const onOpenAccount = (e: Event) => {
      const detail = (e as CustomEvent<{ mode?: AccountMode } | undefined>).detail;
      setAccountMode(detail?.mode ?? 'login');
      setAccountDismissible(true);
      setAccountOpen(true);
    };
    const onSessionRequired = () => {
      setAccountMode('login');
      setAccountDismissible(false);
      setAccountOpen(true);
    };
    const onOnline = () => {
      if (useAppStore.getState().syncStatus?.enabled) void syncNow();
    };
    window.addEventListener('roamtab:open-settings', onOpenSettings);
    window.addEventListener('roamtab:open-dock', onOpenDock);
    window.addEventListener('roamtab:open-account', onOpenAccount);
    window.addEventListener(SESSION_REQUIRED_EVENT, onSessionRequired);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('roamtab:open-settings', onOpenSettings);
      window.removeEventListener('roamtab:open-dock', onOpenDock);
      window.removeEventListener('roamtab:open-account', onOpenAccount);
      window.removeEventListener(SESSION_REQUIRED_EVENT, onSessionRequired);
      window.removeEventListener('online', onOnline);
    };
  }, [syncNow]);

  const closeSettings = () => {
    setSettingsOpen(false);
    if (window.location.hash === '#settings' || window.location.hash === '#dock') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  };

  return (
    <div className="fixed inset-0 overflow-hidden font-sans text-white">
      <Backdrop />
      {showSidebar && <SideRail />}
      <NetworkBadge />
      <TokenDialog />
      <AccountDialog
        open={accountOpen}
        initialMode={accountMode}
        dismissible={accountDismissible}
        onClose={() => setAccountOpen(false)}
      />

      <main
        className={`mx-auto flex h-full max-w-[1400px] flex-col items-center px-3 pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-[max(1.25rem,env(safe-area-inset-top))] sm:px-6 sm:pb-28 sm:pt-[9vh] ${sidePad}`}
      >
        <Clock />

        {settings.search.show && (
          <div className="mt-4 flex w-full justify-center sm:mt-7">
            <SearchBar />
          </div>
        )}

        {!settings.minimal && <OnboardingCard />}

        {/* 离线提示：服务不可达时展示本地快照，说明只读状态并提供重试 */}
        {offline && (
          <div
            role="status"
            className="mt-5 flex w-full max-w-[560px] items-center justify-between gap-3 rounded-2xl border border-amber-300/40 bg-amber-400/25 px-4 py-2.5 text-sm text-white shadow-lg backdrop-blur-xl"
          >
            <span>当前离线，正在展示本地快照（只读浏览）</span>
            <button
              type="button"
              onClick={() => { void load(); void refreshSync(); }}
              className="shrink-0 rounded-lg border border-white/40 px-2 py-1 text-xs transition hover:bg-white/15"
            >
              重试连接
            </button>
          </div>
        )}

        {/* 全局错误提示：不遮挡主界面，可手动关闭，后续任意成功操作也会清除 */}
        {error && (
          <div
            role="alert"
            className="mt-5 flex w-full max-w-[560px] items-start justify-between gap-3 rounded-2xl border border-red-300/40 bg-red-500/25 px-4 py-2.5 text-sm text-white shadow-lg backdrop-blur-xl"
          >
            <span className="min-w-0 break-words">{error}</span>
            <button
              type="button"
              onClick={clearError}
              aria-label="关闭错误提示"
              className="shrink-0 rounded-md p-0.5 text-white/80 transition hover:bg-white/20 hover:text-white"
            >
              <X size={15} />
            </button>
          </div>
        )}

        {!settings.minimal && (
          <div className="relative mt-6 flex min-h-0 w-full flex-1 flex-col sm:mt-10">
            <div
              ref={gridScrollRef}
              data-grid-scroll=""
              data-scroll-fade={
                scrollFade.top && scrollFade.bottom
                  ? 'both'
                  : scrollFade.top
                    ? 'top'
                    : scrollFade.bottom
                      ? 'bottom'
                      : 'none'
              }
              onScroll={updateScrollFade}
              className="hide-scrollbar min-h-0 w-full flex-1 overflow-y-auto overscroll-contain pb-5 pt-3"
            >
              {loading && nodes.length === 0 ? (
                <div className="flex items-center justify-center gap-2 py-12 text-sm text-white/70">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/25 border-t-white" />
                  加载中…
                </div>
              ) : (
                <>
                  {nodes.length === 0 && (
                    <div className="mb-5 text-center text-sm text-white/70">还没有图标，点击「添加图标」开始</div>
                  )}
                  <IconGrid />
                </>
              )}
            </div>
            {/* 上下边缘渐隐：只对覆盖层自身做毛玻璃 + 蒙版，不给滚动内容加 mask，
                避免整棵子树被合成为透明图层、文字失去亚像素抗锯齿而发虚 */}
            <div
              aria-hidden
              data-scroll-fade-top=""
              className={`pointer-events-none absolute inset-x-0 top-0 z-10 h-7 backdrop-blur-[6px] transition-opacity duration-200 ${
                scrollFade.top ? 'opacity-100' : 'opacity-0'
              }`}
              style={{
                maskImage: 'linear-gradient(to bottom, #000 0%, rgba(0,0,0,0.6) 45%, transparent 100%)',
                WebkitMaskImage: 'linear-gradient(to bottom, #000 0%, rgba(0,0,0,0.6) 45%, transparent 100%)',
              }}
            />
            <div
              aria-hidden
              data-scroll-fade-bottom=""
              className={`pointer-events-none absolute inset-x-0 bottom-0 z-10 h-7 backdrop-blur-[6px] transition-opacity duration-200 ${
                scrollFade.bottom ? 'opacity-100' : 'opacity-0'
              }`}
              style={{
                maskImage: 'linear-gradient(to top, #000 0%, rgba(0,0,0,0.6) 45%, transparent 100%)',
                WebkitMaskImage: 'linear-gradient(to top, #000 0%, rgba(0,0,0,0.6) 45%, transparent 100%)',
              }}
            />
          </div>
        )}

        {settings.showQuote && <div className="shrink-0"><Quote /></div>}
      </main>

      {/* 移动端快捷入口：侧栏在窄屏隐藏，右上角以玻璃胶囊收纳「添加分组 / 设置」 */}
      <div className="fixed right-3 top-[max(0.75rem,env(safe-area-inset-top))] z-30 flex items-center rounded-full border border-white/40 bg-slate-900/25 p-1 shadow-[0_10px_28px_-12px_rgba(6,24,48,0.65),inset_0_1px_0_rgba(255,255,255,0.18)] backdrop-blur-xl md:hidden">
        <button
          type="button"
          aria-label="添加分组"
          title="添加分组"
          onClick={() => window.dispatchEvent(new CustomEvent('roamtab:add-group'))}
          className="flex h-9 w-9 items-center justify-center rounded-full text-white/95 transition active:scale-90 active:bg-white/15"
        >
          <FolderPlus size={17} strokeWidth={1.9} className="drop-shadow-[0_1px_3px_rgba(8,30,55,0.45)]" />
        </button>
        <span aria-hidden className="mx-0.5 h-4 w-px bg-white/25" />
        <button
          type="button"
          aria-label="账号"
          title="账号"
          onClick={() => window.dispatchEvent(new CustomEvent('roamtab:open-account'))}
          className="flex h-9 w-9 items-center justify-center rounded-full text-white/95 transition active:scale-90 active:bg-white/15"
        >
          <UserRound size={17} strokeWidth={1.9} className="drop-shadow-[0_1px_3px_rgba(8,30,55,0.45)]" />
        </button>
        <span aria-hidden className="mx-0.5 h-4 w-px bg-white/25" />
        <button
          type="button"
          aria-label="打开设置"
          title="设置"
          onClick={() => {
            setSettingsSection('open');
            setSettingsOpen(true);
          }}
          className="flex h-9 w-9 items-center justify-center rounded-full text-white/95 transition active:scale-90 active:bg-white/15"
        >
          <Settings size={17} strokeWidth={1.9} className="drop-shadow-[0_1px_3px_rgba(8,30,55,0.45)]" />
        </button>
      </div>

      {/* 侧边栏隐藏时保留一个轻量设置入口（仅桌面端；移动端使用右上角入口） */}
      {!showSidebar && (
        <button
          type="button"
          onClick={() => {
            setSettingsSection('open');
            setSettingsOpen(true);
          }}
          aria-label="打开设置"
          title="设置"
          className="fixed bottom-5 right-5 z-30 hidden h-10 w-10 items-center justify-center rounded-full border border-white/50 bg-white/30 text-white shadow-lg backdrop-blur-xl transition hover:bg-white/50 md:flex"
        >
          <Settings size={17} />
        </button>
      )}

      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsDialog open initialSection={settingsSection} onClose={closeSettings} />
        </Suspense>
      )}
    </div>
  );
}
