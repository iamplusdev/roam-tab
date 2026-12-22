import { useEffect, useState, type CSSProperties } from 'react';
import type { ClockFont } from '@roamtab/shared';
import { useAppStore } from '../store/useAppStore';

const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

const FONT_STACKS: Record<ClockFont, string | undefined> = {
  default: undefined,
  harmony: "'HarmonyOS Sans SC', 'HarmonyOS Sans', 'PingFang SC', 'Microsoft YaHei', sans-serif",
  serif: "Georgia, 'Songti SC', SimSun, serif",
  mono: "'JetBrains Mono', 'Cascadia Mono', Consolas, monospace",
};

function formatLunar(d: Date): string {
  try {
    const parts = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'long', day: 'numeric' }).formatToParts(d);
    const month = parts.find((p) => p.type === 'month')?.value ?? '';
    const day = parts.find((p) => p.type === 'day')?.value ?? '';
    return month && day ? `${month}${day}` : '';
  } catch {
    return '';
  }
}

export function Clock() {
  const clock = useAppStore((s) => s.settings.clock);
  const minimal = useAppStore((s) => s.settings.minimal);
  const saveSettings = useAppStore((s) => s.saveSettings);
  const [now, setNow] = useState(new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  if (!clock.show) return null;

  const hours24 = now.getHours();
  const hours = clock.use24h ? hours24 : ((hours24 + 11) % 12) + 1;
  const hh = String(hours).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  const suffix = clock.use24h ? '' : hours24 < 12 ? 'AM' : 'PM';
  const size = clock.size;
  const isGradient = clock.color === 'gradient';

  const timeStyle: CSSProperties = {
    // 手机上按视口宽度收敛，避免用户把时钟字号调得很大时溢出屏幕
    fontSize: `min(${size}px, 24vw)`,
    fontWeight: clock.bold ? 700 : 400,
    fontFamily: FONT_STACKS[clock.font],
    lineHeight: 1,
    letterSpacing: '-0.03em',
    fontVariantNumeric: 'tabular-nums',
    textShadow: '0 4px 22px rgba(10,40,70,0.28)',
    ...(isGradient
      ? {
          backgroundImage: 'linear-gradient(100deg, #ffffff, #e6f4ff, #ffe8f4)',
          WebkitBackgroundClip: 'text',
          backgroundClip: 'text',
          color: 'transparent',
        }
      : { color: clock.color }),
  };

  const dateParts: string[] = [];
  if (clock.showMonthDay) dateParts.push(`${now.getMonth() + 1}月${now.getDate()}日`);
  if (clock.showWeekday) dateParts.push(WEEKDAYS[now.getDay()]);
  if (clock.showLunar) {
    const lunar = formatLunar(now);
    if (lunar) dateParts.push(`农历${lunar}`);
  }

  return (
    <button
      type="button"
      onClick={() => void saveSettings({ minimal: !minimal })}
      title={minimal ? '点击时钟退出极简模式' : '点击时钟进入极简模式'}
      aria-label={minimal ? '退出极简模式' : '进入极简模式'}
      className="group flex cursor-pointer select-none flex-col items-center border-0 bg-transparent p-0 text-white outline-none transition hover:brightness-110 focus-visible:ring-2 focus-visible:ring-white/60"
    >
      <div style={timeStyle}>
        {hh}:{mm}
        {clock.showSeconds && (
          <span style={{ fontSize: '0.58em' }} className="opacity-80">
            :{ss}
          </span>
        )}
        {suffix && (
          <span style={{ fontSize: '0.3em' }} className="ml-2 align-baseline opacity-80">
            {suffix}
          </span>
        )}
      </div>
      {dateParts.length > 0 && (
        <div
          className="mt-2 text-[11px] font-normal tracking-[0.06em] [text-shadow:0_1px_5px_rgba(8,30,55,0.55)] sm:mt-2.5 sm:text-[13px]"
          style={{ color: isGradient ? '#ffffff' : clock.color, opacity: 0.94 }}
        >
          {dateParts.join(' · ')}
        </div>
      )}
    </button>
  );
}
