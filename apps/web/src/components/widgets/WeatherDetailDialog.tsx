import { useEffect, useState } from 'react';
import { LocateFixed, MapPin, Search, X } from 'lucide-react';
import type { Node, WidgetConfig } from '@roamtab/shared';
import { api } from '../../lib/api';
import {
  aqiLevel,
  DEFAULT_CITY,
  monthDayOf,
  timeOf,
  weatherInfo,
  windDirectionLabel,
  windLevel,
  weekdayOf,
  type CityResult,
  type WeatherData,
} from '../../lib/weather';
import { Modal } from '../Modal';
import { WeatherIcon } from './WidgetIcons';

interface Props {
  open: boolean;
  onClose: () => void;
  node: Node;
  onUpdateConfig: (config: WidgetConfig) => void;
}

function TempLine({ values, width = 720, height = 62 }: { values: number[]; width?: number; height?: number }) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);
  const pts = values.map((v, i) => ({
    x: (i / (values.length - 1)) * width,
    y: height - 10 - ((v - min) / span) * (height - 24),
  }));
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full" preserveAspectRatio="none" aria-hidden>
      <polyline
        points={pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
        fill="none"
        stroke="rgba(255,255,255,0.85)"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {pts.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r="2.6" fill="#fff" />
      ))}
    </svg>
  );
}

export function WeatherDetailDialog({ open, onClose, node, onUpdateConfig }: Props) {
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cityOpen, setCityOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [cities, setCities] = useState<CityResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locateMsg, setLocateMsg] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);

  const lat = node.widgetConfig?.latitude ?? DEFAULT_CITY.latitude;
  const lon = node.widgetConfig?.longitude ?? DEFAULT_CITY.longitude;
  const city = node.widgetConfig?.city ?? DEFAULT_CITY.name;

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setError(null);
    api
      .getWeather(lat, lon)
      .then((res) => { if (alive) setWeather(res); })
      .catch((err: unknown) => { if (alive) setError(err instanceof Error ? err.message : '天气加载失败'); });
    return () => { alive = false; };
  }, [open, lat, lon]);

  useEffect(() => {
    if (!open || !cityOpen || !query.trim()) {
      setCities([]);
      return;
    }
    let alive = true;
    const timer = window.setTimeout(() => {
      setSearching(true);
      api
        .searchCities(query.trim())
        .then((res) => { if (alive) setCities(res.cities); })
        .catch(() => { if (alive) setCities([]); })
        .finally(() => { if (alive) setSearching(false); });
    }, 300);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [open, cityOpen, query]);

  const cur = weather?.current;
  const info = weatherInfo(cur?.weatherCode ?? 0);
  const today = weather?.daily[0];

  /** 获取浏览器当前定位，并反查中文地名后写入组件配置 */
  const locateMe = () => {
    if (locating) return;
    if (!navigator.geolocation) {
      setLocateMsg({ kind: 'error', text: '当前浏览器不支持定位，请手动搜索城市' });
      return;
    }
    // 浏览器只在 HTTPS 或 localhost 下允许定位，局域网 HTTP 访问时提前给出明确提示
    if (!window.isSecureContext) {
      setLocateMsg({ kind: 'error', text: '定位需要 HTTPS 或 localhost 访问，请手动搜索城市' });
      return;
    }
    setLocateMsg({ kind: 'info', text: '正在获取当前位置…' });
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const latitude = Math.round(pos.coords.latitude * 10000) / 10000;
        const longitude = Math.round(pos.coords.longitude * 10000) / 10000;
        void api
          .reverseGeocode(latitude, longitude)
          .then((res) => res.name)
          .catch(() => null)
          .then((name) => {
            onUpdateConfig({
              ...node.widgetConfig,
              city: name || '当前位置',
              latitude,
              longitude,
            });
            setLocating(false);
            setLocateMsg(null);
            setCityOpen(false);
            setQuery('');
            setCities([]);
          });
      },
      (err) => {
        setLocating(false);
        const text =
          err.code === 1
            ? '定位权限被拒绝，请在浏览器中允许定位后重试'
            : err.code === 2
              ? '无法获取当前位置，请检查系统定位服务'
              : '定位超时，请稍后重试';
        setLocateMsg({ kind: 'error', text });
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 5 * 60 * 1000 },
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="weather-detail-title"
      panelClassName="nice-scroll relative flex max-h-[calc(100dvh-1.5rem)] w-full max-w-[960px] animate-pop-in flex-col overflow-y-auto overscroll-contain rounded-[24px] bg-[#5f7e95] p-4 text-white shadow-2xl sm:max-h-[calc(100dvh-2rem)] sm:p-6"
    >
      {/* 顶部：地区、天气、发布时间与切换城市 */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-white/85">
        <div className="flex items-center gap-2">
          <h2 id="weather-detail-title" className="text-sm font-semibold text-white">
            {city} · {info.label}
          </h2>
          <span>发布于 {timeOf(cur?.time ?? '')}</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCityOpen((v) => !v)}
            className="inline-flex items-center gap-1 rounded-full border border-white/25 bg-white/10 px-2.5 py-1 text-[11px] transition hover:bg-white/20"
          >
            <MapPin size={11} /> 切换城市
          </button>
          <button
            type="button"
            aria-label="关闭天气详情"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-full bg-white/15 transition hover:bg-white/25"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {cityOpen && (
        <div className="mt-3 rounded-2xl border border-white/20 bg-white/10 p-3">
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/70" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索城市（如：临颍、北京、Shanghai）"
                aria-label="搜索城市"
                className="h-9 w-full rounded-full border border-white/25 bg-white/15 pl-9 pr-3 text-xs text-white outline-none placeholder:text-white/60 focus:bg-white/25"
              />
            </div>
            <button
              type="button"
              data-locate-weather
              onClick={locateMe}
              disabled={locating}
              aria-label="定位当前位置"
              title="获取当前定位位置"
              className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-white/30 bg-white/15 px-3 text-xs font-medium text-white transition hover:bg-white/25 disabled:cursor-wait disabled:opacity-70"
            >
              <LocateFixed size={14} className={locating ? 'animate-pulse' : ''} />
              {locating ? '定位中…' : '定位'}
            </button>
          </div>
          {locateMsg && (
            <p
              role={locateMsg.kind === 'error' ? 'alert' : 'status'}
              data-locate-message
              className={`mt-2 text-[11px] ${locateMsg.kind === 'error' ? 'text-amber-200' : 'text-white/75'}`}
            >
              {locateMsg.text}
            </p>
          )}
          {searching && <p className="mt-2 text-[11px] text-white/70">搜索中…</p>}
          {cities.length > 0 && (
            <div className="mt-2 grid max-h-40 grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2">
              {cities.map((c) => (
                <button
                  key={`${c.name}-${c.latitude}-${c.longitude}`}
                  type="button"
                  onClick={() => {
                    onUpdateConfig({ ...node.widgetConfig, city: c.name, latitude: c.latitude, longitude: c.longitude });
                    setCityOpen(false);
                    setQuery('');
                  }}
                  className="truncate rounded-lg px-2.5 py-1.5 text-left text-xs text-white transition hover:bg-white/20"
                >
                  {c.name}
                  {c.admin1 ? ` · ${c.admin1}` : ''}
                  {c.country ? ` · ${c.country}` : ''}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {error && !weather ? (
        <div className="py-16 text-center text-sm text-white/85">{error}</div>
      ) : !cur ? (
        <div className="py-16 text-center text-sm text-white/85">天气加载中…</div>
      ) : (
        <>
          {/* 当前天气概览 */}
          <div className="mt-4 flex flex-wrap items-start gap-5">
            <div className="text-[68px] font-extralight leading-none tracking-tighter sm:text-[82px]">
              {Math.round(cur.temperature)}°
            </div>
            <div className="space-y-1.5 pt-2 text-xs text-white/90">
              <div className="flex items-center gap-2">
                <WeatherIcon kind={info.kind} size={20} />
                <span>{info.label}</span>
                <span>AQI {aqiLevel(cur.aqi)}{cur.aqi !== null ? ` / ${Math.round(cur.aqi)}` : ''}</span>
              </div>
              <div className="flex items-center gap-2">
                <WeatherIcon kind={info.kind} size={16} />
                <span>
                  {windDirectionLabel(cur.windDirection)}风 {windLevel(cur.windSpeed)}
                </span>
              </div>
            </div>
          </div>
          <p className="mt-3 text-[11px] text-white/80">敏感人群请减少长时间或高强度户外活动。</p>
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-white/90">
            <span>湿度 {Math.round(cur.humidity)}%</span>
            <span>气压 {Math.round(cur.pressure)}hPa</span>
            <span>降水 {cur.precipitation}mm</span>
            <span>日出 {timeOf(today?.sunrise ?? '')}</span>
            <span>日落 {timeOf(today?.sunset ?? '')}</span>
            <span>体感 {Math.round(cur.apparentTemperature)}°</span>
          </div>

          {/* 逐小时天气状况 */}
          <section className="mt-5 rounded-2xl border border-white/15 bg-white/[0.07] p-3 sm:p-4">
            <div className="mb-2 flex items-center justify-between text-xs font-medium text-white/90">
              <span>天气状况</span>
              <span className="rounded-full bg-white/15 px-2 py-0.5 text-[10px]">逐小时</span>
            </div>
            <div className="grid grid-cols-12 gap-0.5 text-center text-[10px] text-white/85">
              {weather.hourly.slice(0, 12).map((h) => (
                <div key={h.time} className="flex flex-col items-center gap-1">
                  <span>{timeOf(h.time)}</span>
                  <WeatherIcon kind={weatherInfo(h.weatherCode).kind} size={16} />
                </div>
              ))}
            </div>
            <div className="mt-2">
              <TempLine values={weather.hourly.slice(0, 12).map((h) => h.temperature)} />
            </div>
            <div className="grid grid-cols-12 gap-0.5 text-center text-[10px] text-white/90">
              {weather.hourly.slice(0, 12).map((h) => (
                <span key={h.time}>{Math.round(h.temperature)}°</span>
              ))}
            </div>
          </section>

          {/* 7 日天气预报 */}
          <section className="mt-4 rounded-2xl border border-white/15 bg-white/[0.07] p-3 sm:p-4">
            <div className="mb-3 text-xs font-medium text-white/90">7日天气预报</div>
            <div className="grid grid-cols-7 gap-1 text-center text-[11px]">
              {weather.daily.map((d, i) => (
                <div
                  key={d.date}
                  className={`rounded-xl px-1 py-2 ${i === 0 ? 'bg-white/10' : ''}`}
                >
                  <div className="font-medium">{i === 0 ? '今天' : i === 1 ? '明天' : weekdayOf(d.date)}</div>
                  <div className="text-[10px] text-white/75">{monthDayOf(d.date)}</div>
                  <div className="my-1 flex justify-center">
                    <WeatherIcon kind={weatherInfo(d.weatherCode).kind} size={20} />
                  </div>
                  <div className="text-[10px] text-white/85">{weatherInfo(d.weatherCode).label}</div>
                </div>
              ))}
            </div>
            <div className="mt-3 grid grid-cols-7 gap-1 text-center text-xs font-medium">
              {weather.daily.map((d) => <span key={d.date}>{Math.round(d.max)}°</span>)}
            </div>
            <div className="mt-1">
              <TempLine values={weather.daily.map((d) => d.max)} height={44} />
            </div>
            <div className="grid grid-cols-7 gap-1 text-center text-xs font-medium">
              {weather.daily.map((d) => <span key={d.date}>{Math.round(d.min)}°</span>)}
            </div>
            <div className="mt-1">
              <TempLine values={weather.daily.map((d) => d.min)} height={44} />
            </div>
            <div className="mt-2 grid grid-cols-7 gap-1 text-center text-[10px] text-white/75">
              {weather.daily.map((d) => (
                <span key={d.date}>{windLevel(d.windSpeedMax)}</span>
              ))}
            </div>
          </section>
        </>
      )}
    </Modal>
  );
}
