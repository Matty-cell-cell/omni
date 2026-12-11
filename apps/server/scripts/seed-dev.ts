/**
 * Local development only: creates three accounts that are friends, a community they share,
 * a DM and a few messages, so a fresh checkout has something to click through.
 *
 *   npm run seed:dev -w @omni/server
 *
 * Everything goes through the real API (in-process), so it obeys the same rules as the app.
 * It refuses to run with NODE_ENV=production, and nothing in the server ever calls it.
 */
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { migrate } from '../src/db/migrate';

const config = loadConfig();
if (config.NODE_ENV === 'production') {
  console.error('seed-dev refuses to run in production.');
  process.exit(1);
}

const PASSWORD = 'omni-dev-password';
const people = [
  { username: 'alex', displayName: 'Alex', email: 'alex@omni.local' },
  { username: 'sam', displayName: 'Sam', email: 'sam@omni.local' },
  { username: 'rin', displayName: 'Rin', email: 'rin@omni.local' },
];

const { app, ctx } = await buildApp({ ...config, LOG_LEVEL: 'warn' });
await migrate(ctx.sql);

async function call<T = any>(method: string, url: string, token?: string, body?: unknown): Promise<T> {
  const res = await app.inject({
    method: method as 'GET',
    url: `/api/v1${url}`,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    payload: body as object | undefined,
  });
  if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
  return (res.body ? res.json() : null) as T;
}

const [{ n }] = await ctx.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM users WHERE username = ANY(${people.map((p) => p.username)}::text[])`;
if (n > 0) {
  console.log('Seed accounts already exist; nothing to do.');
} else {
  const tokens: string[] = [];
  const ids: string[] = [];
  for (const p of people) {
    const r = await call('POST', '/auth/register', undefined, { ...p, password: PASSWORD, dateOfBirth: '1995-04-12' });
    tokens.push(r.accessToken);
    ids.push(r.user.id);
  }
  const [alex, sam, rin] = tokens as [string, string, string];

  // Friends all round.
  for (const [from, to] of [[0, 1], [0, 2], [1, 2]] as const) {
    await call('POST', '/relationships', tokens[from], { userId: ids[to] });
    await call('PUT', `/relationships/${ids[from]}`, tokens[to], { type: 'friend' });
  }

  const snap = await call('POST', '/servers', alex, { name: 'Weekend Hikers', template: 'basic' });
  const general = snap.channels.find((c: { type: string }) => c.type === 'text');
  const invite = await call('POST', `/channels/${general.id}/invites`, alex, { maxAge: 0, maxUses: 0 });
  await call('POST', `/invites/${invite.code}`, sam);
  await call('POST', `/invites/${invite.code}`, rin);

  await call('POST', `/channels/${general.id}/messages`, alex, { content: 'Welcome! This is a local development server.' });
  await call('POST', `/channels/${general.id}/messages`, sam, { content: 'Saturday looks dry. Anyone up for the **ridge loop**?' });
  await call('POST', `/channels/${general.id}/messages`, rin, { content: `I'm in. <@${ids[0]}> are you bringing the map?` });

  const dm = await call('POST', '/users/@me/channels', sam, { recipientIds: [ids[2]] });
  await call('POST', `/channels/${dm.id}/messages`, sam, { content: 'Thanks for organising last time.' });

  console.log(`Seeded: ${people.map((p) => p.username).join(', ')} (password: ${PASSWORD}), community "Weekend Hikers", invite ${invite.code}.`);
}

await app.close();
await ctx.sql.end();
