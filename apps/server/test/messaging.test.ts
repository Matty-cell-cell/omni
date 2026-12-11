import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Permission } from '@omni/shared';
import { GatewayClient, call, joinVia, makeServer, register, sleep, startHarness, type Harness, type TestUser } from './helpers';

let h: Harness;
let owner: TestUser;
let alice: TestUser;
let bob: TestUser;
let srv: Awaited<ReturnType<typeof makeServer>>;
let general: string;

beforeAll(async () => {
  h = await startHarness();
  owner = await register(h, 'host');
  alice = await register(h, 'alice');
  bob = await register(h, 'bob');
  srv = await makeServer(h, owner);
  general = srv.channels.general!;
  await joinVia(h, owner, general, alice);
  await joinVia(h, owner, general, bob);
});
afterAll(async () => h.close());
beforeEach(() => h.ctx.limiter.reset());

const send = (u: TestUser, channelId: string, content: string, extra: Record<string, unknown> = {}) =>
  call(h, 'POST', `/channels/${channelId}/messages`, u.token, { content, ...extra });

describe('messages', () => {
  it('sends, lists in order and paginates', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push((await send(alice, general, `message ${i}`)).body.id);
    const page = await call(h, 'GET', `/channels/${general}/messages?limit=3`, bob.token);
    expect(page.body.map((m: any) => m.content)).toEqual(['message 4', 'message 3', 'message 2']);
    const older = await call(h, 'GET', `/channels/${general}/messages?limit=3&before=${ids[2]}`, bob.token);
    expect(older.body.map((m: any) => m.content).slice(0, 2)).toEqual(['message 1', 'message 0']);
    const around = await call(h, 'GET', `/channels/${general}/messages?limit=3&around=${ids[2]}`, bob.token);
    expect(around.body.map((m: any) => m.id)).toContain(ids[2]);
  });

  it('rejects empty and oversized messages', async () => {
    expect((await send(alice, general, '   ')).status).toBe(400);
    expect((await send(alice, general, 'x'.repeat(4001))).status).toBe(400);
  });

  it('only the author can edit; moderators can delete; the author can delete', async () => {
    const m = await send(alice, general, 'original');
    expect((await call(h, 'PATCH', `/channels/${general}/messages/${m.body.id}`, bob.token, { content: 'hacked' })).status).toBe(403);
    expect((await call(h, 'PATCH', `/channels/${general}/messages/${m.body.id}`, owner.token, { content: 'hacked' })).status).toBe(403);
    const edited = await call(h, 'PATCH', `/channels/${general}/messages/${m.body.id}`, alice.token, { content: 'edited' });
    expect(edited.body.content).toBe('edited');
    expect(edited.body.editedAt).toBeTruthy();
    expect((await call(h, 'DELETE', `/channels/${general}/messages/${m.body.id}`, bob.token)).status).toBe(403);
    expect((await call(h, 'DELETE', `/channels/${general}/messages/${m.body.id}`, alice.token)).status).toBe(204);
    const m2 = await send(alice, general, 'rule breaking');
    expect((await call(h, 'DELETE', `/channels/${general}/messages/${m2.body.id}?reason=spam`, owner.token)).status).toBe(204);
    expect((await call(h, 'GET', `/channels/${general}/messages/${m2.body.id}`, bob.token)).status).toBe(404);
    // A moderator deletion leaves an audit entry and tells the author why.
    const audit = await call(h, 'GET', `/servers/${srv.id}/audit-log?action=message_delete`, owner.token);
    expect(audit.body[0].reason).toBe('spam');
    const notes = await call(h, 'GET', '/notifications', alice.token);
    expect(notes.body.some((n: any) => n.type === 'moderation' && n.data.action === 'message_delete')).toBe(true);
  });

  it('reactions: add, count, list and remove; invalid emoji rejected', async () => {
    const m = await send(alice, general, 'react to me');
    const url = `/channels/${general}/messages/${m.body.id}/reactions/${encodeURIComponent('👍')}`;
    expect((await call(h, 'PUT', url, bob.token)).status).toBe(204);
    expect((await call(h, 'PUT', url, owner.token)).status).toBe(204);
    expect((await call(h, 'PUT', url, owner.token)).status).toBe(204); // idempotent
    const got = await call(h, 'GET', `/channels/${general}/messages/${m.body.id}`, bob.token);
    expect(got.body.reactions).toEqual([{ emoji: '👍', count: 2, me: true }]);
    const users = await call(h, 'GET', url, alice.token);
    expect(users.body.map((u: any) => u.id).sort()).toEqual([bob.id, owner.id].sort());
    expect((await call(h, 'DELETE', url, bob.token)).status).toBe(204);
    // Removing someone else's reaction needs Manage messages.
    expect((await call(h, 'DELETE', `${url}?userId=${owner.id}`, alice.token)).status).toBe(403);
    expect((await call(h, 'PUT', `/channels/${general}/messages/${m.body.id}/reactions/notanemoji`, bob.token)).status).toBe(400);
  });

  it('pins need Manage messages', async () => {
    const m = await send(alice, general, 'pin me');
    expect((await call(h, 'PUT', `/channels/${general}/pins/${m.body.id}`, alice.token)).status).toBe(403);
    expect((await call(h, 'PUT', `/channels/${general}/pins/${m.body.id}`, owner.token)).status).toBe(204);
    const pins = await call(h, 'GET', `/channels/${general}/pins`, bob.token);
    expect(pins.body.map((p: any) => p.id)).toContain(m.body.id);
  });

  it('replies notify the original author unless they opt out', async () => {
    const m = await send(alice, general, 'question?');
    const r = await send(bob, general, 'answer', { replyToId: m.body.id });
    expect(r.body.type).toBe('reply');
    expect(r.body.replyTo.id).toBe(m.body.id);
    await h.ctx.idle();
    const notes = await call(h, 'GET', '/notifications?type=mentions', alice.token);
    expect(notes.body.find((n: any) => n.message?.id === r.body.id)?.type).toBe('reply');
    const quiet = await send(bob, general, 'quiet answer', { replyToId: m.body.id, replyMention: false });
    await h.ctx.idle();
    const notes2 = await call(h, 'GET', '/notifications?type=mentions', alice.token);
    expect(notes2.body.some((n: any) => n.message?.id === quiet.body.id)).toBe(false);
  });

  it('mentions notify only people who can see the channel', async () => {
    const hidden = await call(h, 'POST', `/servers/${srv.id}/channels`, owner.token, { name: 'owners-only', type: 'text', private: true });
    const m = await send(owner, hidden.body.id, `hey <@${alice.id}>`);
    expect(m.status).toBe(201);
    await h.ctx.idle();
    const notes = await call(h, 'GET', '/notifications', alice.token);
    expect(notes.body.some((n: any) => n.message?.id === m.body.id)).toBe(false);
    const visible = await send(owner, general, `hey <@${alice.id}>`);
    await h.ctx.idle();
    const notes2 = await call(h, 'GET', '/notifications', alice.token);
    expect(notes2.body.some((n: any) => n.message?.id === visible.body.id && n.type === 'mention')).toBe(true);
  });

  it('@everyone only pings when the sender has permission', async () => {
    const plain = await send(alice, general, '@everyone look');
    expect(plain.status).toBe(201);
    expect(plain.body.mentionEveryone).toBe(false);
    const loud = await send(owner, general, '@everyone look');
    expect(loud.body.mentionEveryone).toBe(true);
    await h.ctx.idle();
    const notes = await call(h, 'GET', '/notifications', bob.token);
    expect(notes.body.some((n: any) => n.message?.id === loud.body.id)).toBe(true);
    expect(notes.body.some((n: any) => n.message?.id === plain.body.id)).toBe(false);
  });

  it('respects muted channels', async () => {
    await call(h, 'PUT', `/notification-overrides/${general}`, bob.token, { muteSeconds: -1 });
    const m = await send(alice, general, `<@${bob.id}> are you there`);
    await h.ctx.idle();
    // A direct mention still lands in Activity, but no push is sent for a muted channel.
    const pushes = h.push.sent.filter((p) => JSON.stringify(p).includes(m.body.id));
    expect(pushes).toHaveLength(0);
    await call(h, 'PUT', `/notification-overrides/${general}`, bob.token, { muteSeconds: null });
  });

  it('enforces slowmode for members but not moderators', async () => {
    const ch = await call(h, 'POST', `/servers/${srv.id}/channels`, owner.token, { name: 'slow', type: 'text', slowmode: 30 });
    expect((await send(alice, ch.body.id, 'one')).status).toBe(201);
    const second = await send(alice, ch.body.id, 'two');
    expect(second.status).toBe(429);
    expect(second.body.error.retryAfter).toBeGreaterThan(0);
    expect((await send(owner, ch.body.id, 'a')).status).toBe(201);
    expect((await send(owner, ch.body.id, 'b')).status).toBe(201);
  });

  it('rate limits bursts and blocks repeated spam', async () => {
    const spammer = await register(h);
    await joinVia(h, owner, general, spammer);
    h.ctx.limiter.reset();
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await send(spammer, general, `buy now ${i}`)).status;
    expect(last).toBe(429);
    h.ctx.limiter.reset();
    const results: string[] = [];
    for (let i = 0; i < 4; i++) {
      h.ctx.limiter.reset();
      const r = await send(spammer, general, 'exact same text');
      results.push(r.status === 201 ? 'ok' : r.body.error.message);
    }
    expect(results.slice(0, 3)).toEqual(['ok', 'ok', 'ok']);
    expect(results[3]).toMatch(/same message/);
  });

  it('caps mentions per message', async () => {
    const many = Array.from({ length: 31 }, (_, i) => `<@${(BigInt(alice.id) + BigInt(i + 1000)).toString()}>`).join(' ');
    expect((await send(alice, general, many)).status).toBe(400);
  });

  it('tracks read state and mention counts', async () => {
    await call(h, 'POST', `/channels/${general}/ack`, bob.token, {});
    await send(alice, general, `<@${bob.id}> one`);
    await send(alice, general, `<@${bob.id}> two`);
    await h.ctx.idle();
    const gw = await GatewayClient.connect(h, bob.token);
    const rs = gw.ready.readStates.find((r: any) => r.channelId === general);
    expect(rs.mentionCount).toBe(2);
    await call(h, 'POST', `/channels/${general}/ack`, bob.token, {});
    const upd = await gw.waitFor('READ_STATE_UPDATE', (d) => d.channelId === general);
    expect(upd.d.mentionCount).toBe(0);
    gw.close();
  });

  it('search only returns messages from channels you can read', async () => {
    const secret = await call(h, 'POST', `/servers/${srv.id}/channels`, owner.token, { name: 'secret', type: 'text', private: true });
    await send(owner, secret.body.id, 'pineapple plans');
    await send(owner, general, 'pineapple party');
    const asBob = await call(h, 'GET', `/servers/${srv.id}/search?q=pineapple`, bob.token);
    expect(asBob.body.messages.map((m: any) => m.content)).toEqual(['pineapple party']);
    const asOwner = await call(h, 'GET', `/servers/${srv.id}/search?q=pineapple`, owner.token);
    expect(asOwner.body.total).toBe(2);
    expect((await call(h, 'GET', `/channels/${secret.body.id}/search?q=pineapple`, bob.token)).status).toBe(404);
  });

  it('bulk delete requires Manage messages', async () => {
    const a = await send(alice, general, 'bulk a');
    const b = await send(alice, general, 'bulk b');
    expect((await call(h, 'POST', `/channels/${general}/messages/bulk-delete`, bob.token, { ids: [a.body.id, b.body.id] })).status).toBe(403);
    const ok = await call(h, 'POST', `/channels/${general}/messages/bulk-delete`, owner.token, { ids: [a.body.id, b.body.id] });
    expect(ok.body.deleted).toBe(2);
  });
});

describe('real-time delivery', () => {
  it('delivers messages, edits, reactions and typing to members', async () => {
    const gw = await GatewayClient.connect(h, bob.token);
    const m = await send(alice, general, 'live!');
    const created = await gw.waitFor('MESSAGE_CREATE', (d) => d.id === m.body.id);
    expect(created.d.author.id).toBe(alice.id);
    await call(h, 'PATCH', `/channels/${general}/messages/${m.body.id}`, alice.token, { content: 'live (edited)' });
    await gw.waitFor('MESSAGE_UPDATE', (d) => d.id === m.body.id && d.content === 'live (edited)');
    await call(h, 'PUT', `/channels/${general}/messages/${m.body.id}/reactions/${encodeURIComponent('🎉')}`, owner.token);
    await gw.waitFor('REACTION_ADD', (d) => d.messageId === m.body.id && d.userId === owner.id);
    await call(h, 'POST', `/channels/${general}/typing`, alice.token);
    await gw.waitFor('TYPING_START', (d) => d.userId === alice.id && d.channelId === general);
    await call(h, 'DELETE', `/channels/${general}/messages/${m.body.id}`, alice.token);
    await gw.waitFor('MESSAGE_DELETE', (d) => d.id === m.body.id);
    gw.close();
  });

  it('never sends private-channel messages to members who cannot see them', async () => {
    const gw = await GatewayClient.connect(h, bob.token);
    const priv = await call(h, 'POST', `/servers/${srv.id}/channels`, owner.token, { name: 'mods', type: 'text', private: true });
    const m = await send(owner, priv.body.id, 'mod chat');
    const control = await send(owner, general, 'public chat');
    await gw.waitFor('MESSAGE_CREATE', (d) => d.id === control.body.id);
    expect(gw.has('MESSAGE_CREATE', (d) => d.id === m.body.id)).toBe(false);
    expect(gw.has('CHANNEL_CREATE', (d) => d.id === priv.body.id)).toBe(false);
    gw.close();
  });

  it('pushes permission changes so clients resync', async () => {
    const gw = await GatewayClient.connect(h, bob.token);
    const ch = await call(h, 'POST', `/servers/${srv.id}/channels`, owner.token, { name: 'reveal', type: 'text', private: true });
    await call(h, 'PUT', `/channels/${ch.body.id}/permissions/${bob.id}`, owner.token, { type: 'member', allow: (Permission.VIEW_CHANNEL | Permission.READ_HISTORY | Permission.SEND_MESSAGES).toString(), deny: '0' });
    const resync = await gw.waitFor('SERVER_RESYNC', (d) => d.server.id === srv.id && d.channels.some((c: any) => c.id === ch.body.id));
    expect(resync).toBeTruthy();
    gw.close();
  });

  it('reports presence and hides invisible users', async () => {
    const watcher = await GatewayClient.connect(h, bob.token);
    const aliceGw = await GatewayClient.connect(h, alice.token);
    await watcher.waitFor('PRESENCE_UPDATE', (d) => d.userId === alice.id && d.status === 'online');
    await call(h, 'PATCH', '/users/@me/status', alice.token, { status: 'invisible' });
    await watcher.waitFor('PRESENCE_UPDATE', (d) => d.userId === alice.id && d.status === 'offline');
    const members = await call(h, 'GET', `/servers/${srv.id}/members`, bob.token);
    expect(members.body.find((m: any) => m.user.id === alice.id).status).toBe('offline');
    await call(h, 'PATCH', '/users/@me/status', alice.token, { status: 'online' });
    aliceGw.close();
    watcher.close();
  });

  it('closes the socket when the session is revoked', async () => {
    const u = await register(h);
    const gw = await GatewayClient.connect(h, u.token);
    await call(h, 'POST', '/auth/logout', u.token);
    await sleep(100);
    expect((gw as any).ws.readyState).toBeGreaterThanOrEqual(2);
  });
});
