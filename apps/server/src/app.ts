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
import { ScanService } from './services/scan-service.js';
import { SyncService } from './services/sync-service.js';
import { registerApi } from './routes/api.js';
import { seedIfEmpty } from './seed.js';
import { HttpError } from './http-error.js';
import { createAccessGuard } from './auth.js';
import { registerAuthRoutes } from './routes/auth.js';
import { AccountService } from './services/account-service.js';
import { SecretStore, migrateLegacyWebDavPassword } from './services/secret-store.js';
import { IconService } from './services/icon-service.js';
import { IconFetchService } from './services/icon-fetch-service.js';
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
  const accounts = new AccountService(sqlite);

  const nodeService = new NodeService(db, hlc);
  const scanService = new ScanService(db, process.env.ROAMTAB_DOCKER_PROXY_URL ?? null);
  const events = new RealtimeBus();
  const syncService = new SyncService(db, hlc, secrets, () => events.publish('sync'));
  const iconService = new IconService(db, resolve(dirname(resolve(dbPath)), 'icons'));
  const iconFetchService = new IconFetchService(iconService);

  app.addHook('onClose', async () => {
    syncService.stopAutoSync();
    sqlite.close();
  });

  // 放行所有跨域读请求：自托管服务允许任意来源（含外部设备 / 第三方前端）访问
  // 写操作由 accessGuard 做同源 Origin 校验 + 可选 token / 账号会话鉴权，避免任意网页可改写数据
  await app.register(cors, {
    origin: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-RoamTab-Token'],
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

  registerAuthRoutes(app, accounts, basePath);

  // 写操作成功后广播变更：前端据此按需刷新，取代定时轮询全量数据
  app.addHook('onResponse', (request, reply, done) => {
    if (reply.statusCode < 400 && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) {
      const url = request.url.split('?')[0];
      if (url.startsWith(`${basePath}/api/`) && !url.includes('/api/auth/')) {
        const kind: ChangeKind = url.includes('/settings') ? 'settings' : url.includes('/sync/') ? 'sync' : 'nodes';
        events.publish(kind);
      }
    }
    done();
  });

  await registerApi(app, { db, nodeService, scanService, syncService, secrets, iconService, iconFetchService, events, basePath });

  // 启动自动同步轮询（WebDAV 未启用时自动跳过）
  syncService.startAutoSync();

  // 健康检查
  app.get(`${basePath}/api/health`, async () => ({ ok: true, ts: Date.now() }));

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
