import { useEffect } from 'react';
import { create } from 'zustand';
import { normalizeNetworkScope, resolveNodeAddresses, type NetworkScope, type Node } from '@roamtab/shared';
import { useAppStore } from '../store/useAppStore';

/** 当前网络环境：局域网 / 外网V4 / 外网V6 / 组网 / 离线 */
export type NetworkEnv = NetworkScope | 'offline';

const OVERRIDE_KEY = 'roamtab:network-env';
/** 单个地址探测超时（毫秒） */
const PROBE_TIMEOUT = 1500;
/** 每个范围最多探测的不同源数量，避免图标很多时探测过久 */
const MAX_PROBES = 8;
/** 外网V4 通常是最多的地址，只取少量源用于测延迟 */
const MAX_PUBLIC4_PROBES = 3;
const PROBE_CONCURRENCY = 6;
/** 自动分析结果的有效期，过期后定时重新探测 */
const REFRESH_MS = 60_000;

interface NetworkEnvState {
  /** 最近一次自动分析得到的网络环境（null 表示尚未完成首次分析） */
  detected: NetworkEnv | null;
  /** 用户手动指定的网络环境（null 表示自动识别） */
  override: NetworkScope | null;
  probing: boolean;
  /** 各网络范围最近一次探测得到的最快往返延迟（ms）；没有可达地址时缺省 */
  latencies: Partial<Record<NetworkScope, number>>;
  /** 最近一次检测完成时间（毫秒时间戳） */
  checkedAt: number;
  setOverride: (scope: NetworkScope | null) => void;
}

function readOverride(): NetworkScope | null {
  try {
    const raw = window.localStorage.getItem(OVERRIDE_KEY);
    // 兼容旧版存下的 'public'：归为外网V4
    return normalizeNetworkScope(raw) ?? null;
  } catch {
    return null;
  }
}

function writeOverride(scope: NetworkScope | null): void {
  try {
    if (scope) window.localStorage.setItem(OVERRIDE_KEY, scope);
    else window.localStorage.removeItem(OVERRIDE_KEY);
  } catch {
    // 隐私模式等场景忽略写入失败
  }
}

export const useNetworkEnvStore = create<NetworkEnvState>((set) => ({
  detected: null,
  override: readOverride(),
  probing: false,
  latencies: {},
  checkedAt: 0,
  setOverride: (scope) => {
    writeOverride(scope);
    set({ override: scope });
  },
}));

/** 当前生效的网络环境（手动指定优先于自动识别） */
export function useNetworkEnv(): NetworkEnv {
  return useNetworkEnvStore((s) => s.override ?? s.detected ?? 'public4');
}

/** 某个网络范围最近一次测得的最快往返延迟 */
export function useNetworkLatency(scope: NetworkScope): number | null {
  return useNetworkEnvStore((s) => s.latencies[scope] ?? null);
}

/** 延迟展示文案：未配置或不可达显示 — */
export function formatLatency(ms: number | null | undefined): string {
  return ms === null || ms === undefined ? '—' : ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

/** 延迟质量等级（用于信号点颜色提示） */
export function latencyTone(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return 'bg-slate-300';
  if (ms < 80) return 'bg-emerald-400';
  if (ms < 300) return 'bg-amber-400';
  return 'bg-red-400';
}

/** 收集节点里某个网络范围的所有可探测源（去重） */
function scopeOrigins(nodes: Node[], scope: NetworkScope, limit = MAX_PROBES): string[] {
  const origins = new Set<string>();
  for (const node of nodes) {
    if (node.type !== 'link') continue;
    for (const addr of resolveNodeAddresses(node)) {
      if (addr.scope !== scope) continue;
      try {
        origins.add(new URL(addr.url).origin);
      } catch {
        // 非法地址忽略
      }
      if (origins.size >= limit) return [...origins];
    }
  }
  return [...origins];
}

/**
 * 探测某个源是否可达并测量往返延迟：
 * 使用 no-cors 模式发一个 GET 请求，只要拿到响应（哪怕 404/500、不透明响应）就视为该网络可达；
 * 连接被拒绝、DNS 失败或超时则视为不可达（返回 null）。
 */
async function probeOrigin(origin: string): Promise<number | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), PROBE_TIMEOUT);
  const start = performance.now();
  try {
    await fetch(`${origin}/`, {
      mode: 'no-cors',
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'follow',
      signal: controller.signal,
    });
    return Math.max(1, Math.round(performance.now() - start));
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

/** 返回该范围内最快可达源的往返延迟（没有任何源可达时返回 null） */
async function probeFastest(origins: string[]): Promise<number | null> {
  if (origins.length === 0) return null;
  let index = 0;
  let best: number | null = null;
  const worker = async () => {
    while (index < origins.length) {
      const origin = origins[index++];
      const ms = await probeOrigin(origin);
      if (ms !== null && (best === null || ms < best)) best = ms;
    }
  };
  const workers = Array.from({ length: Math.min(PROBE_CONCURRENCY, origins.length) }, () => worker());
  await Promise.all(workers);
  return best;
}

let lastKey = '';
let lastAt = 0;
let runSeq = 0;

/**
 * 分析当前网络环境并测量各网络范围的往返延迟：
 * 并发探测图标配置的局域网 / 组网 / 外网V6 / 外网V4 地址，单个地址超时 1.5s。
 * 判定顺序：离线 → 任一局域网地址可达（局域网）→ 任一组网地址可达（组网）
 * → 任一外网V6地址可达（外网V6）→ 外网V4。
 */
export async function analyzeNetworkEnv(nodes: Node[], opts: { force?: boolean } = {}): Promise<void> {
  const online = typeof navigator === 'undefined' ? true : navigator.onLine;
  const scopes: NetworkScope[] = ['lan', 'mesh', 'public6', 'public4'];
  const originSets: Record<NetworkScope, string[]> = {
    lan: scopeOrigins(nodes, 'lan'),
    mesh: scopeOrigins(nodes, 'mesh'),
    public6: scopeOrigins(nodes, 'public6'),
    public4: scopeOrigins(nodes, 'public4', MAX_PUBLIC4_PROBES),
  };
  const key = `${online ? 1 : 0}|${scopes.map((s) => [...originSets[s]].sort().join(',')).join('|')}`;
  const now = Date.now();
  const state = useNetworkEnvStore.getState();

  if (!opts.force && key === lastKey && now - lastAt < REFRESH_MS && state.detected) return;

  const seq = ++runSeq;
  lastKey = key;
  lastAt = now;
  useNetworkEnvStore.setState({ probing: true });

  const results = await Promise.all(scopes.map((s) => (online ? probeFastest(originSets[s]) : Promise.resolve(null))));
  const latencies: Partial<Record<NetworkScope, number>> = {};
  scopes.forEach((s, i) => {
    if (results[i] !== null) latencies[s] = results[i]!;
  });
  const [lanOk, meshOk, public6Ok] = results;
  const detected: NetworkEnv = !online
    ? 'offline'
    : lanOk !== null
      ? 'lan'
      : meshOk !== null
        ? 'mesh'
        : public6Ok !== null
          ? 'public6'
          : 'public4';

  // 只接受最新一次分析结果，避免旧的探测覆盖新结果
  if (seq !== runSeq) return;
  useNetworkEnvStore.setState({ detected, probing: false, latencies, checkedAt: Date.now() });
  lastAt = Date.now();
}

/** 在应用根部调用：首屏分析 + 节点地址变化时重算 + 联网状态/可见性变化/定时刷新 */
export function useNetworkMonitor(): void {
  const nodes = useAppStore((s) => s.nodes);

  useEffect(() => {
    void analyzeNetworkEnv(nodes);
  }, [nodes]);

  useEffect(() => {
    const recheck = (force = true) => {
      const latest = useAppStore.getState().nodes;
      void analyzeNetworkEnv(latest, { force });
    };
    const onOnline = () => recheck(true);
    const onOffline = () => recheck(true);
    const onVisible = () => {
      if (document.visibilityState === 'visible') recheck(false);
    };
    const onRecheck = () => recheck(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('roamtab:network-recheck', onRecheck);
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') recheck(true);
    }, REFRESH_MS);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('roamtab:network-recheck', onRecheck);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, []);
}
