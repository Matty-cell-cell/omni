import {
  DEFAULT_EVERYONE_PERMISSIONS,
  Limits as L,
  Permission,
  has,
  type Member,
  type Server,
  type ServerSnapshot,
  type VoiceState,
} from '@omni/shared';
import type { Ctx } from '../context';
import type { AnySql } from '../db';
import { ApiError, badRequest, conflict, forbidden, notFound, rateLimited } from '../lib/errors';
import { verifyPassword } from '../lib/passwords';
import { Limits } from '../lib/ratelimit';
import { audit, diff } from './audit';
import type { ChannelInfo } from './permissions';
import {
  toCategory,
  toChannel,
  toMember,
  toRole,
  toPublicUser,
  toServer,
  type CategoryRow,
  type ChannelRow,
  type MemberRow,
  type OverwriteRow,
  type RoleRow,
  type ServerRow,
  type UserRow,
} from './serialize';
import { getFullUser, loadUsers } from './users';
import { assertOwnImage } from './uploads';

export type ServerTemplate = 'basic' | 'community' | 'study' | 'gaming';

interface TemplateChannel {
  name: string;
  type: 'text' | 'voice' | 'announcement' | 'forum' | 'media';
  topic?: string;
  system?: boolean;
  rules?: boolean;
}

const TEMPLATES: Record<ServerTemplate, { category: string; channels: TemplateChannel[] }[]> = {
  basic: [
    { category: 'Text', channels: [{ name: 'general', type: 'text', system: true }] },
    { category: 'Voice', channels: [{ name: 'Lounge', type: 'voice' }] },
  ],
  community: [
    {
      category: 'Start here',
      channels: [
        { name: 'welcome', type: 'announcement', topic: 'News and updates from the team.', system: true },
        { name: 'rules', type: 'text', topic: 'Please read before posting.', rules: true },
      ],
    },
    {
      category: 'Community',
      channels: [
        { name: 'general', type: 'text' },
        { name: 'help', type: 'forum', topic: 'Ask a question. One post per topic.' },
        { name: 'showcase', type: 'media', topic: 'Share what you made.' },
      ],
    },
    { category: 'Voice', channels: [{ name: 'Lounge', type: 'voice' }, { name: 'Meeting room', type: 'voice' }] },
  ],
  study: [
    { category: 'Text', channels: [{ name: 'general', type: 'text', system: true }, { name: 'resources', type: 'forum', topic: 'Notes, links and questions.' }] },
    { category: 'Study rooms', channels: [{ name: 'Quiet room', type: 'voice' }, { name: 'Group study', type: 'voice' }] },
  ],
  gaming: [
    { category: 'Text', channels: [{ name: 'general', type: 'text', system: true }, { name: 'clips', type: 'media', topic: 'Highlights and screenshots.' }, { name: 'looking-for-group', type: 'text' }] },
    { category: 'Voice', channels: [{ name: 'Squad 1', type: 'voice' }, { name: 'Squad 2', type: 'voice' }, { name: 'AFK', type: 'voice' }] },
  ],
};

export async function createServer(ctx: Ctx, userId: string, input: { name: string; template?: ServerTemplate; iconKey?: string | null }): Promise<ServerSnapshot> {
  const wait = ctx.limiter.take(`server-create:${userId}`, Limits.serverCreate);
  if (wait) throw rateLimited(wait);
  const name = input.name.trim();
  if (name.length < L.serverNameMin || name.length > L.serverNameMax) throw badRequest(`Server names are ${L.serverNameMin}–${L.serverNameMax} characters.`);
  const [{ count }] = await ctx.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM server_members WHERE user_id = ${userId}`;
  if (count >= L.serversPerUser) throw badRequest(`You can be in up to ${L.serversPerUser} servers. Leave one to create another.`);

  const serverId = ctx.ids.next();
  const template = TEMPLATES[input.template ?? 'basic'] ?? TEMPLATES.basic;
  await ctx.sql.begin(async (tx) => {
    await tx`
      INSERT INTO servers (id, name, owner_id, icon_key, member_count) VALUES (${serverId}, ${name}, ${userId}, ${input.iconKey ?? null}, 1)`;
    await tx`
      INSERT INTO roles (id, server_id, name, position, permissions) VALUES (${serverId}, ${serverId}, '@everyone', 0, ${DEFAULT_EVERYONE_PERMISSIONS.toString()})`;
    await tx`INSERT INTO server_members (server_id, user_id) VALUES (${serverId}, ${userId})`;
    let catPos = 0;
    let systemChannel: string | null = null;
    let rulesChannel: string | null = null;
    for (const group of template) {
      const catId = ctx.ids.next();
      await tx`INSERT INTO categories (id, server_id, name, position) VALUES (${catId}, ${serverId}, ${group.category}, ${catPos++})`;
      let chPos = 0;
      for (const ch of group.channels) {
        const id = ctx.ids.next();
        await tx`
          INSERT INTO channels (id, type, server_id, category_id, name, topic, position)
          VALUES (${id}, ${ch.type}, ${serverId}, ${catId}, ${ch.name}, ${ch.topic ?? ''}, ${chPos++})`;
        if (ch.type === 'announcement') {
          await tx`
            INSERT INTO permission_overwrites (channel_id, target_id, target_type, allow, deny)
            VALUES (${id}, ${serverId}, 'role', 0, ${(Permission.SEND_MESSAGES | Permission.CREATE_POSTS).toString()})`;
        }
        if (ch.system) systemChannel = id;
        if (ch.rules) {
          rulesChannel = id;
          await tx`
            INSERT INTO permission_overwrites (channel_id, target_id, target_type, allow, deny)
            VALUES (${id}, ${serverId}, 'role', 0, ${Permission.SEND_MESSAGES.toString()})`;
        }
      }
    }
    await tx`UPDATE servers SET system_channel_id = ${systemChannel}, rules_channel_id = ${rulesChannel} WHERE id = ${serverId}`;
  });
  ctx.hub.subscribeServer(userId, serverId);
  const snapshot = (await buildSnapshots(ctx, serverId, [userId])).get(userId)!;
  ctx.hub.toUser(userId, 'SERVER_CREATE', snapshot);
  return snapshot;
}

// ---- snapshots ------------------------------------------------------------------

export interface ServerData {
  server: ServerRow;
  roles: RoleRow[];
  categories: CategoryRow[];
  channels: ChannelRow[];
  overwrites: Map<string, OverwriteRow[]>;
  voice: VoiceState[];
}

export async function loadServerData(ctx: Ctx, serverId: string, sql: AnySql = ctx.sql): Promise<ServerData | null> {
  const [server] = await sql<ServerRow[]>`SELECT * FROM servers WHERE id = ${serverId}`;
  if (!server) return null;
  const [roles, categories, channels, ows, voice] = await Promise.all([
    sql<RoleRow[]>`SELECT * FROM roles WHERE server_id = ${serverId} ORDER BY position DESC, id`,
    sql<CategoryRow[]>`SELECT * FROM categories WHERE server_id = ${serverId} ORDER BY position, id`,
    sql<ChannelRow[]>`SELECT * FROM channels WHERE server_id = ${serverId} AND parent_id IS NULL ORDER BY position, id`,
    sql<OverwriteRow[]>`SELECT o.* FROM permission_overwrites o JOIN channels c ON c.id = o.channel_id WHERE c.server_id = ${serverId} AND c.parent_id IS NULL`,
    sql<({ user_id: string; channel_id: string; self_mute: boolean; self_deaf: boolean; video: boolean; screen: boolean; joined_at: Date; server_mute: boolean; server_deaf: boolean } & Omit<UserRow, 'id'>)[]>`
      SELECT v.*, m.server_mute, m.server_deaf, u.username, u.display_name, u.avatar_key, u.avatar_color, u.deleted_at FROM voice_states v
      JOIN server_members m ON m.server_id = v.server_id AND m.user_id = v.user_id
      JOIN users u ON u.id = v.user_id
      WHERE v.server_id = ${serverId}`,
  ]);
  const overwrites = new Map<string, OverwriteRow[]>();
  for (const o of ows) {
    const list = overwrites.get(o.channel_id) ?? [];
    list.push(o);
    overwrites.set(o.channel_id, list);
  }
  return {
    server,
    roles,
    categories,
    channels,
    overwrites,
    voice: voice.map((v) => ({
      userId: v.user_id,
      channelId: v.channel_id,
      serverId,
      selfMute: v.self_mute,
      selfDeaf: v.self_deaf,
      serverMute: v.server_mute,
      serverDeaf: v.server_deaf,
      video: v.video,
      screen: v.screen,
      joinedAt: new Date(v.joined_at).toISOString(),
      user: toPublicUser(ctx, { ...v, id: v.user_id }),
    })),
  };
}

export function channelInfoFromRow(r: ChannelRow): ChannelInfo {
  return {
    id: r.id,
    type: r.type,
    serverId: r.server_id,
    parentId: r.parent_id,
    categoryId: r.category_id,
    ageRestricted: r.age_restricted,
    slowmode: r.slowmode,
    locked: r.thread_locked,
    threadAuthorId: r.thread_author_id,
  };
}

/** One snapshot per user from a single load of the server's data. */
export async function buildSnapshots(ctx: Ctx, serverId: string, userIds: string[], data?: ServerData | null): Promise<Map<string, ServerSnapshot>> {
  const out = new Map<string, ServerSnapshot>();
  const d = data ?? (await loadServerData(ctx, serverId));
  if (!d || !userIds.length) return out;
  await ctx.perms.primeMembers(serverId, userIds);
  const memberRows = await ctx.sql<MemberRow[]>`
    SELECT * FROM server_members WHERE server_id = ${serverId} AND user_id = ANY(${userIds}::bigint[])`;
  const users = await loadUsers(ctx, userIds);
  const server = toServer(ctx, d.server);
  const roles = d.roles.map(toRole);
  const categories = d.categories.map(toCategory);
  for (const m of memberRows) {
    const info = await ctx.perms.member(serverId, m.user_id);
    const user = users.get(m.user_id);
    if (!info || !user) continue;
    const visible = [];
    for (const c of d.channels) {
      const { perms } = await ctx.perms.computeFor(m.user_id, channelInfoFromRow(c));
      if (has(perms, Permission.VIEW_CHANNEL)) visible.push(toChannel(ctx, c, d.overwrites.get(c.id) ?? []));
    }
    const visibleIds = new Set(visible.map((c) => c.id));
    out.set(m.user_id, {
      server,
      roles,
      categories,
      channels: visible,
      member: toMember(m, user, info.roles),
      voiceStates: d.voice.filter((v) => visibleIds.has(v.channelId)),
    });
  }
  return out;
}

/**
 * Re-sends a fresh snapshot to every connected member. Called after changes
 * that can alter which channels people see (roles, overwrites, channel moves).
 */
export async function resyncServer(ctx: Ctx, serverId: string) {
  ctx.perms.invalidateServer(serverId);
  const userIds = ctx.hub.connectedUserIdsInServer(serverId);
  if (!userIds.length) return;
  const data = await loadServerData(ctx, serverId);
  if (!data) return;
  for (let i = 0; i < userIds.length; i += 200) {
    const batch = userIds.slice(i, i + 200);
    const snaps = await buildSnapshots(ctx, serverId, batch, data);
    for (const [u, s] of snaps) ctx.hub.toUser(u, 'SERVER_RESYNC', s);
  }
}

export async function getServerRow(ctx: Ctx, serverId: string, sql: AnySql = ctx.sql): Promise<ServerRow> {
  const [s] = await sql<ServerRow[]>`SELECT * FROM servers WHERE id = ${serverId}`;
  if (!s) throw notFound('Server');
  return s;
}

// ---- settings ----------------------------------------------------------------------

export interface ServerUpdate {
  name?: string;
  description?: string;
  iconKey?: string | null;
  bannerKey?: string | null;
  visibility?: Server['visibility'];
  discoverable?: boolean;
  category?: string | null;
  tags?: string[];
  verificationLevel?: Server['verificationLevel'];
  defaultNotifications?: Server['defaultNotifications'];
  systemChannelId?: string | null;
  rulesChannelId?: string | null;
  raidProtection?: boolean;
  invitesPaused?: boolean;
}

export async function updateServer(ctx: Ctx, userId: string, serverId: string, u: ServerUpdate, reason?: string): Promise<Server> {
  await ctx.perms.requireServer(userId, serverId, Permission.MANAGE_SERVER);
  const before = await getServerRow(ctx, serverId);
  if (u.iconKey !== undefined && u.iconKey !== before.icon_key) assertOwnImage(u.iconKey, 'server_icon', userId);
  if (u.bannerKey !== undefined && u.bannerKey !== before.banner_key) assertOwnImage(u.bannerKey, 'server_banner', userId);
  if (u.name !== undefined) {
    u.name = u.name.trim();
    if (u.name.length < L.serverNameMin || u.name.length > L.serverNameMax) throw badRequest(`Server names are ${L.serverNameMin}–${L.serverNameMax} characters.`);
  }
  if (u.description !== undefined && u.description.length > L.serverDescriptionMax) throw badRequest('That description is too long.');
  if (u.tags) {
    u.tags = [...new Set(u.tags.map((t) => t.trim().toLowerCase()).filter(Boolean))];
    if (u.tags.length > L.serverTags || u.tags.some((t) => t.length > L.serverTagMax)) throw badRequest(`Use up to ${L.serverTags} short tags.`);
  }
  const visibility = u.visibility ?? before.visibility;
  const discoverable = u.discoverable ?? before.discoverable;
  if (discoverable && visibility !== 'public') throw badRequest('Only public servers can be listed in Discover.');
  if (discoverable && !(u.description ?? before.description).trim()) throw badRequest('Add a description before listing the server in Discover, so people know what it’s about.');
  for (const key of ['systemChannelId', 'rulesChannelId'] as const) {
    const ch = u[key];
    if (ch) {
      const info = await ctx.perms.channel(ch);
      if (!info || info.serverId !== serverId || info.type === 'voice' || info.type === 'thread') throw badRequest('Pick a text channel from this server.');
    }
  }
  const pausedUntil =
    u.invitesPaused === undefined ? before.invites_paused_until : u.invitesPaused ? new Date(Date.now() + 365 * 86_400_000) : null;

  const [row] = await ctx.sql<ServerRow[]>`
    UPDATE servers SET
      name = ${u.name ?? before.name},
      description = ${u.description ?? before.description},
      icon_key = ${u.iconKey !== undefined ? u.iconKey : before.icon_key},
      banner_key = ${u.bannerKey !== undefined ? u.bannerKey : before.banner_key},
      visibility = ${visibility},
      discoverable = ${discoverable},
      category = ${u.category !== undefined ? u.category : before.category},
      tags = ${u.tags ?? before.tags},
      verification_level = ${u.verificationLevel ?? before.verification_level},
      default_notifications = ${u.defaultNotifications ?? before.default_notifications},
      system_channel_id = ${u.systemChannelId !== undefined ? u.systemChannelId : before.system_channel_id},
      rules_channel_id = ${u.rulesChannelId !== undefined ? u.rulesChannelId : before.rules_channel_id},
      raid_protection = ${u.raidProtection ?? before.raid_protection},
      invites_paused_until = ${pausedUntil}
    WHERE id = ${serverId} RETURNING *`;
  ctx.perms.invalidateServer(serverId);
  const changes = diff(
    { name: before.name, description: before.description, visibility: before.visibility, discoverable: before.discoverable, verificationLevel: before.verification_level, raidProtection: before.raid_protection, invitesPaused: !!before.invites_paused_until, icon: before.icon_key, banner: before.banner_key },
    { name: u.name, description: u.description, visibility: u.visibility, discoverable: u.discoverable, verificationLevel: u.verificationLevel, raidProtection: u.raidProtection, invitesPaused: u.invitesPaused, icon: u.iconKey, banner: u.bannerKey },
  );
  if (Object.keys(changes).length) {
    await audit(ctx, { serverId, actorId: userId, action: u.invitesPaused !== undefined && Object.keys(changes).length === 1 ? 'raid_lockdown' : 'server_update', targetType: 'server', targetId: serverId, targetLabel: row!.name, changes, reason });
  }
  const server = toServer(ctx, row!);
  ctx.hub.toServer(serverId, 'SERVER_UPDATE', server);
  return server;
}

export async function deleteServer(ctx: Ctx, userId: string, serverId: string, confirmName: string) {
  const s = await getServerRow(ctx, serverId);
  if (s.owner_id !== userId) throw forbidden('Only the owner can delete a server.');
  if (confirmName.trim() !== s.name) throw badRequest('Type the server name exactly to confirm.');
  const members = await ctx.sql<{ user_id: string }[]>`SELECT user_id FROM server_members WHERE server_id = ${serverId}`;
  await ctx.voice.closeServerRooms(serverId);
  await ctx.sql`DELETE FROM servers WHERE id = ${serverId}`;
  ctx.perms.invalidateServer(serverId);
  ctx.perms.invalidateAllMembers(serverId);
  for (const m of members) {
    ctx.hub.unsubscribeServer(m.user_id, serverId);
    ctx.hub.toUser(m.user_id, 'SERVER_DELETE', { id: serverId, reason: 'deleted' });
  }
}

export async function transferOwnership(ctx: Ctx, userId: string, serverId: string, newOwnerId: string, password: string) {
  const s = await getServerRow(ctx, serverId);
  if (s.owner_id !== userId) throw forbidden('Only the owner can transfer ownership.');
  const me = await getFullUser(ctx, userId);
  if (!(await verifyPassword(me.password_hash, password))) throw new ApiError(400, 'validation', 'Your password isn’t right.', { fields: { password: 'Your password isn’t right.' } });
  if (!(await ctx.perms.member(serverId, newOwnerId))) throw badRequest('The new owner must be a member of the server.');
  if (newOwnerId === userId) return;
  await ctx.sql`UPDATE servers SET owner_id = ${newOwnerId} WHERE id = ${serverId}`;
  ctx.perms.invalidateServer(serverId);
  await audit(ctx, { serverId, actorId: userId, action: 'ownership_transfer', targetType: 'member', targetId: newOwnerId, changes: { owner: { from: userId, to: newOwnerId } } });
  const [row] = await ctx.sql<ServerRow[]>`SELECT * FROM servers WHERE id = ${serverId}`;
  ctx.hub.toServer(serverId, 'SERVER_UPDATE', toServer(ctx, row!));
  await resyncServer(ctx, serverId);
}

// ---- joining and leaving -------------------------------------------------------------

const RAID_WINDOW_SECONDS = 60;

export async function joinServer(ctx: Ctx, userId: string, serverId: string, via: { inviteCode?: string; discovery?: boolean }): Promise<ServerSnapshot> {
  const wait = ctx.limiter.take(`join:${userId}`, Limits.inviteJoin);
  if (wait) throw rateLimited(wait);
  const server = await getServerRow(ctx, serverId);
  if (await ctx.perms.member(serverId, userId)) {
    return (await buildSnapshots(ctx, serverId, [userId])).get(userId)!;
  }
  const [ban] = await ctx.sql`SELECT 1 FROM bans WHERE server_id = ${serverId} AND user_id = ${userId}`;
  if (ban) throw forbidden('You’re banned from this server.');
  if (via.discovery && !(server.visibility === 'public' && server.discoverable)) throw notFound('Server');
  if (server.invites_paused_until && new Date(server.invites_paused_until).getTime() > Date.now()) {
    throw new ApiError(403, 'forbidden', 'This server has paused new members for now. Try again later.');
  }
  const [{ count }] = await ctx.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM server_members WHERE user_id = ${userId}`;
  if (count >= L.serversPerUser) throw badRequest(`You can be in up to ${L.serversPerUser} servers. Leave one to join another.`);

  let joined = false;
  await ctx.sql.begin(async (tx) => {
    const ins = await tx`INSERT INTO server_members (server_id, user_id) VALUES (${serverId}, ${userId}) ON CONFLICT DO NOTHING RETURNING user_id`;
    if (!ins.length) return;
    joined = true;
    await tx`UPDATE servers SET member_count = member_count + 1 WHERE id = ${serverId}`;
    if (via.inviteCode) {
      const used = await tx`
        UPDATE invites SET uses = uses + 1
        WHERE code = ${via.inviteCode} AND server_id = ${serverId}
          AND (expires_at IS NULL OR expires_at > now()) AND (max_uses = 0 OR uses < max_uses)
        RETURNING code`;
      if (!used.length) throw new ApiError(410 as number, 'not_found', 'This invite has expired or reached its limit.');
    }
  });
  ctx.perms.invalidateMember(serverId, userId);
  if (joined) {
    const user = (await loadUsers(ctx, [userId])).get(userId)!;
    const [m] = await ctx.sql<MemberRow[]>`SELECT * FROM server_members WHERE server_id = ${serverId} AND user_id = ${userId}`;
    const member: Member = toMember(m!, user, []);
    ctx.hub.toServer(serverId, 'MEMBER_ADD', member);
    ctx.hub.subscribeServer(userId, serverId);
    const [updated] = await ctx.sql<ServerRow[]>`SELECT * FROM servers WHERE id = ${serverId}`;
    ctx.hub.toServer(serverId, 'SERVER_UPDATE', toServer(ctx, updated!));
    if (server.system_channel_id) {
      const { postSystemMessage } = await import('./messages');
      await postSystemMessage(ctx, server.system_channel_id, userId, 'member_join');
    }
    await checkRaid(ctx, server);
  }
  const snapshot = (await buildSnapshots(ctx, serverId, [userId])).get(userId)!;
  ctx.hub.toUser(userId, 'SERVER_CREATE', snapshot);
  return snapshot;
}

/** Anti-raid: an unusual spike of joins pauses invites and alerts moderators. */
async function checkRaid(ctx: Ctx, server: { id: string; raid_protection: boolean; member_count: number; name: string }) {
  if (!server.raid_protection) return;
  const [{ recent }] = await ctx.sql<{ recent: number }[]>`
    SELECT count(*)::int AS recent FROM server_members m JOIN servers s ON s.id = m.server_id
    WHERE m.server_id = ${server.id} AND m.user_id <> s.owner_id
      AND m.joined_at > now() - ${`${RAID_WINDOW_SECONDS} seconds`}::interval`;
  const threshold = Math.max(15, Math.ceil(server.member_count * 0.1));
  if (recent < threshold) return;
  const paused = await ctx.sql<ServerRow[]>`
    UPDATE servers SET invites_paused_until = now() + interval '1 hour'
    WHERE id = ${server.id} AND (invites_paused_until IS NULL OR invites_paused_until < now()) RETURNING *`;
  if (!paused.length) return;
  ctx.perms.invalidateServer(server.id);
  await audit(ctx, {
    serverId: server.id,
    actorId: null,
    action: 'raid_lockdown',
    targetType: 'server',
    targetId: server.id,
    targetLabel: server.name,
    reason: `${recent} people joined in ${RAID_WINDOW_SECONDS} seconds. Invites paused for an hour.`,
  });
  ctx.hub.toServer(server.id, 'SERVER_UPDATE', toServer(ctx, paused[0]!));
  const { notifyModerators } = await import('./notifications');
  await notifyModerators(ctx, server.id, Permission.MANAGE_SERVER | Permission.BAN_MEMBERS | Permission.KICK_MEMBERS, {
    kind: 'raid',
    joins: recent,
    seconds: RAID_WINDOW_SECONDS,
    message: `${recent} people joined ${server.name} within a minute, so invites were paused for an hour. You can resume them in Safety settings.`,
  });
}

export async function removeMembership(ctx: Ctx, serverId: string, userId: string, reason: 'left' | 'kicked' | 'banned', sql: AnySql = ctx.sql) {
  const del = await sql`DELETE FROM server_members WHERE server_id = ${serverId} AND user_id = ${userId} RETURNING user_id`;
  if (!del.length) return false;
  await sql`UPDATE servers SET member_count = GREATEST(member_count - 1, 0) WHERE id = ${serverId}`;
  await sql`DELETE FROM read_states WHERE user_id = ${userId} AND channel_id IN (SELECT id FROM channels WHERE server_id = ${serverId})`;
  await sql`DELETE FROM notification_overrides WHERE user_id = ${userId} AND (target_id = ${serverId} OR target_id IN (SELECT id FROM channels WHERE server_id = ${serverId}))`;
  ctx.perms.invalidateMember(serverId, userId);
  await ctx.voice.disconnectUserFromServer(serverId, userId, reason === 'left' ? 'You left the server.' : 'You were removed from the server.');
  ctx.hub.unsubscribeServer(userId, serverId);
  ctx.hub.toUser(userId, 'SERVER_DELETE', { id: serverId, reason });
  ctx.hub.toServer(serverId, 'MEMBER_REMOVE', { serverId, userId });
  const [row] = await ctx.sql<ServerRow[]>`SELECT * FROM servers WHERE id = ${serverId}`;
  if (row) ctx.hub.toServer(serverId, 'SERVER_UPDATE', toServer(ctx, row));
  return true;
}

export async function leaveServer(ctx: Ctx, userId: string, serverId: string) {
  const s = await getServerRow(ctx, serverId);
  if (s.owner_id === userId) throw badRequest('Transfer ownership or delete the server before leaving it.');
  const ok = await removeMembership(ctx, serverId, userId, 'left');
  if (!ok) throw notFound('Membership');
}

export async function listServerIdsFor(ctx: Ctx, userId: string): Promise<string[]> {
  const rows = await ctx.sql<{ server_id: string }[]>`SELECT server_id FROM server_members WHERE user_id = ${userId} ORDER BY joined_at`;
  return rows.map((r) => r.server_id);
}

export { conflict };
