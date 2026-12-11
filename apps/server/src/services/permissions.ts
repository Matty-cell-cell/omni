import {
  ALL_PERMISSIONS,
  Permission,
  computeBasePermissions,
  computeChannelPermissions,
  has,
  highestRolePosition,
  type PermissionOverwrite,
  type RoleLike,
} from '@omni/shared';
import type { Sql } from '../db';
import { forbidden, notFound } from '../lib/errors';
import { ageFromBirthDate } from './serialize';

/**
 * Server-side permission checks, backed by short-lived caches that are
 * invalidated explicitly whenever roles, overwrites, memberships or channels
 * change. Every write path that affects permissions must call an invalidate*
 * method (the services do).
 */

export interface ChannelInfo {
  id: string;
  type: string;
  serverId: string | null;
  parentId: string | null;
  categoryId: string | null;
  ageRestricted: boolean;
  slowmode: number;
  locked: boolean;
  threadAuthorId: string | null;
}

interface ServerInfo {
  id: string;
  ownerId: string;
  everyone: RoleLike;
  roles: Map<string, RoleLike & { name: string; mentionable: boolean }>;
  overwrites: Map<string, PermissionOverwrite[]>;
  verificationLevel: string;
  loadedAt: number;
}

export interface MemberInfo {
  serverId: string;
  userId: string;
  roles: string[];
  timeoutUntil: string | null;
  joinedAt: string;
  serverMute: boolean;
  serverDeaf: boolean;
}

interface UserInfo {
  isMinor: boolean;
  emailVerified: boolean;
  createdAt: number;
  isStaff: boolean;
  active: boolean;
}

const TTL = 60_000;
const MAX_ENTRIES = 50_000;

class TtlCache<V> {
  private map = new Map<string, { v: V; at: number }>();
  get(k: string): V | undefined {
    const e = this.map.get(k);
    if (!e) return undefined;
    if (Date.now() - e.at > TTL) {
      this.map.delete(k);
      return undefined;
    }
    return e.v;
  }
  set(k: string, v: V) {
    if (this.map.size >= MAX_ENTRIES) {
      const first = this.map.keys().next().value;
      if (first !== undefined) this.map.delete(first);
    }
    this.map.set(k, { v, at: Date.now() });
  }
  delete(k: string) {
    this.map.delete(k);
  }
  deleteWhere(pred: (k: string) => boolean) {
    for (const k of this.map.keys()) if (pred(k)) this.map.delete(k);
  }
  clear() {
    this.map.clear();
  }
}

export interface ChannelAccess {
  channel: ChannelInfo;
  /** Effective permissions. Private conversations get a fixed set. */
  perms: bigint;
  member: MemberInfo | null;
  /** Private conversations: the other participants. */
  recipients: string[] | null;
}

const PRIVATE_CHANNEL_PERMS =
  Permission.VIEW_CHANNEL |
  Permission.SEND_MESSAGES |
  Permission.READ_HISTORY |
  Permission.ADD_REACTIONS |
  Permission.ATTACH_FILES |
  Permission.EMBED_LINKS |
  Permission.CONNECT |
  Permission.SPEAK |
  Permission.VIDEO;

export class PermissionService {
  private servers = new TtlCache<ServerInfo | null>();
  private members = new TtlCache<MemberInfo | null>();
  private channels = new TtlCache<ChannelInfo | null>();
  private recipients = new TtlCache<string[]>();
  private users = new TtlCache<UserInfo | null>();

  constructor(private readonly sql: Sql) {}

  // ---- invalidation -------------------------------------------------------

  invalidateServer(serverId: string) {
    this.servers.delete(serverId);
  }
  invalidateMember(serverId: string, userId: string) {
    this.members.delete(`${serverId}:${userId}`);
  }
  invalidateAllMembers(serverId: string) {
    this.members.deleteWhere((k) => k.startsWith(`${serverId}:`));
  }
  invalidateChannel(channelId: string) {
    this.channels.delete(channelId);
    this.recipients.delete(channelId);
  }
  invalidateUser(userId: string) {
    this.users.delete(userId);
  }
  clear() {
    this.servers.clear();
    this.members.clear();
    this.channels.clear();
    this.recipients.clear();
    this.users.clear();
  }

  // ---- loaders ------------------------------------------------------------

  async user(userId: string): Promise<UserInfo | null> {
    const cached = this.users.get(userId);
    if (cached !== undefined) return cached;
    const [r] = await this.sql<{ date_of_birth: Date; email_verified_at: Date | null; created_at: Date; is_staff: boolean; deleted_at: Date | null; disabled_at: Date | null }[]>`
      SELECT date_of_birth, email_verified_at, created_at, is_staff, deleted_at, disabled_at FROM users WHERE id = ${userId}`;
    const info = r
      ? {
          isMinor: ageFromBirthDate(r.date_of_birth) < 18,
          emailVerified: !!r.email_verified_at,
          createdAt: new Date(r.created_at).getTime(),
          isStaff: r.is_staff,
          active: !r.deleted_at && !r.disabled_at,
        }
      : null;
    this.users.set(userId, info);
    return info;
  }

  async server(serverId: string): Promise<ServerInfo | null> {
    const cached = this.servers.get(serverId);
    if (cached !== undefined) return cached;
    const [s] = await this.sql<{ id: string; owner_id: string; verification_level: string }[]>`
      SELECT id, owner_id, verification_level FROM servers WHERE id = ${serverId}`;
    if (!s) {
      this.servers.set(serverId, null);
      return null;
    }
    const roles = await this.sql<{ id: string; permissions: string; position: number; name: string; mentionable: boolean }[]>`
      SELECT id, permissions, position, name, mentionable FROM roles WHERE server_id = ${serverId}`;
    const ows = await this.sql<{ channel_id: string; target_id: string; target_type: 'role' | 'member'; allow: string; deny: string }[]>`
      SELECT o.channel_id, o.target_id, o.target_type, o.allow, o.deny
      FROM permission_overwrites o JOIN channels c ON c.id = o.channel_id
      WHERE c.server_id = ${serverId}`;
    const roleMap = new Map<string, RoleLike & { name: string; mentionable: boolean }>();
    for (const r of roles) roleMap.set(r.id, { id: r.id, permissions: String(r.permissions), position: r.position, name: r.name, mentionable: r.mentionable });
    const overwrites = new Map<string, PermissionOverwrite[]>();
    for (const o of ows) {
      const list = overwrites.get(o.channel_id) ?? [];
      list.push({ id: o.target_id, type: o.target_type, allow: String(o.allow), deny: String(o.deny) });
      overwrites.set(o.channel_id, list);
    }
    const everyone = roleMap.get(serverId) ?? { id: serverId, permissions: '0', position: 0, name: '@everyone', mentionable: false };
    const info: ServerInfo = {
      id: serverId,
      ownerId: s.owner_id,
      everyone,
      roles: roleMap,
      overwrites,
      verificationLevel: s.verification_level,
      loadedAt: Date.now(),
    };
    this.servers.set(serverId, info);
    return info;
  }

  async member(serverId: string, userId: string): Promise<MemberInfo | null> {
    const key = `${serverId}:${userId}`;
    const cached = this.members.get(key);
    if (cached !== undefined) return cached;
    const [m] = await this.sql<{ timeout_until: Date | null; joined_at: Date; server_mute: boolean; server_deaf: boolean; roles: string[] }[]>`
      SELECT m.timeout_until, m.joined_at, m.server_mute, m.server_deaf,
        COALESCE(array_agg(mr.role_id) FILTER (WHERE mr.role_id IS NOT NULL), '{}') AS roles
      FROM server_members m
      LEFT JOIN member_roles mr ON mr.server_id = m.server_id AND mr.user_id = m.user_id
      WHERE m.server_id = ${serverId} AND m.user_id = ${userId}
      GROUP BY m.server_id, m.user_id`;
    const info: MemberInfo | null = m
      ? {
          serverId,
          userId,
          roles: m.roles.map(String),
          timeoutUntil: m.timeout_until ? new Date(m.timeout_until).toISOString() : null,
          joinedAt: new Date(m.joined_at).toISOString(),
          serverMute: m.server_mute,
          serverDeaf: m.server_deaf,
        }
      : null;
    this.members.set(key, info);
    return info;
  }

  /** Loads many members at once (for fan-out); results are cached individually. */
  async primeMembers(serverId: string, userIds: string[]) {
    const missing = userIds.filter((u) => this.members.get(`${serverId}:${u}`) === undefined);
    if (!missing.length) return;
    const rows = await this.sql<{ user_id: string; timeout_until: Date | null; joined_at: Date; server_mute: boolean; server_deaf: boolean; roles: string[] }[]>`
      SELECT m.user_id, m.timeout_until, m.joined_at, m.server_mute, m.server_deaf,
        COALESCE(array_agg(mr.role_id) FILTER (WHERE mr.role_id IS NOT NULL), '{}') AS roles
      FROM server_members m
      LEFT JOIN member_roles mr ON mr.server_id = m.server_id AND mr.user_id = m.user_id
      WHERE m.server_id = ${serverId} AND m.user_id = ANY(${missing}::bigint[])
      GROUP BY m.server_id, m.user_id`;
    const found = new Set<string>();
    for (const m of rows) {
      found.add(m.user_id);
      this.members.set(`${serverId}:${m.user_id}`, {
        serverId,
        userId: m.user_id,
        roles: m.roles.map(String),
        timeoutUntil: m.timeout_until ? new Date(m.timeout_until).toISOString() : null,
        joinedAt: new Date(m.joined_at).toISOString(),
        serverMute: m.server_mute,
        serverDeaf: m.server_deaf,
      });
    }
    for (const u of missing) if (!found.has(u)) this.members.set(`${serverId}:${u}`, null);
  }

  async channel(channelId: string): Promise<ChannelInfo | null> {
    if (!/^\d{1,20}$/.test(channelId)) return null;
    const cached = this.channels.get(channelId);
    if (cached !== undefined) return cached;
    const [c] = await this.sql<{ id: string; type: string; server_id: string | null; parent_id: string | null; category_id: string | null; age_restricted: boolean; slowmode: number; thread_locked: boolean; thread_author_id: string | null }[]>`
      SELECT id, type, server_id, parent_id, category_id, age_restricted, slowmode, thread_locked, thread_author_id FROM channels WHERE id = ${channelId}`;
    const info = c
      ? {
          id: c.id,
          type: c.type,
          serverId: c.server_id,
          parentId: c.parent_id,
          categoryId: c.category_id,
          ageRestricted: c.age_restricted,
          slowmode: c.slowmode,
          locked: c.thread_locked,
          threadAuthorId: c.thread_author_id,
        }
      : null;
    this.channels.set(channelId, info);
    return info;
  }

  async channelRecipients(channelId: string): Promise<string[]> {
    const cached = this.recipients.get(channelId);
    if (cached) return cached;
    const rows = await this.sql<{ user_id: string }[]>`SELECT user_id FROM channel_recipients WHERE channel_id = ${channelId}`;
    const ids = rows.map((r) => r.user_id);
    this.recipients.set(channelId, ids);
    return ids;
  }

  // ---- computation --------------------------------------------------------

  async basePermissions(serverId: string, userId: string): Promise<{ perms: bigint; member: MemberInfo; server: ServerInfo } | null> {
    const server = await this.server(serverId);
    if (!server) return null;
    const member = await this.member(serverId, userId);
    if (!member) return null;
    const roles = member.roles.map((id) => server.roles.get(id)).filter((r): r is NonNullable<typeof r> => !!r);
    const perms = computeBasePermissions({ userId, ownerId: server.ownerId, everyoneRole: server.everyone, memberRoles: roles });
    return { perms, member, server };
  }

  /** Effective permissions of a server member in a server channel (threads inherit from their parent). */
  async computeFor(userId: string, channel: ChannelInfo): Promise<{ perms: bigint; member: MemberInfo | null }> {
    if (!channel.serverId) return { perms: 0n, member: null };
    const server = await this.server(channel.serverId);
    if (!server) return { perms: 0n, member: null };
    const member = await this.member(channel.serverId, userId);
    if (!member) return { perms: 0n, member: null };
    const source = channel.type === 'thread' && channel.parentId ? channel.parentId : channel.id;
    const sourceInfo = source === channel.id ? channel : await this.channel(source);
    if (sourceInfo?.ageRestricted || channel.ageRestricted) {
      const u = await this.user(userId);
      if (!u || u.isMinor) return { perms: 0n, member };
    }
    const roles = member.roles.map((id) => server.roles.get(id)).filter((r): r is NonNullable<typeof r> => !!r);
    const perms = computeChannelPermissions({
      userId,
      ownerId: server.ownerId,
      everyoneRole: server.everyone,
      memberRoles: roles,
      overwrites: server.overwrites.get(source) ?? [],
      timeoutUntil: member.timeoutUntil,
    });
    return { perms, member };
  }

  /**
   * Resolves a channel the user can see, or throws 404 (never 403, so private
   * channels don't reveal that they exist).
   */
  async access(userId: string, channelId: string): Promise<ChannelAccess> {
    const channel = await this.channel(channelId);
    if (!channel) throw notFound('Channel');
    if (!channel.serverId) {
      const recipients = await this.channelRecipients(channelId);
      if (!recipients.includes(userId)) throw notFound('Channel');
      return { channel, perms: PRIVATE_CHANNEL_PERMS, member: null, recipients };
    }
    const { perms, member } = await this.computeFor(userId, channel);
    if (!has(perms, Permission.VIEW_CHANNEL)) throw notFound('Channel');
    return { channel, perms, member, recipients: null };
  }

  async require(userId: string, channelId: string, flag: bigint, message?: string): Promise<ChannelAccess> {
    const a = await this.access(userId, channelId);
    if (!has(a.perms, flag)) throw forbidden(message);
    return a;
  }

  /** Server-wide permission check (for settings, roles, moderation). */
  async requireServer(userId: string, serverId: string, flag: bigint, message?: string) {
    const base = await this.basePermissions(serverId, userId);
    if (!base) throw notFound('Server');
    if (flag !== 0n && !has(base.perms, flag)) throw forbidden(message);
    return base;
  }

  async canView(userId: string, channel: ChannelInfo): Promise<boolean> {
    if (!channel.serverId) return (await this.channelRecipients(channel.id)).includes(userId);
    const { perms } = await this.computeFor(userId, channel);
    return has(perms, Permission.VIEW_CHANNEL);
  }

  /** Highest role position, used to stop members acting on people at or above them. */
  async rank(serverId: string, userId: string): Promise<number> {
    const server = await this.server(serverId);
    const member = await this.member(serverId, userId);
    if (!server || !member) return -1;
    const roles = member.roles.map((id) => server.roles.get(id)).filter((r): r is NonNullable<typeof r> => !!r);
    return highestRolePosition(userId, server.ownerId, roles);
  }

  /** Throws unless `actor` outranks `target` (owners outrank everyone; nobody acts on the owner). */
  async requireOutranks(serverId: string, actorId: string, targetId: string) {
    const server = await this.server(serverId);
    if (!server) throw notFound('Server');
    if (targetId === server.ownerId) throw forbidden('Nobody can take that action on the server owner.');
    if (actorId === server.ownerId) return;
    const [a, t] = await Promise.all([this.rank(serverId, actorId), this.rank(serverId, targetId)]);
    if (a <= t) throw forbidden('You can only do that to members whose highest role is below yours.');
  }

  isAll(perms: bigint) {
    return perms === ALL_PERMISSIONS;
  }
}
