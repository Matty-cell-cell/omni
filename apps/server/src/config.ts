import { z } from 'zod';

const bool = z
  .string()
  .optional()
  .transform((v) => v === '1' || v === 'true');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().default(4000),
  /** Public base URL clients use to reach this API, e.g. https://api.omni.example */
  PUBLIC_URL: z.string().url().default('http://localhost:4000'),
  /** Where invite links point, e.g. https://omni.example */
  WEB_URL: z.string().url().default('http://localhost:8081'),
  DATABASE_URL: z.string().default('postgres://omni:omni@localhost:5432/omni'),
  DATABASE_POOL: z.coerce.number().int().default(20),
  /** At least 32 random bytes, base64 or hex. Signs access tokens and media URLs. */
  JWT_SECRET: z.string().min(32).default('dev-only-secret-change-me-dev-only-secret-change-me'),
  MEDIA_SECRET: z.string().min(32).default('dev-only-media-secret-change-me-dev-only-media'),
  DATA_DIR: z.string().default('./data'),
  WORKER_ID: z.coerce.number().int().min(0).max(1023).default(1),
  TRUST_PROXY: bool,
  CORS_ORIGINS: z.string().default('*'),

  /** SMTP connection URL. Without it, mail is written to the log (development only). */
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().default('OMNI <no-reply@omni.local>'),

  /** Self-hosted LiveKit server. Without these, voice is reported as unavailable. */
  LIVEKIT_URL: z.string().optional(),
  LIVEKIT_HTTP_URL: z.string().optional(),
  LIVEKIT_API_KEY: z.string().optional(),
  LIVEKIT_API_SECRET: z.string().optional(),

  /** Expo push service access token (optional; raises Expo's rate limits). */
  EXPO_ACCESS_TOKEN: z.string().optional(),
  PUSH_ENABLED: bool,

  /** Test-only: allow link previews of private network addresses. */
  LINK_PREVIEW_ALLOW_PRIVATE: bool,
  LINK_PREVIEWS: z
    .string()
    .optional()
    .transform((v) => v !== '0' && v !== 'false'),
  /** Expose /dev/outbox with sent emails. Never enable in production. */
  DEV_OUTBOX: bool,
  LOG_LEVEL: z.string().default('info'),
  /** Comma-separated usernames promoted to platform staff at startup. */
  STAFF_USERNAMES: z.string().default(''),
});

export type Config = z.infer<typeof schema> & { voiceEnabled: boolean };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n  ');
    throw new Error(`Invalid configuration:\n  ${issues}`);
  }
  const c = parsed.data;
  if (c.NODE_ENV === 'production') {
    if (c.JWT_SECRET.startsWith('dev-only') || c.MEDIA_SECRET.startsWith('dev-only')) {
      throw new Error('JWT_SECRET and MEDIA_SECRET must be set to strong random values in production.');
    }
    if (c.DEV_OUTBOX) throw new Error('DEV_OUTBOX must not be enabled in production.');
    if (c.LINK_PREVIEW_ALLOW_PRIVATE) throw new Error('LINK_PREVIEW_ALLOW_PRIVATE must not be enabled in production.');
  }
  const voiceEnabled = !!(c.LIVEKIT_URL && c.LIVEKIT_API_KEY && c.LIVEKIT_API_SECRET);
  return { ...c, voiceEnabled };
}
