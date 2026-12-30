/** 与服务端 /api/widgets/weather 返回结构一致 */
export interface WeatherCurrent {
  time: string;
  temperature: number;
  apparentTemperature: number;
  humidity: number;
  precipitation: number;
  weatherCode: number;
  cloudCover: number;
  pressure: number;
  windSpeed: number;
  windDirection: number;
  isDay: boolean;
  aqi: number | null;
  pm25: number | null;
}

export interface WeatherHour {
  time: string;
  temperature: number;
  weatherCode: number;
  precipitationProbability: number;
}

export interface WeatherDay {
  date: string;
  weatherCode: number;
  max: number;
  min: number;
  sunrise: string;
  sunset: string;
  precipitationSum: number;
  windSpeedMax: number;
}

export interface WeatherData {
  updatedAt: number;
  timezone: string;
  current: WeatherCurrent;
  hourly: WeatherHour[];
  daily: WeatherDay[];
}

export interface CityResult {
  name: string;
  admin1: string;
  country: string;
  latitude: number;
  longitude: number;
}

export type WeatherKind = 'clear' | 'partly' | 'cloud' | 'fog' | 'drizzle' | 'rain' | 'snow' | 'storm';

/** WMO 天气代码 → 中文描述与图标类别 */
export function weatherInfo(code: number): { label: string; kind: WeatherKind } {
  if (code === 0) return { label: '晴', kind: 'clear' };
  if (code === 1) return { label: '晴间多云', kind: 'partly' };
  if (code === 2) return { label: '多云', kind: 'partly' };
  if (code === 3) return { label: '阴', kind: 'cloud' };
  if (code === 45 || code === 48) return { label: '雾', kind: 'fog' };
  if (code >= 51 && code <= 57) return { label: code >= 56 ? '冻毛毛雨' : '毛毛雨', kind: 'drizzle' };
  if (code >= 61 && code <= 67) {
    const label: Record<number, string> = { 61: '小雨', 63: '中雨', 65: '大雨', 66: '冻雨', 67: '强冻雨' };
    return { label: label[code] ?? '雨', kind: 'rain' };
  }
  if (code >= 71 && code <= 77) {
    const label: Record<number, string> = { 71: '小雪', 73: '中雪', 75: '大雪', 77: '雪粒' };
    return { label: label[code] ?? '雪', kind: 'snow' };
  }
  if (code >= 80 && code <= 82) {
    return { label: code === 80 ? '阵雨' : code === 81 ? '强阵雨' : '暴雨', kind: 'rain' };
  }
  if (code === 85 || code === 86) return { label: code === 85 ? '阵雪' : '强阵雪', kind: 'snow' };
  if (code >= 95) return { label: code === 95 ? '雷阵雨' : '雷暴冰雹', kind: 'storm' };
  return { label: '未知', kind: 'cloud' };
}

export function aqiLevel(aqi: number | null): string {
  if (aqi === null) return '暂无';
  if (aqi <= 50) return '优';
  if (aqi <= 100) return '良';
  if (aqi <= 150) return '轻度污染';
  if (aqi <= 200) return '中度污染';
  if (aqi <= 300) return '重度污染';
  return '严重污染';
}

const DIRECTIONS = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
export function windDirectionLabel(deg: number): string {
  const idx = Math.round(((deg % 360) + 360) % 360 / 45) % 8;
  return DIRECTIONS[idx];
}

export function windLevel(speed: number): string {
  if (speed < 1) return '0级';
  if (speed < 6) return '1级';
  if (speed < 12) return '2级';
  if (speed < 20) return '3级';
  if (speed < 29) return '4级';
  if (speed < 39) return '5级';
  return '6级以上';
}

/** 从 ISO 时间串提取 HH:mm */
export function timeOf(iso: string): string {
  return iso.length >= 16 ? iso.slice(11, 16) : '';
}

/** 从 ISO 时间串提取 MM-DD */
export function monthDayOf(iso: string): string {
  return iso.length >= 10 ? iso.slice(5, 10) : '';
}

/** 周几标签：从 ISO 日期串推算，避免 UTC 时区偏移 */
export function weekdayOf(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return '';
  const day = new Date(y, m - 1, d).getDay();
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][day];
}

/** 默认城市：北京（用户可在组件设置中搜索切换任意城市） */
export const DEFAULT_CITY = { name: '北京', latitude: 39.9042, longitude: 116.4074 };
