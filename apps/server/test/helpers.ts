import WebSocket from 'ws';
import type { ServerFrame } from '@omni/shared';
import { loadConfig } from '../src/config';
import { buildApp, type BuiltApp } from '../src/app';
import { createDb } from '../src/db';
import { migrate } from '../src/db/migrate';
import { MemoryPushTransport } from '../src/lib/push';

export interface TestUser {
  id: string;
  username: string;
  token: string;
  refreshToken: string;
  password: string;
}

export interface Harness extends BuiltApp {
  baseUrl: string;
  push: MemoryPushTransport;
  close(): Promise<void>;
}

let counter = 0;

export async function startHarness(env: Record<string, string> = {}, opts: { port?: number } = {}): Promise<Harness> {
  const url = process.env.TEST_DATABASE_URL ?? 'postgres://omni:omni@localhost:5432/omni_test';
  const admin = createDb(url, 1);
  await admin.unsafe('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await migrate(admin);
  await admin.end();
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: url,
    DATA_DIR: `/tmp/claude-0/s/750428189932/scratchpad/omni-test-data-${process.pid}`,
    PUBLIC_URL: 'http://localhost',
    DEV_OUTBOX: 'true',
    LINK_PREVIEWS: 'false',
    PUSH_ENABLED: 'true',
    LOG_LEVEL: 'warn',
    ...env,
  } as NodeJS.ProcessEnv);
  const push = new MemoryPushTransport();
  const built = await buildApp(config, { push, logger: false });
  await built.app.listen({ port: opts.port ?? 0, host: '127.0.0.1' });
  const addr = built.app.server.address() as { port: number };
  return {
    ...built,
    push,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    async close() {
      await built.app.close();
      await built.ctx.sql.end({ timeout: 2 });
    },
  };
}

export interface Res<T = any> {
  status: number;
  body: T;
}

export async function call<T = any>(h: Harness, method: string, path: string, token?: string | null, body?: unknown): Promise<Res<T>> {
  const res = await h.app.inject({
    method: method as 'GET',
    url: `/api/v1${path}`,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    payload: body !== undefined ? JSON.stringify(body) : undefined,
    remoteAddress: '10.0.0.1',
  });
  let parsed: unknown = null;
  try {
    parsed = res.body ? JSON.parse(res.body) : null;
  } catch {
    parsed = res.body;
  }
  return { status: res.statusCode, body: parsed as T };
}

export async function register(h: Harness, name?: string, extra: Record<string, unknown> = {}): Promise<TestUser> {
  h.ctx.limiter.reset();
  const username = name ?? `user${++counter}_${Date.now() % 100000}`;
  const password = 'a perfectly fine password';
  const res = await call(h, 'POST', '/auth/register', null, {
    email: `${username}@example.com`,
    username,
    password,
    dateOfBirth: '1990-01-01',
    displayName: username,
    ...extra,
  });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { id: res.body.user.id, username, token: res.body.accessToken, refreshToken: res.body.refreshToken, password };
}

/** Creates a server owned by `owner` and returns its id plus channel ids by name. */
export async function makeServer(h: Harness, owner: TestUser, template = 'basic') {
  const res = await call(h, 'POST', '/servers', owner.token, { name: 'Test server', template });
  if (res.status !== 201) throw new Error(`server create failed: ${JSON.stringify(res.body)}`);
  const channels: Record<string, string> = {};
  for (const c of res.body.channels) channels[c.name] = c.id;
  return { id: res.body.server.id as string, channels, snapshot: res.body };
}

export async function joinVia(h: Harness, owner: TestUser, channelId: string, joiner: TestUser) {
  const inv = await call(h, 'POST', `/channels/${channelId}/invites`, owner.token, {});
  if (inv.status !== 201) throw new Error(`invite failed ${JSON.stringify(inv.body)}`);
  const res = await call(h, 'POST', `/invites/${inv.body.code}`, joiner.token);
  if (res.status !== 200) throw new Error(`join failed ${JSON.stringify(res.body)}`);
  return res.body;
}

export async function makeFriends(h: Harness, a: TestUser, b: TestUser) {
  await call(h, 'POST', '/relationships', a.token, { userId: b.id });
  const r = await call(h, 'PUT', `/relationships/${a.id}`, b.token, { type: 'friend' });
  if (r.body.type !== 'friend') throw new Error(`friendship failed ${JSON.stringify(r.body)}`);
}

export class GatewayClient {
  readonly events: { t: string; d: any }[] = [];
  ready: any = null;
  private ws!: WebSocket;
  private waiters: { pred: (e: { t: string; d: any }) => boolean; resolve: (e: any) => void }[] = [];

  static async connect(h: Harness, token: string): Promise<GatewayClient> {
    const c = new GatewayClient();
    await new Promise<void>((resolve, reject) => {
      c.ws = new WebSocket(`${h.baseUrl.replace('http', 'ws')}/gateway`);
      c.ws.on('message', (raw) => {
        const f = JSON.parse(raw.toString()) as ServerFrame;
        if (f.op === 'hello') c.ws.send(JSON.stringify({ op: 'identify', d: { token, client: { platform: 'test', version: '0' } } }));
        else if (f.op === 'ready') {
          c.ready = f.d;
          resolve();
        } else if (f.op === 'invalid_session') reject(new Error('invalid session'));
        else if (f.op === 'dispatch') {
          const e = { t: f.t, d: f.d };
          c.events.push(e);
          c.waiters = c.waiters.filter((w) => {
            if (w.pred(e)) {
              w.resolve(e);
              return false;
            }
            return true;
          });
        }
      });
      c.ws.on('error', reject);
      setTimeout(() => reject(new Error('gateway timeout')), 5000);
    });
    return c;
  }

  waitFor(t: string, pred: (d: any) => boolean = () => true, timeout = 3000): Promise<{ t: string; d: any }> {
    const existing = this.events.find((e) => e.t === t && pred(e.d));
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const w = { pred: (e: { t: string; d: any }) => e.t === t && pred(e.d), resolve };
      this.waiters.push(w);
      setTimeout(() => reject(new Error(`timed out waiting for ${t}`)), timeout);
    });
  }

  has(t: string, pred: (d: any) => boolean = () => true) {
    return this.events.some((e) => e.t === t && pred(e.d));
  }

  send(frame: unknown) {
    this.ws.send(JSON.stringify(frame));
  }

  close() {
    this.ws.close();
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
