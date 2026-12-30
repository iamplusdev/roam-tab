import { HttpError } from '../http-error.js';

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const AIR_URL = 'https://air-quality-api.open-meteo.com/v1/air-quality';
const GEOCODE_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const REVERSE_GEOCODE_URL = 'https://api.bigdatacloud.net/data/reverse-geocode-client';
const TIMEOUT_MS = 8000;
const WEATHER_TTL = 10 * 60 * 1000;
const CITY_TTL = 60 * 60 * 1000;
const REVERSE_TTL = 24 * 60 * 60 * 1000;
const MAX_CACHE = 200;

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

interface ForecastResponse {
  timezone?: string;
  current?: Record<string, number | string>;
  hourly?: {
    time?: string[];
    temperature_2m?: number[];
    weather_code?: number[];
    precipitation_probability?: number[];
  };
  daily?: {
    time?: string[];
    weather_code?: number[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    sunrise?: string[];
    sunset?: string[];
    precipitation_sum?: number[];
    wind_speed_10m_max?: number[];
  };
}

interface AirResponse {
  current?: { us_aqi?: number; pm2_5?: number };
}

interface GeocodeResponse {
  results?: Array<{
    name?: string;
    admin1?: string;
    country?: string;
    latitude?: number;
    longitude?: number;
  }>;
}

interface ReverseGeocodeResponse {
  city?: string;
  locality?: string;
  principalSubdivision?: string;
  countryName?: string;
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10) / 10 : 0;
}

function nullableNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10) / 10 : null;
}

/** Open-Meteo 免费天气/空气质量/地理编码代理：按坐标缓存，避免重复外网请求 */
export class WeatherService {
  private readonly weatherCache = new Map<string, { value: WeatherData; expires: number }>();
  private readonly cityCache = new Map<string, { value: CityResult[]; expires: number }>();
  private readonly reverseCache = new Map<string, { value: { name: string | null }; expires: number }>();

  async getWeather(lat: number, lon: number): Promise<WeatherData> {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      throw new HttpError(400, '经纬度不合法');
    }
    const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
    const cached = this.weatherCache.get(key);
    if (cached && cached.expires > Date.now()) return cached.value;

    const query = `latitude=${lat}&longitude=${lon}`;
    const forecastUrl = `${FORECAST_URL}?${query}&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m&hourly=temperature_2m,weather_code,precipitation_probability&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_sum,wind_speed_10m_max&timezone=auto&forecast_days=7`;
    const airUrl = `${AIR_URL}?${query}&current=us_aqi,pm2_5&timezone=auto`;

    const [forecast, air] = await Promise.all([
      fetchJson<ForecastResponse>(forecastUrl),
      fetchJson<AirResponse>(airUrl).catch(() => null),
    ]);

    const cur = forecast.current ?? {};
    const hourly = forecast.hourly;
    const daily = forecast.daily;
    const currentTime = typeof cur.time === 'string' ? cur.time : '';
    const currentHour = currentTime.slice(0, 13);
    let startIdx = hourly?.time?.findIndex((t) => t.slice(0, 13) >= currentHour) ?? 0;
    if (startIdx < 0) startIdx = 0;

    const hours: WeatherHour[] = [];
    for (let i = startIdx; i < Math.min(startIdx + 24, hourly?.time?.length ?? 0); i++) {
      hours.push({
        time: hourly!.time![i],
        temperature: num(hourly?.temperature_2m?.[i]),
        weatherCode: num(hourly?.weather_code?.[i]),
        precipitationProbability: num(hourly?.precipitation_probability?.[i]),
      });
    }

    const days: WeatherDay[] = [];
    for (let i = 0; i < Math.min(7, daily?.time?.length ?? 0); i++) {
      days.push({
        date: daily!.time![i],
        weatherCode: num(daily?.weather_code?.[i]),
        max: num(daily?.temperature_2m_max?.[i]),
        min: num(daily?.temperature_2m_min?.[i]),
        sunrise: daily?.sunrise?.[i] ?? '',
        sunset: daily?.sunset?.[i] ?? '',
        precipitationSum: num(daily?.precipitation_sum?.[i]),
        windSpeedMax: num(daily?.wind_speed_10m_max?.[i]),
      });
    }

    const value: WeatherData = {
      updatedAt: Date.now(),
      timezone: forecast.timezone ?? 'auto',
      current: {
        time: currentTime,
        temperature: num(cur.temperature_2m),
        apparentTemperature: num(cur.apparent_temperature),
        humidity: num(cur.relative_humidity_2m),
        precipitation: num(cur.precipitation),
        weatherCode: num(cur.weather_code),
        cloudCover: num(cur.cloud_cover),
        pressure: num(cur.pressure_msl),
        windSpeed: num(cur.wind_speed_10m),
        windDirection: num(cur.wind_direction_10m),
        isDay: cur.is_day === 1,
        aqi: nullableNum(air?.current?.us_aqi),
        pm25: nullableNum(air?.current?.pm2_5),
      },
      hourly: hours,
      daily: days,
    };
    this.put(this.weatherCache, key, value, WEATHER_TTL);
    return value;
  }

  async searchCities(query: string): Promise<CityResult[]> {
    const q = query.trim().slice(0, 60);
    if (!q) return [];
    const cached = this.cityCache.get(q);
    if (cached && cached.expires > Date.now()) return cached.value;

    const url = `${GEOCODE_URL}?name=${encodeURIComponent(q)}&count=8&language=zh&format=json`;
    const data = await fetchJson<GeocodeResponse>(url);
    const value: CityResult[] = (data.results ?? [])
      .filter((r) => typeof r.name === 'string' && typeof r.latitude === 'number' && typeof r.longitude === 'number')
      .map((r) => ({
        name: r.name!,
        admin1: typeof r.admin1 === 'string' ? r.admin1 : '',
        country: typeof r.country === 'string' ? r.country : '',
        latitude: r.latitude!,
        longitude: r.longitude!,
      }));
    this.put(this.cityCache, q, value, CITY_TTL);
    return value;
  }

  /**
   * 浏览器定位坐标 -> 中文地名（用于天气组件「定位」按钮）。
   * 反查服务不可用时返回 name: null，前端回退显示「当前位置」，不阻塞天气请求。
   */
  async reverseGeocode(lat: number, lon: number): Promise<{ name: string | null }> {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      throw new HttpError(400, '经纬度不合法');
    }
    const key = `${lat.toFixed(3)},${lon.toFixed(3)}`;
    const cached = this.reverseCache.get(key);
    if (cached && cached.expires > Date.now()) return cached.value;

    let value: { name: string | null } = { name: null };
    try {
      const url = `${REVERSE_GEOCODE_URL}?latitude=${lat}&longitude=${lon}&localityLanguage=zh-Hans`;
      const data = await fetchJson<ReverseGeocodeResponse>(url);
      const name = [data.locality, data.city, data.principalSubdivision, data.countryName]
        .map((v) => (typeof v === 'string' ? v.trim() : ''))
        .find((v) => v.length > 0);
      value = { name: name ?? null };
    } catch {
      // 地名反查失败不影响定位本身，前端用「当前位置」兜底
    }
    this.put(this.reverseCache, key, value, REVERSE_TTL);
    return value;
  }

  private put<T>(cache: Map<string, { value: T; expires: number }>, key: string, value: T, ttl: number): void {
    if (cache.size >= MAX_CACHE) {
      const now = Date.now();
      for (const [k, v] of cache) if (v.expires <= now) cache.delete(k);
      if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value!);
    }
    cache.set(key, { value, expires: Date.now() + ttl });
  }
}

async function fetchJson<T>(url: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: 'application/json' } });
  } catch {
    throw new HttpError(502, '天气服务暂不可用，请稍后重试');
  }
  if (!res.ok) throw new HttpError(502, `天气服务返回错误（${res.status}）`);
  return (await res.json()) as T;
}
