import { Limits as L, isValidUsername, normalizeUsername, type AuthResponse, type SessionInfo } from '@omni/shared';
import type { Ctx } from '../context';
import { ApiError, badRequest, conflict, forbidden, rateLimited, unauthorized } from '../lib/errors';
import { randomToken, safeEqual, sha256 } from '../lib/crypto';
import { dummyHash, hashPassword, passwordProblem, verifyPassword } from '../lib/passwords';
import { Limits } from '../lib/ratelimit';
import { ACCESS_TOKEN_TTL_SECONDS, REFRESH_TOKEN_TTL_DAYS, splitRefreshToken } from '../lib/tokens';
import { generateBackupCodes, generateTotpSecret, totpUri, verifyTotp } from '../lib/totp';
import { ageFromBirthDate, defaultSettings, isoReq, toSelfUser, type FullUserRow } from './serialize';
import { getFullUser, pickAvatarColor } from './users';

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

export interface ClientInfo {
  deviceName?: string;
  platform?: string;
  ip: string;
}

function limit(ctx: Ctx, key: string, rule: { capacity: number; windowMs: number }, message?: string) {
  const wait = ctx.limiter.take(key, rule);
  if (wait > 0) throw rateLimited(wait, message);
}

async function createSession(ctx: Ctx, user: FullUserRow, client: ClientInfo): Promise<AuthResponse> {
  const sessionId = ctx.ids.next();
  const secret = randomToken(32);
  await ctx.sql`
    INSERT INTO sessions (id, user_id, refresh_hash, device_name, platform, expires_at)
    VALUES (${sessionId}, ${user.id}, ${sha256(secret)}, ${(client.deviceName ?? '').slice(0, 80)}, ${(client.platform ?? '').slice(0, 20)},
            now() + ${`${REFRESH_TOKEN_TTL_DAYS} days`}::interval)`;
  const accessToken = await ctx.tokens.sign({ userId: user.id, sessionId });
  return { user: toSelfUser(ctx, user), accessToken, refreshToken: `${sessionId}.${secret}`, expiresIn: ACCESS_TOKEN_TTL_SECONDS };
}

// ---- session validation (every authenticated request) ----------------------

const sessionCache = new Map<string, { userId: string; valid: boolean; at: number }>();

export function forgetSession(sessionId: string) {
  sessionCache.delete(sessionId);
}

export async function authenticate(ctx: Ctx, bearer: string | undefined): Promise<{ userId: string; sessionId: string }> {
  if (!bearer) throw unauthorized('Sign in to continue.');
  const token = bearer.startsWith('Bearer ') ? bearer.slice(7) : bearer;
  const claims = await ctx.tokens.verify(token);
  if (!claims) throw unauthorized();
  const cached = sessionCache.get(claims.sessionId);
  if (cached && Date.now() - cached.at < 30_000) {
    if (!cached.valid || cached.userId !== claims.userId) throw unauthorized();
    return claims;
  }
  const [row] = await ctx.sql<{ user_id: string; ok: boolean }[]>`
    SELECT s.user_id, (s.revoked_at IS NULL AND s.expires_at > now() AND u.deleted_at IS NULL AND u.disabled_at IS NULL) AS ok
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ${claims.sessionId}`;
  const valid = !!row && row.ok && row.user_id === claims.userId;
  sessionCache.set(claims.sessionId, { userId: claims.userId, valid, at: Date.now() });
  if (sessionCache.size > 100_000) sessionCache.delete(sessionCache.keys().next().value!);
  if (!valid) throw unauthorized();
  return claims;
}

// ---- registration and login --------------------------------------------------

export interface RegisterInput {
  email: string;
  username: string;
  password: string;
  displayName?: string;
  dateOfBirth: string;
}

export async function register(ctx: Ctx, input: RegisterInput, client: ClientInfo): Promise<AuthResponse> {
  limit(ctx, `register:${client.ip}`, Limits.register, 'Too many accounts created from this network. Try again later.');
  const email = input.email.trim().toLowerCase();
  const username = normalizeUsername(input.username);
  const fields: Record<string, string> = {};
  if (!EMAIL_RE.test(email)) fields.email = 'Enter a valid email address.';
  if (!isValidUsername(username)) fields.username = 'Use 2–32 lowercase letters, numbers, underscores or periods.';
  const pw = passwordProblem(input.password, [username, email.split('@')[0]!]);
  if (pw) fields.password = pw;
  const dob = new Date(`${input.dateOfBirth}T00:00:00Z`);
  if (Number.isNaN(dob.getTime()) || dob.getTime() > Date.now()) fields.dateOfBirth = 'Enter your date of birth.';
  else if (ageFromBirthDate(dob) < L.minimumAge) fields.dateOfBirth = `You need to be at least ${L.minimumAge} to use OMNI.`;
  else if (ageFromBirthDate(dob) > 120) fields.dateOfBirth = 'Enter your real date of birth.';
  if (Object.keys(fields).length) throw new ApiError(400, 'validation', 'Some details need another look.', { fields });

  const displayName = (input.displayName?.trim() || username).slice(0, L.displayNameMax);
  const passwordHash = await hashPassword(input.password);
  const id = ctx.ids.next();
  const isMinor = ageFromBirthDate(dob) < L.adultAge;
  try {
    await ctx.sql`
      INSERT INTO users (id, username, display_name, email, password_hash, date_of_birth, avatar_color, settings)
      VALUES (${id}, ${username}, ${displayName}, ${email}, ${passwordHash}, ${input.dateOfBirth}, ${pickAvatarColor(id)},
              ${ctx.sql.json(defaultSettings(isMinor) as never)})`;
  } catch (e) {
    const msg = String((e as Error).message);
    if (msg.includes('users_username_key')) throw new ApiError(409, 'conflict', 'That username is taken.', { fields: { username: 'That username is taken.' } });
    if (msg.includes('users_email_key')) throw new ApiError(409, 'conflict', 'An account already uses that email.', { fields: { email: 'An account already uses that email. Try signing in.' } });
    throw e;
  }
  const user = await getFullUser(ctx, id);
  await sendVerificationEmail(ctx, user);
  return createSession(ctx, user, client);
}

export type LoginResult = AuthResponse | { mfaRequired: true; ticket: string };

export async function login(ctx: Ctx, input: { login: string; password: string }, client: ClientInfo): Promise<LoginResult> {
  const ident = input.login.trim().toLowerCase().replace(/^@/, '');
  limit(ctx, `login-ip:${client.ip}`, Limits.loginPerIp);
  limit(ctx, `login:${ident}`, Limits.login, 'Too many sign-in attempts for this account. Wait a few minutes, or reset your password.');
  const [user] = await ctx.sql<FullUserRow[]>`
    SELECT * FROM users WHERE (email = ${ident} OR username = ${ident}) AND deleted_at IS NULL LIMIT 1`;
  const ok = user ? await verifyPassword(user.password_hash, input.password) : (await verifyPassword(await dummyHash(), input.password), false);
  if (!user || !ok) throw new ApiError(401, 'unauthorized', 'That email/username and password don’t match.');
  if (user.disabled_at) throw forbidden('This account has been disabled. Contact support if you think this is a mistake.');
  if (user.totp_enabled_at) {
    const ticket = randomToken(24);
    await ctx.sql`
      INSERT INTO auth_tokens (token_hash, user_id, purpose, expires_at) VALUES (${sha256(ticket)}, ${user.id}, 'mfa_ticket', now() + interval '5 minutes')`;
    return { mfaRequired: true, ticket };
  }
  return createSession(ctx, user, client);
}

export async function completeMfa(ctx: Ctx, ticket: string, code: string, client: ClientInfo): Promise<AuthResponse> {
  const [t] = await ctx.sql<{ user_id: string }[]>`
    SELECT user_id FROM auth_tokens WHERE token_hash = ${sha256(ticket)} AND purpose = 'mfa_ticket' AND used_at IS NULL AND expires_at > now()`;
  if (!t) throw new ApiError(401, 'unauthorized', 'That sign-in attempt expired. Start again.');
  limit(ctx, `mfa:${t.user_id}`, Limits.login, 'Too many attempts. Wait a few minutes.');
  const user = await getFullUser(ctx, t.user_id);
  if (!(await checkSecondFactor(ctx, user, code))) throw new ApiError(401, 'unauthorized', 'That code isn’t right. Check your authenticator app.');
  await ctx.sql`UPDATE auth_tokens SET used_at = now() WHERE token_hash = ${sha256(ticket)}`;
  return createSession(ctx, user, client);
}

async function checkSecondFactor(ctx: Ctx, user: FullUserRow & { totp_secret?: string | null; totp_backup_codes?: string[] }, code: string): Promise<boolean> {
  const [secrets] = await ctx.sql<{ totp_secret: string | null; totp_backup_codes: string[] }[]>`
    SELECT totp_secret, totp_backup_codes FROM users WHERE id = ${user.id}`;
  if (!secrets?.totp_secret) return false;
  if (verifyTotp(secrets.totp_secret, code)) return true;
  const hashed = sha256(code.trim().toLowerCase());
  if (secrets.totp_backup_codes.includes(hashed)) {
    await ctx.sql`UPDATE users SET totp_backup_codes = array_remove(totp_backup_codes, ${hashed}) WHERE id = ${user.id}`;
    return true;
  }
  return false;
}

export async function refresh(ctx: Ctx, token: string, ip: string): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
  limit(ctx, `refresh:${ip}`, Limits.refresh);
  const parts = splitRefreshToken(token);
  if (!parts) throw unauthorized();
  const [s] = await ctx.sql<{ user_id: string; refresh_hash: string; previous_refresh_hash: string | null; rotated_at: Date | null; revoked_at: Date | null; expires_at: Date; disabled: boolean }[]>`
    SELECT s.user_id, s.refresh_hash, s.previous_refresh_hash, s.rotated_at, s.revoked_at, s.expires_at,
      (u.deleted_at IS NOT NULL OR u.disabled_at IS NOT NULL) AS disabled
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ${parts.sessionId}`;
  if (!s || s.revoked_at || new Date(s.expires_at).getTime() < Date.now() || s.disabled) throw unauthorized();
  const hash = sha256(parts.secret);
  if (!safeEqual(hash, s.refresh_hash)) {
    // A just-rotated token may race with its replacement for a few seconds.
    const graceful = s.previous_refresh_hash && safeEqual(hash, s.previous_refresh_hash) && s.rotated_at && Date.now() - new Date(s.rotated_at).getTime() < 30_000;
    if (!graceful) {
      // Reuse of an old refresh token means it leaked: end the session.
      await revokeSession(ctx, s.user_id, parts.sessionId);
      throw unauthorized('Your session ended for security reasons. Sign in again.');
    }
  }
  const secret = randomToken(32);
  await ctx.sql`
    UPDATE sessions SET previous_refresh_hash = refresh_hash, refresh_hash = ${sha256(secret)}, rotated_at = now(), last_used_at = now(),
      expires_at = now() + ${`${REFRESH_TOKEN_TTL_DAYS} days`}::interval
    WHERE id = ${parts.sessionId}`;
  const accessToken = await ctx.tokens.sign({ userId: s.user_id, sessionId: parts.sessionId });
  return { accessToken, refreshToken: `${parts.sessionId}.${secret}`, expiresIn: ACCESS_TOKEN_TTL_SECONDS };
}

export async function revokeSession(ctx: Ctx, userId: string, sessionId: string) {
  await ctx.sql`UPDATE sessions SET revoked_at = now() WHERE id = ${sessionId} AND user_id = ${userId} AND revoked_at IS NULL`;
  await ctx.sql`DELETE FROM push_tokens WHERE session_id = ${sessionId}`;
  forgetSession(sessionId);
  ctx.hub.closeSession(sessionId);
}

export async function revokeOtherSessions(ctx: Ctx, userId: string, keepSessionId: string | null) {
  const rows = await ctx.sql<{ id: string }[]>`
    UPDATE sessions SET revoked_at = now() WHERE user_id = ${userId} AND revoked_at IS NULL AND id <> ${keepSessionId ?? '0'} RETURNING id`;
  for (const r of rows) {
    forgetSession(r.id);
    ctx.hub.closeSession(r.id);
  }
  await ctx.sql`DELETE FROM push_tokens WHERE user_id = ${userId} AND session_id <> ${keepSessionId ?? '0'}`;
}

export async function listSessions(ctx: Ctx, userId: string, currentSessionId: string): Promise<SessionInfo[]> {
  const rows = await ctx.sql<{ id: string; device_name: string; platform: string; created_at: Date; last_used_at: Date }[]>`
    SELECT id, device_name, platform, created_at, last_used_at FROM sessions
    WHERE user_id = ${userId} AND revoked_at IS NULL AND expires_at > now() ORDER BY last_used_at DESC`;
  return rows.map((r) => ({
    id: r.id,
    deviceName: r.device_name || 'Unknown device',
    platform: r.platform,
    createdAt: isoReq(r.created_at),
    lastUsedAt: isoReq(r.last_used_at),
    current: r.id === currentSessionId,
  }));
}

// ---- email verification and password reset ------------------------------------

async function issueToken(ctx: Ctx, userId: string, purpose: 'password_reset' | 'email_verify', email: string, ttl: string): Promise<string> {
  const token = randomToken(32);
  await ctx.sql`DELETE FROM auth_tokens WHERE user_id = ${userId} AND purpose = ${purpose} AND used_at IS NULL`;
  await ctx.sql`
    INSERT INTO auth_tokens (token_hash, user_id, purpose, email, expires_at) VALUES (${sha256(token)}, ${userId}, ${purpose}, ${email}, now() + ${ttl}::interval)`;
  return token;
}

export async function sendVerificationEmail(ctx: Ctx, user: Pick<FullUserRow, 'id' | 'email' | 'display_name'>) {
  const token = await issueToken(ctx, user.id, 'email_verify', user.email, '2 days');
  const link = `${ctx.config.WEB_URL}/verify-email?token=${encodeURIComponent(token)}`;
  ctx.defer(() =>
    ctx.mailer.send({
      to: user.email,
      subject: 'Confirm your email for OMNI',
      text: `Hi ${user.display_name},\n\nConfirm this is your email address by opening the link below:\n\n${link}\n\nYou can also paste this code into the app: ${token}\n\nIf you didn't create an OMNI account, you can ignore this email.\n`,
    }),
  );
}

export async function resendVerification(ctx: Ctx, userId: string) {
  limit(ctx, `verify-resend:${userId}`, Limits.passwordReset, 'We’ve sent a few emails already. Check your inbox and spam folder.');
  const user = await getFullUser(ctx, userId);
  if (user.email_verified_at) return;
  await sendVerificationEmail(ctx, user);
}

export async function verifyEmail(ctx: Ctx, token: string): Promise<string> {
  const [t] = await ctx.sql<{ user_id: string; email: string }[]>`
    UPDATE auth_tokens SET used_at = now()
    WHERE token_hash = ${sha256(token.trim())} AND purpose = 'email_verify' AND used_at IS NULL AND expires_at > now()
    RETURNING user_id, email`;
  if (!t) throw badRequest('That link has expired or was already used. Request a new one from Settings.');
  const [u] = await ctx.sql<{ id: string }[]>`
    UPDATE users SET email_verified_at = now() WHERE id = ${t.user_id} AND email = ${t.email} RETURNING id`;
  if (!u) throw badRequest('Your email address changed since this link was sent.');
  ctx.perms.invalidateUser(t.user_id);
  return t.user_id;
}

export async function requestPasswordReset(ctx: Ctx, emailInput: string, ip: string) {
  const email = emailInput.trim().toLowerCase();
  limit(ctx, `reset-ip:${ip}`, Limits.passwordReset);
  limit(ctx, `reset:${email}`, Limits.passwordReset);
  const [user] = await ctx.sql<{ id: string; email: string; display_name: string }[]>`
    SELECT id, email, display_name FROM users WHERE email = ${email} AND deleted_at IS NULL`;
  // Same response either way so this can't be used to find accounts.
  if (!user) return;
  const token = await issueToken(ctx, user.id, 'password_reset', user.email, '1 hour');
  const link = `${ctx.config.WEB_URL}/reset-password?token=${encodeURIComponent(token)}`;
  ctx.defer(() =>
    ctx.mailer.send({
      to: user.email,
      subject: 'Reset your OMNI password',
      text: `Hi ${user.display_name},\n\nSomeone asked to reset the password for your OMNI account. If that was you, open this link within an hour:\n\n${link}\n\nOr paste this code into the app: ${token}\n\nIf it wasn't you, ignore this email. Your password stays the same.\n`,
    }),
  );
}

export async function resetPassword(ctx: Ctx, token: string, newPassword: string) {
  const [t] = await ctx.sql<{ user_id: string }[]>`
    SELECT user_id FROM auth_tokens WHERE token_hash = ${sha256(token.trim())} AND purpose = 'password_reset' AND used_at IS NULL AND expires_at > now()`;
  if (!t) throw badRequest('That reset link has expired or was already used. Request a new one.');
  const user = await getFullUser(ctx, t.user_id);
  const problem = passwordProblem(newPassword, [user.username, user.email.split('@')[0]!]);
  if (problem) throw new ApiError(400, 'validation', problem, { fields: { password: problem } });
  await ctx.sql`UPDATE auth_tokens SET used_at = now() WHERE token_hash = ${sha256(token.trim())}`;
  // Proving control of the inbox also proves the address.
  await ctx.sql`UPDATE users SET password_hash = ${await hashPassword(newPassword)}, email_verified_at = COALESCE(email_verified_at, now()) WHERE id = ${user.id}`;
  await revokeOtherSessions(ctx, user.id, null);
  ctx.defer(() =>
    ctx.mailer.send({ to: user.email, subject: 'Your OMNI password was changed', text: `Hi ${user.display_name},\n\nYour password was just reset and every device was signed out. If this wasn't you, reset it again right away.\n` }),
  );
}

// ---- account changes ----------------------------------------------------------

async function requirePassword(ctx: Ctx, userId: string, password: string) {
  limit(ctx, `pw-check:${userId}`, Limits.login, 'Too many attempts. Wait a few minutes.');
  const user = await getFullUser(ctx, userId);
  if (!(await verifyPassword(user.password_hash, password))) {
    throw new ApiError(400, 'validation', 'Your current password isn’t right.', { fields: { password: 'Your current password isn’t right.' } });
  }
  return user;
}

export async function changePassword(ctx: Ctx, userId: string, sessionId: string, current: string, next: string) {
  const user = await requirePassword(ctx, userId, current);
  const problem = passwordProblem(next, [user.username, user.email.split('@')[0]!]);
  if (problem) throw new ApiError(400, 'validation', problem, { fields: { newPassword: problem } });
  await ctx.sql`UPDATE users SET password_hash = ${await hashPassword(next)} WHERE id = ${userId}`;
  await revokeOtherSessions(ctx, userId, sessionId);
  ctx.defer(() =>
    ctx.mailer.send({ to: user.email, subject: 'Your OMNI password was changed', text: `Hi ${user.display_name},\n\nYour password was changed and your other devices were signed out. If this wasn't you, reset your password now.\n` }),
  );
}

export async function changeEmail(ctx: Ctx, userId: string, password: string, newEmail: string) {
  const user = await requirePassword(ctx, userId, password);
  const email = newEmail.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) throw new ApiError(400, 'validation', 'Enter a valid email address.', { fields: { email: 'Enter a valid email address.' } });
  try {
    await ctx.sql`UPDATE users SET email = ${email}, email_verified_at = NULL WHERE id = ${userId}`;
  } catch (e) {
    if (String((e as Error).message).includes('users_email_key')) throw conflict('Another account already uses that email.');
    throw e;
  }
  ctx.perms.invalidateUser(userId);
  const old = user.email;
  ctx.defer(() => ctx.mailer.send({ to: old, subject: 'Your OMNI email was changed', text: `Your account email was changed to ${email}. If this wasn't you, reset your password and contact support.` }));
  await sendVerificationEmail(ctx, { ...user, email });
}

export async function changeUsername(ctx: Ctx, userId: string, password: string, input: string) {
  await requirePassword(ctx, userId, password);
  const username = normalizeUsername(input);
  if (!isValidUsername(username)) throw new ApiError(400, 'validation', 'Use 2–32 lowercase letters, numbers, underscores or periods.', { fields: { username: 'Use 2–32 lowercase letters, numbers, underscores or periods.' } });
  const [row] = await ctx.sql<{ username_changed_at: Date | null }[]>`SELECT username_changed_at FROM users WHERE id = ${userId}`;
  if (row?.username_changed_at && Date.now() - new Date(row.username_changed_at).getTime() < 60 * 60_000) {
    throw badRequest('You changed your username recently. You can change it again in an hour.');
  }
  try {
    await ctx.sql`UPDATE users SET username = ${username}, username_changed_at = now() WHERE id = ${userId}`;
  } catch (e) {
    if (String((e as Error).message).includes('users_username_key')) throw new ApiError(409, 'conflict', 'That username is taken.', { fields: { username: 'That username is taken.' } });
    throw e;
  }
}

export async function deleteAccount(ctx: Ctx, userId: string, password: string) {
  await requirePassword(ctx, userId, password);
  const owned = await ctx.sql<{ name: string }[]>`SELECT name FROM servers WHERE owner_id = ${userId}`;
  if (owned.length) {
    throw badRequest(`Transfer or delete the servers you own first: ${owned.map((s) => s.name).join(', ')}.`);
  }
  await ctx.sql.begin(async (tx) => {
    const servers = await tx<{ server_id: string }[]>`DELETE FROM server_members WHERE user_id = ${userId} RETURNING server_id`;
    for (const s of servers) await tx`UPDATE servers SET member_count = member_count - 1 WHERE id = ${s.server_id}`;
    await tx`DELETE FROM relationships WHERE user_id = ${userId} OR target_id = ${userId}`;
    await tx`DELETE FROM channel_recipients WHERE user_id = ${userId}`;
    await tx`DELETE FROM notifications WHERE user_id = ${userId}`;
    await tx`DELETE FROM push_tokens WHERE user_id = ${userId}`;
    await tx`DELETE FROM voice_states WHERE user_id = ${userId}`;
    await tx`DELETE FROM user_notes WHERE user_id = ${userId} OR target_id = ${userId}`;
    await tx`UPDATE sessions SET revoked_at = now() WHERE user_id = ${userId}`;
    // Messages stay so conversations make sense; the identity is removed.
    await tx`
      UPDATE users SET username = ${`deleted_${userId}`}, display_name = 'Deleted account', email = ${`deleted+${userId}@invalid.omni`},
        password_hash = '', avatar_key = NULL, banner_key = NULL, bio = '', pronouns = '', custom_status_text = NULL,
        custom_status_emoji = NULL, totp_secret = NULL, totp_enabled_at = NULL, totp_backup_codes = '{}', deleted_at = now()
      WHERE id = ${userId}`;
  });
  ctx.perms.clear();
  ctx.hub.closeUser(userId, 'account deleted');
}

// ---- two-factor authentication ------------------------------------------------

export async function beginTotpSetup(ctx: Ctx, userId: string) {
  const user = await getFullUser(ctx, userId);
  if (user.totp_enabled_at) throw badRequest('Two-factor authentication is already on.');
  const secret = generateTotpSecret();
  await ctx.sql`UPDATE users SET totp_secret = ${secret} WHERE id = ${userId}`;
  return { secret, uri: totpUri(secret, user.username) };
}

export async function enableTotp(ctx: Ctx, userId: string, code: string): Promise<string[]> {
  const [u] = await ctx.sql<{ totp_secret: string | null; totp_enabled_at: Date | null }[]>`SELECT totp_secret, totp_enabled_at FROM users WHERE id = ${userId}`;
  if (!u?.totp_secret || u.totp_enabled_at) throw badRequest('Start two-factor setup first.');
  if (!verifyTotp(u.totp_secret, code)) throw new ApiError(400, 'validation', 'That code isn’t right. Codes change every 30 seconds.', { fields: { code: 'That code isn’t right.' } });
  const codes = generateBackupCodes();
  await ctx.sql`UPDATE users SET totp_enabled_at = now(), totp_backup_codes = ${codes.map((c) => sha256(c))} WHERE id = ${userId}`;
  return codes;
}

export async function disableTotp(ctx: Ctx, userId: string, password: string, code: string) {
  const user = await requirePassword(ctx, userId, password);
  if (!user.totp_enabled_at) return;
  if (!(await checkSecondFactor(ctx, user, code))) throw new ApiError(400, 'validation', 'That code isn’t right.', { fields: { code: 'That code isn’t right.' } });
  await ctx.sql`UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_backup_codes = '{}' WHERE id = ${userId}`;
}

export { randomToken };
