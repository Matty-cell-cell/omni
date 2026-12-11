import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Permission } from '@omni/shared';
import { GatewayClient, call, joinVia, makeServer, register, startHarness, type Harness, type TestUser } from './helpers';

let h: Harness;
let owner: TestUser;
let mod: TestUser;
let user: TestUser;
let srv: Awaited<ReturnType<typeof makeServer>>;
let general: string;
let modRole: string;

beforeAll(async () => {
  h = await startHarness();
  owner = await register(h, 'admin');
  mod = await register(h, 'moddy');
  user = await register(h, 'regular');
  srv = await makeServer(h, owner);
  general = srv.channels.general!;
  await joinVia(h, owner, general, mod);
  await joinVia(h, owner, general, user);
  const role = await call(h, 'POST', `/servers/${srv.id}/roles`, owner.token, {
    name: 'Moderator',
    permissions: (Permission.KICK_MEMBERS | Permission.BAN_MEMBERS | Permission.TIMEOUT_MEMBERS | Permission.MANAGE_MESSAGES | Permission.VIEW_AUDIT_LOG | Permission.MANAGE_REPORTS).toString(),
  });
  modRole = role.body.id;
  await call(h, 'PATCH', `/servers/${srv.id}/members/${mod.id}`, owner.token, { roles: [modRole] });
});
afterAll(async () => h.close());
beforeEach(() => h.ctx.limiter.reset());

const send = (u: TestUser, content: string, channelId = general) => call(h, 'POST', `/channels/${channelId}/messages`, u.token, { content });

describe('member moderation', () => {
  it('timeouts block sending and reacting but keep reading, and explain why', async () => {
    const m = await send(owner, 'hello everyone');
    const r = await call(h, 'POST', `/servers/${srv.id}/members/${user.id}/timeout`, mod.token, { seconds: 600, reason: 'Cool off' });
    expect(r.status).toBe(200);
    expect(r.body.timeoutUntil).toBeTruthy();
    const blocked = await send(user, 'let me talk');
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.message).toMatch(/timeout/);
    expect((await call(h, 'PUT', `/channels/${general}/messages/${m.body.id}/reactions/${encodeURIComponent('😀')}`, user.token)).status).toBe(403);
    expect((await call(h, 'GET', `/channels/${general}/messages`, user.token)).status).toBe(200);
    await h.ctx.idle();
    const notes = await call(h, 'GET', '/notifications', user.token);
    const n = notes.body.find((x: any) => x.type === 'moderation' && x.data.action === 'timeout');
    expect(n.data.reason).toBe('Cool off');
    expect(JSON.stringify(n)).not.toContain(mod.id);
    // Ending the timeout early.
    await call(h, 'POST', `/servers/${srv.id}/members/${user.id}/timeout`, mod.token, { seconds: 0 });
    expect((await send(user, 'thanks')).status).toBe(201);
  });

  it('warnings are recorded and delivered', async () => {
    expect((await call(h, 'POST', `/servers/${srv.id}/members/${user.id}/warn`, mod.token, { reason: 'Please keep it civil' })).status).toBe(204);
    const cases = await call(h, 'GET', `/servers/${srv.id}/moderation/cases?userId=${user.id}`, mod.token);
    expect(cases.body.some((c: any) => c.action === 'warn' && c.reason === 'Please keep it civil')).toBe(true);
    expect((await call(h, 'GET', `/servers/${srv.id}/moderation/cases`, user.token)).status).toBe(403);
  });

  it('moderators cannot act on people at or above their role', async () => {
    const peer = await register(h);
    await joinVia(h, owner, general, peer);
    await call(h, 'PATCH', `/servers/${srv.id}/members/${peer.id}`, owner.token, { roles: [modRole] });
    expect((await call(h, 'POST', `/servers/${srv.id}/members/${peer.id}/kick`, mod.token, {})).status).toBe(403);
    expect((await call(h, 'POST', `/servers/${srv.id}/members/${peer.id}/timeout`, mod.token, { seconds: 60 })).status).toBe(403);
    expect((await call(h, 'PUT', `/servers/${srv.id}/bans/${owner.id}`, mod.token, {})).status).toBe(403);
    // Regular members cannot moderate at all.
    expect((await call(h, 'POST', `/servers/${srv.id}/members/${mod.id}/kick`, user.token, {})).status).toBe(403);
  });

  it('kicks remove access immediately; the person can return with an invite', async () => {
    const k = await register(h);
    await joinVia(h, owner, general, k);
    const gw = await GatewayClient.connect(h, k.token);
    expect((await call(h, 'POST', `/servers/${srv.id}/members/${k.id}/kick`, mod.token, { reason: 'Spamming links' })).status).toBe(204);
    await gw.waitFor('SERVER_DELETE', (d) => d.id === srv.id);
    expect((await call(h, 'GET', `/channels/${general}/messages`, k.token)).status).toBe(404);
    await joinVia(h, owner, general, k);
    expect((await call(h, 'GET', `/channels/${general}/messages`, k.token)).status).toBe(200);
    gw.close();
  });

  it('bans prevent rejoining until lifted, and can purge recent messages', async () => {
    const b = await register(h);
    await joinVia(h, owner, general, b);
    const spam = await send(b, 'spam spam spam spam');
    expect((await call(h, 'PUT', `/servers/${srv.id}/bans/${b.id}`, mod.token, { reason: 'Raid account', deleteMessageSeconds: 3600 })).status).toBe(204);
    expect((await call(h, 'GET', `/channels/${general}/messages/${spam.body.id}`, owner.token)).status).toBe(404);
    const inv = await call(h, 'POST', `/channels/${general}/invites`, owner.token, {});
    const rejoin = await call(h, 'POST', `/invites/${inv.body.code}`, b.token);
    expect(rejoin.status).toBe(403);
    const bans = await call(h, 'GET', `/servers/${srv.id}/bans`, mod.token);
    expect(bans.body.some((x: any) => x.user.id === b.id && x.reason === 'Raid account')).toBe(true);
    expect((await call(h, 'GET', `/servers/${srv.id}/bans`, user.token)).status).toBe(403);
    expect((await call(h, 'DELETE', `/servers/${srv.id}/bans/${b.id}`, mod.token)).status).toBe(204);
    expect((await call(h, 'POST', `/invites/${inv.body.code}`, b.token)).status).toBe(200);
  });

  it('records actions in the audit log, visible only with permission', async () => {
    const log = await call(h, 'GET', `/servers/${srv.id}/audit-log`, mod.token);
    const actions = log.body.map((e: any) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['member_kick', 'member_ban', 'member_unban', 'member_timeout', 'role_create']));
    expect((await call(h, 'GET', `/servers/${srv.id}/audit-log`, user.token)).status).toBe(403);
  });
});

describe('reports', () => {
  it('reporters stay anonymous to server moderators and hear back when resolved', async () => {
    const bad = await send(mod, 'something nasty');
    const rep = await call(h, 'POST', '/reports', user.token, { targetType: 'message', targetId: bad.body.id, channelId: general, reason: 'harassment', details: 'Aimed at me' });
    expect(rep.status).toBe(201);
    // Duplicate reports update rather than pile up.
    const again = await call(h, 'POST', '/reports', user.token, { targetType: 'message', targetId: bad.body.id, channelId: general, reason: 'harassment', details: 'Still aimed at me' });
    expect(again.body.id).toBe(rep.body.id);
    const list = await call(h, 'GET', `/servers/${srv.id}/reports`, owner.token);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].reporter).toBeUndefined();
    expect(JSON.stringify(list.body)).not.toContain(user.id);
    expect(list.body[0].target.message.content).toBe('something nasty');
    expect((await call(h, 'GET', `/servers/${srv.id}/reports`, user.token)).status).toBe(403);
    expect((await call(h, 'POST', `/reports/${rep.body.id}/resolve`, owner.token, { status: 'actioned', note: 'Removed and warned.' })).status).toBe(204);
    await h.ctx.idle();
    const notes = await call(h, 'GET', '/notifications', user.token);
    expect(notes.body.some((n: any) => n.type === 'report_update')).toBe(true);
    const mine = await call(h, 'GET', '/reports/mine', user.token);
    expect(mine.body[0].status).toBe('actioned');
  });

  it('cannot report messages in channels you cannot see', async () => {
    const hidden = await call(h, 'POST', `/servers/${srv.id}/channels`, owner.token, { name: 'admins', type: 'text', private: true });
    const m = await send(owner, 'secret', hidden.body.id);
    const r = await call(h, 'POST', '/reports', user.token, { targetType: 'message', targetId: m.body.id, channelId: hidden.body.id, reason: 'spam' });
    expect(r.status).toBe(404);
  });

  it('staff-only queue for user and server reports', async () => {
    expect((await call(h, 'GET', '/admin/reports', owner.token)).status).toBe(403);
  });
});

describe('safety settings', () => {
  it('verification levels hold back brand-new accounts without a role', async () => {
    const s = await makeServer(h, owner);
    await call(h, 'PATCH', `/servers/${s.id}`, owner.token, { verificationLevel: 'email' });
    const n = await register(h);
    await joinVia(h, owner, s.channels.general!, n);
    const r = await call(h, 'POST', `/channels/${s.channels.general}/messages`, n.token, { content: 'hi' });
    expect(r.status).toBe(403);
    expect(r.body.error.message).toMatch(/confirm their email/i);
  });

  it('pauses invites automatically during a join raid and tells moderators', async () => {
    const s = await makeServer(h, owner);
    const inv = await call(h, 'POST', `/channels/${s.channels.general}/invites`, owner.token, {});
    for (let i = 0; i < 15; i++) {
      const u = await register(h);
      h.ctx.limiter.reset();
      const res = await call(h, 'POST', `/invites/${inv.body.code}`, u.token);
      expect(res.status).toBe(200);
    }
    const late = await register(h);
    const res = await call(h, 'POST', `/invites/${inv.body.code}`, late.token);
    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/paused/i);
    await h.ctx.idle();
    const notes = await call(h, 'GET', '/notifications', owner.token);
    expect(notes.body.some((n: any) => n.type === 'moderation' && n.data.kind === 'raid')).toBe(true);
    // Moderators can lift the pause.
    await call(h, 'PATCH', `/servers/${s.id}`, owner.token, { invitesPaused: false });
    expect((await call(h, 'POST', `/invites/${inv.body.code}`, late.token)).status).toBe(200);
  });
});

describe('uploads', () => {
  async function upload(token: string, path: string, data: Buffer, filename: string, type: string) {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(data)], { type }), filename);
    const res = await fetch(`${h.baseUrl}/api/v1${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form });
    return { status: res.status, body: (await res.json()) as any };
  }

  it('strips location data from photos and serves them only via signed links', async () => {
    const jpeg = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#c0ffee' } })
      .jpeg()
      .withExif({ IFD0: { Copyright: 'home-address-secret', Make: 'PhoneCo' } })
      .toBuffer();
    expect((await sharp(jpeg).metadata()).exif).toBeTruthy();
    const up = await upload(user.token, '/attachments', jpeg, 'holiday.jpg', 'image/jpeg');
    expect(up.status).toBe(201);
    const msg = await call(h, 'POST', `/channels/${general}/messages`, user.token, { content: '', attachmentIds: [up.body.id] });
    expect(msg.status).toBe(201);
    const att = msg.body.attachments[0];
    expect(att.width).toBe(64);
    const file = await fetch(att.url.replace('http://localhost', h.baseUrl));
    expect(file.status).toBe(200);
    const bytes = Buffer.from(await file.arrayBuffer());
    expect(bytes.includes(Buffer.from('home-address-secret'))).toBe(false);
    expect((await sharp(bytes).metadata()).exif).toBeUndefined();
    // Tampered or unsigned links don't work.
    const unsigned = att.url.split('?')[0].replace('http://localhost', h.baseUrl);
    expect((await fetch(unsigned)).status).toBe(404);
    // Someone else can't attach your upload.
    const up2 = await upload(user.token, '/attachments', jpeg, 'again.jpg', 'image/jpeg');
    const steal = await call(h, 'POST', `/channels/${general}/messages`, mod.token, { content: 'mine now', attachmentIds: [up2.body.id] });
    expect(steal.status).toBe(400);
  });

  it('serves risky file types as downloads', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const up = await upload(user.token, '/attachments', svg, 'x.svg', 'image/svg+xml');
    expect(up.status).toBe(201);
    const res = await fetch(up.body.url.replace('http://localhost', h.baseUrl));
    expect(res.headers.get('content-disposition')).toMatch(/attachment/);
    expect(res.headers.get('content-security-policy')).toMatch(/sandbox/);
    expect(res.headers.get('content-type')).not.toMatch(/svg/);
  });

  it('accepts avatars and converts them', async () => {
    const png = await sharp({ create: { width: 300, height: 200, channels: 4, background: '#ff8800' } }).png().toBuffer();
    const up = await upload(user.token, '/images/avatar', png, 'me.png', 'image/png');
    expect(up.status).toBe(201);
    const set = await call(h, 'PATCH', '/users/@me', user.token, { avatarKey: up.body.key });
    expect(set.body.avatarUrl).toContain(up.body.key);
    const img = await fetch(up.body.url.replace('http://localhost', h.baseUrl));
    expect(img.headers.get('content-type')).toBe('image/webp');
    const meta = await sharp(Buffer.from(await img.arrayBuffer())).metadata();
    expect(meta.width).toBe(meta.height);
    // Someone else's upload key can't be used, nor a made-up one.
    expect((await call(h, 'PATCH', '/users/@me', mod.token, { avatarKey: up.body.key })).status).toBe(400);
    expect((await call(h, 'PATCH', '/users/@me', mod.token, { avatarKey: `avatars/${mod.id}/../x.webp` })).status).toBe(400);
  });

  it('cleans up replaced and never-used profile images', async () => {
    const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#123456' } }).png().toBuffer();
    const first = await upload(mod.token, '/images/avatar', png, 'a.png', 'image/png');
    const second = await upload(mod.token, '/images/avatar', png, 'b.png', 'image/png');
    const unused = await upload(mod.token, '/images/avatar', png, 'c.png', 'image/png');
    await call(h, 'PATCH', '/users/@me', mod.token, { avatarKey: first.body.key });
    await call(h, 'PATCH', '/users/@me', mod.token, { avatarKey: second.body.key });
    // Pretend a day has passed for the unused upload.
    await h.ctx.sql`UPDATE storage_gc SET queued_at = now() - interval '1 minute'`;
    const { collectGarbage } = await import('../src/jobs');
    await collectGarbage(h.ctx);
    expect(await h.ctx.storage.stat(first.body.key)).toBeNull();
    expect(await h.ctx.storage.stat(unused.body.key)).toBeNull();
    expect(await h.ctx.storage.stat(second.body.key)).not.toBeNull();
  });
});

describe('voice without a media server', () => {
  it('says plainly that voice is not configured', async () => {
    expect((await call(h, 'GET', '/voice/status', null)).body.enabled).toBe(false);
    const r = await call(h, 'POST', '/voice/join', user.token, { channelId: srv.channels.Lounge });
    expect(r.status).toBe(503);
    expect(r.body.error.message).toMatch(/voice/i);
  });
});
