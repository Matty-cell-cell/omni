import Fastify, { LogController, type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import websocket from '@fastify/websocket';
import { Limits as L } from '@omni/shared';
import type { Config } from './config';
import type { Ctx } from './context';
import { createDb, type Sql } from './db';
import { gatewayRoutes } from './gateway/gateway';
import { Hub } from './gateway/hub';
import { ApiError } from './lib/errors';
import { IdGenerator } from './lib/ids';
import { Mailer } from './lib/mailer';
import { MediaUrls } from './lib/media';
import { ExpoPushTransport, MemoryPushTransport, type PushTransport } from './lib/push';
import { RateLimiter } from './lib/ratelimit';
import { LocalStorage } from './lib/storage';
import { TokenService } from './lib/tokens';
import path from 'node:path';
import { authRoutes } from './routes/auth';
import { channelRoutes } from './routes/channels';
import { mediaRoutes, miscRoutes } from './routes/misc';
import { serverRoutes } from './routes/servers';
import { userRoutes } from './routes/users';
import { PermissionService } from './services/permissions';
import { VoiceService } from './services/voice';

export interface BuiltApp {
  app: FastifyInstance;
  ctx: Ctx;
}

export async function buildApp(config: Config, opts: { sql?: Sql; push?: PushTransport; logger?: boolean } = {}): Promise<BuiltApp> {
  const app = Fastify({
    logger: opts.logger === false ? false : { level: config.LOG_LEVEL, redact: ['req.headers.authorization'] },
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 1024 * 1024,
    logController: new LogController({ disableRequestLogging: config.NODE_ENV === 'test' }),
  });

  const sql = opts.sql ?? createDb(config.DATABASE_URL, config.DATABASE_POOL);
  const perms = new PermissionService(sql);
  const pending = new Set<Promise<unknown>>();
  const voice = new VoiceService();
  const ctx: Ctx = {
    config,
    sql,
    ids: new IdGenerator(config.WORKER_ID),
    tokens: new TokenService(config.JWT_SECRET),
    storage: new LocalStorage(path.resolve(config.DATA_DIR, 'media')),
    media: new MediaUrls(config.PUBLIC_URL, config.MEDIA_SECRET),
    mailer: new Mailer(config.SMTP_URL, config.MAIL_FROM, (m) => app.log.info(m)),
    push: opts.push ?? (config.PUSH_ENABLED ? new ExpoPushTransport(config.EXPO_ACCESS_TOKEN) : new MemoryPushTransport()),
    limiter: new RateLimiter(),
    hub: new Hub(perms),
    perms,
    voice,
    log: app.log,
    defer(task) {
      const p = task()
        .catch((e) => app.log.error({ err: e }, 'background task failed'))
        .finally(() => pending.delete(p));
      pending.add(p);
    },
    async idle() {
      while (pending.size) await Promise.all([...pending]);
    },
  };
  voice.bind(ctx);

  await app.register(cors, {
    origin: config.CORS_ORIGINS === '*' ? true : config.CORS_ORIGINS.split(',').map((s) => s.trim()),
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  });
  await app.register(multipart, { limits: { fileSize: L.uploadMaxBytes, files: 1 } });
  await app.register(websocket, { options: { maxPayload: 64 * 1024 } });

  // LiveKit posts webhooks as application/webhook+json and needs the raw body to verify.
  app.addContentTypeParser('application/webhook+json', { parseAs: 'string' }, (_req, body, done) => done(null, body));

  app.addHook('onSend', async (_req, reply) => {
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'no-referrer');
  });

  app.setErrorHandler((err: Error & { statusCode?: number; code?: string; validation?: unknown }, req, reply) => {
    if (err instanceof ApiError) {
      if (err.status === 429 && err.extra?.retryAfter) reply.header('retry-after', String(err.extra.retryAfter));
      return reply.code(err.status).send({ error: { code: err.code, message: err.message, ...err.extra } });
    }
    if (err.code === 'FST_REQ_FILE_TOO_LARGE' || err.code === 'FST_FILES_LIMIT') {
      return reply.code(413).send({ error: { code: 'too_large', message: `Files can be up to ${Math.round(L.uploadMaxBytes / 1024 / 1024)} MB.` } });
    }
    if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
      return reply.code(err.statusCode).send({ error: { code: 'bad_request', message: err.message } });
    }
    req.log.error({ err }, 'unhandled error');
    return reply.code(500).send({ error: { code: 'internal', message: 'Something went wrong on our side. Please try again.' } });
  });

  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: { code: 'not_found', message: 'Not found.' } }));

  app.get('/health', async () => {
    await sql`SELECT 1`;
    return { ok: true, connections: ctx.hub.size, voice: voice.enabled };
  });

  await app.register(
    async (api) => {
      authRoutes(api, ctx);
      userRoutes(api, ctx);
      serverRoutes(api, ctx);
      channelRoutes(api, ctx);
      miscRoutes(api, ctx);
    },
    { prefix: '/api/v1' },
  );
  // Media and the gateway live outside /api so URLs stay short.
  await app.register(async (root) => {
    gatewayRoutes(root, ctx);
    mediaRoutes(root, ctx);
  });

  app.addHook('onClose', async () => {
    await ctx.idle();
    ctx.limiter.close();
  });

  return { app, ctx };
}
