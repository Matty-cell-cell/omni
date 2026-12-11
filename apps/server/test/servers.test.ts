import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Permission } from '@omni/shared';
import { call, joinVia, makeServer, register, startHarness, type Harness, type TestUser } from './helpers';

let h: Harness;
let owner: TestUser;
let member: TestUser;
let outsider: TestUser;
let srv: Awaited<ReturnType<typeof makeServer>>;

beforeAll(async () => {
  h = await startHarness();
  owner = await register(h, 'owner');
  member = await register(h, 'member');
  outsider = await register(h, 'outsider');
  srv = await makeServer(h, owner, 'community');
  await joinVia(h, owner, srv.channels.general!, member);
});
afterAll(async () => h.close());

describe('servers and invites', () => {
  it('creates servers from templates with an @everyone role', () => {
    expect(srv.snapshot.server.ownerId).toBe(owner.id);
    expect(Object.keys(srv.channels)).toEqual(expect.arrayContaining(['welcome', 'rules', 'general', 'help', 'showcase', 'Lounge']));
    expect(srv.snapshot.roles.find((r: any) => r.isDefault).id).toBe(srv.id);
  });

  it('previews invites without signing in, and only shows public information', async () => {
    const inv = await call(h, 'POST', `/channels/${srv.channels.general}/invites`, owner.token, { maxAge: 3600, maxUses: 1 });
    expect(inv.status).toBe(201);
    const preview = await call(h, 'GET', `/invites/${inv.body.code}`, null);
    expect(preview.status).toBe(200);
    expect(preview.body.server.name).toBe('Test server');
    expect(preview.body.server.memberCount).toBe(2);
    expect(JSON.stringify(preview.body)).not.toContain('example.com');
    // One use only.
    const a = await register(h);
    const b = await register(h);
    expect((await call(h, 'POST', `/invites/${inv.body.code}`, a.token)).status).toBe(200);
    expect((await call(h, 'POST', `/invites/${inv.body.code}`, b.token)).status).toBe(404);
  });

  it('rejects invite expiry values outside the offered set', async () => {
    const bad = await call(h, 'POST', `/channels/${srv.channels.general}/invites`, owner.token, { maxAge: 1234 });
    expect(bad.status).toBe(400);
  });

  it('hides servers from non-members entirely', async () => {
    expect((await call(h, 'GET', `/servers/${srv.id}`, outsider.token)).status).toBe(404);
    expect((await call(h, 'GET', `/channels/${srv.channels.general}/messages`, outsider.token)).status).toBe(404);
    expect((await call(h, 'POST', `/channels/${srv.channels.general}/messages`, outsider.token, { content: 'hi' })).status).toBe(404);
    expect((await call(h, 'GET', `/servers/${srv.id}/members`, outsider.token)).status).toBe(404);
  });

  it('does not let members join private servers through discovery', async () => {
    expect((await call(h, 'POST', `/servers/${srv.id}/join`, outsider.token)).status).toBe(404);
  });

  it('requires public visibility and a description to be listed in Discover', async () => {
    const r = await call(h, 'PATCH', `/servers/${srv.id}`, owner.token, { discoverable: true });
    expect(r.status).toBe(400);
    const ok = await call(h, 'PATCH', `/servers/${srv.id}`, owner.token, { visibility: 'public', description: 'A friendly place for tests.', discoverable: true, category: 'tech', tags: ['testing'] });
    expect(ok.status).toBe(200);
    expect(ok.body.discoverable).toBe(true);
    const found = await call(h, 'GET', '/discover?q=friendly', outsider.token);
    expect(found.body.servers.map((s: any) => s.id)).toContain(srv.id);
    const byTag = await call(h, 'GET', '/discover?tag=testing', outsider.token);
    expect(byTag.body.servers).toHaveLength(1);
    // Public servers can now be joined straight from Discover.
    const join = await call(h, 'POST', `/servers/${srv.id}/join`, outsider.token);
    expect(join.status).toBe(200);
    await call(h, 'POST', `/servers/${srv.id}/leave`, outsider.token);
  });

  it('only lets people with Manage server change settings', async () => {
    expect((await call(h, 'PATCH', `/servers/${srv.id}`, member.token, { name: 'Hijacked' })).status).toBe(403);
  });

  it('requires the exact name to delete, and only the owner can delete', async () => {
    const s = await makeServer(h, owner);
    await joinVia(h, owner, s.channels.general!, member);
    expect((await call(h, 'POST', `/servers/${s.id}/delete`, member.token, { confirmName: 'Test server' })).status).toBe(403);
    expect((await call(h, 'POST', `/servers/${s.id}/delete`, owner.token, { confirmName: 'wrong' })).status).toBe(400);
    expect((await call(h, 'POST', `/servers/${s.id}/delete`, owner.token, { confirmName: 'Test server' })).status).toBe(204);
    expect((await call(h, 'GET', `/servers/${s.id}`, member.token)).status).toBe(404);
  });

  it('transfers ownership with password confirmation', async () => {
    const s = await makeServer(h, owner);
    await joinVia(h, owner, s.channels.general!, member);
    expect((await call(h, 'POST', `/servers/${s.id}/transfer`, owner.token, { userId: member.id, password: 'not my password' })).status).toBe(400);
    expect((await call(h, 'POST', `/servers/${s.id}/transfer`, owner.token, { userId: member.id, password: owner.password })).status).toBe(204);
    const snap = await call(h, 'GET', `/servers/${s.id}`, member.token);
    expect(snap.body.server.ownerId).toBe(member.id);
    // The old owner is now a regular member.
    expect((await call(h, 'PATCH', `/servers/${s.id}`, owner.token, { name: 'Mine again' })).status).toBe(403);
  });

  it('the owner cannot leave without transferring first', async () => {
    expect((await call(h, 'POST', `/servers/${srv.id}/leave`, owner.token)).status).toBe(400);
  });
});

describe('channel permissions', () => {
  it('keeps announcement channels read-only for members', async () => {
    const r = await call(h, 'POST', `/channels/${srv.channels.welcome}/messages`, member.token, { content: 'hello' });
    expect(r.status).toBe(403);
    expect((await call(h, 'POST', `/channels/${srv.channels.welcome}/messages`, owner.token, { content: 'Welcome!' })).status).toBe(201);
  });

  it('hides private channels from everyone without access (404, not 403)', async () => {
    const role = await call(h, 'POST', `/servers/${srv.id}/roles`, owner.token, { name: 'Staff' });
    const ch = await call(h, 'POST', `/servers/${srv.id}/channels`, owner.token, { name: 'staff-room', type: 'text', private: true, allowedRoleIds: [role.body.id] });
    expect(ch.status).toBe(201);
    expect((await call(h, 'GET', `/channels/${ch.body.id}`, member.token)).status).toBe(404);
    expect((await call(h, 'GET', `/channels/${ch.body.id}/messages`, member.token)).status).toBe(404);
    const snap = await call(h, 'GET', `/servers/${srv.id}`, member.token);
    expect(snap.body.channels.map((c: any) => c.id)).not.toContain(ch.body.id);
    // Giving the role reveals it.
    await call(h, 'PATCH', `/servers/${srv.id}/members/${member.id}`, owner.token, { roles: [role.body.id] });
    expect((await call(h, 'GET', `/channels/${ch.body.id}/messages`, member.token)).status).toBe(200);
    await call(h, 'PATCH', `/servers/${srv.id}/members/${member.id}`, owner.token, { roles: [] });
    expect((await call(h, 'GET', `/channels/${ch.body.id}/messages`, member.token)).status).toBe(404);
  });

  it('applies member overwrites over role overwrites', async () => {
    const ch = await call(h, 'POST', `/servers/${srv.id}/channels`, owner.token, { name: 'quiet', type: 'text' });
    await call(h, 'PUT', `/channels/${ch.body.id}/permissions/${srv.id}`, owner.token, { type: 'role', allow: '0', deny: Permission.SEND_MESSAGES.toString() });
    expect((await call(h, 'POST', `/channels/${ch.body.id}/messages`, member.token, { content: 'x' })).status).toBe(403);
    await call(h, 'PUT', `/channels/${ch.body.id}/permissions/${member.id}`, owner.token, { type: 'member', allow: Permission.SEND_MESSAGES.toString(), deny: '0' });
    expect((await call(h, 'POST', `/channels/${ch.body.id}/messages`, member.token, { content: 'x' })).status).toBe(201);
  });

  it('refuses server-wide permissions in channel overwrites', async () => {
    const r = await call(h, 'PUT', `/channels/${srv.channels.general}/permissions/${member.id}`, owner.token, { type: 'member', allow: Permission.BAN_MEMBERS.toString(), deny: '0' });
    expect(r.status).toBe(400);
  });

  it('never lets anyone grant permissions they do not hold', async () => {
    const mod = await call(h, 'POST', `/servers/${srv.id}/roles`, owner.token, { name: 'Mod', permissions: (Permission.MANAGE_ROLES | Permission.MANAGE_CHANNELS | Permission.KICK_MEMBERS).toString() });
    await call(h, 'PATCH', `/servers/${srv.id}/members/${member.id}`, owner.token, { roles: [mod.body.id] });
    // Creating a role with Ban members, which the mod does not have.
    const r = await call(h, 'POST', `/servers/${srv.id}/roles`, member.token, { name: 'Sneaky', permissions: Permission.BAN_MEMBERS.toString() });
    expect(r.status).toBe(403);
    // Editing their own top role is not allowed either.
    const self = await call(h, 'PATCH', `/servers/${srv.id}/roles/${mod.body.id}`, member.token, { permissions: Permission.ADMINISTRATOR.toString() });
    expect(self.status).toBe(403);
    // Lower roles they can manage, with only the permissions they have.
    const low = await call(h, 'POST', `/servers/${srv.id}/roles`, member.token, { name: 'Helper', permissions: Permission.KICK_MEMBERS.toString() });
    expect(low.status).toBe(201);
    // And a channel overwrite can't grant Manage messages, which they lack.
    const ow = await call(h, 'PUT', `/channels/${srv.channels.general}/permissions/${member.id}`, member.token, { type: 'member', allow: Permission.MANAGE_MESSAGES.toString(), deny: '0' });
    expect(ow.status).toBe(403);
    // Cannot touch the owner.
    expect((await call(h, 'POST', `/servers/${srv.id}/members/${owner.id}/kick`, member.token, {})).status).toBe(403);
    await call(h, 'PATCH', `/servers/${srv.id}/members/${member.id}`, owner.token, { roles: [] });
  });

  it('hides age-restricted channels from minors', async () => {
    const teen = await register(h, 'teen_member', { dateOfBirth: `${new Date().getFullYear() - 15}-01-01` });
    await joinVia(h, owner, srv.channels.general!, teen);
    const ch = await call(h, 'POST', `/servers/${srv.id}/channels`, owner.token, { name: 'after-dark', type: 'text', ageRestricted: true });
    expect((await call(h, 'GET', `/channels/${ch.body.id}/messages`, teen.token)).status).toBe(404);
    expect((await call(h, 'GET', `/channels/${ch.body.id}/messages`, member.token)).status).toBe(200);
    const snap = await call(h, 'GET', `/servers/${srv.id}`, teen.token);
    expect(snap.body.channels.map((c: any) => c.id)).not.toContain(ch.body.id);
  });

  it('reorders channels and categories', async () => {
    const snap = await call(h, 'GET', `/servers/${srv.id}`, owner.token);
    const cat = snap.body.categories[0].id;
    const r = await call(h, 'PUT', `/servers/${srv.id}/layout`, owner.token, {
      channels: [{ id: srv.channels.general, position: 0, categoryId: cat }],
      categories: [],
    });
    expect(r.status).toBe(204);
    const after = await call(h, 'GET', `/channels/${srv.channels.general}`, owner.token);
    expect(after.body.categoryId).toBe(cat);
    expect((await call(h, 'PUT', `/servers/${srv.id}/layout`, member.token, { channels: [], categories: [] })).status).toBe(403);
  });
});

describe('forums', () => {
  it('creates posts with a starter message and lists them', async () => {
    const post = await call(h, 'POST', `/channels/${srv.channels.help}/threads`, member.token, { title: 'How do roles work?', content: 'I am confused about roles.' });
    expect(post.status).toBe(201);
    expect(post.body.parentId).toBe(srv.channels.help);
    const reply = await call(h, 'POST', `/channels/${post.body.id}/messages`, owner.token, { content: 'Check the settings.' });
    expect(reply.status).toBe(201);
    const list = await call(h, 'GET', `/channels/${srv.channels.help}/threads`, member.token);
    const found = list.body.find((t: any) => t.id === post.body.id);
    expect(found.thread.starter.content).toBe('I am confused about roles.');
    expect(found.thread.messageCount).toBeGreaterThanOrEqual(1);
    // Members can't post plain messages into the forum itself.
    expect((await call(h, 'POST', `/channels/${srv.channels.help}/messages`, member.token, { content: 'hi' })).status).toBe(400);
  });

  it('requires media in media channels', async () => {
    const r = await call(h, 'POST', `/channels/${srv.channels.showcase}/threads`, member.token, { title: 'Look', content: 'no picture' });
    expect(r.status).toBe(400);
  });
});
