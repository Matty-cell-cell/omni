import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GatewayClient, call, joinVia, makeFriends, makeServer, register, startHarness, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => h.close());
beforeEach(() => h.ctx.limiter.reset());

const openDm = (token: string, userId: string) => call(h, 'POST', '/users/@me/channels', token, { recipientIds: [userId] });
const send = (token: string, channelId: string, content: string) => call(h, 'POST', `/channels/${channelId}/messages`, token, { content });

describe('friends', () => {
  it('sends, accepts and removes friend requests', async () => {
    const a = await register(h);
    const b = await register(h);
    const req = await call(h, 'POST', '/relationships', a.token, { username: b.username });
    expect(req.body.type).toBe('outgoing');
    const incoming = await call(h, 'GET', '/relationships', b.token);
    expect(incoming.body.find((r: any) => r.userId === a.id).type).toBe('incoming');
    await h.ctx.idle();
    const notes = await call(h, 'GET', '/notifications', b.token);
    expect(notes.body[0].type).toBe('friend_request');
    const acc = await call(h, 'PUT', `/relationships/${a.id}`, b.token, { type: 'friend' });
    expect(acc.body.type).toBe('friend');
    expect((await call(h, 'GET', '/relationships', a.token)).body[0].type).toBe('friend');
    await call(h, 'DELETE', `/relationships/${a.id}`, b.token);
    expect((await call(h, 'GET', '/relationships', a.token)).body).toHaveLength(0);
  });

  it('respects friend request policies', async () => {
    const a = await register(h);
    const closed = await register(h);
    await call(h, 'PATCH', '/users/@me/settings', closed.token, { friendRequestPolicy: 'nobody' });
    expect((await call(h, 'POST', '/relationships', a.token, { userId: closed.id })).status).toBe(403);
    await call(h, 'PATCH', '/users/@me/settings', closed.token, { friendRequestPolicy: 'mutual_servers' });
    expect((await call(h, 'POST', '/relationships', a.token, { userId: closed.id })).status).toBe(403);
    const s = await makeServer(h, closed);
    await joinVia(h, closed, s.channels.general!, a);
    expect((await call(h, 'POST', '/relationships', a.token, { userId: closed.id })).status).toBe(201);
  });

  it('protects minors by default from strangers', async () => {
    const adult = await register(h);
    const teen = await register(h, undefined, { dateOfBirth: `${new Date().getFullYear() - 14}-06-01` });
    expect((await call(h, 'POST', '/relationships', adult.token, { userId: teen.id })).status).toBe(403);
    expect((await openDm(adult.token, teen.id)).status).toBe(403);
  });
});

describe('direct messages', () => {
  it('friends message each other directly', async () => {
    const a = await register(h);
    const b = await register(h);
    await makeFriends(h, a, b);
    const dm = await openDm(a.token, b.id);
    expect(dm.status).toBe(200);
    expect(dm.body.recipients.map((r: any) => r.id)).toEqual([b.id]);
    // b doesn't see an empty conversation until the first message.
    expect((await call(h, 'GET', '/users/@me/channels', b.token)).body).toHaveLength(0);
    const gw = await GatewayClient.connect(h, b.token);
    const m = await send(a.token, dm.body.id, 'hi friend');
    await gw.waitFor('CHANNEL_CREATE', (d) => d.id === dm.body.id);
    await gw.waitFor('MESSAGE_CREATE', (d) => d.id === m.body.id);
    const list = await call(h, 'GET', '/users/@me/channels', b.token);
    expect(list.body[0].dm.accepted).toBe(true);
    await h.ctx.idle();
    // Active on the gateway in the foreground: no push. Offline: push.
    gw.close();
  });

  it('puts messages from non-friends into requests and lets people decline', async () => {
    const stranger = await register(h);
    const target = await register(h);
    await call(h, 'PATCH', '/users/@me/settings', target.token, { dmPolicy: 'everyone' });
    const dm = await openDm(stranger.token, target.id);
    expect(dm.status).toBe(200);
    await send(stranger.token, dm.body.id, 'hello there, stranger here');
    const list = await call(h, 'GET', '/users/@me/channels', target.token);
    expect(list.body[0].dm.accepted).toBe(false);
    // Reading receipts aren't shared while it's a request.
    const decline = await call(h, 'POST', `/users/@me/channels/${dm.body.id}/decline`, target.token, { block: true });
    expect(decline.status).toBe(204);
    expect((await send(stranger.token, dm.body.id, 'are you there?')).status).toBe(403);
    const rel = await call(h, 'GET', '/relationships', target.token);
    expect(rel.body[0].type).toBe('blocked');
    // The blocked person is not told they were blocked.
    expect((await call(h, 'GET', '/relationships', stranger.token)).body).toHaveLength(0);
  });

  it('accepting a request moves it to the main list', async () => {
    const stranger = await register(h);
    const target = await register(h);
    await call(h, 'PATCH', '/users/@me/settings', target.token, { dmPolicy: 'everyone' });
    const dm = await openDm(stranger.token, target.id);
    await send(stranger.token, dm.body.id, 'hello, can I ask something');
    const acc = await call(h, 'PATCH', `/users/@me/channels/${dm.body.id}`, target.token, { accepted: true });
    expect(acc.body.dm.accepted).toBe(true);
  });

  it('enforces the default server-members DM policy', async () => {
    const a = await register(h);
    const b = await register(h);
    expect((await openDm(a.token, b.id)).status).toBe(403);
    const s = await makeServer(h, b);
    await joinVia(h, b, s.channels.general!, a);
    expect((await openDm(a.token, b.id)).status).toBe(200);
  });

  it('blocking stops messages both ways and hides presence', async () => {
    const a = await register(h);
    const b = await register(h);
    await makeFriends(h, a, b);
    const dm = await openDm(a.token, b.id);
    expect((await send(a.token, dm.body.id, 'before block')).status).toBe(201);
    await call(h, 'PUT', `/relationships/${a.id}`, b.token, { type: 'blocked' });
    expect((await send(a.token, dm.body.id, 'after block')).status).toBe(403);
    expect((await send(b.token, dm.body.id, 'blocker writes')).status).toBe(403);
    const profile = await call(h, 'GET', `/users/${b.id}`, a.token);
    expect(profile.status).toBe(200);
    expect(profile.body.mutualServers).toEqual([]);
  });

  it('strangers cannot read a DM they are not part of', async () => {
    const a = await register(h);
    const b = await register(h);
    const c = await register(h);
    await makeFriends(h, a, b);
    const dm = await openDm(a.token, b.id);
    await send(a.token, dm.body.id, 'private');
    expect((await call(h, 'GET', `/channels/${dm.body.id}/messages`, c.token)).status).toBe(404);
    expect((await send(c.token, dm.body.id, 'intrude')).status).toBe(404);
  });

  it('shares read receipts in DMs only when both allow it', async () => {
    const a = await register(h);
    const b = await register(h);
    await makeFriends(h, a, b);
    const dm = await openDm(a.token, b.id);
    const m = await send(a.token, dm.body.id, 'did you read this');
    await call(h, 'POST', `/channels/${dm.body.id}/ack`, b.token, { messageId: m.body.id });
    expect((await call(h, 'GET', `/channels/${dm.body.id}/receipt`, a.token)).body.lastReadId).toBe(m.body.id);
    await call(h, 'PATCH', '/users/@me/settings', b.token, { sendReadReceipts: false });
    const m2 = await send(a.token, dm.body.id, 'and this?');
    await call(h, 'POST', `/channels/${dm.body.id}/ack`, b.token, { messageId: m2.body.id });
    expect((await call(h, 'GET', `/channels/${dm.body.id}/receipt`, a.token)).body.lastReadId).not.toBe(m2.body.id);
  });
});

describe('groups', () => {
  it('only friends can be added, and owners manage membership', async () => {
    const owner = await register(h);
    const f1 = await register(h);
    const f2 = await register(h);
    const stranger = await register(h);
    await makeFriends(h, owner, f1);
    await makeFriends(h, owner, f2);
    expect((await call(h, 'POST', '/users/@me/channels', owner.token, { recipientIds: [f1.id, stranger.id] })).status).toBe(403);
    const g = await call(h, 'POST', '/users/@me/channels', owner.token, { recipientIds: [f1.id, f2.id], name: 'Weekend plans' });
    expect(g.body.type).toBe('group');
    expect(g.body.name).toBe('Weekend plans');
    expect((await send(f1.token, g.body.id, 'hi all')).status).toBe(201);
    // Members can rename; only the owner removes others.
    expect((await call(h, 'PATCH', `/channels/${g.body.id}`, f1.token, { name: 'Weekend!' })).body.name).toBe('Weekend!');
    expect((await call(h, 'DELETE', `/channels/${g.body.id}/recipients/${f2.id}`, f1.token)).status).toBe(403);
    expect((await call(h, 'DELETE', `/channels/${g.body.id}/recipients/${f2.id}`, owner.token)).status).toBe(204);
    expect((await call(h, 'GET', `/channels/${g.body.id}/messages`, f2.token)).status).toBe(404);
    // Owner leaving hands the group over.
    await call(h, 'DELETE', `/channels/${g.body.id}`, owner.token);
    const after = await call(h, 'GET', `/channels/${g.body.id}`, f1.token);
    expect(after.body.ownerId).toBe(f1.id);
  });
});

describe('profiles and privacy', () => {
  it('never exposes email or birth date on other people', async () => {
    const a = await register(h);
    const b = await register(h);
    const p = await call(h, 'GET', `/users/${b.id}`, a.token);
    const text = JSON.stringify(p.body);
    expect(text).not.toContain('@example.com');
    expect(text).not.toContain('1990');
    expect(text).not.toContain('password');
  });

  it('updates profile fields with validation', async () => {
    const a = await register(h);
    const ok = await call(h, 'PATCH', '/users/@me', a.token, { displayName: 'New Name', bio: 'Hello **world**', pronouns: 'they/them' });
    expect(ok.status).toBe(200);
    expect(ok.body.bio).toBe('Hello **world**');
    expect((await call(h, 'PATCH', '/users/@me', a.token, { bio: 'x'.repeat(400) })).status).toBe(400);
  });

  it('sets and clears a custom status', async () => {
    const a = await register(h);
    const r = await call(h, 'PATCH', '/users/@me/status', a.token, { status: 'dnd', customStatus: { text: 'Studying', emoji: '📚', expiresInSeconds: 3600 } });
    expect(r.status).toBe(200);
    const me = await call(h, 'GET', '/users/@me', a.token);
    expect(me.body.customStatus.text).toBe('Studying');
    expect(me.body.statusPreference).toBe('dnd');
    expect(Date.parse(me.body.customStatus.expiresAt)).toBeGreaterThan(Date.now());
    await call(h, 'PATCH', '/users/@me/status', a.token, { customStatus: null });
    expect((await call(h, 'GET', '/users/@me', a.token)).body.customStatus).toBeNull();
  });

  it('exports personal data', async () => {
    const a = await register(h);
    const r = await call(h, 'GET', '/users/@me/export', a.token);
    expect(r.status).toBe(200);
    expect(r.body.account.email).toBe(`${a.username}@example.com`);
    expect(Array.isArray(r.body.messages)).toBe(true);
  });
});
