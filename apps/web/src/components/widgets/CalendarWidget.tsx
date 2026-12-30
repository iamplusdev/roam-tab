import { useEffect, useState } from 'react';
import type { WidgetSize } from '@roamtab/shared';
import { daySubLabel, getCalendarDayInfo, getMonthGrid, type CalendarDayInfo } from '../../lib/calendar-lunar';
import { toDateKey } from '../../lib/holidays';

const WEEK_HEADS = ['一', '二', '三', '四', '五', '六', '日'];

function useToday() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

interface Props {
  size: WidgetSize;
  onOpenDetail: (day: CalendarDayInfo) => void;
}

export function CalendarWidget({ size, onOpenDetail }: Props) {
  const today = useToday();
  const info = getCalendarDayInfo(today);
  const todayKey = toDateKey(today);
  const monthGrid = size === '4x2' ? getMonthGrid(info.year, info.month) : [];

  if (size === '1x1') {
    return (
      <div
        data-widget="calendar"
        data-widget-size="1x1"
        className="flex h-full w-full flex-col items-center justify-center gap-0.5 rounded-[18px] bg-white text-slate-900 shadow-[0_10px_28px_-14px_rgba(6,24,48,0.45)]"
      >
        <span className="text-[11px] font-semibold text-[#f05a5a]">{info.weekLabel}</span>
        <span className="text-[30px] font-bold leading-none tracking-tight">{String(info.day).padStart(2, '0')}</span>
      </div>
    );
  }

  if (size === '2x2') {
    return (
      <div
        data-widget="calendar"
        data-widget-size="2x2"
        className="flex h-full w-full flex-col overflow-hidden rounded-[18px] bg-white text-slate-900 shadow-[0_10px_28px_-14px_rgba(6,24,48,0.45)]"
      >
        <div className="shrink-0 bg-[#f45b5b] px-3 py-1.5 text-center text-[12px] font-semibold text-white">
          {info.year}年{info.month}月
        </div>
        <div className="flex flex-1 flex-col items-center justify-center gap-1 px-2 text-center">
          <span className="text-[40px] font-bold leading-none tracking-tight text-slate-900">
            {String(info.day).padStart(2, '0')}
          </span>
          <span className="text-[10px] text-slate-400">第{info.dayOfYear}天 第{info.weekOfYear}周</span>
          <span className="text-[11px] font-medium text-slate-600">
            {info.lunarMonth}{info.lunarDay} {info.weekLabel}
          </span>
        </div>
      </div>
    );
  }

  // 4×2：左侧今日信息 + 右侧当月月历（参考 assets/img/21）
  const rows = 5 + (monthGrid[35]?.inMonth ? 1 : 0);
  const cells = monthGrid.slice(0, rows * 7);
  return (
    <div
      data-widget="calendar"
      data-widget-size="4x2"
      className="flex h-full w-full overflow-hidden rounded-[18px] bg-white text-slate-900 shadow-[0_10px_28px_-14px_rgba(6,24,48,0.45)]"
    >
      <div className="flex w-[34%] min-w-[108px] shrink-0 flex-col bg-[#f45b5b] text-white">
        <div className="px-3 pt-2.5 text-center text-[11px] font-semibold">
          {info.year}年{info.month}月
        </div>
        <div className="flex flex-1 flex-col items-center justify-center bg-white px-1 text-slate-900">
          <span className="text-[38px] font-bold leading-none tracking-tight">
            {String(info.day).padStart(2, '0')}
          </span>
          <span className="mt-1 text-[9px] text-slate-400">第{info.dayOfYear}天 第{info.weekOfYear}周</span>
          <span className="mt-1 text-center text-[10px] font-medium text-slate-600">
            {info.lunarMonth}{info.lunarDay} {info.weekLabel}
          </span>
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col px-2 py-1.5">
        <div className="grid grid-cols-7 text-center text-[10px] font-medium text-slate-400">
          {WEEK_HEADS.map((w, i) => (
            <span key={w} className={i >= 5 ? 'text-[#f05a5a]' : ''}>{w}</span>
          ))}
        </div>
        <div className="grid flex-1 grid-cols-7 gap-y-0.5 text-center" style={{ gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}>
          {cells.map((cell) => {
            const isToday = cell.dateKey === todayKey;
            const isWeekend = cell.info.weekday >= 6;
            const holiday = cell.info.holiday;
            const sub = daySubLabel(cell.info);
            const highlight = isWeekend || holiday?.kind === 'off' || Boolean(cell.info.jieQi) || Boolean(cell.info.festivals.length);
            return (
              <button
                key={cell.dateKey}
                type="button"
                data-today-cell={isToday ? '' : undefined}
                aria-current={isToday ? 'date' : undefined}
                title={isToday ? '今天' : undefined}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenDetail(cell.info);
                }}
                className={`flex min-w-0 flex-col items-center justify-center rounded-md leading-none transition hover:bg-slate-100 ${
                  !cell.inMonth ? 'opacity-35' : ''
                }`}
              >
                <span className="relative">
                  <span
                    className={`flex h-[15px] min-w-[15px] items-center justify-center rounded-full px-0.5 text-[10px] font-semibold ${
                      isToday ? 'bg-[#2f7cf6] text-white' : highlight ? 'text-[#f05a5a]' : 'text-slate-800'
                    }`}
                  >
                    {cell.day}
                  </span>
                  {holiday && (
                    <span
                      className={`absolute -right-[9px] -top-[3px] rounded-[2px] px-[1px] text-[8px] font-bold text-white ${
                        holiday.kind === 'off' ? 'bg-[#f05a5a]' : 'bg-slate-500'
                      }`}
                    >
                      {holiday.kind === 'off' ? '休' : '班'}
                    </span>
                  )}
                </span>
                <span className="max-w-full truncate text-[8px] text-slate-400">{sub}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
