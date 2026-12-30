import type { FastifyReply, FastifyRequest } from 'fastify';
import { safeEqual } from './services/secret-store.js';
import type { AccountService } from './services/account-service.js';
import { authenticateRequest } from './routes/auth.js';

export interface AccessGuardOptions {
  basePath: string;
  /** 可选访问令牌；未配置时不做鉴权（保持自托管默认开箱即用） */
  token: string | null;
  /** 允许跨域写操作的来源白名单；'*' 表示完全放行（回到旧行为） */
  allowedOrigins: string[];
  /** 是否对写操作校验 Origin（防第三方页面 CSRF） */
  strictOrigin: boolean;
  /** 本地账号服务：启用后非 /api/auth/* 的 API 请求需携带有效会话 */
  accounts: AccountService;
}

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * API 访问边界：
 * 1. 配置 ROAMTAB_API_TOKEN 后，所有 /api/* 请求须带 Bearer token 或 X-RoamTab-Token；
 * 2. 默认对写操作做同源 Origin 校验，允许无 Origin（curl / 服务端调用）与白名单来源。
 * 静态资源与同一部署的页面读请求不受影响，外部设备直接访问页面仍正常工作。
 */
export function createAccessGuard(opts: AccessGuardOptions) {
  const apiPrefix = `${opts.basePath}/api/`;
  const iconsPrefix = `${opts.basePath}/api-icons/`;
  const wallpapersPrefix = `${opts.basePath}/api-wallpapers/`;
  const allowAnyOrigin = opts.allowedOrigins.includes('*');

  return async function accessGuard(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const url = request.url.split('?')[0];
    const isApi = url.startsWith(apiPrefix) || url.startsWith('/api/');
    const isAssets = url.startsWith(iconsPrefix) || url.startsWith('/api-icons/')
      || url.startsWith(wallpapersPrefix) || url.startsWith('/api-wallpapers/');
    if ((!isApi && !isAssets) || url.endsWith('/api/health')) return;

    // 设备令牌（<img> 请求无法带自定义头，因此只约束 /api/* 调用）
    if (isApi && opts.token) {
      const supplied = readToken(request);
      if (!supplied || !safeEqual(supplied, opts.token)) {
        reply.header('WWW-Authenticate', 'Bearer realm="RoamTab"');
        void reply.code(401).send({ error: '需要访问令牌', code: 'TOKEN_REQUIRED' });
        return;
      }
    }

    // 账号会话校验：/api/auth/* 自身放行（登录/注册/重置入口），其余 API 与本地图片资产需登录
    const isAuthRoute = url.startsWith(`${apiPrefix}auth/`) || url.startsWith('/api/auth/');
    if ((isAssets || !isAuthRoute) && opts.accounts.authRequired() && !authenticateRequest(opts.accounts, request)) {
      void reply.code(401).send({ error: '请先登录', code: 'SESSION_REQUIRED' });
      return;
    }

    if (!isApi || !opts.strictOrigin || !WRITE_METHODS.has(request.method) || allowAnyOrigin) return;
    const origin = header(request, 'origin');
    if (!origin) return; // 同源浏览器 GET / curl 之类不带 Origin
    if (isSameHost(origin, request) || opts.allowedOrigins.some((o) => o.toLowerCase() === origin.toLowerCase())) return;
    void reply.code(403).send({ error: '跨源写操作被拒绝，请将来源加入 ROAMTAB_ALLOWED_ORIGINS' });
    return;
  };
}

function header(request: FastifyRequest, name: string): string | null {
  const value = request.headers[name];
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value[0] ?? null;
  return null;
}

function readToken(request: FastifyRequest): string | null {
  const auth = header(request, 'authorization');
  if (auth) {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (match) return match[1].trim();
  }
  return header(request, 'x-roamtab-token');
}

function isSameHost(origin: string, request: FastifyRequest): boolean {
  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  const forwarded = header(request, 'x-forwarded-host');
  const hosts = (forwarded ?? header(request, 'host') ?? '').split(',').map((h) => h.trim().toLowerCase());
  return hosts.includes(originHost);
}
