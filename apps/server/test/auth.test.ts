import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hotp } from '../src/lib/totp';
import { call, register, startHarness, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => h.close());

describe('registration', () => {
  it('rejects people under 13 with a clear message', async () => {
    const dob = new Date();
    dob.setFullYear(dob.getFullYear() - 12);
    const res = await call(h, 'POST', '/auth/register', null, {
      email: 'kid@example.com', username: 'kid', password: 'a perfectly fine password', dateOfBirth: dob.toISOString().slice(0, 10),
    });
    expect(res.status).toBe(400);
    expect(res.body.error.fields.dateOfBirth).toMatch(/at least 13/);
  });

  it('marks 13–17 year olds as minors with safer defaults', async () => {
    const dob = new Date();
    dob.setFullYear(dob.getFullYear() - 15);
    const res = await call(h, 'POST', '/auth/register', null, {
      email: 'teen@example.com', username: 'teen', password: 'a perfectly fine password', dateOfBirth: dob.toISOString().slice(0, 10),
    });
    expect(res.status).toBe(201);
    expect(res.body.user.isMinor).toBe(true);
    const settings = await call(h, 'GET', '/users/@me/settings', res.body.accessToken);
    expect(settings.body.dmPolicy).toBe('friends');
    expect(settings.body.friendRequestPolicy).toBe('mutual_servers');
    // The birth date itself is never part of the public user.
    expect(JSON.stringify(res.body.user)).not.toContain(dob.toISOString().slice(0, 10));
  });

  it('validates usernames, passwords and duplicates', async () => {
    const weak = await call(h, 'POST', '/auth/register', null, { email: 'w@example.com', username: 'weakling', password: 'short', dateOfBirth: '1990-01-01' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.fields.password).toBeTruthy();
    const bad = await call(h, 'POST', '/auth/register', null, { email: 'b@example.com', username: 'Bad Name!', password: 'a perfectly fine password', dateOfBirth: '1990-01-01' });
    expect(bad.body.error.fields.username).toBeTruthy();
    await register(h, 'dupe');
    h.ctx.limiter.reset();
    const dupe = await call(h, 'POST', '/auth/register', null, { email: 'other@example.com', username: 'DUPE', password: 'a perfectly fine password', dateOfBirth: '1990-01-01' });
    expect(dupe.status).toBe(409);
  });
});

describe('sessions', () => {
  it('logs in with username or email and rejects wrong passwords', async () => {
    const u = await register(h, 'login_user');
    expect((await call(h, 'POST', '/auth/login', null, { login: 'login_user', password: u.password })).status).toBe(200);
    expect((await call(h, 'POST', '/auth/login', null, { login: 'login_user@example.com', password: u.password })).status).toBe(200);
    const wrong = await call(h, 'POST', '/auth/login', null, { login: 'login_user', password: 'nope nope nope' });
    expect(wrong.status).toBe(401);
  });

  it('locks out brute force attempts', async () => {
    const u = await register(h, 'brute');
    let last = 0;
    for (let i = 0; i < 10; i++) last = (await call(h, 'POST', '/auth/login', null, { login: u.username, password: 'wrong password!' })).status;
    expect(last).toBe(429);
  });

  it('rotates refresh tokens and ends the session when an old one is reused', async () => {
    const u = await register(h, 'rotator');
    const r1 = await call(h, 'POST', '/auth/refresh', null, { refreshToken: u.refreshToken });
    expect(r1.status).toBe(200);
    const r2 = await call(h, 'POST', '/auth/refresh', null, { refreshToken: r1.body.refreshToken });
    expect(r2.status).toBe(200);
    // The first token is now two rotations old: treated as stolen.
    await h.ctx.sql`UPDATE sessions SET rotated_at = now() - interval '1 minute'`;
    const reuse = await call(h, 'POST', '/auth/refresh', null, { refreshToken: u.refreshToken });
    expect(reuse.status).toBe(401);
    const after = await call(h, 'POST', '/auth/refresh', null, { refreshToken: r2.body.refreshToken });
    expect(after.status).toBe(401);
  });

  it('logout revokes the access token immediately', async () => {
    const u = await register(h, 'leaver');
    expect((await call(h, 'GET', '/users/@me', u.token)).status).toBe(200);
    expect((await call(h, 'POST', '/auth/logout', u.token)).status).toBe(204);
    expect((await call(h, 'GET', '/users/@me', u.token)).status).toBe(401);
  });

  it('lists and revokes other devices', async () => {
    const u = await register(h, 'devices');
    const second = await call(h, 'POST', '/auth/login', null, { login: u.username, password: u.password, deviceName: 'Tablet' });
    const list = await call(h, 'GET', '/auth/sessions', u.token);
    expect(list.body).toHaveLength(2);
    const other = list.body.find((s: any) => !s.current);
    expect(other.deviceName).toBe('Tablet');
    await call(h, 'DELETE', `/auth/sessions/${other.id}`, u.token);
    expect((await call(h, 'GET', '/users/@me', second.body.accessToken)).status).toBe(401);
  });
});

describe('recovery and verification', () => {
  it('resets a password with an emailed token and signs out everywhere', async () => {
    const u = await register(h, 'forgetful');
    const res = await call(h, 'POST', '/auth/password/forgot', null, { email: 'forgetful@example.com' });
    expect(res.status).toBe(202);
    // Unknown emails get the same answer.
    expect((await call(h, 'POST', '/auth/password/forgot', null, { email: 'nobody@example.com' })).status).toBe(202);
    await h.ctx.idle();
    const mail = h.ctx.mailer.outbox.filter((m) => m.to === 'forgetful@example.com' && m.subject.includes('Reset')).pop()!;
    const token = /code into the app: (\S+)/.exec(mail.text)![1]!;
    expect((await call(h, 'POST', '/auth/password/reset', null, { token, password: 'a brand new passphrase' })).status).toBe(204);
    expect((await call(h, 'GET', '/users/@me', u.token)).status).toBe(401);
    expect((await call(h, 'POST', '/auth/login', null, { login: u.username, password: 'a brand new passphrase' })).status).toBe(200);
    // Tokens are single use.
    expect((await call(h, 'POST', '/auth/password/reset', null, { token, password: 'another new passphrase' })).status).toBe(400);
  });

  it('verifies email addresses', async () => {
    const u = await register(h, 'verifier');
    await h.ctx.idle();
    const mail = h.ctx.mailer.outbox.filter((m) => m.to === 'verifier@example.com').pop()!;
    const token = /code into the app: (\S+)/.exec(mail.text)![1]!;
    expect((await call(h, 'POST', '/auth/email/verify', null, { token })).status).toBe(200);
    expect((await call(h, 'GET', '/users/@me', u.token)).body.emailVerified).toBe(true);
  });

  it('supports authenticator-app two-factor sign in with backup codes', async () => {
    const u = await register(h, 'twofactor');
    const setup = await call(h, 'POST', '/users/@me/totp/setup', u.token);
    const code = hotp(setup.body.secret, Math.floor(Date.now() / 30_000));
    const enable = await call(h, 'POST', '/users/@me/totp/enable', u.token, { code });
    expect(enable.body.backupCodes).toHaveLength(10);
    h.ctx.limiter.reset();
    const login = await call(h, 'POST', '/auth/login', null, { login: u.username, password: u.password });
    expect(login.body.mfaRequired).toBe(true);
    const bad = await call(h, 'POST', '/auth/mfa', null, { ticket: login.body.ticket, code: '000000' });
    expect(bad.status).toBe(401);
    const ok = await call(h, 'POST', '/auth/mfa', null, { ticket: login.body.ticket, code: enable.body.backupCodes[0] });
    expect(ok.status).toBe(200);
    expect(ok.body.accessToken).toBeTruthy();
    // Backup codes work once.
    const again = await call(h, 'POST', '/auth/login', null, { login: u.username, password: u.password });
    const reuse = await call(h, 'POST', '/auth/mfa', null, { ticket: again.body.ticket, code: enable.body.backupCodes[0] });
    expect(reuse.status).toBe(401);
  });

  it('changes password, username and email with the current password', async () => {
    const u = await register(h, 'changer');
    expect((await call(h, 'PATCH', '/users/@me/username', u.token, { username: 'changed', password: 'wrong password here' })).status).toBe(400);
    const ok = await call(h, 'PATCH', '/users/@me/username', u.token, { username: 'changed', password: u.password });
    expect(ok.body.username).toBe('changed');
    const pw = await call(h, 'PATCH', '/users/@me/password', u.token, { currentPassword: u.password, newPassword: 'my new long passphrase' });
    expect(pw.status).toBe(204);
    const email = await call(h, 'PATCH', '/users/@me/email', u.token, { email: 'changed@example.org', password: 'my new long passphrase' });
    expect(email.body.email).toBe('changed@example.org');
    expect(email.body.emailVerified).toBe(false);
  });

  it('deletes accounts but refuses while they still own servers', async () => {
    const u = await register(h, 'deleter');
    const s = await call(h, 'POST', '/servers', u.token, { name: 'Mine' });
    const blocked = await call(h, 'POST', '/users/@me/delete', u.token, { password: u.password });
    expect(blocked.status).toBe(400);
    await call(h, 'POST', `/servers/${s.body.server.id}/delete`, u.token, { confirmName: 'Mine' });
    expect((await call(h, 'POST', '/users/@me/delete', u.token, { password: u.password })).status).toBe(204);
    expect((await call(h, 'POST', '/auth/login', null, { login: 'deleter', password: u.password })).status).toBe(401);
  });
});
