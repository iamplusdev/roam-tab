import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb } from './db/index.js';
import { applyMigrations } from './db/apply-migrations.js';
import { HlcGenerator } from './hlc.js';
import { NodeService } from './services/node-service.js';
import { ScanService, scanEndpointFromEnv } from './services/scan-service.js';
import { SyncService } from './services/sync-service.js';
import { registerApi } from './routes/api.js';
import { seedIfEmpty, seedWorkspace } from './seed.js';
import { LOCAL_OWNER, webdavSecretKey } from './owner.js';
import { HttpError } from './http-error.js';
import { createAccessGuard } from './auth.js';
import { registerAuthRoutes } from './routes/auth.js';
import { AccountService } from './services/account-service.js';
import { SecretStore, migrateLegacyWebDavPassword } from './services/secret-store.js';
import { IconService } from './services/icon-service.js';
import { IconFetchService } from './services/icon-fetch-service.js';
import { WallpaperService } from './services/wallpaper-service.js';
import { WeatherService } from './services/weather-service.js';
import { RealtimeBus, type ChangeKind } from './realtime.js';

export interface BuildAppOptions {
  dbPath?: string;
  basePath?: string;
  webDistDir?: string;
  dev?: boolean;
}

export async function buildApp(opts: BuildAppOptions = {}): Promise<FastifyInstance> {
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  const {
    dbPath = process.env.DB_PATH ?? './data/roamtab.db',
    basePath = normalizeBasePath(process.env.ROAMTAB_BASE_PATH ?? '/'),
    webDistDir = resolve(moduleDir, '../../web/dist'),
    dev = process.env.NODE_ENV !== 'production',
  } = opts;

  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? 'info' },
    trustProxy: true, // 反代后取真实客户端 IP
  });

  // 容忍空的 JSON 请求体（如 DELETE 或无需 body 的 POST），避免 400 EMPTY_JSON_BODY
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_request, body, done) => {
    const text = typeof body === 'string' ? body : body.toString('utf8');
    if (!text || !text.trim()) {
      done(null, {});
      return;
    }
    try {
      done(null, JSON.parse(text));
    } catch {
      done(new HttpError(400, '请求体不是合法的 JSON'), undefined);
    }
  });

  // 统一错误响应格式 { error }
  app.setErrorHandler((error, request, reply) => {
    const raw = error as { statusCode?: unknown; message?: string } | HttpError;
    const statusCode =
      error instanceof HttpError
        ? error.statusCode
        : typeof raw.statusCode === 'number'
          ? raw.statusCode
          : 500;
    if (statusCode >= 500) {
      request.log.error({ err: error }, 'unhandled error');
    }
    const message = statusCode >= 500 ? '服务器内部错误' : raw.message || '请求失败';
    void reply.code(statusCode).send({ error: message });
  });

  // JSON Schema 校验失败统一为 { error } 中文响应
  app.setSchemaErrorFormatter((errors, dataVar) => {
    const field = errors[0]?.instancePath || dataVar;
    return new HttpError(400, `请求参数不合法：${field} ${errors[0]?.message ?? ''}`.trim());
  });

  // 迁移（与 db:migrate CLI 共用同一入口）
  const { db, sqlite } = createDb(dbPath);
  applyMigrations(sqlite, { info: (message) => app.log.info(message) });

  const hlc = new HlcGenerator(sqlite);
  seedIfEmpty(sqlite, hlc);

  const secrets = new SecretStore(sqlite, dbPath);
  migrateLegacyWebDavPassword(sqlite, secrets);
  const accounts = new AccountService(sqlite, {
    // 首个账号认领本地工作区后，把旧 WebDAV 密码迁到该账号的分键名下
    onFirstUser: (userId) => {
      const legacy = secrets.get('webdav_password');
      if (legacy) {
        secrets.set(webdavSecretKey(userId), legacy);
        secrets.remove('webdav_password');
      }
    },
    // 新账号获得一份独立的初始热门图标
    seedWorkspace: (userId) => seedWorkspace(sqlite, hlc, userId),
    onUserDeleted: (userId) => { secrets.remove(webdavSecretKey(userId)); },
  });

  // 每个工作区一份 NodeService / SyncService（按需创建并缓存），所有读写按 owner 隔离
  const nodeServices = new Map<string, NodeService>();
  const nodeServiceFor = (ownerId: string): NodeService => {
    let service = nodeServices.get(ownerId);
    if (!service) {
      service = new NodeService(db, hlc, ownerId);
      nodeServices.set(ownerId, service);
    }
    return service;
  };

  const scanService = new ScanService(db, scanEndpointFromEnv());
  const events = new RealtimeBus();
  const syncServices = new Map<string, SyncService>();
  const syncFor = (ownerId: string): SyncService => {
    let service = syncServices.get(ownerId);
    if (!service) {
      service = new SyncService(db, hlc, secrets, ownerId, () => events.publish('sync'));
      syncServices.set(ownerId, service);
    }
    return service;
  };
  const iconService = new IconService(db, resolve(dirname(resolve(dbPath)), 'icons'));
  const iconFetchService = new IconFetchService(iconService);
  const wallpaperService = new WallpaperService(db, resolve(dirname(resolve(dbPath)), 'wallpapers'));
  const weatherService = new WeatherService();

  app.addHook('onClose', async () => {
    for (const service of syncServices.values()) service.stopAutoSync();
    sqlite.close();
  });

  // 放行所有跨域读请求：自托管服务允许任意来源（含外部设备 / 第三方前端）访问
  // 写操作由 accessGuard 做同源 Origin 校验 + 可选 token / 账号会话鉴权，避免任意网页可改写数据
  await app.register(cors, {
    origin: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-RoamTab-Token', 'X-RoamTab-Client'],
    credentials: true,
    maxAge: 86400,
  });

  const allowedOrigins = (process.env.ROAMTAB_ALLOWED_ORIGINS ?? '')
    .split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
  app.addHook('onRequest', createAccessGuard({
    basePath,
    token: process.env.ROAMTAB_API_TOKEN?.trim() || null,
    allowedOrigins,
    strictOrigin: process.env.ROAMTAB_STRICT_ORIGIN !== '0',
    accounts,
  }));

  // API 响应禁止浏览器 / WebView / 代理缓存：图标与设置修改保存后，任何后续刷新请求都必须拿到最新数据
  // （上传的图标 / 壁纸文件按内容哈希寻址，成功响应保留各自的长期缓存头；错误响应不能缓存，
  //  否则文件补齐后浏览器仍沿用缓存的 404，图标签署为永久不可变却不生效）
  app.addHook('onSend', async (request, reply, payload) => {
    const url = request.url.split('?')[0];
    // 注意 /api-icons/、/api-wallpapers/ 不以 /api/ 开头，需单独判断
    const isAsset =
      url.startsWith(`${basePath}/api-icons/`) || url.startsWith(`${basePath}/api-wallpapers/`);
    if (url.startsWith(`${basePath}/api/`) || (isAsset && reply.statusCode >= 400)) {
      reply.header('Cache-Control', 'no-store');
    }
    return payload;
  });

  registerAuthRoutes(app, accounts, basePath);

  // 写操作成功后广播变更：前端据此按需刷新，取代定时轮询全量数据
  app.addHook('onResponse', (request, reply, done) => {
    if (reply.statusCode < 400 && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) {
      const url = request.url.split('?')[0];
      if (url.startsWith(`${basePath}/api/`) && !url.includes('/api/auth/')) {
        const kind: ChangeKind = url.includes('/settings') ? 'settings' : url.includes('/sync/') ? 'sync' : 'nodes';
        const clientHeader = request.headers['x-roamtab-client'];
        const clientId = Array.isArray(clientHeader) ? clientHeader[0] : clientHeader;
        events.publish(kind, clientId && clientId.trim() ? clientId.trim() : undefined);
      }
    }
    done();
  });

  await registerApi(app, {
    db, accounts, nodeServiceFor, scanService, syncFor, secrets, iconService, iconFetchService, wallpaperService, weatherService, events, basePath,
  });

  // 为本地工作区与所有可用账号恢复自动同步轮询（WebDAV 未启用时自动跳过）
  for (const ownerId of new Set([LOCAL_OWNER, ...accounts.listUserIds()])) {
    syncFor(ownerId).startAutoSync();
  }

  // 健康检查
  app.get(`${basePath}/api/health`, async () => ({ ok: true, ts: Date.now() }));

  // 返回服务端观测到的客户端 IP 候选（X-Forwarded-For / X-Real-IP / 连接地址），供前端辅助判断当前网络
  app.get(`${basePath}/api/network/client`, async (request) => {
    const forwarded = request.headers['x-forwarded-for'];
    const forwardedRaw = Array.isArray(forwarded) ? forwarded.join(',') : forwarded ?? '';
    const realIp = typeof request.headers['x-real-ip'] === 'string' ? request.headers['x-real-ip'] : '';
    const candidates = [
      ...forwardedRaw.split(',').map((s) => s.trim()),
      realIp.trim(),
      ...(Array.isArray(request.ips) ? request.ips : []),
      request.ip ?? '',
      request.socket.remoteAddress ?? '',
    ].filter((ip) => ip.length > 0);
    return { ips: [...new Set(candidates)].slice(0, 8) };
  });

  // 生产：托管前端构建产物 + SPA fallback
  const dist = resolve(webDistDir);
  if (!dev && existsSync(dist)) {
    await app.register(fastifyStatic, {
      root: dist,
      prefix: basePath || '/',
      wildcard: true,
    });
    app.setNotFoundHandler((request, reply) => {
      const apiPrefix = `${basePath}/api/`;
      if (request.url.startsWith(apiPrefix) || request.url.startsWith('/api/')) {
        return reply.code(404).send({ error: 'not found' });
      }
      return reply.type('text/html').sendFile('index.html');
    });
  } else if (!dev) {
    app.log.warn(`web dist not found at ${dist}; serving API only`);
  }

  return app;
}

function normalizeBasePath(input: string): string {
  if (!input || input === '/') return '';
  const trimmed = input.replace(/^\/+|\/+$/g, '');
  return `/${trimmed}`;
}
