import { useEffect, useState } from 'react';
import {
  Briefcase,
  ChartLine,
  Clapperboard,
  Cloud,
  Code2,
  Compass,
  Container,
  Dumbbell,
  Gamepad2,
  GraduationCap,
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
  ShoppingBag,
  Sparkles,
  Sun,
  Terminal,
  UtensilsCrossed,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { IconGroup } from '@roamtab/shared';
import { useAppStore } from '../store/useAppStore';
import { useIsDark } from '../lib/useIsDark';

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
  [/其他|杂项|misc|分组/i, Layers],
];

function pickGroupIcon(name: string): LucideIcon | null {
  const text = name.trim();
  if (!text) return null;
  for (const [re, Icon] of GROUP_ICON_RULES) {
    if (re.test(text)) return Icon;
  }
  return null;
}

/** 分组展示图标：命中语义规则用线性图标，否则用名称首字符 */
function GroupGlyph({ name }: { name: string }) {
  const Icon = pickGroupIcon(name);
  if (Icon) return <Icon size={19} strokeWidth={1.75} />;
  const first = Array.from(name.trim())[0];
  return (
    <span className="flex h-[19px] items-center justify-center text-[15px] font-semibold leading-none">
      {first ? first.toUpperCase() : '#'}
    </span>
  );
}

/**
 * iTab 风格贴边侧栏：整条纵向毛玻璃面板，
 * 顶部品牌圆标 → 分组图标列表（当前分组底板高亮）→ 添加分组 → 底部快捷按钮。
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
  // 透明度设置映射到毛玻璃底色的不透明度：0.15 接近清透，1 接近实心磨砂
  const lightBg = Math.min(0.78, 0.3 + opacity * 0.45);
  const darkBg = Math.min(0.82, 0.22 + opacity * 0.55);

  const handleAddGroup = () => {
    window.dispatchEvent(new CustomEvent('roamtab:add-group'));
  };
  const handleRenameGroup = (group: IconGroup) => {
    window.dispatchEvent(new CustomEvent('roamtab:rename-group', { detail: { id: group.id } }));
  };
  const toggleTheme = () => {
    void saveSettings({ theme: dark ? 'light' : 'dark' });
  };

  const edgeRounding = left ? 'rounded-r-[22px]' : 'rounded-l-[22px]';
  const edgeBorder = left ? 'border-r' : 'border-l';
  const panelTone = dark
    ? 'border-white/15 text-white shadow-[0_18px_48px_-22px_rgba(0,0,0,0.7),inset_0_1px_0_rgba(255,255,255,0.12)]'
    : 'border-white/60 text-slate-700 shadow-[0_18px_48px_-22px_rgba(15,40,70,0.45),inset_0_1px_0_rgba(255,255,255,0.65)]';

  const itemBase =
    'relative flex w-full flex-col items-center gap-1 rounded-[15px] px-0.5 py-2 transition-[background-color,color,transform,box-shadow] duration-200 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent';
  const itemIdle = dark
    ? 'text-white/75 hover:bg-white/10 hover:text-white'
    : 'text-slate-600 hover:bg-white/40 hover:text-slate-900';
  const itemActive = dark
    ? 'bg-white/20 text-white ring-1 ring-white/25 shadow-[0_10px_22px_-12px_rgba(0,0,0,0.65)]'
    : 'bg-white/75 text-slate-900 ring-1 ring-white/80 shadow-[0_10px_22px_-12px_rgba(15,40,70,0.4)]';

  const bottomBtn =
    'flex h-9 w-9 items-center justify-center rounded-full transition active:scale-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ' +
    (dark ? 'text-white/75 hover:bg-white/12 hover:text-white' : 'text-slate-600 hover:bg-white/45 hover:text-slate-900');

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
          backgroundColor: dark ? `rgba(15,23,42,${darkBg})` : `rgba(244,249,255,${lightBg})`,
        }}
        className={`fixed bottom-[max(0.5rem,env(safe-area-inset-bottom))] top-[max(0.5rem,env(safe-area-inset-top))] z-30 hidden flex-col backdrop-blur-2xl backdrop-saturate-150 transition-transform duration-300 md:flex ${edgeRounding} ${edgeBorder} ${panelTone} ${
          left ? 'left-0' : 'right-0'
        } ${hidden ? (left ? '-translate-x-[130%]' : 'translate-x-[130%]') : 'translate-x-0'}`}
      >
        {/* 顶部品牌圆标（对应 iTab 头像位置） */}
        <div className="flex shrink-0 justify-center px-1.5 pb-1 pt-2.5">
          <button
            type="button"
            title="关于 RoamTab"
            aria-label="关于 RoamTab"
            onClick={() => openSettings('about')}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-white shadow-[0_8px_18px_-8px_var(--accent-ring,rgba(47,124,246,0.6)),inset_0_1px_0_rgba(255,255,255,0.45)] ring-2 ring-white/50 transition hover:brightness-110 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <Compass size={17} strokeWidth={2} />
          </button>
        </div>

        {/* 分组列表（可滚动，隐藏滚动条） */}
        <nav
          aria-label="图标分组"
          className="hide-scrollbar flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-1.5 py-1"
        >
          {groups.map((g) => {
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
                <GroupGlyph name={g.name} />
                <span className="line-clamp-2 max-w-full break-all text-center text-[10px] font-medium leading-[1.2] tracking-tight">
                  {g.name}
                </span>
                {active && (
                  <span
                    aria-hidden="true"
                    className={`absolute top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-accent ${
                      left ? 'right-1' : 'left-1'
                    }`}
                  />
                )}
              </button>
            );
          })}
          <button
            type="button"
            title="添加分组"
            aria-label="添加分组"
            onClick={handleAddGroup}
            className={`mt-0.5 flex w-full items-center justify-center rounded-[15px] py-2.5 transition active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
              dark ? 'text-white/65 hover:bg-white/10 hover:text-white' : 'text-slate-500 hover:bg-white/40 hover:text-slate-900'
            }`}
          >
            <Plus size={18} strokeWidth={1.9} />
          </button>
        </nav>

        {/* 底部快捷操作 */}
        <div
          className={`flex shrink-0 flex-col items-center gap-1.5 px-1.5 pb-2.5 pt-2 ${
            dark ? 'border-t border-white/12' : 'border-t border-slate-900/8'
          }`}
        >
          <button
            type="button"
            title={dark ? '切换到浅色' : '切换到深色'}
            aria-label={dark ? '切换到浅色主题' : '切换到深色主题'}
            onClick={toggleTheme}
            className={bottomBtn}
          >
            {dark ? <Sun size={18} strokeWidth={1.75} /> : <Moon size={18} strokeWidth={1.75} />}
          </button>
          <button
            type="button"
            title="容器发现"
            aria-label="容器发现"
            onClick={() => openSettings('docker')}
            className={bottomBtn}
          >
            <Container size={18} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="设置"
            aria-label="设置"
            onClick={() => openSettings('open')}
            className={bottomBtn}
          >
            <Settings size={18} strokeWidth={1.75} />
          </button>
        </div>
      </aside>
    </>
  );
}
