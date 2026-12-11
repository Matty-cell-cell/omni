import { Permission, has, toPlainText, truncate, type AppNotification, type NotificationOverride, type NotificationType, type UserSettings } from '@omni/shared';
import type { Ctx } from '../context';
import { badRequest } from '../lib/errors';
import type { PushMessage } from '../lib/push';
import type { MessageRow } from './messages';
import type { ChannelInfo } from './permissions';
import { isoReq, settingsOf, type FullUserRow } from './serialize';
import { blockedSet, loadUsers } from './users';

/**
 * Notifications follow one rule: tell people about things that are for them
 * (direct messages, mentions, replies, requests, moderation). Nothing is sent
 * to pull people back into the app.
 */

interface NotificationRow {
  id: string;
  user_id: string;
  type: NotificationType;
  actor_id: string | null;
  server_id: string | null;
  channel_id: string | null;
  message_id: string | null;
  data: Record<string, unknown>;
  read_at: Date | null;
  created_at: Date;
}

export async function serializeNotifications(ctx: Ctx, rows: NotificationRow[]): Promise<AppNotification[]> {
  if (!rows.length) return [];
  const users = await loadUsers(ctx, rows.map((r) => r.actor_id ?? '').filter(Boolean));
  const serverIds = [...new Set(rows.map((r) => r.server_id).filter((x): x is string => !!x))];
  const channelIds = [...new Set(rows.map((r) => r.channel_id).filter((x): x is string => !!x))];
  const messageIds = [...new Set(rows.map((r) => r.message_id).filter((x): x is string => !!x))];
  const [servers, channels, messages] = await Promise.all([
    serverIds.length ? ctx.sql<{ id: string; name: string; icon_key: string | null }[]>`SELECT id, name, icon_key FROM servers WHERE id = ANY(${serverIds}::bigint[])` : [],
    channelIds.length ? ctx.sql<{ id: string; name: string; type: string }[]>`SELECT id, name, type FROM channels WHERE id = ANY(${channelIds}::bigint[])` : [],
    messageIds.length ? ctx.sql<{ id: string; content: string }[]>`SELECT id, content FROM messages WHERE id = ANY(${messageIds}::bigint[])` : [],
  ]);
  const sMap = new Map(servers.map((s) => [s.id, s]));
  const cMap = new Map(channels.map((c) => [c.id, c]));
  const mMap = new Map(messages.map((m) => [m.id, m]));
  return rows.map((r) => {
    const s = r.server_id ? sMap.get(r.server_id) : null;
    const c = r.channel_id ? cMap.get(r.channel_id) : null;
    const m = r.message_id ? mMap.get(r.message_id) : null;
    return {
      id: r.id,
      type: r.type,
      createdAt: isoReq(r.created_at),
      readAt: r.read_at ? isoReq(r.read_at) : null,
      actor: r.actor_id ? users.get(r.actor_id) ?? null : null,
      server: s ? { id: s.id, name: s.name, iconUrl: ctx.media.public(s.icon_key) } : null,
      channel: c ? { id: c.id, name: c.name, type: c.type as never } : null,
      message: m ? { id: m.id, content: truncate(toPlainText(m.content), 200) } : null,
      data: r.data ?? {},
    };
  });
}

export async function createNotification(
  ctx: Ctx,
  n: { userId: string; type: NotificationType; actorId: string | null; serverId?: string | null; channelId?: string | null; messageId?: string | null; data: Record<string, unknown> },
  opts: { push?: boolean } = {},
) {
  if (n.actorId && (await blockedSet(ctx, n.userId)).has(n.actorId)) return;
  const id = ctx.ids.next();
  const [row] = await ctx.sql<NotificationRow[]>`
    INSERT INTO notifications (id, user_id, type, actor_id, server_id, channel_id, message_id, data)
    VALUES (${id}, ${n.userId}, ${n.type}, ${n.actorId}, ${n.serverId ?? null}, ${n.channelId ?? null}, ${n.messageId ?? null}, ${ctx.sql.json(n.data as never)})
    RETURNING *`;
  const [out] = await serializeNotifications(ctx, [row!]);
  ctx.hub.toUser(n.userId, 'NOTIFICATION_CREATE', out!);
  if (opts.push !== false) await pushForNotification(ctx, out!, n.userId);
}

async function pushForNotification(ctx: Ctx, n: AppNotification, userId: string) {
  const actor = n.actor?.displayName ?? 'OMNI';
  let title = 'OMNI';
  let body = '';
  let kind: keyof UserSettings | null = null;
  switch (n.type) {
    case 'friend_request':
      title = 'Friend request';
      body = `${actor} wants to be friends.`;
      kind = 'notifyFriendRequests';
      break;
    case 'friend_accept':
      title = 'Friend request accepted';
      body = `You and ${actor} are now friends.`;
      kind = 'notifyFriendRequests';
      break;
    case 'group_add':
      title = 'Added to a group';
      body = `${actor} added you to a group conversation.`;
      break;
    case 'moderation':
      title = n.server?.name ?? 'Moderation';
      body = moderationText(n);
      break;
    case 'missed_call':
      title = 'Missed call';
      body = `${actor} called you.`;
      break;
    default:
      return; // Mentions and replies are pushed by fanOutMessage with message context.
  }
  await sendPush(ctx, [userId], { title, body, data: { notificationId: n.id, type: n.type, url: '/activity' }, kind });
}

export function moderationText(n: Pick<AppNotification, 'data' | 'server'>): string {
  const d = n.data as { action?: string; reason?: string | null; until?: string; kind?: string; message?: string; serverName?: string };
  const where = n.server?.name ?? d.serverName ?? 'a server';
  const why = d.reason ? ` Reason: ${d.reason}` : '';
  switch (d.action) {
    case 'warn':
      return `A moderator in ${where} sent you a warning.${why}`;
    case 'timeout':
      return `You’re timed out in ${where} until ${new Date(d.until!).toUTCString()}. You can read but not send messages, react or speak.${why}`;
    case 'timeout_remove':
      return `Your timeout in ${where} ended early. You can talk again.`;
    case 'kick':
      return `You were removed from ${where}. You can rejoin with a new invite.${why}`;
    case 'ban':
      return `You were banned from ${where}.${why}`;
    case 'message_delete':
      return `A moderator in ${where} removed one of your messages.${why}`;
  }
  if (d.kind === 'raid' && d.message) return d.message;
  if (d.kind === 'report') return d.message ?? 'There’s a new report to review.';
  return d.message ?? 'There’s an update from moderators.';
}

export async function notifyModerators(ctx: Ctx, serverId: string, anyOf: bigint, data: Record<string, unknown>) {
  const members = await ctx.sql<{ user_id: string }[]>`SELECT user_id FROM server_members WHERE server_id = ${serverId}`;
  for (const m of members) {
    const base = await ctx.perms.basePermissions(serverId, m.user_id);
    if (!base) continue;
    if ((base.perms & anyOf) === 0n) continue;
    await createNotification(ctx, { userId: m.user_id, type: 'moderation', actorId: null, serverId, data });
  }
}

// ---- message fan-out ------------------------------------------------------------------

interface Override {
  target_id: string;
  level: string | null;
  muted_until: Date | null;
  suppress_everyone: boolean;
}

function isMuted(o: Override | undefined) {
  return !!o?.muted_until && new Date(o.muted_until).getTime() > Date.now();
}

export async function fanOutMessage(ctx: Ctx, channel: ChannelInfo, row: MessageRow, opts: { replyToAuthor: string | null; mentionHere: boolean }) {
  const authorBlockedBy = await ctx.sql<{ user_id: string }[]>`SELECT user_id FROM relationships WHERE target_id = ${row.author_id} AND type = 'blocked'`;
  const blockedAuthor = new Set(authorBlockedBy.map((b) => b.user_id));
  const [author] = await loadUsers(ctx, [row.author_id]).then((m) => [...m.values()]);
  const names = new Map<string, string>();
  const mentionedIds = [...row.mentions];
  const mentionUsers = await loadUsers(ctx, mentionedIds);
  for (const [id, u] of mentionUsers) names.set(id, u.displayName);
  const preview = row.content
    ? truncate(toPlainText(row.content, { user: (id) => names.get(id) }), 180)
    : 'Sent an attachment';

  if (!channel.serverId) {
    // Direct and group conversations: every message counts for the badge.
    const recipients = (await ctx.perms.channelRecipients(channel.id)).filter((u) => u !== row.author_id && !blockedAuthor.has(u));
    if (!recipients.length) return;
    await bumpMentions(ctx, channel.id, recipients);
    const prefs = await ctx.sql<{ user_id: string; accepted: boolean }[]>`
      SELECT user_id, accepted FROM channel_recipients WHERE channel_id = ${channel.id} AND user_id = ANY(${recipients}::bigint[])`;
    const accepted = new Map(prefs.map((p) => [p.user_id, p.accepted]));
    const overrides = await overridesFor(ctx, recipients, [channel.id]);
    const isGroup = channel.type === 'group';
    let groupName = '';
    if (isGroup) {
      const [g] = await ctx.sql<{ name: string }[]>`SELECT name FROM channels WHERE id = ${channel.id}`;
      groupName = g?.name || 'Group';
    }
    const targets = recipients.filter((u) => !isMuted(overrides.get(`${u}:${channel.id}`)));
    const requests = targets.filter((u) => accepted.get(u) === false);
    const normal = targets.filter((u) => accepted.get(u) !== false);
    const data = { channelId: channel.id, messageId: row.id, url: `/channel/${channel.id}` };
    await sendPush(ctx, normal, { title: isGroup ? `${author?.displayName} in ${groupName}` : author?.displayName ?? 'New message', body: preview, data, threadId: channel.id, kind: 'notifyDirectMessages' });
    await sendPush(ctx, requests, { title: 'Message request', body: `${author?.displayName} sent you a message.`, data: { ...data, url: '/requests' }, kind: 'notifyMessageRequests' });
    return;
  }

  // Server channels.
  const serverId = channel.serverId;
  const direct = new Set<string>(mentionedIds);
  const roleTargets = new Set<string>();
  if (row.mention_roles.length) {
    const rm = await ctx.sql<{ user_id: string }[]>`SELECT DISTINCT user_id FROM member_roles WHERE server_id = ${serverId} AND role_id = ANY(${row.mention_roles}::bigint[])`;
    for (const r of rm) roleTargets.add(r.user_id);
  }
  const everyoneTargets = new Set<string>();
  if (row.mention_everyone) {
    if (opts.mentionHere) for (const u of ctx.hub.onlineUserIdsInServer(serverId)) everyoneTargets.add(u);
    else {
      const all = await ctx.sql<{ user_id: string }[]>`SELECT user_id FROM server_members WHERE server_id = ${serverId}`;
      for (const r of all) everyoneTargets.add(r.user_id);
    }
  }
  // People who asked for every message in this channel or server.
  const allLevel = await ctx.sql<{ user_id: string }[]>`
    SELECT user_id FROM notification_overrides WHERE target_id IN (${serverId}, ${channel.id}) AND level = 'all'`;
  const [server] = await ctx.sql<{ default_notifications: string; name: string }[]>`SELECT default_notifications, name FROM servers WHERE id = ${serverId}`;
  const [chRow] = await ctx.sql<{ name: string; type: string }[]>`SELECT name, type FROM channels WHERE id = ${channel.id}`;

  const candidates = new Set<string>([...direct, ...roleTargets, ...everyoneTargets, ...allLevel.map((a) => a.user_id)]);
  candidates.delete(row.author_id);
  for (const b of blockedAuthor) candidates.delete(b);
  if (!candidates.size) return;
  const ids = [...candidates];
  await ctx.perms.primeMembers(serverId, ids);
  const viewers: string[] = [];
  for (const u of ids) {
    const { perms } = await ctx.perms.computeFor(u, channel);
    if (has(perms, Permission.VIEW_CHANNEL)) viewers.push(u);
  }
  const overrides = await overridesFor(ctx, viewers, [serverId, channel.id, ...(channel.parentId ? [channel.parentId] : [])]);
  const levelFor = (u: string) =>
    overrides.get(`${u}:${channel.id}`)?.level ?? (channel.parentId ? overrides.get(`${u}:${channel.parentId}`)?.level : null) ?? overrides.get(`${u}:${serverId}`)?.level ?? server?.default_notifications ?? 'mentions';
  const mutedFor = (u: string) =>
    isMuted(overrides.get(`${u}:${channel.id}`)) || isMuted(overrides.get(`${u}:${serverId}`)) || (!!channel.parentId && isMuted(overrides.get(`${u}:${channel.parentId}`)));

  const mentioned: string[] = [];
  const pushOnly: string[] = [];
  for (const u of viewers) {
    const level = levelFor(u);
    if (level === 'nothing') continue;
    const suppressEveryone = overrides.get(`${u}:${serverId}`)?.suppress_everyone ?? false;
    const isMention = direct.has(u) || roleTargets.has(u) || (everyoneTargets.has(u) && !suppressEveryone);
    if (isMention) mentioned.push(u);
    else if (level === 'all' && !mutedFor(u)) pushOnly.push(u);
  }

  if (mentioned.length) {
    await bumpMentions(ctx, channel.id, mentioned);
    const isReply = (u: string) => opts.replyToAuthor === u && !row.content.includes(`<@${u}>`);
    // Activity entries: one row per person, inserted in one statement.
    const notifIds = mentioned.map(() => ctx.ids.next());
    const types = mentioned.map((u) => (isReply(u) ? 'reply' : 'mention'));
    const kinds = mentioned.map((u) => (direct.has(u) ? 'user' : roleTargets.has(u) ? 'role' : opts.mentionHere ? 'here' : 'everyone'));
    const rows = await ctx.sql<NotificationRow[]>`
      INSERT INTO notifications (id, user_id, type, actor_id, server_id, channel_id, message_id, data)
      SELECT n.id, n.user_id, n.type, ${row.author_id}, ${serverId}, ${channel.id}, ${row.id}, jsonb_build_object('kind', n.kind)
      FROM unnest(${notifIds}::bigint[], ${mentioned}::bigint[], ${types}::text[], ${kinds}::text[]) AS n(id, user_id, type, kind)
      RETURNING *`;
    const serialized = await serializeNotifications(ctx, rows);
    for (const n of serialized) {
      const target = rows.find((r) => r.id === n.id)!.user_id;
      ctx.hub.toUser(target, 'NOTIFICATION_CREATE', n);
    }
    const replies = mentioned.filter((u) => isReply(u) && !mutedFor(u));
    const pings = mentioned.filter((u) => !isReply(u) && !mutedFor(u));
    const where = chRow?.type === 'thread' ? chRow.name : `#${chRow?.name}`;
    const data = { channelId: channel.id, serverId, messageId: row.id, url: `/channel/${channel.id}?message=${row.id}` };
    await sendPush(ctx, pings, { title: `${author?.displayName} in ${where} · ${server?.name}`, body: preview, data, threadId: channel.id });
    await sendPush(ctx, replies, { title: `${author?.displayName} replied in ${where}`, body: preview, data, threadId: channel.id, kind: 'notifyReplies' });
  }
  if (pushOnly.length) {
    const where = chRow?.type === 'thread' ? chRow.name : `#${chRow?.name}`;
    await sendPush(ctx, pushOnly, {
      title: `${author?.displayName} in ${where} · ${server?.name}`,
      body: preview,
      data: { channelId: channel.id, serverId, messageId: row.id, url: `/channel/${channel.id}` },
      threadId: channel.id,
    });
  }
}

async function bumpMentions(ctx: Ctx, channelId: string, userIds: string[]) {
  const rows = await ctx.sql<{ user_id: string; last_read_id: string | null; mention_count: number }[]>`
    INSERT INTO read_states (user_id, channel_id, last_read_id, mention_count)
    SELECT u, ${channelId}, NULL, 1 FROM unnest(${userIds}::bigint[]) AS u
    ON CONFLICT (user_id, channel_id) DO UPDATE SET mention_count = read_states.mention_count + 1, updated_at = now()
    RETURNING user_id, last_read_id, mention_count`;
  for (const r of rows) ctx.hub.toUser(r.user_id, 'READ_STATE_UPDATE', { channelId, lastReadId: r.last_read_id, mentionCount: r.mention_count });
}

async function overridesFor(ctx: Ctx, userIds: string[], targetIds: string[]): Promise<Map<string, Override & { user_id: string }>> {
  if (!userIds.length) return new Map();
  const rows = await ctx.sql<(Override & { user_id: string })[]>`
    SELECT user_id, target_id, level, muted_until, suppress_everyone FROM notification_overrides
    WHERE user_id = ANY(${userIds}::bigint[]) AND target_id = ANY(${targetIds}::bigint[])`;
  return new Map(rows.map((r) => [`${r.user_id}:${r.target_id}`, r]));
}

// ---- push delivery ---------------------------------------------------------------------

export function inQuietHours(q: UserSettings['quietHours'], now = new Date()): boolean {
  if (!q.enabled) return false;
  let hm: string;
  try {
    hm = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: q.timezone || 'UTC' }).format(now);
  } catch {
    hm = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' }).format(now);
  }
  const cur = hm.replace(/\D/g, '').padStart(4, '0');
  const start = q.start.replace(':', '');
  const end = q.end.replace(':', '');
  return start <= end ? cur >= start && cur < end : cur >= start || cur < end;
}

export async function sendPush(
  ctx: Ctx,
  userIds: string[],
  msg: { title: string; body: string; data: Record<string, unknown>; threadId?: string; kind?: keyof UserSettings | null },
) {
  if (!userIds.length || !ctx.config.PUSH_ENABLED) return;
  const users = await ctx.sql<(Pick<FullUserRow, 'id' | 'settings' | 'date_of_birth' | 'status_preference'>)[]>`
    SELECT id, settings, date_of_birth, status_preference FROM users WHERE id = ANY(${userIds}::bigint[]) AND deleted_at IS NULL`;
  const eligible: string[] = [];
  for (const u of users) {
    // Someone looking at the app already sees it.
    if (ctx.hub.isActive(u.id)) continue;
    if (u.status_preference === 'dnd') continue;
    const s = settingsOf(u);
    if (!s.pushEnabled) continue;
    if (msg.kind && s[msg.kind] === false) continue;
    if (inQuietHours(s.quietHours)) continue;
    eligible.push(u.id);
  }
  if (!eligible.length) return;
  const tokens = await ctx.sql<{ token: string; user_id: string }[]>`SELECT token, user_id FROM push_tokens WHERE user_id = ANY(${eligible}::bigint[])`;
  if (!tokens.length) return;
  const sounds = new Map(users.map((u) => [u.id, settingsOf(u).notificationSounds]));
  const messages: PushMessage[] = tokens.map((t) => ({
    to: t.token,
    title: msg.title,
    body: msg.body,
    data: msg.data,
    threadId: msg.threadId,
    sound: sounds.get(t.user_id) ? 'default' : null,
  }));
  try {
    const { invalidTokens } = await ctx.push.send(messages);
    if (invalidTokens.length) await ctx.sql`DELETE FROM push_tokens WHERE token = ANY(${invalidTokens}::text[])`;
  } catch (e) {
    ctx.log.warn({ err: e }, 'push delivery failed');
  }
}

// ---- listing and preferences ---------------------------------------------------------------

export async function listNotifications(ctx: Ctx, userId: string, opts: { before?: string; limit: number; unreadOnly?: boolean; type?: string }) {
  const rows = await ctx.sql<NotificationRow[]>`
    SELECT * FROM notifications WHERE user_id = ${userId}
      ${opts.before ? ctx.sql`AND id < ${opts.before}` : ctx.sql``}
      ${opts.unreadOnly ? ctx.sql`AND read_at IS NULL` : ctx.sql``}
      ${opts.type === 'mentions' ? ctx.sql`AND type IN ('mention', 'reply')` : ctx.sql``}
    ORDER BY id DESC LIMIT ${opts.limit}`;
  return serializeNotifications(ctx, rows);
}

export async function unreadNotificationCount(ctx: Ctx, userId: string): Promise<number> {
  const [{ n }] = await ctx.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM notifications WHERE user_id = ${userId} AND read_at IS NULL`;
  return n;
}

export async function markNotificationsRead(ctx: Ctx, userId: string, ids: string[] | 'all') {
  if (ids === 'all') await ctx.sql`UPDATE notifications SET read_at = now() WHERE user_id = ${userId} AND read_at IS NULL`;
  else if (ids.length) await ctx.sql`UPDATE notifications SET read_at = now() WHERE user_id = ${userId} AND id = ANY(${ids}::bigint[]) AND read_at IS NULL`;
  const unread = await unreadNotificationCount(ctx, userId);
  ctx.hub.toUser(userId, 'NOTIFICATIONS_READ', { ids, unread });
  return unread;
}

export async function deleteNotification(ctx: Ctx, userId: string, id: string) {
  await ctx.sql`DELETE FROM notifications WHERE user_id = ${userId} AND id = ${id}`;
}

export async function listOverrides(ctx: Ctx, userId: string): Promise<NotificationOverride[]> {
  const rows = await ctx.sql<{ target_id: string; target_type: 'server' | 'channel'; level: NotificationOverride['level']; muted_until: Date | null; suppress_everyone: boolean }[]>`
    SELECT target_id, target_type, level, muted_until, suppress_everyone FROM notification_overrides WHERE user_id = ${userId}`;
  return rows.map((r) => ({
    targetId: r.target_id,
    targetType: r.target_type,
    level: r.level,
    mutedUntil: r.muted_until ? isoReq(r.muted_until) : null,
    suppressEveryone: r.suppress_everyone,
  }));
}

export async function setOverride(
  ctx: Ctx,
  userId: string,
  targetId: string,
  input: { level?: NotificationOverride['level']; mutedUntil?: string | null; muteSeconds?: number | null; suppressEveryone?: boolean },
): Promise<NotificationOverride> {
  // Work out what the target is and make sure the user can see it.
  let targetType: 'server' | 'channel';
  const channel = await ctx.perms.channel(targetId);
  if (channel) {
    await ctx.perms.access(userId, targetId);
    targetType = 'channel';
  } else {
    await ctx.perms.requireServer(userId, targetId, 0n);
    targetType = 'server';
  }
  let mutedUntil: Date | null | undefined;
  if (input.muteSeconds !== undefined) mutedUntil = input.muteSeconds === null ? null : input.muteSeconds < 0 ? new Date('9999-01-01') : new Date(Date.now() + input.muteSeconds * 1000);
  else if (input.mutedUntil !== undefined) mutedUntil = input.mutedUntil ? new Date(input.mutedUntil) : null;
  if (mutedUntil && Number.isNaN(mutedUntil.getTime())) throw badRequest('Invalid mute duration.');
  const [r] = await ctx.sql<{ target_id: string; target_type: 'server' | 'channel'; level: NotificationOverride['level']; muted_until: Date | null; suppress_everyone: boolean }[]>`
    INSERT INTO notification_overrides (user_id, target_id, target_type, level, muted_until, suppress_everyone)
    VALUES (${userId}, ${targetId}, ${targetType}, ${input.level ?? null}, ${mutedUntil ?? null}, ${input.suppressEveryone ?? false})
    ON CONFLICT (user_id, target_id) DO UPDATE SET
      level = CASE WHEN ${input.level !== undefined} THEN EXCLUDED.level ELSE notification_overrides.level END,
      muted_until = CASE WHEN ${mutedUntil !== undefined} THEN EXCLUDED.muted_until ELSE notification_overrides.muted_until END,
      suppress_everyone = CASE WHEN ${input.suppressEveryone !== undefined} THEN EXCLUDED.suppress_everyone ELSE notification_overrides.suppress_everyone END
    RETURNING target_id, target_type, level, muted_until, suppress_everyone`;
  const out: NotificationOverride = {
    targetId: r!.target_id,
    targetType: r!.target_type,
    level: r!.level,
    mutedUntil: r!.muted_until ? isoReq(r!.muted_until) : null,
    suppressEveryone: r!.suppress_everyone,
  };
  ctx.hub.toUser(userId, 'NOTIFICATION_OVERRIDE_UPDATE', out);
  return out;
}

export async function registerPushToken(ctx: Ctx, userId: string, sessionId: string, token: string, platform: string) {
  if (!/^(ExponentPushToken|ExpoPushToken)\[[^\]]{10,200}\]$/.test(token) && !/^[A-Za-z0-9:_\-]{20,400}$/.test(token)) {
    throw badRequest('That push token isn’t valid.');
  }
  await ctx.sql`
    INSERT INTO push_tokens (token, user_id, session_id, platform) VALUES (${token}, ${userId}, ${sessionId}, ${platform.slice(0, 20)})
    ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, session_id = EXCLUDED.session_id, platform = EXCLUDED.platform`;
}

export async function unregisterPushToken(ctx: Ctx, userId: string, token: string) {
  await ctx.sql`DELETE FROM push_tokens WHERE token = ${token} AND user_id = ${userId}`;
}
