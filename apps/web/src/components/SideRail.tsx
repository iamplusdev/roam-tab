import { useEffect, useState } from 'react';
import { Settings2, Container, FolderPlus, CircleHelp } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { useIsDark } from '../lib/useIsDark';

function openSettings(section: 'open' | 'docker' | 'about') {
  window.dispatchEvent(new CustomEvent('roamtab:open-settings', { detail: { section } }));
}

/** 右侧悬浮玻璃工具栏：对齐 iTab 的轻量半透明圆角条与图标+文字纵向排布 */
export function SideRail() {
  const { sidebar } = useAppStore((s) => s.settings);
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
  const itemWidth = Math.max(44, sidebar.width - 8);
  const opacity = Math.min(1, Math.max(0, sidebar.opacity));
  const lightBg = Math.min(0.58, 0.24 + opacity * 0.26);
  const darkBg = Math.min(0.72, 0.18 + opacity * 0.44);

  const handleAddGroup = () => {
    window.dispatchEvent(new CustomEvent('roamtab:add-group'));
  };

  const itemClass =
    'flex flex-col items-center gap-1 rounded-2xl px-0.5 py-2.5 text-white transition hover:bg-white/20 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70';

  const items: Array<{ icon: typeof Settings2; label: string; onClick: () => void; title?: string }> = [
    { icon: Settings2, label: '设置', onClick: () => openSettings('open') },
    { icon: Container, label: '容器', onClick: () => openSettings('docker'), title: '容器发现' },
    { icon: FolderPlus, label: '添加分组', onClick: handleAddGroup, title: '添加分组（滚轮切换分组）' },
  ];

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
        onMouseEnter={() => setRevealed(true)}
        onMouseLeave={() => setRevealed(false)}
        onFocusCapture={() => setRevealed(true)}
        style={{
          width: sidebar.width,
          backgroundColor: dark ? `rgba(15,23,42,${darkBg})` : `rgba(255,255,255,${lightBg})`,
        }}
        className={`fixed top-1/2 z-30 hidden max-h-[calc(100vh-1.5rem)] -translate-y-1/2 flex-col items-center gap-0.5 overflow-y-auto rounded-[24px] border p-1 text-white shadow-[0_16px_40px_-18px_rgba(15,40,70,0.45),inset_0_1px_0_rgba(255,255,255,0.28)] backdrop-blur-2xl transition-transform duration-300 md:flex ${
          dark ? 'border-white/15' : 'border-white/55'
        } ${left ? 'left-2.5' : 'right-2.5'} ${hidden ? (left ? '-translate-x-[130%]' : 'translate-x-[130%]') : 'translate-x-0'}`}
      >
        {items.map(({ icon: Icon, label, onClick, title }) => (
          <button
            key={label}
            type="button"
            title={title ?? label}
            aria-label={title ?? label}
            onClick={onClick}
            style={{ width: itemWidth }}
            className={itemClass}
          >
            <Icon size={20} strokeWidth={1.75} className="drop-shadow-[0_1px_3px_rgba(8,30,55,0.5)]" />
            <span className="whitespace-nowrap text-[10px] font-medium leading-none tracking-tight [text-shadow:0_1px_3px_rgba(8,30,55,0.65),0_2px_8px_rgba(8,30,55,0.4)] opacity-95">
              {label}
            </span>
          </button>
        ))}
        <div className="my-0.5 h-px w-6 bg-white/35" />
        <button
          type="button"
          title="关于"
          aria-label="关于"
          onClick={() => openSettings('about')}
          style={{ width: itemWidth }}
          className={itemClass}
        >
          <CircleHelp size={19} strokeWidth={1.75} className="drop-shadow-[0_1px_3px_rgba(8,30,55,0.5)]" />
          <span className="text-[10px] font-medium leading-none tracking-tight [text-shadow:0_1px_3px_rgba(8,30,55,0.65),0_2px_8px_rgba(8,30,55,0.4)] opacity-95">
            关于
          </span>
        </button>
      </aside>
    </>
  );
}
