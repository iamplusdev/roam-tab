import { Solar } from 'lunar-javascript';
import { getHolidayMark, toDateKey, type HolidayMark } from './holidays';

export interface CalendarDayInfo {
  dateKey: string;
  year: number;
  month: number;
  day: number;
  /** 周一 = 1 ... 周日 = 7 */
  weekday: number;
  weekLabel: string;
  dayOfYear: number;
  weekOfYear: number;
  lunarMonth: string;
  lunarDay: string;
  ganZhiYear: string;
  ganZhiMonth: string;
  ganZhiDay: string;
  zodiac: string;
  jieQi: string;
  festivals: string[];
  holiday?: HolidayMark;
  constellation: string;
  moonPhase: string;
  wuHou: string;
  yi: string[];
  ji: string[];
  xiShen: string;
  yangGuiShen: string;
  yinGuiShen: string;
  pengZuGan: string;
  pengZuZhi: string;
  chongSha: string;
  naYin: string;
}

export interface MonthCell {
  date: Date;
  dateKey: string;
  day: number;
  inMonth: boolean;
  info: CalendarDayInfo;
}

const infoCache = new Map<string, CalendarDayInfo>();
const LUNAR_MONTHS = ['正月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '腊月'];

/** 取公历某一日的完整历法与黄历信息（按日期字符串缓存，避免月历重复计算） */
export function getCalendarDayInfo(date: Date | string): CalendarDayInfo {
  const d = typeof date === 'string' ? new Date(`${date}T00:00:00`) : date;
  const dateKey = toDateKey(d);
  const hit = infoCache.get(dateKey);
  if (hit) return hit;

  const solar = Solar.fromDate(d);
  const lunar = solar.getLunar();
  const weekday = solar.getWeek() === 0 ? 7 : solar.getWeek();
  // 仅展示法定/传统节日（公历 + 农历），避免大量国际纪念日挤占月历格
  const festivals = Array.from(new Set([...solar.getFestivals(), ...lunar.getFestivals()])).filter(Boolean);
  const info: CalendarDayInfo = {
    dateKey,
    year: solar.getYear(),
    month: solar.getMonth(),
    day: solar.getDay(),
    weekday,
    weekLabel: `周${solar.getWeekInChinese()}`,
    dayOfYear: dayOfYear(d),
    weekOfYear: isoWeekOfYear(d),
    lunarMonth: `${lunar.getMonth() < 0 ? '闰' : ''}${LUNAR_MONTHS[Math.abs(lunar.getMonth()) - 1] ?? lunar.getMonthInChinese()}`,
    lunarDay: lunar.getDayInChinese(),
    ganZhiYear: lunar.getYearInGanZhiExact(),
    ganZhiMonth: lunar.getMonthInGanZhiExact(),
    ganZhiDay: lunar.getDayInGanZhiExact(),
    zodiac: lunar.getYearShengXiao(),
    jieQi: lunar.getJieQi() ?? '',
    festivals,
    holiday: getHolidayMark(dateKey),
    constellation: `${solar.getXingZuo() ?? ''}座`,
    moonPhase: lunar.getYueXiang() ?? '',
    wuHou: lunar.getWuHou() ?? '',
    yi: lunar.getDayYi() ?? [],
    ji: lunar.getDayJi() ?? [],
    xiShen: lunar.getDayPositionXiDesc() ?? '',
    yangGuiShen: lunar.getDayPositionYangGuiDesc() ?? '',
    yinGuiShen: lunar.getDayPositionYinGuiDesc() ?? '',
    pengZuGan: lunar.getPengZuGan() ?? '',
    pengZuZhi: lunar.getPengZuZhi() ?? '',
    chongSha: `${lunar.getDayChongDesc() ?? ''} ${lunar.getDaySha() ?? ''}`.trim(),
    naYin: lunar.getDayNaYin() ?? '',
  };
  if (infoCache.size > 800) infoCache.clear();
  infoCache.set(dateKey, info);
  return info;
}

/** 生成周一为首列的 6×7 月历网格（含上月尾与下月初，用于详情弹窗） */
export function getMonthGrid(year: number, month: number): MonthCell[] {
  const first = new Date(year, month - 1, 1);
  const offset = (first.getDay() + 6) % 7; // 周一=0
  const start = new Date(year, month - 1, 1 - offset);
  const cells: MonthCell[] = [];
  for (let i = 0; i < 42; i++) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    cells.push({
      date,
      dateKey: toDateKey(date),
      day: date.getDate(),
      inMonth: date.getMonth() === month - 1 && date.getFullYear() === year,
      info: getCalendarDayInfo(date),
    });
  }
  return cells;
}

/** 月历中某日应优先展示的副标题：节气 > 传统节日 > 农历日 */
export function daySubLabel(info: CalendarDayInfo): string {
  if (info.jieQi) return info.jieQi;
  if (info.festivals.length > 0) return info.festivals[0];
  return info.lunarDay === '初一' ? info.lunarMonth : info.lunarDay;
}

function dayOfYear(d: Date): number {
  const start = new Date(d.getFullYear(), 0, 1);
  return Math.floor((d.getTime() - start.getTime()) / 86400000) + 1;
}

function isoWeekOfYear(d: Date): number {
  const target = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  return Math.ceil(((target.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}
