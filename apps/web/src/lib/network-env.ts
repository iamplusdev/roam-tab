import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import {
  ADDRESS_PRIORITY, classifyClientIp, configuredNetworkBase, detectNetworkEnv, normalizeNetworkScope,
  resolveNodeAddresses,
  type NetworkAddresses, type NetworkReachability, type NetworkScope, type Node,
} from '@roamtab/shared';
import { networkApi } from './api';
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
/** 每个范围先探测的代表源数量，命中后再按需补充，避免每次刷新打满所有地址 */
const PRIMARY_FANOUT = 2;
/** 自动分析结果的有效期；失败时指数退避到 5 分钟 */
const REFRESH_MS = 60_000;
const MAX_REFRESH_MS = 5 * 60_000;

interface NetworkEnvState {
  /** 最近一次自动分析得到的网络环境（null 表示尚未完成首次分析） */
  detected: NetworkEnv | null;
  /** 由服务端观测到的客户端 IP 推断出的网络范围（无法判断时为 null） */
  inferred: NetworkScope | null;
  /** 用户手动指定的网络环境（null 表示自动识别） */
  override: NetworkScope | null;
  probing: boolean;
  /** 各网络范围最近一次探测得到的最快往返延迟（ms）；没有可达地址时缺省 */
  latencies: NetworkReachability;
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
  inferred: null,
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

/**
 * 各范围可达性（供地址选择使用）：
 * 若已通过客户端 IP 推断出当前所处的网络范围，则只把该范围视为可达，
 * 避免 HTTPS 页面探测不到 http 局域网 / 组网地址时仍按外网优先级选地址。
 */
export function useNetworkReachability(): NetworkReachability {
  const latencies = useNetworkEnvStore((s) => s.latencies);
  const inferred = useNetworkEnvStore((s) => s.inferred);
  return useMemo(
    () => (inferred ? { [inferred]: latencies[inferred] ?? 1 } : latencies),
    [inferred, latencies],
  );
}

/** 用户手动指定的范围（自动识别时返回 null，不会让"当前环境"越过统一优先级） */
export function useNetworkOverride(): NetworkScope | null {
  return useNetworkEnvStore((s) => s.override);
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

/** 收集设置中网络配置提供的探测源（每个范围最多一个，优先探测） */
function configuredOrigins(network: Partial<NetworkAddresses> | undefined, scope: NetworkScope): string[] {
  const base = configuredNetworkBase(network, scope);
  if (!base) return [];
  try {
    return [new URL(base).origin];
  } catch {
    return [];
  }
}

/** 合并网络配置与图标地址里的探测源（去重，配置地址优先，总数不超过 limit） */
function probeOrigins(
  nodes: Node[],
  scope: NetworkScope,
  network: Partial<NetworkAddresses> | undefined,
  limit = MAX_PROBES,
): string[] {
  const out = new Set<string>();
  for (const origin of configuredOrigins(network, scope)) {
    if (out.size >= limit) break;
    out.add(origin);
  }
  for (const origin of scopeOrigins(nodes, scope, limit)) {
    if (out.size >= limit) break;
    out.add(origin);
  }
  return [...out];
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

interface ClientScopeHint {
  scope: NetworkScope;
  /** 本次请求服务端的往返耗时（作为该范围探测被拦截时的延迟兜底） */
  ms: number;
}

/**
 * 通过服务端观测到的客户端 IP 推断当前网络范围：
 * HTTPS 页面无法探测 http:// 的局域网 / 组网地址（混合内容限制），或局域网地址漏写端口时，
 * 仍能按「客户端与服务端处于同一网段 / 走组网 / 走公网」识别当前网络。
 * 未配置对应网络地址、接口不可用或无法判断时返回 null，回退到地址探测。
 */
async function probeClientScope(network: Partial<NetworkAddresses> | undefined): Promise<ClientScopeHint | null> {
  if (!network || !Object.values(network).some((v) => typeof v === 'string' && v.trim())) return null;
  const start = performance.now();
  try {
    const info = await networkApi.client();
    const ms = Math.max(1, Math.round(performance.now() - start));
    for (const ip of info.ips ?? []) {
      const scope = classifyClientIp(ip, network);
      if (scope && configuredNetworkBase(network, scope)) return { scope, ms };
    }
  } catch {
    // 旧版服务端 / 未登录 / 请求失败时忽略，继续使用地址探测
  }
  return null;
}

let lastKey = '';
let lastAt = 0;
let runSeq = 0;
/** 当前刷新间隔：连续探测不到任何可达范围时指数退避 */
let refreshMs = REFRESH_MS;

/**
 * 分级探测各范围延迟：先并发测每个范围的代表源（最多 2 个），
 * 再只对可能改变环境判定的范围补测其余源，避免每轮打满全部地址。
 */
async function probeScopes(originSets: Record<NetworkScope, string[]>, online: boolean): Promise<Array<number | null>> {
  if (!online) return ADDRESS_PRIORITY.map(() => null);
  const primary = await Promise.all(
    ADDRESS_PRIORITY.map((s) => probeFastest(originSets[s].slice(0, PRIMARY_FANOUT))),
  );
  const firstHit = primary.findIndex((r) => r !== null);
  return Promise.all(ADDRESS_PRIORITY.map(async (scope, i) => {
    if (primary[i] !== null) return primary[i];
    // 已找到更高优先级的可达范围时，低优先级范围无需补测（不影响环境判定）
    if (firstHit !== -1 && i > firstHit) return null;
    return probeFastest(originSets[scope].slice(PRIMARY_FANOUT));
  }));
}

/**
 * 分析当前网络环境并测量各网络范围的往返延迟：
 * 顺序与判定统一由 shared 的 ADDRESS_PRIORITY / detectNetworkEnv 提供（局域网 → 外网V4 → 外网V6 → 组网）。
 * 自动刷新遵循有效期与退避；仅用户手动「重测」、联网状态变化、地址配置变化可强制刷新。
 */
export async function analyzeNetworkEnv(
  nodes: Node[],
  opts: { force?: boolean; network?: Partial<NetworkAddresses> } = {},
): Promise<void> {
  const online = typeof navigator === 'undefined' ? true : navigator.onLine;
  const network = opts.network;
  const originSets: Record<NetworkScope, string[]> = {
    lan: probeOrigins(nodes, 'lan', network),
    public4: probeOrigins(nodes, 'public4', network, MAX_PUBLIC4_PROBES),
    public6: probeOrigins(nodes, 'public6', network),
    mesh: probeOrigins(nodes, 'mesh', network),
  };
  const key = `${online ? 1 : 0}|${ADDRESS_PRIORITY.map((s) => [...originSets[s]].sort().join(',')).join('|')}`;
  const now = Date.now();
  const state = useNetworkEnvStore.getState();

  if (!opts.force && key === lastKey && now - lastAt < refreshMs && state.detected) return;

  const seq = ++runSeq;
  lastKey = key;
  lastAt = now;
  useNetworkEnvStore.setState({ probing: true });

  const [results, hint] = await Promise.all([
    probeScopes(originSets, online),
    online ? probeClientScope(network) : Promise.resolve(null),
  ]);
  const latencies: NetworkReachability = {};
  ADDRESS_PRIORITY.forEach((s, i) => {
    if (results[i] !== null) latencies[s] = results[i]!;
  });
  const inferred = hint?.scope ?? null;
  // 推断出当前网络范围但对应地址探测被浏览器拦截时，用本次请求的耗时兜底，保证图标地址选择与延迟展示一致
  if (inferred && latencies[inferred] === undefined && hint) latencies[inferred] = hint.ms;
  const detected: NetworkEnv = inferred ?? detectNetworkEnv(latencies, online);
  // 有任一可达范围就恢复常规刷新；全不可达（含离线）则退避，避免每 60s 强制发起几十个 no-cors 请求
  refreshMs = Object.keys(latencies).length > 0 ? REFRESH_MS : Math.min(refreshMs * 2, MAX_REFRESH_MS);

  // 只接受最新一次分析结果，避免旧的探测覆盖新结果
  if (seq !== runSeq) return;
  useNetworkEnvStore.setState({ detected, inferred, probing: false, latencies, checkedAt: Date.now() });
  lastAt = Date.now();
}

/** 在应用根部调用：首屏分析 + 节点地址变化时重算 + 联网状态/可见性变化/按需定时刷新 */
export function useNetworkMonitor(): void {
  const nodes = useAppStore((s) => s.nodes);
  const network = useAppStore((s) => s.settings.network);

  useEffect(() => {
    void analyzeNetworkEnv(nodes, { network });
  }, [nodes, network]);

  useEffect(() => {
    const recheck = (force = false) => {
      const latest = useAppStore.getState();
      void analyzeNetworkEnv(latest.nodes, { force, network: latest.settings.network });
    };
    // 联网状态切换属于明确的环境变化，允许立即重测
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
    // 定时器只负责"尝试"刷新，是否真正探测由有效期与失败退避决定
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') recheck(false);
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
