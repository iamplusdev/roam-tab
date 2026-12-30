/**
 * 国务院办公厅公布的法定节假日与调休安排（休 / 班）。
 * 数据来源：2024-11-12（2025 年）、2025-11-04（2026 年）、2026-11-05（2027 年）通知原文。
 * 未收录年份仅显示农历与传统节日，不臆测调休。
 */

export interface HolidayPeriod {
  name: string;
  year: number;
  /** 放假日期区间（含首尾，YYYY-MM-DD） */
  off: [string, string];
  /** 调休上班日期（周末补班） */
  work: string[];
}

export const HOLIDAY_PERIODS: HolidayPeriod[] = [
  // 2025
  { name: '元旦', year: 2025, off: ['2025-01-01', '2025-01-01'], work: [] },
  { name: '春节', year: 2025, off: ['2025-01-28', '2025-02-04'], work: ['2025-01-26', '2025-02-08'] },
  { name: '清明节', year: 2025, off: ['2025-04-04', '2025-04-06'], work: [] },
  { name: '劳动节', year: 2025, off: ['2025-05-01', '2025-05-05'], work: ['2025-04-27'] },
  { name: '端午节', year: 2025, off: ['2025-05-31', '2025-06-02'], work: [] },
  { name: '国庆节、中秋节', year: 2025, off: ['2025-10-01', '2025-10-08'], work: ['2025-09-28', '2025-10-11'] },
  // 2026
  { name: '元旦', year: 2026, off: ['2026-01-01', '2026-01-03'], work: ['2026-01-04'] },
  { name: '春节', year: 2026, off: ['2026-02-15', '2026-02-23'], work: ['2026-02-14', '2026-02-28'] },
  { name: '清明节', year: 2026, off: ['2026-04-04', '2026-04-06'], work: [] },
  { name: '劳动节', year: 2026, off: ['2026-05-01', '2026-05-05'], work: ['2026-05-09'] },
  { name: '端午节', year: 2026, off: ['2026-06-19', '2026-06-21'], work: [] },
  { name: '中秋节', year: 2026, off: ['2026-09-25', '2026-09-27'], work: [] },
  { name: '国庆节', year: 2026, off: ['2026-10-01', '2026-10-07'], work: ['2026-09-20', '2026-10-10'] },
  // 2027
  { name: '元旦', year: 2027, off: ['2027-01-01', '2027-01-03'], work: [] },
  { name: '春节', year: 2027, off: ['2027-02-05', '2027-02-13'], work: ['2027-01-31', '2027-02-14'] },
  { name: '清明节', year: 2027, off: ['2027-04-03', '2027-04-05'], work: [] },
  { name: '劳动节', year: 2027, off: ['2027-05-01', '2027-05-05'], work: ['2027-05-08'] },
  { name: '端午节', year: 2027, off: ['2027-06-09', '2027-06-09'], work: [] },
  { name: '中秋节', year: 2027, off: ['2027-09-15', '2027-09-15'], work: [] },
  { name: '国庆节', year: 2027, off: ['2027-10-01', '2027-10-07'], work: ['2027-09-26', '2027-10-09'] },
];

export interface HolidayMark {
  /** 'off' = 休（放假）；'work' = 班（调休补班） */
  kind: 'off' | 'work';
  name: string;
}

const MARKS = new Map<string, HolidayMark>();
for (const p of HOLIDAY_PERIODS) {
  for (const d of dateRange(p.off[0], p.off[1])) MARKS.set(d, { kind: 'off', name: p.name });
  for (const d of p.work) MARKS.set(d, { kind: 'work', name: '调休上班' });
}

/** 日期格式化为本地 YYYY-MM-DD */
export function toDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getHolidayMark(dateKey: string): HolidayMark | undefined {
  return MARKS.get(dateKey);
}

export function holidaysOfYear(year: number): HolidayPeriod[] {
  return HOLIDAY_PERIODS.filter((p) => p.year === year);
}

function dateRange(start: string, end: string): string[] {
  const out: string[] = [];
  const d = new Date(`${start}T00:00:00`);
  const last = new Date(`${end}T00:00:00`);
  while (d <= last && out.length < 30) {
    out.push(toDateKey(d));
    d.setDate(d.getDate() + 1);
  }
  return out;
}
