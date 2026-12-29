import { useEffect, useRef, useState } from 'react';
import { Check, Globe, Globe2, Wifi, WifiOff, Network, RotateCw, Activity } from 'lucide-react';
import type { NetworkScope } from '@roamtab/shared';
import {
  formatLatency,
  latencyTone,
  useNetworkEnvStore,
  type NetworkEnv,
} from '../lib/network-env';
import { useAppStore } from '../store/useAppStore';

const ENV_META: Record<
  NetworkEnv,
  { label: string; hint: string; Icon: typeof Globe; dot: string }
> = {
  lan: { label: '局域网', hint: '已连上内网，点击图标时优先使用局域网地址', Icon: Wifi, dot: 'bg-emerald-400' },
  public4: { label: '外网V4', hint: '当前通过 IPv4 公网访问，点击图标时优先使用外网V4地址', Icon: Globe, dot: 'bg-sky-400' },
  public6: { label: '外网V6', hint: '已探测到 IPv6 外网，点击图标时优先使用外网V6地址', Icon: Globe2, dot: 'bg-cyan-400' },
  mesh: { label: '组网', hint: '已探测到组网，点击图标时优先使用组网地址', Icon: Network, dot: 'bg-violet-400' },
  offline: { label: '离线', hint: '当前设备未联网', Icon: WifiOff, dot: 'bg-red-400' },
};

const OPTIONS: Array<{ value: NetworkScope | null; label: string }> = [
  { value: null, label: '自动识别' },
  { value: 'lan', label: '局域网' },
  { value: 'public4', label: '外网V4' },
  { value: 'public6', label: '外网V6' },
  { value: 'mesh', label: '组网' },
];

/** 当前网络标识：左上角玻璃胶囊，展示自动分析/手动指定的当前网络，并可点击切换 */
export function NetworkBadge() {
  const detected = useNetworkEnvStore((s) => s.detected);
  const inferred = useNetworkEnvStore((s) => s.inferred);
  const override = useNetworkEnvStore((s) => s.override);
  const probing = useNetworkEnvStore((s) => s.probing);
  const latencies = useNetworkEnvStore((s) => s.latencies);
  const checkedAt = useNetworkEnvStore((s) => s.checkedAt);
  const setOverride = useNetworkEnvStore((s) => s.setOverride);
  const sidebar = useAppStore((s) => s.settings.sidebar);
  // 侧边栏在左侧且可见时，左上角网络标识向右让出侧栏宽度，避免重叠
  const railShift = sidebar.show && sidebar.position === 'left';
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const env = override ?? detected;
  const meta = env ? ENV_META[env] : null;
  const Icon = meta?.Icon ?? RotateCw;
  const label = meta?.label ?? '检测中';
  const latency = env && env !== 'offline' ? latencies[env] ?? null : null;
  const checkedText = checkedAt
    ? new Date(checkedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
    : '';

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as globalThis.Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const title = meta
    ? `当前网络：${meta.label}${override ? '（手动指定）' : '（自动识别）'} · ${meta.hint}`
    : '正在分析当前网络…';

  return (
    <div
      ref={wrapRef}
      style={{ ['--rail-w' as string]: `${sidebar.width}px` }}
      className={`fixed left-3 top-[max(0.75rem,env(safe-area-inset-top))] z-30 ${
        railShift ? 'md:left-[calc(var(--rail-w)+0.75rem)]' : ''
      }`}
    >
      <button
        type="button"
        data-network-env={env ?? 'detecting'}
        data-network-override={override ?? 'auto'}
        data-network-latency={latency ?? ''}
        aria-label={`当前网络：${label}${latency !== null ? `，延迟 ${formatLatency(latency)}` : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={`${title}\n点击可切换或重新分析`}
        onClick={() => setOpen((v) => !v)}
        className="flex h-9 items-center gap-1.5 rounded-full border border-white/45 bg-slate-900/30 px-2.5 text-xs font-medium text-white shadow-[0_10px_28px_-12px_rgba(6,24,48,0.65),inset_0_1px_0_rgba(255,255,255,0.18)] backdrop-blur-xl transition hover:bg-slate-900/40 active:scale-95 sm:h-10 sm:px-3.5 sm:text-[13px]"
      >
        <Icon
          size={15}
          strokeWidth={2}
          className={`shrink-0 drop-shadow-[0_1px_3px_rgba(8,30,55,0.45)] ${!meta ? 'animate-spin' : ''}`}
        />
        <span className="drop-shadow-[0_1px_3px_rgba(8,30,55,0.55)]">{label}</span>
        {latency !== null && (
          <span className="hidden text-[11px] font-normal tabular-nums text-white/85 sm:inline">
            {formatLatency(latency)}
          </span>
        )}
        {meta && (
          <span
            aria-hidden
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${latency !== null ? latencyTone(latency) : meta.dot} ${
              probing ? 'animate-pulse' : ''
            }`}
          />
        )}
        {override && (
          // 手机窄屏上省略“手动”徽标，避免胶囊过长挤到居中的时钟
          <span className="hidden rounded-full bg-white/20 px-1.5 py-px text-[10px] font-normal leading-tight text-white/90 sm:inline">
            手动
          </span>
        )}
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="当前网络"
          className="absolute left-0 top-[calc(100%+6px)] w-56 overflow-hidden rounded-2xl border border-white/60 bg-white/95 p-1.5 text-slate-700 shadow-[0_18px_50px_-16px_rgba(15,23,42,0.4)] backdrop-blur-xl"
        >
          <div className="flex items-center justify-between gap-2 px-2.5 py-1 text-[11px] text-slate-400">
            <span>当前网络</span>
            <span>
              {detected
                ? `自动识别：${ENV_META[detected].label}${inferred && detected === inferred ? ' · 按客户端地址' : ''}`
                : '分析中…'}
            </span>
          </div>
          <div className="mb-1 flex items-center justify-between gap-2 rounded-xl bg-slate-100/80 px-2.5 py-1.5 text-[11px] text-slate-500">
            <span className="flex items-center gap-1.5">
              <Activity size={12} className="text-slate-400" />
              {probing ? '正在检测延迟…' : checkedText ? `${checkedText} 完成检测` : '尚未完成检测'}
            </span>
            <button
              type="button"
              aria-label="重新检测网络延迟"
              onClick={() => window.dispatchEvent(new CustomEvent('roamtab:network-recheck'))}
              className="flex shrink-0 items-center gap-1 rounded-lg px-1.5 py-1 font-medium text-accent transition hover:bg-white active:scale-95"
            >
              <RotateCw size={11} className={probing ? 'animate-spin' : ''} />
              重测
            </button>
          </div>
          {OPTIONS.map((opt) => {
            const active = override === opt.value;
            const ms = opt.value ? latencies[opt.value] ?? null : null;
            return (
              <button
                key={opt.label}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => {
                  setOverride(opt.value);
                  // 切回自动识别时立即重新分析一次
                  if (opt.value === null) {
                    window.dispatchEvent(new CustomEvent('roamtab:network-recheck'));
                  }
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-sm transition hover:bg-slate-100 focus:bg-slate-100 focus:outline-none ${
                  active ? 'font-medium text-accent' : ''
                }`}
              >
                <span className="flex items-center gap-2">
                  {opt.value === null ? (
                    <RotateCw size={14} className="text-slate-400" />
                  ) : (
                    (() => {
                      const ItemIcon = ENV_META[opt.value].Icon;
                      return <ItemIcon size={14} className="text-slate-400" />;
                    })()
                  )}
                  {opt.label}
                </span>
                {opt.value && (
                  <span className="shrink-0 text-[11px] tabular-nums text-slate-400">
                    {formatLatency(ms)}
                  </span>
                )}
                {active && <Check size={14} className="shrink-0" />}
              </button>
            );
          })}
          <div className="mt-1 border-t border-slate-100 px-2.5 pb-1.5 pt-1.5 text-[11px] leading-relaxed text-slate-400">
            打开图标时优先使用当前检测到的网络环境（或手动指定范围）对应地址；该图标未配置该环境地址时，在可达范围中选择延迟最低的地址（相同时按 局域网 → 外网V4 → 外网V6 → 组网）。延迟为各范围最快可达地址的往返时间。
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                window.dispatchEvent(new CustomEvent('roamtab:open-settings', { detail: { section: 'network' } }));
              }}
              className="mt-1 font-medium text-accent transition hover:underline active:opacity-70"
            >
              填写网络地址（IPv4 / IPv6 / 局域网 / 组网）
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
