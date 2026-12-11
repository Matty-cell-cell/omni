import type { PublicUser, Relationship, RelationshipType, UserProfile, PresenceStatus, CustomStatus } from '@omni/shared';
import type { Ctx } from '../context';
import type { AnySql } from '../db';
import { notFound } from '../lib/errors';
import {
  customStatusOf,
  isoReq,
  settingsOf,
  toPublicUser,
  toSelfUser,
  type FullUserRow,
  type UserRow,
} from './serialize';

export async function loadUsers(ctx: Ctx, ids: Iterable<string>, sql: AnySql = ctx.sql): Promise<Map<string, PublicUser>> {
  const unique = [...new Set([...ids].filter(Boolean))];
  const map = new Map<string, PublicUser>();
  if (!unique.length) return map;
  const rows = await sql<UserRow[]>`
    SELECT id, username, display_name, avatar_key, avatar_color, deleted_at FROM users WHERE id = ANY(${unique}::bigint[])`;
  for (const r of rows) map.set(r.id, toPublicUser(ctx, r));
  return map;
}

export async function loadUser(ctx: Ctx, id: string): Promise<PublicUser> {
  const u = (await loadUsers(ctx, [id])).get(id);
  if (!u) throw notFound('User');
  return u;
}

export async function getFullUser(ctx: Ctx, id: string, sql: AnySql = ctx.sql): Promise<FullUserRow> {
  const [row] = await sql<FullUserRow[]>`SELECT * FROM users WHERE id = ${id}`;
  if (!row || row.deleted_at) throw notFound('User');
  return row;
}

export async function getSelf(ctx: Ctx, id: string) {
  return toSelfUser(ctx, await getFullUser(ctx, id));
}

export async function getSettings(ctx: Ctx, id: string) {
  return settingsOf(await getFullUser(ctx, id));
}

// ---- relationships -----------------------------------------------------------

export async function relationshipBetween(ctx: Ctx, userId: string, targetId: string, sql: AnySql = ctx.sql): Promise<RelationshipType | null> {
  const [r] = await sql<{ type: RelationshipType }[]>`SELECT type FROM relationships WHERE user_id = ${userId} AND target_id = ${targetId}`;
  return r?.type ?? null;
}

/** True when either side has blocked the other. */
export async function isBlockedEitherWay(ctx: Ctx, a: string, b: string, sql: AnySql = ctx.sql): Promise<boolean> {
  const [r] = await sql`
    SELECT 1 FROM relationships
    WHERE type = 'blocked' AND ((user_id = ${a} AND target_id = ${b}) OR (user_id = ${b} AND target_id = ${a}))
    LIMIT 1`;
  return !!r;
}

/** Users who blocked `userId` or whom `userId` blocked. */
export async function blockedSet(ctx: Ctx, userId: string): Promise<Set<string>> {
  const rows = await ctx.sql<{ other: string }[]>`
    SELECT target_id AS other FROM relationships WHERE user_id = ${userId} AND type = 'blocked'
    UNION SELECT user_id AS other FROM relationships WHERE target_id = ${userId} AND type = 'blocked'`;
  return new Set(rows.map((r) => r.other));
}

export async function sharesServer(ctx: Ctx, a: string, b: string, sql: AnySql = ctx.sql): Promise<boolean> {
  const [r] = await sql`
    SELECT 1 FROM server_members x JOIN server_members y ON x.server_id = y.server_id
    WHERE x.user_id = ${a} AND y.user_id = ${b} LIMIT 1`;
  return !!r;
}

export async function hasMutualFriend(ctx: Ctx, a: string, b: string): Promise<boolean> {
  const [r] = await ctx.sql`
    SELECT 1 FROM relationships x JOIN relationships y ON x.target_id = y.target_id
    WHERE x.user_id = ${a} AND y.user_id = ${b} AND x.type = 'friend' AND y.type = 'friend' LIMIT 1`;
  return !!r;
}

export async function listRelationships(ctx: Ctx, userId: string): Promise<Relationship[]> {
  const rows = await ctx.sql<{ target_id: string; type: RelationshipType; created_at: Date }[]>`
    SELECT target_id, type, created_at FROM relationships WHERE user_id = ${userId}`;
  const users = await loadUsers(ctx, rows.map((r) => r.target_id));
  return rows
    .filter((r) => users.has(r.target_id))
    .map((r) => ({ userId: r.target_id, type: r.type, user: users.get(r.target_id)!, since: isoReq(r.created_at) }));
}

export async function friendIds(ctx: Ctx, userId: string): Promise<string[]> {
  const rows = await ctx.sql<{ target_id: string }[]>`SELECT target_id FROM relationships WHERE user_id = ${userId} AND type = 'friend'`;
  return rows.map((r) => r.target_id);
}

// ---- presence ----------------------------------------------------------------

export interface PresenceRecord {
  status: PresenceStatus;
  customStatus: CustomStatus | null;
}

const customStatusCache = new Map<string, CustomStatus | null>();

export function rememberCustomStatus(userId: string, cs: CustomStatus | null) {
  customStatusCache.set(userId, cs);
}

export function presenceOf(ctx: Ctx, userId: string): PresenceRecord {
  const status = ctx.hub.presenceOf(userId);
  const cs = customStatusCache.get(userId) ?? null;
  const live = cs && (!cs.expiresAt || Date.parse(cs.expiresAt) > Date.now()) ? cs : null;
  return { status, customStatus: status === 'offline' ? null : live };
}

/** People who should receive this user's presence: friends, conversation partners, server co-members. */
async function presenceAudience(ctx: Ctx, userId: string): Promise<{ users: string[]; servers: string[] }> {
  const [friends, partners, servers, blocked] = await Promise.all([
    friendIds(ctx, userId),
    ctx.sql<{ user_id: string }[]>`
      SELECT DISTINCT r2.user_id FROM channel_recipients r1
      JOIN channel_recipients r2 ON r2.channel_id = r1.channel_id AND r2.user_id <> r1.user_id
      WHERE r1.user_id = ${userId}`,
    ctx.sql<{ server_id: string }[]>`SELECT server_id FROM server_members WHERE user_id = ${userId}`,
    blockedSet(ctx, userId),
  ]);
  const users = new Set<string>([...friends, ...partners.map((p) => p.user_id)]);
  for (const b of blocked) users.delete(b);
  return { users: [...users], servers: servers.map((s) => s.server_id) };
}

export async function broadcastPresence(ctx: Ctx, userId: string) {
  const { users, servers } = await presenceAudience(ctx, userId);
  const blocked = await blockedSet(ctx, userId);
  const p = presenceOf(ctx, userId);
  const payload = { userId, status: p.status, customStatus: p.customStatus };
  const targets = new Set(users);
  targets.add(userId);
  for (const s of servers) for (const u of ctx.hub.connectedUserIdsInServer(s)) if (!blocked.has(u)) targets.add(u);
  ctx.hub.toUsers(targets, 'PRESENCE_UPDATE', payload);
}

export async function loadPresencePrefs(ctx: Ctx, userId: string) {
  const row = await getFullUser(ctx, userId);
  const settings = settingsOf(row);
  ctx.hub.setStatusPreference(userId, row.status_preference, settings.showOnlineStatus);
  rememberCustomStatus(userId, customStatusOf(row));
}

// ---- profiles ----------------------------------------------------------------

export async function getProfile(ctx: Ctx, viewerId: string, targetId: string, serverId?: string): Promise<UserProfile> {
  const row = await getFullUser(ctx, targetId);
  const [relationship, blockedByTarget] = await Promise.all([
    relationshipBetween(ctx, viewerId, targetId),
    relationshipBetween(ctx, targetId, viewerId),
  ]);
  const base = toPublicUser(ctx, row);
  const blocked = blockedByTarget === 'blocked';

  const mutualServers = viewerId === targetId || blocked
    ? []
    : await ctx.sql<{ id: string; name: string; icon_key: string | null; nickname: string | null }[]>`
        SELECT s.id, s.name, s.icon_key, b.nickname FROM server_members a
        JOIN server_members b ON a.server_id = b.server_id
        JOIN servers s ON s.id = a.server_id
        WHERE a.user_id = ${viewerId} AND b.user_id = ${targetId}
        ORDER BY s.name LIMIT 50`;
  const mutualFriendRows = viewerId === targetId || blocked
    ? []
    : await ctx.sql<{ target_id: string }[]>`
        SELECT x.target_id FROM relationships x JOIN relationships y ON x.target_id = y.target_id
        WHERE x.user_id = ${viewerId} AND y.user_id = ${targetId} AND x.type = 'friend' AND y.type = 'friend' LIMIT 50`;
  const friends = await loadUsers(ctx, mutualFriendRows.map((r) => r.target_id));
  const [note] = await ctx.sql<{ note: string }[]>`SELECT note FROM user_notes WHERE user_id = ${viewerId} AND target_id = ${targetId}`;

  let member: UserProfile['member'] = null;
  if (serverId) {
    const viewerMember = await ctx.perms.member(serverId, viewerId);
    const m = viewerMember ? await ctx.perms.member(serverId, targetId) : null;
    if (m) {
      const [n] = await ctx.sql<{ nickname: string | null }[]>`SELECT nickname FROM server_members WHERE server_id = ${serverId} AND user_id = ${targetId}`;
      member = { serverId, nickname: n?.nickname ?? null, roles: m.roles, joinedAt: m.joinedAt };
    }
  }

  const p = blocked ? { status: 'offline' as const, customStatus: null } : presenceOf(ctx, targetId);
  return {
    ...base,
    bio: blocked ? '' : row.bio,
    pronouns: row.pronouns,
    bannerUrl: ctx.media.public(row.banner_key),
    bannerColor: row.banner_color,
    profileColor: row.profile_color,
    createdAt: isoReq(row.created_at),
    customStatus: p.customStatus,
    status: p.status,
    relationship: relationship,
    mutualServers: mutualServers.map((s) => ({ id: s.id, name: s.name, iconUrl: ctx.media.public(s.icon_key), nickname: s.nickname })),
    mutualFriends: [...friends.values()],
    note: note?.note ?? '',
    member,
  };
}

const AVATAR_COLORS = ['#C2410C', '#B45309', '#4D7C0F', '#0F766E', '#0369A1', '#6D28D9', '#BE185D', '#57534E', '#9F1239', '#1D4ED8'];

export function pickAvatarColor(seed: string): string {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length]!;
}
