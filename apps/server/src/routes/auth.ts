import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AccountService, AccountUser } from '../services/account-service.js';
import { HttpError } from '../http-error.js';
import { LOCAL_OWNER } from '../owner.js';
import {
  registerBody, loginBody, resetPasswordBody, changePasswordBody, recoveryCodeBody, userPatchBody,
} from './schemas.js';

export const SESSION_COOKIE = 'roamtab_session';
const SESSION_MAX_AGE = 7 * 24 * 60 * 60;

function header(request: FastifyRequest, name: string): string | null {
  const value = request.headers[name];
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value[0] ?? null;
  return null;
}

export function readCookie(request: FastifyRequest, name: string): string | null {
  const raw = header(request, 'cookie');
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) {
      try { return decodeURIComponent(part.slice(idx + 1).trim()); } catch { return part.slice(idx + 1).trim(); }
    }
  }
  return null;
}

/** 候选会话令牌：Bearer / 设备令牌 / HttpOnly Cookie（兼容静态令牌与账号会话并存） */
export function sessionTokenCandidates(request: FastifyRequest): string[] {
  const out: string[] = [];
  const auth = header(request, 'authorization');
  if (auth) {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (match) out.push(match[1].trim());
  }
  const xToken = header(request, 'x-roamtab-token');
  if (xToken) out.push(xToken.trim());
  const cookie = readCookie(request, SESSION_COOKIE);
  if (cookie) out.push(cookie);
  return [...new Set(out)];
}

export function authenticateRequest(accounts: AccountService, request: FastifyRequest): AccountUser | null {
  for (const token of sessionTokenCandidates(request)) {
    const user = accounts.authenticate(token);
    if (user) return user;
  }
  return null;
}

export interface OwnerScope {
  ownerId: string;
  user: AccountUser | null;
}

/**
 * 解析请求所属工作区：已登录账号用账号 id；未登录 / 无账号模式使用本地工作区 'local'。
 * 账号模式下未登录的 API 请求已由 accessGuard 拒绝，这里只负责身份到工作区的映射。
 */
export function ownerOf(accounts: AccountService, request: FastifyRequest): OwnerScope {
  const user = authenticateRequest(accounts, request);
  return { ownerId: user?.id ?? LOCAL_OWNER, user };
}

function requireAdmin(accounts: AccountService, request: FastifyRequest): AccountUser {
  const user = authenticateRequest(accounts, request);
  if (!user) throw new HttpError(401, '请先登录');
  if (user.role !== 'admin') throw new HttpError(403, '需要管理员权限');
  return user;
}

function isSecure(request: FastifyRequest): boolean {
  const forwarded = header(request, 'x-forwarded-proto') ?? '';
  return request.protocol === 'https' || forwarded.toLowerCase().split(',').includes('https');
}

function setSessionCookie(reply: FastifyReply, token: string, request: FastifyRequest, basePath: string): void {
  const path = basePath || '/';
  const secure = isSecure(request) ? '; Secure' : '';
  reply.header(
    'set-cookie',
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=${path}; Max-Age=${SESSION_MAX_AGE}; HttpOnly; SameSite=Lax${secure}`,
  );
}

function clearSessionCookie(reply: FastifyReply, basePath: string): void {
  reply.header(
    'set-cookie',
    `${SESSION_COOKIE}=; Path=${basePath || '/'}; Max-Age=0; HttpOnly; SameSite=Lax`,
  );
}

function clientIp(request: FastifyRequest): string {
  const forwarded = header(request, 'x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  return request.ip || 'unknown';
}

export function registerAuthRoutes(
  app: FastifyInstance,
  accounts: AccountService,
  basePath: string,
): void {
  const prefix = `${basePath}/api/auth`.replace(/\/+/g, '/');

  app.get(`${prefix}/state`, async (request) => {
    const user = authenticateRequest(accounts, request);
    return {
      accountsEnabled: accounts.accountsEnabled(),
      authRequired: accounts.authRequired(),
      hasAccounts: accounts.hasAccounts(),
      authenticated: user !== null,
      user,
      allowRegistration: accounts.allowRegistration(),
    };
  });

  app.post(`${prefix}/register`, { schema: { body: registerBody } }, async (request, reply) => {
    const result = accounts.register((request.body ?? {}) as Record<string, unknown>, clientIp(request));
    setSessionCookie(reply, result.token, request, basePath);
    reply.code(201);
    return result;
  });

  app.post(`${prefix}/login`, { schema: { body: loginBody } }, async (request, reply) => {
    const result = accounts.login((request.body ?? {}) as Record<string, unknown>, clientIp(request));
    setSessionCookie(reply, result.token, request, basePath);
    return result;
  });

  app.post(`${prefix}/logout`, async (request, reply) => {
    for (const token of sessionTokenCandidates(request)) accounts.logout(token);
    clearSessionCookie(reply, basePath);
    return { ok: true };
  });

  app.get(`${prefix}/me`, async (request) => {
    const user = authenticateRequest(accounts, request);
    if (!user) throw new HttpError(401, '请先登录');
    return { user };
  });

  app.post(`${prefix}/reset-password`, { schema: { body: resetPasswordBody } }, async (request) => {
    accounts.resetPassword((request.body ?? {}) as Record<string, unknown>, clientIp(request));
    return { ok: true };
  });

  app.post(`${prefix}/change-password`, { schema: { body: changePasswordBody } }, async (request) => {
    const user = authenticateRequest(accounts, request);
    if (!user) throw new HttpError(401, '请先登录');
    accounts.changePassword(user.id, readCookie(request, SESSION_COOKIE), (request.body ?? {}) as Record<string, unknown>);
    return { ok: true };
  });

  app.post(`${prefix}/recovery-code`, { schema: { body: recoveryCodeBody } }, async (request) => {
    const user = authenticateRequest(accounts, request);
    if (!user) throw new HttpError(401, '请先登录');
    return accounts.regenerateRecoveryCode(user.id, (request.body ?? {}) as Record<string, unknown>);
  });

  // ---------- 管理员：账号管理 ----------
  app.get(`${prefix}/users`, async (request) => {
    const admin = requireAdmin(accounts, request);
    return { users: accounts.listUsers(admin.id) };
  });

  app.post(`${prefix}/users`, { schema: { body: registerBody } }, async (request, reply) => {
    const admin = requireAdmin(accounts, request);
    const result = accounts.adminCreateUser(admin.id, (request.body ?? {}) as Record<string, unknown>);
    reply.code(201);
    return result;
  });

  app.patch(`${prefix}/users/:id`, { schema: { body: userPatchBody } }, async (request) => {
    const admin = requireAdmin(accounts, request);
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { disabled?: unknown };
    accounts.setUserDisabled(admin.id, id, Boolean(body.disabled));
    return { ok: true };
  });

  app.post(`${prefix}/users/:id/recovery-code`, async (request) => {
    const admin = requireAdmin(accounts, request);
    const { id } = request.params as { id: string };
    return accounts.adminResetRecoveryCode(admin.id, id);
  });

  app.delete(`${prefix}/users/:id`, async (request) => {
    const admin = requireAdmin(accounts, request);
    const { id } = request.params as { id: string };
    accounts.deleteUser(admin.id, id);
    return { ok: true };
  });
}
