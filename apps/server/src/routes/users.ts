import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { Limits as L, type UserSettings } from '@omni/shared';
import type { Ctx } from '../context';
import { badRequest } from '../lib/errors';
import * as auth from '../services/auth';
import * as priv from '../services/private';
import * as rel from '../services/relationships';
import { customStatusOf, settingsOf, toSelfUser } from '../services/serialize';
import { broadcastPresence, getFullUser, getProfile, getSelf, listRelationships, loadPresencePrefs, loadUsers } from '../services/users';
import { registerPushToken, unregisterPushToken } from '../services/notifications';
import { assertOwnImage } from '../services/uploads';
import { authHook, id, params, parse } from './util';

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour like #E8A33D.').nullable();

const settingsSchema = z
  .object({
    theme: z.enum(['system', 'light', 'dark', 'black']),
    accent: z.string().max(20),
    fontScale: z.number().min(0.85).max(1.4),
    messageDensity: z.enum(['comfortable', 'compact']),
    use24HourClock: z.boolean(),
    showLinkPreviews: z.boolean(),
    autoplayGifs: z.boolean(),
    reduceMotion: z.enum(['system', 'on', 'off']),
    highContrast: z.boolean(),
    underlineLinks: z.boolean(),
    dyslexiaFriendlySpacing: z.boolean(),
    dmPolicy: z.enum(['everyone', 'server_members', 'friends']),
    friendRequestPolicy: z.enum(['everyone', 'mutual_servers', 'friends_of_friends', 'nobody']),
    showOnlineStatus: z.boolean(),
    sendReadReceipts: z.boolean(),
    blurMediaFromStrangers: z.boolean(),
    pushEnabled: z.boolean(),
    notificationSounds: z.boolean(),
    notifyDirectMessages: z.boolean(),
    notifyMessageRequests: z.boolean(),
    notifyFriendRequests: z.boolean(),
    notifyReplies: z.boolean(),
    quietHours: z.object({
      enabled: z.boolean(),
      start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      timezone: z.string().max(60),
    }),
  })
  .partial();

export function userRoutes(app: FastifyInstance, ctx: Ctx) {
  const authed = { preHandler: authHook(ctx) };

  const pushSelf = async (userId: string) => {
    const self = await getSelf(ctx, userId);
    ctx.hub.toUser(userId, 'USER_UPDATE', self);
    const { id: _id, username, displayName, avatarUrl, avatarColor } = self;
    // Others see name/avatar changes without refetching.
    const servers = await ctx.sql<{ server_id: string }[]>`SELECT server_id FROM server_members WHERE user_id = ${userId}`;
    for (const s of servers) ctx.hub.toServer(s.server_id, 'PUBLIC_USER_UPDATE', { id: userId, username, displayName, avatarUrl, avatarColor });
    const rels = await listRelationships(ctx, userId);
    ctx.hub.toUsers(rels.filter((r) => r.type !== 'blocked').map((r) => r.userId), 'PUBLIC_USER_UPDATE', { id: userId, username, displayName, avatarUrl, avatarColor });
    return self;
  };

  app.get('/users/@me', authed, async (req) => getSelf(ctx, req.auth.userId));

  app.patch('/users/@me', authed, async (req) => {
    const b = parse(
      z.object({
        displayName: z.string().trim().min(1, 'Your display name can’t be empty.').max(L.displayNameMax).optional(),
        bio: z.string().max(L.bioMax).optional(),
        pronouns: z.string().max(L.pronounsMax).optional(),
        avatarKey: z.string().max(200).nullable().optional(),
        bannerKey: z.string().max(200).nullable().optional(),
        bannerColor: hex.optional(),
        profileColor: hex.optional(),
      }),
      req.body,
    );
    const u = await getFullUser(ctx, req.auth.userId);
    // Unchanged keys pass; new ones must be this person's own uploads.
    if (b.avatarKey !== u.avatar_key) assertOwnImage(b.avatarKey, 'avatar', req.auth.userId);
    if (b.bannerKey !== u.banner_key) assertOwnImage(b.bannerKey, 'banner', req.auth.userId);
    await ctx.sql`
      UPDATE users SET
        display_name = ${b.displayName ?? u.display_name},
        bio = ${b.bio ?? u.bio},
        pronouns = ${b.pronouns ?? u.pronouns},
        avatar_key = ${b.avatarKey !== undefined ? b.avatarKey : u.avatar_key},
        banner_key = ${b.bannerKey !== undefined ? b.bannerKey : u.banner_key},
        banner_color = ${b.bannerColor !== undefined ? b.bannerColor : u.banner_color},
        profile_color = ${b.profileColor !== undefined ? b.profileColor : u.profile_color}
      WHERE id = ${req.auth.userId}`;
    return pushSelf(req.auth.userId);
  });

  app.patch('/users/@me/username', authed, async (req) => {
    const b = parse(z.object({ username: z.string().max(40), password: z.string().max(200) }), req.body);
    await auth.changeUsername(ctx, req.auth.userId, b.password, b.username);
    return pushSelf(req.auth.userId);
  });

  app.patch('/users/@me/email', authed, async (req) => {
    const b = parse(z.object({ email: z.string().max(320), password: z.string().max(200) }), req.body);
    await auth.changeEmail(ctx, req.auth.userId, b.password, b.email);
    return pushSelf(req.auth.userId);
  });

  app.patch('/users/@me/password', authed, async (req, reply) => {
    const b = parse(z.object({ currentPassword: z.string().max(200), newPassword: z.string().max(200) }), req.body);
    await auth.changePassword(ctx, req.auth.userId, req.auth.sessionId, b.currentPassword, b.newPassword);
    reply.code(204);
  });

  app.patch('/users/@me/status', authed, async (req) => {
    const b = parse(
      z.object({
        status: z.enum(['online', 'idle', 'dnd', 'invisible']).optional(),
        customStatus: z
          .object({ text: z.string().max(L.customStatusMax).nullable(), emoji: z.string().max(32).nullable(), expiresInSeconds: z.number().int().min(60).max(31_536_000).nullable() })
          .nullable()
          .optional(),
      }),
      req.body,
    );
    const u = await getFullUser(ctx, req.auth.userId);
    const cs = b.customStatus === undefined ? undefined : b.customStatus;
    await ctx.sql`
      UPDATE users SET
        status_preference = ${b.status ?? u.status_preference},
        custom_status_text = ${cs === undefined ? u.custom_status_text : cs?.text?.trim() || null},
        custom_status_emoji = ${cs === undefined ? u.custom_status_emoji : cs?.emoji || null},
        custom_status_expires_at = ${cs === undefined ? u.custom_status_expires_at : cs?.expiresInSeconds ? new Date(Date.now() + cs.expiresInSeconds * 1000) : null}
      WHERE id = ${req.auth.userId}`;
    await loadPresencePrefs(ctx, req.auth.userId);
    await broadcastPresence(ctx, req.auth.userId);
    return pushSelf(req.auth.userId);
  });

  app.get('/users/@me/settings', authed, async (req) => settingsOf(await getFullUser(ctx, req.auth.userId)));

  app.patch('/users/@me/settings', authed, async (req) => {
    const patch = parse(settingsSchema, req.body) as Partial<UserSettings>;
    const u = await getFullUser(ctx, req.auth.userId);
    const current = settingsOf(u);
    if (patch.quietHours?.timezone) {
      try {
        new Intl.DateTimeFormat('en', { timeZone: patch.quietHours.timezone });
      } catch {
        throw badRequest('Unknown time zone.');
      }
    }
    const next: UserSettings = { ...current, ...patch, quietHours: { ...current.quietHours, ...(patch.quietHours ?? {}) } };
    await ctx.sql`UPDATE users SET settings = ${ctx.sql.json(next as never)} WHERE id = ${req.auth.userId}`;
    ctx.hub.toUser(req.auth.userId, 'SETTINGS_UPDATE', next);
    if (patch.showOnlineStatus !== undefined && patch.showOnlineStatus !== current.showOnlineStatus) {
      await loadPresencePrefs(ctx, req.auth.userId);
      await broadcastPresence(ctx, req.auth.userId);
    }
    return next;
  });

  app.post('/users/@me/delete', authed, async (req, reply) => {
    const b = parse(z.object({ password: z.string().max(200) }), req.body);
    await auth.deleteAccount(ctx, req.auth.userId, b.password);
    reply.code(204);
  });

  /** Everything OMNI stores about you, as JSON. */
  app.get('/users/@me/export', authed, async (req, reply) => {
    const uid = req.auth.userId;
    const u = await getFullUser(ctx, uid);
    const [servers, relationships, messages, notes, sessions, reports] = await Promise.all([
      ctx.sql`SELECT s.id, s.name, m.nickname, m.joined_at FROM server_members m JOIN servers s ON s.id = m.server_id WHERE m.user_id = ${uid}`,
      listRelationships(ctx, uid),
      ctx.sql`SELECT id, channel_id, content, created_at_ms FROM (SELECT id, channel_id, content, ((id >> 22) + 1735689600000) AS created_at_ms FROM messages WHERE author_id = ${uid} ORDER BY id DESC LIMIT 100000) t`,
      ctx.sql`SELECT target_id, note FROM user_notes WHERE user_id = ${uid}`,
      auth.listSessions(ctx, uid, req.auth.sessionId),
      ctx.sql`SELECT id, target_type, reason, status, created_at FROM reports WHERE reporter_id = ${uid}`,
    ]);
    reply.header('content-disposition', `attachment; filename="omni-data-${u.username}.json"`);
    return {
      exportedAt: new Date().toISOString(),
      account: { ...toSelfUser(ctx, u), dateOfBirth: u.date_of_birth },
      settings: settingsOf(u),
      servers,
      relationships,
      notes,
      sessions,
      reports,
      messages,
    };
  });

  // ---- two-factor ----
  app.post('/users/@me/totp/setup', authed, async (req) => auth.beginTotpSetup(ctx, req.auth.userId));
  app.post('/users/@me/totp/enable', authed, async (req) => {
    const b = parse(z.object({ code: z.string().max(10) }), req.body);
    const backupCodes = await auth.enableTotp(ctx, req.auth.userId, b.code);
    await pushSelf(req.auth.userId);
    return { backupCodes };
  });
  app.post('/users/@me/totp/disable', authed, async (req, reply) => {
    const b = parse(z.object({ password: z.string().max(200), code: z.string().max(20) }), req.body);
    await auth.disableTotp(ctx, req.auth.userId, b.password, b.code);
    await pushSelf(req.auth.userId);
    reply.code(204);
  });

  // ---- push ----
  app.post('/users/@me/push-tokens', authed, async (req, reply) => {
    const b = parse(z.object({ token: z.string().max(500), platform: z.string().max(20) }), req.body);
    await registerPushToken(ctx, req.auth.userId, req.auth.sessionId, b.token, b.platform);
    reply.code(204);
  });
  app.delete('/users/@me/push-tokens', authed, async (req, reply) => {
    const b = parse(z.object({ token: z.string().max(500) }), req.body);
    await unregisterPushToken(ctx, req.auth.userId, b.token);
    reply.code(204);
  });

  // ---- profiles ----
  app.get('/users/:userId', authed, async (req) => {
    const { userId } = params(req, 'userId');
    const q = parse(z.object({ serverId: id.optional() }), req.query);
    return getProfile(ctx, req.auth.userId, userId, q.serverId);
  });

  app.put('/users/:userId/note', authed, async (req, reply) => {
    const { userId } = params(req, 'userId');
    const b = parse(z.object({ note: z.string().max(L.noteMax) }), req.body);
    await rel.setNote(ctx, req.auth.userId, userId, b.note);
    reply.code(204);
  });

  // ---- relationships ----
  app.get('/relationships', authed, async (req) => listRelationships(ctx, req.auth.userId));

  app.post('/relationships', authed, async (req, reply) => {
    const b = parse(z.object({ username: z.string().max(40).optional(), userId: id.optional() }), req.body);
    const r = await rel.sendFriendRequest(ctx, req.auth.userId, b);
    reply.code(201);
    return r;
  });

  app.put('/relationships/:userId', authed, async (req) => {
    const { userId } = params(req, 'userId');
    const b = parse(z.object({ type: z.enum(['friend', 'blocked']) }), req.body);
    if (b.type === 'blocked') return rel.blockUser(ctx, req.auth.userId, userId);
    return rel.sendFriendRequest(ctx, req.auth.userId, { userId });
  });

  app.delete('/relationships/:userId', authed, async (req, reply) => {
    const { userId } = params(req, 'userId');
    await rel.removeRelationship(ctx, req.auth.userId, userId);
    reply.code(204);
  });

  // ---- private conversations ----
  app.get('/users/@me/channels', authed, async (req) => priv.listPrivateChannels(ctx, req.auth.userId));

  app.post('/users/@me/channels', authed, async (req) => {
    const b = parse(z.object({ recipientIds: z.array(id).min(1).max(L.groupMembersMax), name: z.string().max(100).optional() }), req.body);
    if (b.recipientIds.length === 1) return priv.openDm(ctx, req.auth.userId, b.recipientIds[0]!);
    return priv.createGroup(ctx, req.auth.userId, b.recipientIds, b.name);
  });

  app.patch('/users/@me/channels/:channelId', authed, async (req) => {
    const { channelId } = params(req, 'channelId');
    const b = parse(z.object({ pinned: z.boolean().optional(), hidden: z.boolean().optional(), accepted: z.literal(true).optional() }), req.body);
    return priv.setPrivatePrefs(ctx, req.auth.userId, channelId, b);
  });

  app.post('/users/@me/channels/:channelId/decline', authed, async (req, reply) => {
    const { channelId } = params(req, 'channelId');
    const b = parse(z.object({ block: z.boolean().default(false) }), req.body);
    await priv.declineRequest(ctx, req.auth.userId, channelId, b.block);
    reply.code(204);
  });

  app.get('/users/lookup', authed, async (req) => {
    const q = parse(z.object({ ids: z.string().max(2000) }), req.query);
    const ids = q.ids.split(',').filter((x) => /^\d{1,20}$/.test(x)).slice(0, 100);
    return [...(await loadUsers(ctx, ids)).values()];
  });

  app.get('/users/@me/custom-status', authed, async (req) => customStatusOf(await getFullUser(ctx, req.auth.userId)));
}
