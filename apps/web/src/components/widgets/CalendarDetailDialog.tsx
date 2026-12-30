import { useEffect, useState } from 'react';
import { CalendarCheck, CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { CalendarDayInfo } from '../../lib/calendar-lunar';
import { daySubLabel, getCalendarDayInfo, getMonthGrid } from '../../lib/calendar-lunar';
import { holidaysOfYear, toDateKey, type HolidayPeriod } from '../../lib/holidays';
import { Modal } from '../Modal';

interface Props {
  open: boolean;
  onClose: () => void;
  initialDay?: Date | string;
}

const WEEK_HEADS = ['一', '二', '三', '四', '五', '六', '日'];
const YEAR_RANGE = Array.from({ length: 201 }, (_, i) => 1900 + i);
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

export function CalendarDetailDialog({ open, onClose, initialDay }: Props) {
  const today = new Date();
  const todayKey = toDateKey(today);
  const [selected, setSelected] = useState<CalendarDayInfo>(
    () => getCalendarDayInfo(initialDay ?? today),
  );
  const [year, setYear] = useState(selected.year);
  const [month, setMonth] = useState(selected.month);
  const [showHolidays, setShowHolidays] = useState(false);

  useEffect(() => {
    if (!open || !initialDay) return;
    const info = getCalendarDayInfo(initialDay);
    setSelected(info);
    setYear(info.year);
    setMonth(info.month);
  }, [open, initialDay]);

  const cells = getMonthGrid(year, month);
  const periods: HolidayPeriod[] = holidaysOfYear(year);

  const shiftMonth = (delta: number) => {
    const d = new Date(year, month - 1 + delta, 1);
    setYear(d.getFullYear());
    setMonth(d.getMonth() + 1);
  };

  /** 回到今天：同时把选中日期与月历切回当天 */
  const goToday = () => {
    const info = getCalendarDayInfo(new Date());
    setSelected(info);
    setYear(info.year);
    setMonth(info.month);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="calendar-detail-title"
      panelClassName="nice-scroll flex max-h-[calc(100dvh-1.5rem)] w-full max-w-[1000px] animate-pop-in flex-col overflow-y-auto overscroll-contain rounded-[24px] bg-[#f5f7fb] p-4 text-slate-800 shadow-2xl sm:max-h-[calc(100dvh-2rem)] sm:p-6"
    >
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 id="calendar-detail-title" className="flex items-center gap-2 text-base font-semibold text-slate-900">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#2f7cf6] text-white">
            <CalendarDays size={17} />
          </span>
          日历
        </h2>
        <button
          type="button"
          aria-label="关闭日历详情"
          onClick={onClose}
          className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-200/80 text-slate-600 transition hover:bg-slate-300"
        >
          <X size={16} />
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.55fr_1fr]">
        {/* 左侧：月历 */}
        <section className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-slate-200/70 sm:p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <select
              aria-label="选择年份"
              data-year-select
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              className="h-7 rounded-lg bg-slate-100 px-1.5 text-xs font-medium text-slate-700 outline-none transition hover:bg-slate-200"
            >
              {YEAR_RANGE.map((y) => (
                <option key={y} value={y}>{y}年</option>
              ))}
            </select>
            <button type="button" aria-label="上一月" onClick={() => shiftMonth(-1)} className="rounded-lg bg-slate-100 p-1 text-slate-600 transition hover:bg-slate-200">
              <ChevronLeft size={15} />
            </button>
            <select
              aria-label="选择月份"
              data-month-select
              value={month}
              onChange={(e) => setMonth(Number(e.target.value))}
              className="h-7 min-w-[64px] rounded-lg bg-slate-100 px-1.5 text-center text-xs font-semibold text-slate-800 outline-none transition hover:bg-slate-200"
            >
              {MONTHS.map((m) => (
                <option key={m} value={m}>{m}月</option>
              ))}
            </select>
            <button type="button" aria-label="下一月" onClick={() => shiftMonth(1)} className="rounded-lg bg-slate-100 p-1 text-slate-600 transition hover:bg-slate-200">
              <ChevronRight size={15} />
            </button>
            <button
              type="button"
              data-back-today
              onClick={goToday}
              title="返回今天"
              className="inline-flex items-center gap-1 rounded-lg bg-[#eff6ff] px-2 py-1 text-xs font-medium text-[#2f7cf6] transition hover:bg-[#dbeafe]"
            >
              <CalendarCheck size={13} /> 返回今天
            </button>
            <select
              aria-label="跳转到节假日"
              value=""
              onChange={(e) => {
                const period = periods.find((p) => p.name === e.target.value);
                if (!period) return;
                const [y, m] = period.off[0].split('-').map(Number);
                setYear(y);
                setMonth(m);
                setSelected(getCalendarDayInfo(period.off[0]));
              }}
              className="ml-auto h-8 rounded-lg bg-slate-100 px-2 text-xs text-slate-600 outline-none"
            >
              <option value="">节假日</option>
              {periods.map((p) => (
                <option key={`${p.name}-${p.off[0]}`} value={p.name}>{p.name}</option>
              ))}
            </select>
            <button
              type="button"
              aria-pressed={showHolidays}
              onClick={() => setShowHolidays((v) => !v)}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                showHolidays ? 'bg-[#2f7cf6] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              全年放假安排
            </button>
          </div>

          <div className="grid grid-cols-7 text-center text-xs font-medium text-slate-500">
            {WEEK_HEADS.map((w, i) => (
              <div key={w} className={i >= 5 ? 'text-[#f05a5a]' : ''}>{w}</div>
            ))}
          </div>
          <div className="mt-1 grid grid-cols-7 gap-1">
            {cells.map((cell) => {
              const isToday = cell.dateKey === todayKey;
              const isSelected = cell.dateKey === selected.dateKey;
              const isWeekend = cell.info.weekday >= 6;
              const holiday = cell.info.holiday;
              const highlight = isWeekend || holiday?.kind === 'off' || Boolean(cell.info.festivals.length);
              return (
                <button
                  key={cell.dateKey}
                  type="button"
                  data-day-cell={cell.dateKey}
                  data-today-cell={isToday ? '' : undefined}
                  aria-current={isToday ? 'date' : undefined}
                  onClick={() => setSelected(cell.info)}
                  className={`relative flex min-h-[58px] flex-col items-center justify-center rounded-xl border text-center transition ${
                    isSelected
                      ? 'border-[#2f7cf6] bg-[#eff6ff]'
                      : 'border-transparent hover:bg-slate-50'
                  } ${cell.inMonth ? '' : 'opacity-40'}`}
                >
                  <span className="relative">
                    <span
                      className={`flex h-7 w-7 items-center justify-center rounded-full text-[15px] font-semibold ${
                        isToday
                          ? 'bg-[#2f7cf6] text-white shadow-[0_6px_12px_-6px_rgba(47,124,246,0.8)]'
                          : highlight
                            ? 'text-[#f05a5a]'
                            : 'text-slate-800'
                      }`}
                    >
                      {cell.day}
                    </span>
                    {holiday && (
                      <span
                        className={`absolute -right-4 -top-1 rounded px-0.5 text-[9px] font-bold text-white ${
                          holiday.kind === 'off' ? 'bg-[#f05a5a]' : 'bg-slate-500'
                        }`}
                      >
                        {holiday.kind === 'off' ? '休' : '班'}
                      </span>
                    )}
                  </span>
                  <span className={`max-w-full truncate text-[10px] ${cell.info.jieQi || cell.info.festivals.length ? 'text-[#f05a5a]' : 'text-slate-400'}`}>
                    {daySubLabel(cell.info)}
                  </span>
                </button>
              );
            })}
          </div>

          {showHolidays && (
            <div className="mt-3 rounded-xl bg-slate-50 p-3">
              <div className="mb-2 text-xs font-semibold text-slate-700">
                {year} 年法定节假日与调休安排（国务院办公厅）
              </div>
              {periods.length === 0 ? (
                <p className="text-[11px] text-slate-400">暂未收录 {year} 年放假安排，仅显示公历与传统节日。</p>
              ) : (
                <div className="space-y-1.5">
                  {periods.map((p) => (
                    <div key={`${p.name}-${p.off[0]}`} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                      <span className="min-w-[72px] font-medium text-slate-800">{p.name}</span>
                      <span className="text-[#f05a5a]">
                        休 {p.off[0].slice(5)} ~ {p.off[1].slice(5)}
                      </span>
                      {p.work.length > 0 && (
                        <span className="text-slate-500">班 {p.work.map((d) => d.slice(5)).join('、')}</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* 右侧：黄历与历法详情 */}
        <section className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
          <div className="flex items-center justify-center gap-1.5 text-center text-xs font-medium text-slate-500">
            {selected.dateKey} {selected.weekLabel}
          </div>
          <div className="mt-2 flex flex-col items-center">
            <div className="flex h-[74px] w-[66px] flex-col items-center justify-center rounded-[14px] bg-[#2f7cf6] text-white shadow-[0_8px_18px_-8px_rgba(47,124,246,0.7)]">
              <span className="text-[34px] font-bold leading-none">{String(selected.day).padStart(2, '0')}</span>
            </div>
            <div className="mt-2 text-sm font-semibold text-slate-800">
              {selected.lunarMonth}{selected.lunarDay}
            </div>
            <div className="mt-1 text-xs text-slate-600">
              {selected.ganZhiYear}({selected.zodiac})年 {selected.ganZhiMonth}月 {selected.ganZhiDay}日
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              本年第{selected.weekOfYear}周，第{selected.dayOfYear}天
            </div>
          </div>

          <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-3 text-[11px]">
            <InfoRow label="生肖" value={selected.zodiac} />
            <InfoRow label="星座" value={selected.constellation} />
            {(selected.festivals.length > 0 || selected.jieQi) && (
              <InfoRow label="节日" value={[selected.jieQi, ...selected.festivals].filter(Boolean).join(' · ')} />
            )}
            {selected.holiday && (
              <InfoRow
                label="放假"
                value={`${selected.holiday.kind === 'off' ? '休' : '班'} · ${selected.holiday.name}`}
              />
            )}
            <div className="flex items-start gap-2">
              <span className="shrink-0 rounded bg-emerald-500 px-1.5 py-0.5 text-[10px] font-semibold text-white">宜</span>
              <span className="leading-relaxed text-slate-600">{selected.yi.join('，') || '无'}</span>
            </div>
            <div className="flex items-start gap-2">
              <span className="shrink-0 rounded bg-[#f05a5a] px-1.5 py-0.5 text-[10px] font-semibold text-white">忌</span>
              <span className="leading-relaxed text-slate-600">{selected.ji.join('，') || '无'}</span>
            </div>
            <div className="flex flex-wrap gap-1.5 pt-1">
              <Tag label="月相" value={selected.moonPhase} />
              <Tag label="物候" value={selected.wuHou} />
            </div>
          </div>

          <div className="mt-3 space-y-1 border-t border-slate-100 pt-3 text-[11px] text-slate-500">
            <div>喜神方位：{selected.xiShen}</div>
            <div>阳贵神方位：{selected.yangGuiShen}</div>
            <div>阴贵神方位：{selected.yinGuiShen}</div>
            {selected.chongSha && <div>冲煞：{selected.chongSha}</div>}
            {selected.naYin && <div>纳音：{selected.naYin}</div>}
            {(selected.pengZuGan || selected.pengZuZhi) && (
              <div>彭祖百忌：{selected.pengZuGan} {selected.pengZuZhi}</div>
            )}
          </div>
        </section>
      </div>
    </Modal>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold text-white ${label === '生肖' ? 'bg-[#f05a5a]' : label === '星座' ? 'bg-purple-500' : 'bg-sky-500'}`}>
        {label}
      </span>
      <span className="text-slate-700">{value}</span>
    </div>
  );
}

function Tag({ label, value }: { label: string; value: string }) {
  if (!value) return null;
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600">
      <span className="font-medium text-slate-400">{label}</span>
      {value}
    </span>
  );
}
