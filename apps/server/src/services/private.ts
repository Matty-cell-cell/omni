import { Limits as L, type Channel } from '@omni/shared';
import type { Ctx } from '../context';
import { badRequest, forbidden, notFound, rateLimited } from '../lib/errors';
import { Limits } from '../lib/ratelimit';
import { toChannel, type ChannelRow } from './serialize';
import { getFullUser, isBlockedEitherWay, loadUsers, relationshipBetween, sharesServer } from './users';
import { settingsOf } from './serialize';

/**
 * Direct messages and group conversations.
 *
 * Safety model: anyone may DM their friends. Non-friends can start a
 * conversation only if the recipient's "who can message you" setting allows
 * it; such conversations land in the recipient's Message requests, without
 * a push notification by default, until they accept or reply.
 */

export async function privateChannelFor(ctx: Ctx, viewerId: string, channelId: string): Promise<Channel> {
  const [row] = await ctx.sql<(ChannelRow & { pinned: boolean; accepted: boolean; hidden: boolean })[]>`
    SELECT c.*, r.pinned, r.accepted, r.hidden FROM channels c
    JOIN channel_recipients r ON r.channel_id = c.id AND r.user_id = ${viewerId}
    WHERE c.id = ${channelId}`;
  if (!row) throw notFound('Conversation');
  const others = await ctx.sql<{ user_id: string }[]>`SELECT user_id FROM channel_recipients WHERE channel_id = ${channelId} AND user_id <> ${viewerId} ORDER BY joined_at`;
  const users = await loadUsers(ctx, others.map((o) => o.user_id));
  return toChannel(ctx, row, [], {
    recipients: others.map((o) => users.get(o.user_id)!).filter(Boolean),
    dm: { pinned: row.pinned, accepted: row.accepted, hidden: row.hidden },
  });
}

export async function listPrivateChannels(ctx: Ctx, userId: string): Promise<Channel[]> {
  const rows = await ctx.sql<(ChannelRow & { pinned: boolean; accepted: boolean; hidden: boolean })[]>`
    SELECT c.*, r.pinned, r.accepted, r.hidden FROM channels c
    JOIN channel_recipients r ON r.channel_id = c.id
    WHERE r.user_id = ${userId} AND r.hidden = false
    ORDER BY COALESCE(c.last_message_id, c.id) DESC LIMIT 500`;
  if (!rows.length) return [];
  const recips = await ctx.sql<{ channel_id: string; user_id: string }[]>`
    SELECT channel_id, user_id FROM channel_recipients WHERE channel_id = ANY(${rows.map((r) => r.id)}::bigint[]) AND user_id <> ${userId}
    ORDER BY joined_at`;
  const users = await loadUsers(ctx, recips.map((r) => r.user_id));
  const byChannel = new Map<string, string[]>();
  for (const r of recips) byChannel.set(r.channel_id, [...(byChannel.get(r.channel_id) ?? []), r.user_id]);
  return rows.map((row) =>
    toChannel(ctx, row, [], {
      recipients: (byChannel.get(row.id) ?? []).map((u) => users.get(u)!).filter(Boolean),
      dm: { pinned: row.pinned, accepted: row.accepted, hidden: row.hidden },
    }),
  );
}

/** Whether `senderId` may start or continue a conversation with `targetId`. */
export async function dmAllowed(ctx: Ctx, senderId: string, targetId: string): Promise<{ allowed: boolean; friends: boolean; reason?: string }> {
  if (await isBlockedEitherWay(ctx, senderId, targetId)) return { allowed: false, friends: false, reason: 'You can’t message this person.' };
  const friends = (await relationshipBetween(ctx, senderId, targetId)) === 'friend';
  if (friends) return { allowed: true, friends };
  const target = await getFullUser(ctx, targetId).catch(() => null);
  if (!target) return { allowed: false, friends, reason: 'This account is no longer available.' };
  const policy = settingsOf(target).dmPolicy;
  if (policy === 'everyone') return { allowed: true, friends };
  if (policy === 'server_members' && (await sharesServer(ctx, senderId, targetId))) return { allowed: true, friends };
  return { allowed: false, friends, reason: 'This person only accepts messages from friends. Send a friend request instead.' };
}

export async function openDm(ctx: Ctx, userId: string, targetId: string): Promise<Channel> {
  if (userId === targetId) throw badRequest('You can’t message yourself. Try a server channel for notes.');
  const key = [userId, targetId].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1)).join(':');
  const [existing] = await ctx.sql<{ id: string }[]>`SELECT id FROM channels WHERE dm_key = ${key}`;
  if (existing) {
    await ctx.sql`UPDATE channel_recipients SET hidden = false WHERE channel_id = ${existing.id} AND user_id = ${userId}`;
    const ch = await privateChannelFor(ctx, userId, existing.id);
    ctx.hub.toUser(userId, 'CHANNEL_CREATE', ch);
    return ch;
  }
  const wait = ctx.limiter.take(`dm-open:${userId}`, Limits.dmOpen);
  if (wait) throw rateLimited(wait);
  const check = await dmAllowed(ctx, userId, targetId);
  if (!check.allowed) throw forbidden(check.reason);
  const id = ctx.ids.next();
  await ctx.sql.begin(async (tx) => {
    await tx`INSERT INTO channels (id, type, dm_key) VALUES (${id}, 'dm', ${key}) ON CONFLICT (dm_key) DO NOTHING`;
    await tx`INSERT INTO channel_recipients (channel_id, user_id) VALUES (${id}, ${userId}) ON CONFLICT DO NOTHING`;
    // The other side sees nothing until the first message; non-friends land in requests.
    await tx`INSERT INTO channel_recipients (channel_id, user_id, hidden, accepted) VALUES (${id}, ${targetId}, true, ${check.friends}) ON CONFLICT DO NOTHING`;
  });
  const [row] = await ctx.sql<{ id: string }[]>`SELECT id FROM channels WHERE dm_key = ${key}`;
  ctx.perms.invalidateChannel(row!.id);
  const ch = await privateChannelFor(ctx, userId, row!.id);
  ctx.hub.toUser(userId, 'CHANNEL_CREATE', ch);
  return ch;
}

async function friendsOf(ctx: Ctx, userId: string, candidates: string[]): Promise<Set<string>> {
  const rows = await ctx.sql<{ target_id: string }[]>`
    SELECT target_id FROM relationships WHERE user_id = ${userId} AND type = 'friend' AND target_id = ANY(${candidates}::bigint[])`;
  return new Set(rows.map((r) => r.target_id));
}

export async function createGroup(ctx: Ctx, userId: string, recipientIds: string[], name?: string): Promise<Channel> {
  const others = [...new Set(recipientIds)].filter((id) => id !== userId);
  if (others.length < 2) throw badRequest('Pick at least two friends for a group, or start a direct message.');
  if (others.length + 1 > L.groupMembersMax) throw badRequest(`Groups can have up to ${L.groupMembersMax} people.`);
  const friends = await friendsOf(ctx, userId, others);
  if (others.some((o) => !friends.has(o))) throw forbidden('You can only add friends to a group.');
  const wait = ctx.limiter.take(`dm-open:${userId}`, Limits.dmOpen);
  if (wait) throw rateLimited(wait);
  const id = ctx.ids.next();
  await ctx.sql.begin(async (tx) => {
    await tx`INSERT INTO channels (id, type, owner_id, name) VALUES (${id}, 'group', ${userId}, ${(name ?? '').trim().slice(0, 100)})`;
    for (const u of [userId, ...others]) await tx`INSERT INTO channel_recipients (channel_id, user_id) VALUES (${id}, ${u})`;
  });
  for (const u of [userId, ...others]) ctx.hub.toUser(u, 'CHANNEL_CREATE', await privateChannelFor(ctx, u, id));
  const { createNotification } = await import('./notifications');
  for (const u of others) await createNotification(ctx, { userId: u, type: 'group_add', actorId: userId, channelId: id, data: {} });
  return privateChannelFor(ctx, userId, id);
}

async function groupRow(ctx: Ctx, channelId: string) {
  const [row] = await ctx.sql<ChannelRow[]>`SELECT * FROM channels WHERE id = ${channelId} AND type = 'group'`;
  if (!row) throw notFound('Group');
  return row;
}

async function broadcastGroup(ctx: Ctx, channelId: string) {
  const members = await ctx.perms.channelRecipients(channelId);
  for (const u of members) ctx.hub.toUser(u, 'CHANNEL_UPDATE', await privateChannelFor(ctx, u, channelId));
}

export async function addRecipient(ctx: Ctx, actorId: string, channelId: string, targetId: string) {
  await groupRow(ctx, channelId);
  const members = await ctx.perms.channelRecipients(channelId);
  if (!members.includes(actorId)) throw notFound('Group');
  if (members.includes(targetId)) return;
  if (members.length >= L.groupMembersMax) throw badRequest(`Groups can have up to ${L.groupMembersMax} people.`);
  if (!(await friendsOf(ctx, actorId, [targetId])).has(targetId)) throw forbidden('You can only add friends to a group.');
  await ctx.sql`INSERT INTO channel_recipients (channel_id, user_id) VALUES (${channelId}, ${targetId}) ON CONFLICT DO NOTHING`;
  ctx.perms.invalidateChannel(channelId);
  const { postSystemMessage } = await import('./messages');
  await postSystemMessage(ctx, channelId, actorId, 'group_add', { userId: targetId });
  ctx.hub.toUser(targetId, 'CHANNEL_CREATE', await privateChannelFor(ctx, targetId, channelId));
  await broadcastGroup(ctx, channelId);
  const { createNotification } = await import('./notifications');
  await createNotification(ctx, { userId: targetId, type: 'group_add', actorId, channelId, data: {} });
}

export async function removeRecipient(ctx: Ctx, actorId: string, channelId: string, targetId: string) {
  const group = await groupRow(ctx, channelId);
  const members = await ctx.perms.channelRecipients(channelId);
  if (!members.includes(actorId)) throw notFound('Group');
  if (!members.includes(targetId)) throw notFound('Member');
  if (actorId !== targetId && group.owner_id !== actorId) throw forbidden('Only the group owner can remove people.');
  await ctx.sql`DELETE FROM channel_recipients WHERE channel_id = ${channelId} AND user_id = ${targetId}`;
  ctx.perms.invalidateChannel(channelId);
  await ctx.voice.disconnectUserFromChannel(channelId, targetId, 'You left the group.');
  ctx.hub.toUser(targetId, 'CHANNEL_DELETE', { id: channelId, serverId: null, parentId: null });
  const remaining = members.filter((m) => m !== targetId);
  if (!remaining.length) {
    await ctx.sql`DELETE FROM channels WHERE id = ${channelId}`;
    return;
  }
  if (group.owner_id === targetId) {
    const [next] = await ctx.sql<{ user_id: string }[]>`SELECT user_id FROM channel_recipients WHERE channel_id = ${channelId} ORDER BY joined_at LIMIT 1`;
    await ctx.sql`UPDATE channels SET owner_id = ${next!.user_id} WHERE id = ${channelId}`;
  }
  const { postSystemMessage } = await import('./messages');
  await postSystemMessage(ctx, channelId, actorId, 'group_remove', { userId: targetId, left: actorId === targetId });
  await broadcastGroup(ctx, channelId);
}

export async function updateGroup(ctx: Ctx, actorId: string, channelId: string, u: { name?: string; iconKey?: string | null }) {
  const group = await groupRow(ctx, channelId);
  const members = await ctx.perms.channelRecipients(channelId);
  if (!members.includes(actorId)) throw notFound('Group');
  if (u.iconKey !== undefined && u.iconKey !== group.icon_key) {
    const { assertOwnImage } = await import('./uploads');
    assertOwnImage(u.iconKey, 'group_icon', actorId);
  }
  const name = u.name !== undefined ? u.name.trim().slice(0, 100) : group.name;
  await ctx.sql`UPDATE channels SET name = ${name}, icon_key = ${u.iconKey !== undefined ? u.iconKey : group.icon_key} WHERE id = ${channelId}`;
  if (u.name !== undefined && name !== group.name) {
    const { postSystemMessage } = await import('./messages');
    await postSystemMessage(ctx, channelId, actorId, 'group_rename', { name });
  }
  await broadcastGroup(ctx, channelId);
  return privateChannelFor(ctx, actorId, channelId);
}

/** Pin, close (hide until the next message) or accept a message request. */
export async function setPrivatePrefs(ctx: Ctx, userId: string, channelId: string, p: { pinned?: boolean; hidden?: boolean; accepted?: boolean }) {
  const [r] = await ctx.sql<{ pinned: boolean; hidden: boolean; accepted: boolean }[]>`
    SELECT pinned, hidden, accepted FROM channel_recipients WHERE channel_id = ${channelId} AND user_id = ${userId}`;
  if (!r) throw notFound('Conversation');
  await ctx.sql`
    UPDATE channel_recipients SET pinned = ${p.pinned ?? r.pinned}, hidden = ${p.hidden ?? r.hidden}, accepted = ${p.accepted ?? r.accepted}
    WHERE channel_id = ${channelId} AND user_id = ${userId}`;
  const ch = await privateChannelFor(ctx, userId, channelId);
  if (p.hidden) ctx.hub.toUser(userId, 'CHANNEL_DELETE', { id: channelId, serverId: null, parentId: null });
  else ctx.hub.toUser(userId, 'CHANNEL_UPDATE', ch);
  return ch;
}

/** Declining a request hides it and, optionally, blocks the sender. */
export async function declineRequest(ctx: Ctx, userId: string, channelId: string, block: boolean) {
  const ch = await privateChannelFor(ctx, userId, channelId);
  if (ch.type !== 'dm' || ch.dm?.accepted) throw badRequest('That conversation isn’t a message request.');
  await setPrivatePrefs(ctx, userId, channelId, { hidden: true });
  if (block && ch.recipients?.[0]) {
    const { blockUser } = await import('./relationships');
    await blockUser(ctx, userId, ch.recipients[0].id);
  }
}
