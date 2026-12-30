import { useEffect, useState } from 'react';
import { MapPin, RefreshCw } from 'lucide-react';
import type { Node, WidgetSize } from '@roamtab/shared';
import { api } from '../../lib/api';
import {
  aqiLevel,
  DEFAULT_CITY,
  timeOf,
  weatherInfo,
  weekdayOf,
  type WeatherData,
} from '../../lib/weather';
import { WeatherIcon } from './WidgetIcons';

const cache = new Map<string, WeatherData>();
const CACHE_TTL = 5 * 60 * 1000;

function useWeather(lat: number, lon: number) {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const [data, setData] = useState<WeatherData | null>(() => cache.get(key) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!cache.has(key));

  useEffect(() => {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.updatedAt < CACHE_TTL) {
      setData(hit);
      setError(null);
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .getWeather(lat, lon)
      .then((res) => {
        cache.set(key, res);
        if (alive) setData(res);
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : '天气加载失败');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [key, lat, lon]);

  return { data, error, loading };
}

interface Props {
  node: Node;
  size: WidgetSize;
}

export function WeatherWidget({ node, size }: Props) {
  const lat = node.widgetConfig?.latitude ?? DEFAULT_CITY.latitude;
  const lon = node.widgetConfig?.longitude ?? DEFAULT_CITY.longitude;
  const city = node.widgetConfig?.city ?? DEFAULT_CITY.name;
  const { data, error, loading } = useWeather(lat, lon);

  const current = data?.current;
  const info = weatherInfo(current?.weatherCode ?? 0);
  const today = data?.daily[0];

  if (error && !data) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 rounded-[18px] border border-white/15 bg-[#5d7c92]/75 px-3 text-center text-white shadow-[0_10px_28px_-14px_rgba(6,24,48,0.55)] backdrop-blur-xl">
        <RefreshCw size={16} className="opacity-75" />
        <span className="line-clamp-2 text-[10px] text-white/80">{error}</span>
      </div>
    );
  }

  if (!current) {
    return (
      <div className="flex h-full w-full items-center justify-center rounded-[18px] border border-white/15 bg-[#5d7c92]/75 text-xs text-white/75 shadow-[0_10px_28px_-14px_rgba(6,24,48,0.55)] backdrop-blur-xl">
        {loading ? '天气加载中…' : '暂无天气数据'}
      </div>
    );
  }

  if (size === '1x1') {
    return (
      <div
        data-widget="weather"
        data-widget-size="1x1"
        className="flex h-full w-full flex-col items-center justify-center gap-0.5 rounded-[18px] border border-white/15 bg-[#5d7c92]/75 px-1.5 text-white shadow-[0_10px_28px_-14px_rgba(6,24,48,0.55)] backdrop-blur-xl"
      >
        <span className="flex max-w-full items-center gap-0.5 text-[10px] font-medium text-white/90">
          <MapPin size={9} className="shrink-0" />
          <span className="truncate">{city}</span>
        </span>
        <span className="text-[26px] font-light leading-none tracking-tight">
          {Math.round(current.temperature)}°
        </span>
      </div>
    );
  }

  if (size === '2x2') {
    return (
      <div
        data-widget="weather"
        data-widget-size="2x2"
        className="flex h-full w-full flex-col justify-between rounded-[18px] border border-white/15 bg-[#5d7c92]/75 p-3 text-white shadow-[0_10px_28px_-14px_rgba(6,24,48,0.55)] backdrop-blur-xl"
      >
        <div className="flex items-start justify-between gap-1">
          <span className="flex max-w-[70%] items-center gap-1 text-[11px] font-medium text-white/90">
            <MapPin size={11} className="shrink-0" />
            <span className="truncate">{city}</span>
          </span>
          <WeatherIcon kind={info.kind} size={24} />
        </div>
        <div className="text-[36px] font-light leading-none tracking-tight">
          {Math.round(current.temperature)}°
        </div>
        <div className="space-y-0.5 text-[10px] leading-tight text-white/90">
          <div className="truncate">
            AQI {aqiLevel(current.aqi)}
            {current.aqi !== null ? `/${Math.round(current.aqi)}` : ''}
          </div>
          {today && (
            <div className="truncate">
              最高{Math.round(today.max)}° 最低{Math.round(today.min)}°
            </div>
          )}
        </div>
      </div>
    );
  }

  // 4×2：顶部当前天气 + 底部 7 日预报（参考 assets/img/17）
  return (
    <div
      data-widget="weather"
      data-widget-size="4x2"
      className="flex h-full w-full flex-col justify-between rounded-[18px] border border-white/15 bg-[#5d7c92]/75 px-4 py-3 text-white shadow-[0_10px_28px_-14px_rgba(6,24,48,0.55)] backdrop-blur-xl"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <span className="flex items-center gap-1 text-[11px] font-medium text-white/90">
            <MapPin size={11} className="shrink-0" />
            <span className="truncate">{city}</span>
          </span>
          <div className="mt-0.5 text-[40px] font-light leading-none tracking-tight">
            {Math.round(current.temperature)}°
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1 text-right">
          <WeatherIcon kind={info.kind} size={28} />
          <span className="text-[10px] text-white/90">
            {info.label} · {aqiLevel(current.aqi)}
          </span>
          {today && (
            <span className="whitespace-nowrap text-[9px] text-white/80">
              最低 {Math.round(today.min)}° 最高 {Math.round(today.max)}°
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-6 gap-0.5 border-t border-white/15 pt-2">
        {(data?.daily ?? []).slice(1, 7).map((d, i) => {
          const dayInfo = weatherInfo(d.weatherCode);
          const label = i === 0 ? '明天' : weekdayOf(d.date);
          return (
            <div key={d.date} className="flex min-w-0 flex-col items-center gap-0.5 text-center">
              <span className="truncate text-[10px] text-white/85">{label}</span>
              <WeatherIcon kind={dayInfo.kind} size={18} />
              <span className="whitespace-nowrap text-[10px] font-medium leading-tight">
                {Math.round(d.min)}~{Math.round(d.max)}°
              </span>
            </div>
          );
        })}
      </div>
      <span className="sr-only">更新时间 {timeOf(current.time)}</span>
    </div>
  );
}
