import { getApiToken } from './api';

const configured = import.meta.env.VITE_API_BASE as string | undefined;
const API_BASE = configured
  ? configured.replace(/\/$/, '')
  : `${(import.meta.env.BASE_URL || '/').replace(/\/?$/, '/')}api`.replace(/\/$/, '');

/**
 * SSE 变更订阅：用 fetch 流读取（可带 Authorization，避免令牌出现在 URL），
 * 断线后指数退避重连；前端收到事件才刷新数据，不再依赖定时全量轮询。
 */
export function subscribeRealtime(onChange: (kind: string, clientId?: string) => void): () => void {
  let stopped = false;
  let controller: AbortController | null = null;
  let timer: number | null = null;
  let retry = 1000;

  const connect = async () => {
    if (stopped) return;
    controller = new AbortController();
    try {
      const token = getApiToken();
      const res = await fetch(`${API_BASE}/events`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        signal: controller.signal,
      });
      if (!res.ok || !res.body) throw new Error('SSE unavailable');
      retry = 1000;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (!stopped) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx = buffer.indexOf('\n\n');
        while (idx >= 0) {
          const chunk = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          const line = chunk.split('\n').find((l) => l.startsWith('data:'));
          if (line) {
            try {
              const payload = JSON.parse(line.slice(5).trim()) as { kind?: string; clientId?: string };
              if (payload.kind && payload.kind !== 'connected') onChange(payload.kind, payload.clientId);
            } catch { /* 忽略格式异常的事件 */ }
          }
          idx = buffer.indexOf('\n\n');
        }
      }
    } catch {
      // 服务停机 / 网络中断：交给退避重连，页面仍可用本地快照
    }
    if (!stopped) {
      timer = window.setTimeout(() => { void connect(); }, retry);
      retry = Math.min(retry * 2, 30_000);
    }
  };

  void connect();
  return () => {
    stopped = true;
    controller?.abort();
    if (timer !== null) window.clearTimeout(timer);
  };
}
