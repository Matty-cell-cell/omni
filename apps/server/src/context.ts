import type { FastifyBaseLogger } from 'fastify';
import type { Config } from './config';
import type { Sql } from './db';
import type { IdGenerator } from './lib/ids';
import type { Mailer } from './lib/mailer';
import type { MediaUrls } from './lib/media';
import type { PushTransport } from './lib/push';
import type { RateLimiter } from './lib/ratelimit';
import type { Storage } from './lib/storage';
import type { TokenService } from './lib/tokens';
import type { Hub } from './gateway/hub';
import type { PermissionService } from './services/permissions';
import type { VoiceService } from './services/voice';

/** Everything a request handler or background job needs, created once at startup. */
export interface Ctx {
  config: Config;
  sql: Sql;
  ids: IdGenerator;
  tokens: TokenService;
  storage: Storage;
  media: MediaUrls;
  mailer: Mailer;
  push: PushTransport;
  limiter: RateLimiter;
  hub: Hub;
  perms: PermissionService;
  voice: VoiceService;
  log: FastifyBaseLogger;
  /** Background work that must not block a response, tracked so tests and shutdown can await it. */
  defer(task: () => Promise<unknown>): void;
  idle(): Promise<void>;
}
