import { useEffect, useState } from 'react';
import {
  Briefcase,
  Bookmark,
  Box,
  ChartLine,
  Clapperboard,
  Cloud,
  Code2,
  Dumbbell,
  Gamepad2,
  GraduationCap,
  Grid2X2,
  Home,
  Image as ImageIcon,
  Layers,
  MessageCircle,
  Moon,
  Music2,
  Newspaper,
  Package,
  Palette,
  Plane,
  Plus,
  Settings,
  Shapes,
  ShoppingBag,
  Sparkles,
  Star,
  Sun,
  Terminal,
  UserPlus,
  UserRound,
  UtensilsCrossed,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { IconGroup } from '@roamtab/shared';
import { authApi } from '../lib/api';
import { useAppStore } from '../store/useAppStore';
import { useIsDark } from '../lib/useIsDark';

/** 跟随 Vite base path，支持反代子路径部署 */
const LOGO_URL = `${(import.meta.env.BASE_URL || '/').replace(/\/?$/, '/')}logo.svg`;

function openSettings(section: 'open' | 'docker' | 'about') {
  window.dispatchEvent(new CustomEvent('roamtab:open-settings', { detail: { section } }));
}

/** 按分组名称匹配一个贴近语义的线性图标；未命中时回退到首字符 */
const GROUP_ICON_RULES: Array<[RegExp, LucideIcon]> = [
  [/主页|首页|home|起始/i, Home],
  [/编程|开发|代码|技术|code|dev/i, Code2],
  [/设计|素材|design|灵感/i, Palette],
  [/产品|项目|product/i, Package],
  [/人工智能|\bai\b|智能|大模型/i, Sparkles],
  [/摸鱼|娱乐|游戏|休闲|game/i, Gamepad2],
  [/学习|教育|读书|study|课程/i, GraduationCap],
  [/工作|办公|work|事业/i, Briefcase],
  [/工具|效率|tool|常用/i, Wrench],
  [/影音|视频|影视|电影/i, Clapperboard],
  [/音乐|music|音频/i, Music2],
  [/阅读|新闻|资讯|read|博客|文章/i, Newspaper],
  [/图片|摄影|相册|image|photo/i, ImageIcon],
  [/购物|商城|shop|电商/i, ShoppingBag],
  [/云|存储|网盘|nas|cloud/i, Cloud],
  [/社交|聊天|社区|im|沟通/i, MessageCircle],
  [/出行|旅行|旅游|travel|交通/i, Plane],
  [/美食|餐饮|做饭|food/i, UtensilsCrossed],
  [/运动|健身|体育|sport|健康/i, Dumbbell],
  [/金融|理财|股票|投资|finance/i, ChartLine],
  [/终端|服务器|运维|server|infra/i, Terminal],
  [/其他|杂项|misc/i, Layers],
];

/** 名称无语义命中时按次序分配不同图标，避免多个同名分组长得一样 */
const FALLBACK_ICONS: LucideIcon[] = [Layers, Bookmark, Grid2X2, Box, Star, Shapes];

function pickGroupIcon(name: string): LucideIcon | null {
  const text = name.trim();
  if (!text) return null;
  for (const [re, Icon] of GROUP_ICON_RULES) {
    if (re.test(text)) return Icon;
  }
  return null;
}

/** 分组展示图标：首个分组用「主页」，其余按语义规则匹配，未命中按次序分配备用图标 */
function GroupGlyph({ name, index }: { name: string; index: number }) {
  const Icon = index === 0 ? Home : (pickGroupIcon(name) ?? FALLBACK_ICONS[index % FALLBACK_ICONS.length]);
  return <Icon size={20} strokeWidth={1.75} />;
}

/**
 * iTab 风格贴边侧栏：整条清透磨砂面板（壁纸透出、无描边与投影），
 * 顶部小圆标 → 线性图标分组列表（当前分组整块浅色高亮）→ 添加分组 → 底部两个快捷图标。
 */
export function SideRail() {
  const sidebar = useAppStore((s) => s.settings.sidebar);
  const groups = useAppStore((s) => s.settings.groups);
  const activeGroupId = useAppStore((s) => s.activeGroupId);
  const setActiveGroup = useAppStore((s) => s.setActiveGroup);
  const saveSettings = useAppStore((s) => s.saveSettings);
  const dark = useIsDark();
  const [revealed, setRevealed] = useState(false);
  const [coarsePointer, setCoarsePointer] = useState(false);
  const [accountsEnabled, setAccountsEnabled] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);

  useEffect(() => {
    let alive = true;
    void authApi.state().then((s) => {
      if (alive) {
        setAccountsEnabled(s.accountsEnabled);
        setNeedsSetup(s.accountsEnabled && !s.hasAccounts);
      }
    }).catch(() => { /* 离线时忽略 */ });
    return () => { alive = false; };
  }, []);

  // 触摸设备（平板）没有悬停，自动隐藏会无法唤出侧栏，因此触屏上始终展示
  useEffect(() => {
    const mq = window.matchMedia('(hover: none) and (pointer: coarse)');
    const apply = () => setCoarsePointer(mq.matches);
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);

  if (!sidebar.show) return null;

  const left = sidebar.position === 'left';
  const hidden = sidebar.autoHide && !revealed && !coarsePointer;
  const opacity = Math.min(1, Math.max(0, sidebar.opacity));
  // 与 iTab 一致：约 35% 白色磨砂叠加在模糊壁纸上，壁纸仍能透出来；透明度设置在此区间映射
  const lightBg = 0.1 + opacity * 0.26;
  const darkBg = 0.2 + opacity * 0.34;

  const handleAddGroup = () => {
    window.dispatchEvent(new CustomEvent('roamtab:add-group'));
  };
  const handleRenameGroup = (group: IconGroup) => {
    window.dispatchEvent(new CustomEvent('roamtab:rename-group', { detail: { id: group.id } }));
  };
  const toggleTheme = () => {
    void saveSettings({ theme: dark ? 'light' : 'dark' });
  };

  // 与 iTab 一致：只在贴屏的外侧留小圆角，靠页面的一侧为干净直边，不加描边和投影
  const edgeRounding = left ? 'rounded-l-[10px]' : 'rounded-r-[10px]';
  const tone = dark ? 'text-white/85' : 'text-slate-700';

  const itemBase =
    'relative flex h-[58px] w-full shrink-0 flex-col items-center justify-center gap-1.5 transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent';
  const itemIdle = dark ? 'hover:bg-white/12' : 'hover:bg-white/25';
  const itemActive = dark ? 'bg-white/14' : 'bg-white/30';

  const iconBtn =
    'flex h-8 w-8 items-center justify-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ' +
    (dark ? 'hover:bg-white/12' : 'hover:bg-white/30');

  const activeKey = groups.some((g) => g.id === activeGroupId) ? activeGroupId : groups[0]?.id;

  return (
    <>
      {sidebar.autoHide && (
        <div
          aria-hidden="true"
          onMouseEnter={() => setRevealed(true)}
          className={`fixed inset-y-0 z-20 hidden w-5 md:block ${left ? 'left-0' : 'right-0'}`}
        />
      )}
      <aside
        aria-label="侧边栏"
        data-side-rail
        onMouseEnter={() => setRevealed(true)}
        onMouseLeave={() => setRevealed(false)}
        onFocusCapture={() => setRevealed(true)}
        style={{
          width: sidebar.width,
          backgroundColor: dark ? `rgba(15,23,42,${darkBg})` : `rgba(255,255,255,${lightBg})`,
        }}
        className={`fixed bottom-0 top-0 z-30 hidden flex-col backdrop-blur-[28px] backdrop-saturate-150 transition-transform duration-300 md:flex ${edgeRounding} ${tone} ${
          left ? 'left-0' : 'right-0'
        } ${hidden ? (left ? '-translate-x-[130%]' : 'translate-x-[130%]') : 'translate-x-0'}`}
      >
        {/* 顶部小圆标（对应 iTab 头像位）：品牌 logo，点击进「关于」 */}
        <div className="flex shrink-0 justify-center pb-10 pt-[max(1.25rem,env(safe-area-inset-top))]">
          <button
            type="button"
            title="关于 RoamTab"
            aria-label="关于 RoamTab"
            onClick={() => openSettings('about')}
            className={`flex h-7 w-7 items-center justify-center overflow-hidden rounded-full transition ${iconBtn}`}
          >
            <img src={LOGO_URL} alt="" draggable={false} className="h-full w-full object-cover" />
          </button>
        </div>

        {/* 分组列表（可滚动，隐藏滚动条） */}
        <nav
          aria-label="图标分组"
          className="hide-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto"
        >
          {groups.map((g, index) => {
            const active = g.id === activeKey;
            return (
              <button
                key={g.id}
                type="button"
                data-side-group={g.id}
                aria-label={g.name}
                aria-current={active ? 'true' : undefined}
                title={`${g.name}（双击重命名）`}
                onClick={() => setActiveGroup(g.id)}
                onDoubleClick={() => handleRenameGroup(g)}
                className={`${itemBase} ${active ? itemActive : itemIdle}`}
              >
                <GroupGlyph name={g.name} index={index} />
                <span className="line-clamp-2 max-w-full break-all px-1 text-center text-[11px] font-medium leading-[1.2]">
                  {g.name}
                </span>
              </button>
            );
          })}
          <button
            type="button"
            title="添加分组"
            aria-label="添加分组"
            onClick={handleAddGroup}
            className={`flex h-11 w-full shrink-0 items-center justify-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${itemIdle}`}
          >
            <Plus size={18} strokeWidth={1.7} />
          </button>
        </nav>

        {/* 底部快捷图标，不加分隔线 */}
        <div className="flex shrink-0 flex-col items-center gap-2 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2">
          {accountsEnabled && (
            <button
              type="button"
              title={needsSetup ? '创建首个账号' : '账号'}
              aria-label={needsSetup ? '创建首个账号' : '账号'}
              onClick={() => window.dispatchEvent(new CustomEvent('roamtab:open-account', {
                detail: { mode: needsSetup ? 'register' : 'login' },
              }))}
              className={iconBtn}
            >
              {needsSetup ? <UserPlus size={18} strokeWidth={1.7} /> : <UserRound size={18} strokeWidth={1.7} />}
            </button>
          )}
          <button
            type="button"
            title={dark ? '切换到浅色' : '切换到深色'}
            aria-label={dark ? '切换到浅色主题' : '切换到深色主题'}
            onClick={toggleTheme}
            className={iconBtn}
          >
            {dark ? <Sun size={18} strokeWidth={1.7} /> : <Moon size={18} strokeWidth={1.7} />}
          </button>
          <button
            type="button"
            title="设置"
            aria-label="设置"
            onClick={() => openSettings('open')}
            className={iconBtn}
          >
            <Settings size={18} strokeWidth={1.7} />
          </button>
        </div>
      </aside>
    </>
  );
}
