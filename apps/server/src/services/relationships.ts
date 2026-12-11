import { normalizeUsername, type Relationship, type RelationshipType } from '@omni/shared';
import type { Ctx } from '../context';
import { badRequest, forbidden, notFound, rateLimited } from '../lib/errors';
import { Limits } from '../lib/ratelimit';
import { isoReq, settingsOf } from './serialize';
import { broadcastPresence, getFullUser, hasMutualFriend, loadUsers, relationshipBetween, sharesServer } from './users';

async function emit(ctx: Ctx, userId: string, targetId: string) {
  const [row] = await ctx.sql<{ type: RelationshipType; created_at: Date }[]>`
    SELECT type, created_at FROM relationships WHERE user_id = ${userId} AND target_id = ${targetId}`;
  if (!row) {
    ctx.hub.toUser(userId, 'RELATIONSHIP_REMOVE', { userId: targetId });
    return;
  }
  const user = (await loadUsers(ctx, [targetId])).get(targetId)!;
  const rel: Relationship = { userId: targetId, type: row.type, user, since: isoReq(row.created_at) };
  ctx.hub.toUser(userId, 'RELATIONSHIP_ADD', rel);
}

async function requestAllowed(ctx: Ctx, from: string, to: string): Promise<string | null> {
  const target = await getFullUser(ctx, to);
  const policy = settingsOf(target).friendRequestPolicy;
  if (policy === 'everyone') return null;
  if (policy === 'nobody') return 'This person isn’t accepting friend requests.';
  if (policy === 'friends_of_friends') return (await hasMutualFriend(ctx, from, to)) ? null : 'This person only accepts requests from friends of friends.';
  // mutual_servers
  if ((await sharesServer(ctx, from, to)) || (await hasMutualFriend(ctx, from, to))) return null;
  return 'This person only accepts requests from people they share a server or friend with.';
}

export async function sendFriendRequest(ctx: Ctx, userId: string, target: { username?: string; userId?: string }): Promise<Relationship> {
  const wait = ctx.limiter.take(`friend:${userId}`, Limits.friendRequest);
  if (wait) throw rateLimited(wait, 'You’ve sent a lot of friend requests. Take a break and try again later.');
  let targetId = target.userId;
  if (!targetId && target.username) {
    const [row] = await ctx.sql<{ id: string }[]>`SELECT id FROM users WHERE username = ${normalizeUsername(target.username)} AND deleted_at IS NULL`;
    // Same message whether or not the username exists or allows requests is not
    // useful to people, so be specific: usernames are public anyway.
    if (!row) throw notFound('Nobody with that username');
    targetId = row.id;
  }
  if (!targetId) throw badRequest('Who do you want to add?');
  if (targetId === userId) throw badRequest('You can’t add yourself.');

  const mine = await relationshipBetween(ctx, userId, targetId);
  const theirs = await relationshipBetween(ctx, targetId, userId);
  if (mine === 'blocked') throw badRequest('Unblock this person first.');
  if (theirs === 'blocked') throw forbidden('You can’t send a friend request to this person.');
  if (mine === 'friend') throw badRequest('You’re already friends.');
  if (mine === 'outgoing') return (await relationshipFor(ctx, userId, targetId))!;

  if (mine === 'incoming') {
    // They already asked: this is an accept.
    return acceptFriendRequest(ctx, userId, targetId);
  }
  const problem = await requestAllowed(ctx, userId, targetId);
  if (problem) throw forbidden(problem);
  await ctx.sql.begin(async (tx) => {
    await tx`INSERT INTO relationships (user_id, target_id, type) VALUES (${userId}, ${targetId}, 'outgoing') ON CONFLICT (user_id, target_id) DO UPDATE SET type = 'outgoing', created_at = now()`;
    await tx`INSERT INTO relationships (user_id, target_id, type) VALUES (${targetId}, ${userId}, 'incoming') ON CONFLICT (user_id, target_id) DO UPDATE SET type = 'incoming', created_at = now()`;
  });
  await emit(ctx, userId, targetId);
  await emit(ctx, targetId, userId);
  const { createNotification } = await import('./notifications');
  await createNotification(ctx, { userId: targetId, type: 'friend_request', actorId: userId, data: {} });
  return (await relationshipFor(ctx, userId, targetId))!;
}

export async function acceptFriendRequest(ctx: Ctx, userId: string, targetId: string): Promise<Relationship> {
  const mine = await relationshipBetween(ctx, userId, targetId);
  if (mine !== 'incoming') throw badRequest('There’s no friend request from this person.');
  await ctx.sql.begin(async (tx) => {
    await tx`UPDATE relationships SET type = 'friend', created_at = now() WHERE user_id = ${userId} AND target_id = ${targetId}`;
    await tx`
      INSERT INTO relationships (user_id, target_id, type) VALUES (${targetId}, ${userId}, 'friend')
      ON CONFLICT (user_id, target_id) DO UPDATE SET type = 'friend', created_at = now()`;
    // Friends can message each other directly: accept any pending request conversation.
    await tx`
      UPDATE channel_recipients r SET accepted = true FROM channels c
      WHERE c.id = r.channel_id AND c.type = 'dm' AND c.dm_key IN (${[userId, targetId].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1)).join(':')})`;
  });
  await emit(ctx, userId, targetId);
  await emit(ctx, targetId, userId);
  await ctx.sql`DELETE FROM notifications WHERE user_id = ${userId} AND actor_id = ${targetId} AND type = 'friend_request'`;
  const { createNotification } = await import('./notifications');
  await createNotification(ctx, { userId: targetId, type: 'friend_accept', actorId: userId, data: {} });
  // Each can now see the other's presence.
  await broadcastPresence(ctx, userId);
  await broadcastPresence(ctx, targetId);
  return (await relationshipFor(ctx, userId, targetId))!;
}

/** Removes a friend, cancels/declines a request, or unblocks. */
export async function removeRelationship(ctx: Ctx, userId: string, targetId: string) {
  const mine = await relationshipBetween(ctx, userId, targetId);
  if (!mine) return;
  await ctx.sql.begin(async (tx) => {
    await tx`DELETE FROM relationships WHERE user_id = ${userId} AND target_id = ${targetId}`;
    if (mine !== 'blocked') {
      await tx`DELETE FROM relationships WHERE user_id = ${targetId} AND target_id = ${userId} AND type <> 'blocked'`;
    }
  });
  if (mine === 'incoming') await ctx.sql`DELETE FROM notifications WHERE user_id = ${userId} AND actor_id = ${targetId} AND type = 'friend_request'`;
  if (mine === 'outgoing') await ctx.sql`DELETE FROM notifications WHERE user_id = ${targetId} AND actor_id = ${userId} AND type = 'friend_request'`;
  await emit(ctx, userId, targetId);
  if (mine !== 'blocked') await emit(ctx, targetId, userId);
}

export async function blockUser(ctx: Ctx, userId: string, targetId: string): Promise<Relationship> {
  if (userId === targetId) throw badRequest('You can’t block yourself.');
  const [exists] = await ctx.sql`SELECT 1 FROM users WHERE id = ${targetId}`;
  if (!exists) throw notFound('User');
  await ctx.sql.begin(async (tx) => {
    await tx`
      INSERT INTO relationships (user_id, target_id, type) VALUES (${userId}, ${targetId}, 'blocked')
      ON CONFLICT (user_id, target_id) DO UPDATE SET type = 'blocked', created_at = now()`;
    // The other person silently loses the friendship or request; they are not told they were blocked.
    await tx`DELETE FROM relationships WHERE user_id = ${targetId} AND target_id = ${userId} AND type <> 'blocked'`;
  });
  await ctx.sql`DELETE FROM notifications WHERE user_id = ${userId} AND actor_id = ${targetId} AND type IN ('friend_request', 'friend_accept')`;
  await emit(ctx, userId, targetId);
  await emit(ctx, targetId, userId);
  // Hide each other's presence.
  ctx.hub.toUser(targetId, 'PRESENCE_UPDATE', { userId, status: 'offline', customStatus: null });
  ctx.hub.toUser(userId, 'PRESENCE_UPDATE', { userId: targetId, status: 'offline', customStatus: null });
  return (await relationshipFor(ctx, userId, targetId))!;
}

async function relationshipFor(ctx: Ctx, userId: string, targetId: string): Promise<Relationship | null> {
  const [row] = await ctx.sql<{ type: RelationshipType; created_at: Date }[]>`
    SELECT type, created_at FROM relationships WHERE user_id = ${userId} AND target_id = ${targetId}`;
  if (!row) return null;
  const user = (await loadUsers(ctx, [targetId])).get(targetId)!;
  return { userId: targetId, type: row.type, user, since: isoReq(row.created_at) };
}

export async function setNote(ctx: Ctx, userId: string, targetId: string, note: string) {
  const clean = note.trim().slice(0, 500);
  if (!clean) await ctx.sql`DELETE FROM user_notes WHERE user_id = ${userId} AND target_id = ${targetId}`;
  else
    await ctx.sql`
      INSERT INTO user_notes (user_id, target_id, note) VALUES (${userId}, ${targetId}, ${clean})
      ON CONFLICT (user_id, target_id) DO UPDATE SET note = EXCLUDED.note, updated_at = now()`;
}
