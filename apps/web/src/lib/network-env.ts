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
const PROBE_CONCURRENCY = 6;
/** 自动分析结果的有效期，过期后定时重新探测 */
const REFRESH_MS = 60_000;

interface NetworkEnvState {
  /** 最近一次自动分析得到的网络环境（null 表示尚未完成首次分析） */
  detected: NetworkEnv | null;
  /** 用户手动指定的网络环境（null 表示自动识别） */
  override: NetworkScope | null;
  probing: boolean;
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
  setOverride: (scope) => {
    writeOverride(scope);
    set({ override: scope });
  },
}));

/** 当前生效的网络环境（手动指定优先于自动识别） */
export function useNetworkEnv(): NetworkEnv {
  return useNetworkEnvStore((s) => s.override ?? s.detected ?? 'public4');
}

/** 收集节点里某个网络范围的所有可探测源（去重） */
function scopeOrigins(nodes: Node[], scope: NetworkScope): string[] {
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
      if (origins.size >= MAX_PROBES) return [...origins];
    }
  }
  return [...origins];
}

/**
 * 探测某个源是否可达：
 * 使用 no-cors 模式发一个 GET 请求，只要拿到响应（哪怕 404/500、不透明响应）就视为该网络可达；
 * 连接被拒绝、DNS 失败或超时则视为不可达。
 */
async function probeOrigin(origin: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), PROBE_TIMEOUT);
  try {
    await fetch(`${origin}/`, {
      mode: 'no-cors',
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'follow',
      signal: controller.signal,
    });
    return true;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

async function probeAny(origins: string[]): Promise<boolean> {
  if (origins.length === 0) return false;
  let index = 0;
  let reachable = false;
  const worker = async () => {
    while (!reachable && index < origins.length) {
      const origin = origins[index++];
      if (await probeOrigin(origin)) {
        reachable = true;
        return;
      }
    }
  };
  const workers = Array.from({ length: Math.min(PROBE_CONCURRENCY, origins.length) }, () => worker());
  await Promise.all(workers);
  return reachable;
}

let lastKey = '';
let lastAt = 0;
let runSeq = 0;

/**
 * 分析当前网络环境：并发探测图标配置的局域网 / 组网 / 外网V6 地址，单个地址超时 1.5s。
 * 判定顺序：离线 → 任一局域网地址可达（局域网）→ 任一组网地址可达（组网）
 * → 任一外网V6地址可达（外网V6）→ 外网V4。
 */
export async function analyzeNetworkEnv(nodes: Node[], opts: { force?: boolean } = {}): Promise<void> {
  const online = typeof navigator === 'undefined' ? true : navigator.onLine;
  const lanOrigins = scopeOrigins(nodes, 'lan');
  const meshOrigins = scopeOrigins(nodes, 'mesh');
  const public6Origins = scopeOrigins(nodes, 'public6');
  const key = `${online ? 1 : 0}|${[...lanOrigins].sort().join(',')}|${[...meshOrigins].sort().join(',')}|${[...public6Origins].sort().join(',')}`;
  const now = Date.now();
  const state = useNetworkEnvStore.getState();

  if (!opts.force && key === lastKey && now - lastAt < REFRESH_MS && state.detected) return;

  const seq = ++runSeq;
  lastKey = key;
  lastAt = now;
  if (!state.detected) useNetworkEnvStore.setState({ probing: true });

  let detected: NetworkEnv;
  if (!online) {
    detected = 'offline';
  } else {
    const [lanOk, meshOk, public6Ok] = await Promise.all([
      probeAny(lanOrigins),
      probeAny(meshOrigins),
      probeAny(public6Origins),
    ]);
    detected = lanOk ? 'lan' : meshOk ? 'mesh' : public6Ok ? 'public6' : 'public4';
  }

  // 只接受最新一次分析结果，避免旧的探测覆盖新结果
  if (seq !== runSeq) return;
  useNetworkEnvStore.setState({ detected, probing: false });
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
