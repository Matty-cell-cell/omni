import {
  ALL_PERMISSIONS,
  Limits as L,
  Permission,
  has,
  parsePermissions,
  type Member,
  type Role,
} from '@omni/shared';
import type { Ctx } from '../context';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { audit, recordCase } from './audit';
import { getServerRow, removeMembership, resyncServer } from './servers';
import { isoReq, toMember, toRole, type MemberRow, type RoleRow } from './serialize';
import { loadUsers } from './users';

// ---- member list ------------------------------------------------------------------

export async function listMembers(ctx: Ctx, viewerId: string, serverId: string, opts: { after?: string; limit: number; query?: string }) {
  await ctx.perms.requireServer(viewerId, serverId, 0n);
  const q = opts.query?.trim().toLowerCase().replace(/^@/, '');
  const rows = await ctx.sql<(MemberRow & { roles: string[] })[]>`
    SELECT m.*, COALESCE(array_agg(mr.role_id) FILTER (WHERE mr.role_id IS NOT NULL), '{}') AS roles
    FROM server_members m
    JOIN users u ON u.id = m.user_id
    LEFT JOIN member_roles mr ON mr.server_id = m.server_id AND mr.user_id = m.user_id
    WHERE m.server_id = ${serverId}
      ${opts.after ? ctx.sql`AND m.user_id > ${opts.after}` : ctx.sql``}
      ${q ? ctx.sql`AND (u.username::text ILIKE ${q + '%'} OR u.display_name ILIKE ${'%' + q + '%'} OR m.nickname ILIKE ${'%' + q + '%'})` : ctx.sql``}
    GROUP BY m.server_id, m.user_id
    ORDER BY m.user_id LIMIT ${opts.limit}`;
  const users = await loadUsers(ctx, rows.map((r) => r.user_id));
  return rows
    .filter((r) => users.has(r.user_id))
    .map((r) => ({
      ...toMember(r, users.get(r.user_id)!, r.roles.map(String)),
      status: ctx.hub.presenceOf(r.user_id),
    }));
}

export async function getMember(ctx: Ctx, viewerId: string, serverId: string, userId: string): Promise<Member> {
  await ctx.perms.requireServer(viewerId, serverId, 0n);
  return loadMember(ctx, serverId, userId);
}

export async function loadMember(ctx: Ctx, serverId: string, userId: string): Promise<Member> {
  const [r] = await ctx.sql<(MemberRow & { roles: string[] })[]>`
    SELECT m.*, COALESCE(array_agg(mr.role_id) FILTER (WHERE mr.role_id IS NOT NULL), '{}') AS roles
    FROM server_members m LEFT JOIN member_roles mr ON mr.server_id = m.server_id AND mr.user_id = m.user_id
    WHERE m.server_id = ${serverId} AND m.user_id = ${userId}
    GROUP BY m.server_id, m.user_id`;
  if (!r) throw notFound('Member');
  const user = (await loadUsers(ctx, [userId])).get(userId)!;
  return toMember(r, user, r.roles.map(String));
}

// ---- nickname and roles -------------------------------------------------------------

export async function updateMember(
  ctx: Ctx,
  actorId: string,
  serverId: string,
  targetId: string,
  u: { nickname?: string | null; roles?: string[] },
  reason?: string,
): Promise<Member> {
  const self = actorId === targetId;
  const base = await ctx.perms.requireServer(actorId, serverId, 0n);
  const target = await ctx.perms.member(serverId, targetId);
  if (!target) throw notFound('Member');

  if (u.nickname !== undefined) {
    const nick = u.nickname?.trim() || null;
    if (nick && nick.length > L.displayNameMax) throw badRequest('That nickname is too long.');
    if (self) {
      if (!has(base.perms, Permission.CHANGE_NICKNAME) && !has(base.perms, Permission.MANAGE_NICKNAMES)) throw forbidden('This server doesn’t allow nickname changes.');
    } else {
      if (!has(base.perms, Permission.MANAGE_NICKNAMES)) throw forbidden();
      await ctx.perms.requireOutranks(serverId, actorId, targetId);
    }
    const [before] = await ctx.sql<{ nickname: string | null }[]>`SELECT nickname FROM server_members WHERE server_id = ${serverId} AND user_id = ${targetId}`;
    await ctx.sql`UPDATE server_members SET nickname = ${nick} WHERE server_id = ${serverId} AND user_id = ${targetId}`;
    if (!self) {
      await audit(ctx, { serverId, actorId, action: 'member_update', targetType: 'member', targetId, changes: { nickname: { from: before?.nickname ?? null, to: nick } }, reason });
    }
  }

  if (u.roles !== undefined) {
    if (!has(base.perms, Permission.MANAGE_ROLES)) throw forbidden();
    const server = await ctx.perms.server(serverId);
    const wanted = [...new Set(u.roles)].filter((r) => r !== serverId);
    for (const r of wanted) if (!server?.roles.has(r)) throw badRequest('One of those roles doesn’t exist.');
    const actorRank = await ctx.perms.rank(serverId, actorId);
    const current = new Set(target.roles);
    const changed = [...wanted.filter((r) => !current.has(r)), ...target.roles.filter((r) => !wanted.includes(r))];
    for (const r of changed) {
      const role = server!.roles.get(r);
      if (role && role.position >= actorRank) throw forbidden('You can only assign roles below your highest role.');
    }
    // Owners may change anyone's roles; everyone else must outrank the target.
    if (!self && changed.length) await ctx.perms.requireOutranks(serverId, actorId, targetId);
    await ctx.sql.begin(async (tx) => {
      await tx`DELETE FROM member_roles WHERE server_id = ${serverId} AND user_id = ${targetId} AND NOT (role_id = ANY(${wanted}::bigint[]))`;
      for (const r of wanted) {
        await tx`INSERT INTO member_roles (server_id, user_id, role_id) VALUES (${serverId}, ${targetId}, ${r}) ON CONFLICT DO NOTHING`;
      }
    });
    if (changed.length) {
      const names = (ids: string[]) => ids.map((id) => server!.roles.get(id)?.name ?? id);
      await audit(ctx, {
        serverId,
        actorId,
        action: 'member_roles_update',
        targetType: 'member',
        targetId,
        changes: { added: { to: names(wanted.filter((r) => !current.has(r))) }, removed: { to: names(target.roles.filter((r) => !wanted.includes(r))) } },
        reason,
      });
    }
  }

  ctx.perms.invalidateMember(serverId, targetId);
  const member = await loadMember(ctx, serverId, targetId);
  ctx.hub.toServer(serverId, 'MEMBER_UPDATE', member);
  if (u.roles !== undefined) {
    // Visible channels may have changed for this member.
    const { buildSnapshots } = await import('./servers');
    const snap = (await buildSnapshots(ctx, serverId, [targetId])).get(targetId);
    if (snap) ctx.hub.toUser(targetId, 'SERVER_RESYNC', snap);
  }
  return member;
}

// ---- moderation ---------------------------------------------------------------------

/**
 * Tells the person what happened and why. The moderator's identity is deliberately left out:
 * it stays in the audit log and case history for staff, and isn't exposed to the person
 * being moderated.
 */
export async function moderationNotice(ctx: Ctx, serverId: string, targetId: string, _actorId: string, data: Record<string, unknown>) {
  const { createNotification } = await import('./notifications');
  await createNotification(ctx, { userId: targetId, type: 'moderation', actorId: null, serverId, data });
}

export async function timeoutMember(ctx: Ctx, actorId: string, serverId: string, targetId: string, seconds: number, reason?: string) {
  await ctx.perms.requireServer(actorId, serverId, Permission.TIMEOUT_MEMBERS);
  if (actorId === targetId) throw badRequest('You can’t time yourself out.');
  await ctx.perms.requireOutranks(serverId, actorId, targetId);
  const target = await ctx.perms.basePermissions(serverId, targetId);
  if (!target) throw notFound('Member');
  if (target.perms === ALL_PERMISSIONS) throw forbidden('Administrators can’t be timed out.');
  if (seconds < 0 || seconds > 28 * 86_400) throw badRequest('Timeouts last up to 28 days.');
  const until = seconds === 0 ? null : new Date(Date.now() + seconds * 1000);
  await ctx.sql`UPDATE server_members SET timeout_until = ${until} WHERE server_id = ${serverId} AND user_id = ${targetId}`;
  ctx.perms.invalidateMember(serverId, targetId);
  const action = seconds === 0 ? 'timeout_remove' : 'timeout';
  await audit(ctx, { serverId, actorId, action: 'member_timeout', targetType: 'member', targetId, changes: { timeoutUntil: { to: until?.toISOString() ?? null } }, reason });
  await recordCase(ctx, { serverId, targetId, moderatorId: actorId, action, reason, durationSeconds: seconds || null });
  if (seconds > 0) {
    await ctx.voice.disconnectUserFromServer(serverId, targetId, 'You were timed out.');
    await moderationNotice(ctx, serverId, targetId, actorId, { action: 'timeout', until: until!.toISOString(), reason: reason ?? null });
  } else {
    await moderationNotice(ctx, serverId, targetId, actorId, { action: 'timeout_remove', reason: reason ?? null });
  }
  const member = await loadMember(ctx, serverId, targetId);
  ctx.hub.toServer(serverId, 'MEMBER_UPDATE', member);
  return member;
}

export async function warnMember(ctx: Ctx, actorId: string, serverId: string, targetId: string, reason: string) {
  // Anyone who can time out, remove or ban may give a warning instead.
  const base = await ctx.perms.requireServer(actorId, serverId, 0n);
  if ((base.perms & (Permission.TIMEOUT_MEMBERS | Permission.KICK_MEMBERS | Permission.BAN_MEMBERS)) === 0n) {
    throw forbidden('You need a moderation permission to warn members.');
  }
  if (!reason.trim()) throw badRequest('Explain the warning so they know what to change.');
  await ctx.perms.requireOutranks(serverId, actorId, targetId);
  await recordCase(ctx, { serverId, targetId, moderatorId: actorId, action: 'warn', reason });
  await audit(ctx, { serverId, actorId, action: 'member_warn', targetType: 'member', targetId, reason });
  await moderationNotice(ctx, serverId, targetId, actorId, { action: 'warn', reason });
}

export async function kickMember(ctx: Ctx, actorId: string, serverId: string, targetId: string, reason?: string) {
  await ctx.perms.requireServer(actorId, serverId, Permission.KICK_MEMBERS);
  if (actorId === targetId) throw badRequest('Use “Leave server” instead.');
  await ctx.perms.requireOutranks(serverId, actorId, targetId);
  const server = await getServerRow(ctx, serverId);
  const removed = await removeMembership(ctx, serverId, targetId, 'kicked');
  if (!removed) throw notFound('Member');
  await audit(ctx, { serverId, actorId, action: 'member_kick', targetType: 'member', targetId, reason });
  await recordCase(ctx, { serverId, targetId, moderatorId: actorId, action: 'kick', reason });
  await moderationNotice(ctx, serverId, targetId, actorId, { action: 'kick', reason: reason ?? null, serverName: server.name });
}

export async function banMember(ctx: Ctx, actorId: string, serverId: string, targetId: string, opts: { reason?: string; deleteMessageSeconds?: number }) {
  await ctx.perms.requireServer(actorId, serverId, Permission.BAN_MEMBERS);
  if (actorId === targetId) throw badRequest('You can’t ban yourself.');
  const server = await getServerRow(ctx, serverId);
  if (await ctx.perms.member(serverId, targetId)) await ctx.perms.requireOutranks(serverId, actorId, targetId);
  else if (targetId === server.owner_id) throw forbidden();
  const [exists] = await ctx.sql`SELECT 1 FROM users WHERE id = ${targetId}`;
  if (!exists) throw notFound('User');
  await ctx.sql`
    INSERT INTO bans (server_id, user_id, moderator_id, reason) VALUES (${serverId}, ${targetId}, ${actorId}, ${opts.reason ?? null})
    ON CONFLICT (server_id, user_id) DO UPDATE SET reason = EXCLUDED.reason, moderator_id = EXCLUDED.moderator_id`;
  await removeMembership(ctx, serverId, targetId, 'banned');
  const seconds = Math.min(Math.max(opts.deleteMessageSeconds ?? 0, 0), 7 * 86_400);
  if (seconds > 0) {
    const deleted = await ctx.sql<{ id: string; channel_id: string }[]>`
      DELETE FROM messages WHERE server_id = ${serverId} AND author_id = ${targetId} AND id >= ${timestampFloorId(Date.now() - seconds * 1000)}
      RETURNING id, channel_id`;
    const byChannel = new Map<string, string[]>();
    for (const d of deleted) byChannel.set(d.channel_id, [...(byChannel.get(d.channel_id) ?? []), d.id]);
    for (const [channelId, ids] of byChannel) {
      const info = await ctx.perms.channel(channelId);
      if (info) await ctx.hub.toChannel(info, 'MESSAGE_DELETE_BULK', { ids, channelId, serverId });
    }
  }
  await audit(ctx, { serverId, actorId, action: 'member_ban', targetType: 'member', targetId, reason: opts.reason ?? null, changes: seconds ? { deletedMessagesSeconds: { to: seconds } } : {} });
  await recordCase(ctx, { serverId, targetId, moderatorId: actorId, action: 'ban', reason: opts.reason });
  await moderationNotice(ctx, serverId, targetId, actorId, { action: 'ban', reason: opts.reason ?? null, serverName: server.name });
}

function timestampFloorId(ms: number): string {
  const OMNI_EPOCH = 1735689600000;
  return (BigInt(Math.max(0, ms - OMNI_EPOCH)) << 22n).toString();
}

export async function unbanMember(ctx: Ctx, actorId: string, serverId: string, targetId: string, reason?: string) {
  await ctx.perms.requireServer(actorId, serverId, Permission.BAN_MEMBERS);
  const del = await ctx.sql`DELETE FROM bans WHERE server_id = ${serverId} AND user_id = ${targetId} RETURNING user_id`;
  if (!del.length) throw notFound('Ban');
  await audit(ctx, { serverId, actorId, action: 'member_unban', targetType: 'member', targetId, reason });
  await recordCase(ctx, { serverId, targetId, moderatorId: actorId, action: 'unban', reason });
}

export async function listBans(ctx: Ctx, actorId: string, serverId: string) {
  await ctx.perms.requireServer(actorId, serverId, Permission.BAN_MEMBERS);
  const rows = await ctx.sql<{ user_id: string; reason: string | null; moderator_id: string | null; created_at: Date }[]>`
    SELECT user_id, reason, moderator_id, created_at FROM bans WHERE server_id = ${serverId} ORDER BY created_at DESC LIMIT 1000`;
  const users = await loadUsers(ctx, rows.flatMap((r) => [r.user_id, r.moderator_id ?? '']));
  return rows
    .filter((r) => users.has(r.user_id))
    .map((r) => ({ user: users.get(r.user_id)!, reason: r.reason, moderator: r.moderator_id ? users.get(r.moderator_id) ?? null : null, createdAt: isoReq(r.created_at) }));
}

// ---- roles ---------------------------------------------------------------------------

function cleanColor(c: string | null | undefined): string | null | undefined {
  if (c === undefined) return undefined;
  if (c === null || c === '') return null;
  if (!/^#[0-9a-fA-F]{6}$/.test(c)) throw badRequest('Colours are hex values like #E8A33D.');
  return c.toUpperCase();
}

async function assertCanGrant(ctx: Ctx, actorId: string, serverId: string, perms: bigint) {
  const base = await ctx.perms.requireServer(actorId, serverId, Permission.MANAGE_ROLES);
  // Nobody can hand out a permission they don't hold themselves.
  if ((perms & ~base.perms) !== 0n) throw forbidden('You can only grant permissions you have yourself.');
  return base;
}

export async function createRole(ctx: Ctx, actorId: string, serverId: string, input: { name?: string; color?: string | null; permissions?: string; hoist?: boolean; mentionable?: boolean }): Promise<Role> {
  const perms = parsePermissions(input.permissions ?? '0');
  await assertCanGrant(ctx, actorId, serverId, perms);
  const [{ count }] = await ctx.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM roles WHERE server_id = ${serverId}`;
  if (count >= L.rolesPerServer) throw badRequest(`Servers can have up to ${L.rolesPerServer} roles.`);
  const name = (input.name ?? 'New role').trim().slice(0, L.roleNameMax) || 'New role';
  const id = ctx.ids.next();
  // New roles go just above @everyone so they never outrank existing ones by accident.
  const [row] = await ctx.sql.begin(async (tx) => {
    await tx`UPDATE roles SET position = position + 1 WHERE server_id = ${serverId} AND id <> ${serverId}`;
    return tx<RoleRow[]>`
      INSERT INTO roles (id, server_id, name, color, position, permissions, hoist, mentionable)
      VALUES (${id}, ${serverId}, ${name}, ${cleanColor(input.color) ?? null}, 1, ${perms.toString()}, ${input.hoist ?? false}, ${input.mentionable ?? false})
      RETURNING *`;
  });
  ctx.perms.invalidateServer(serverId);
  await audit(ctx, { serverId, actorId, action: 'role_create', targetType: 'role', targetId: id, targetLabel: name });
  await broadcastRoles(ctx, serverId);
  return toRole(row!);
}

async function broadcastRoles(ctx: Ctx, serverId: string) {
  const rows = await ctx.sql<RoleRow[]>`SELECT * FROM roles WHERE server_id = ${serverId}`;
  for (const r of rows) ctx.hub.toServer(serverId, 'ROLE_UPDATE', toRole(r));
}

export async function updateRole(ctx: Ctx, actorId: string, serverId: string, roleId: string, input: { name?: string; color?: string | null; permissions?: string; hoist?: boolean; mentionable?: boolean }, reason?: string): Promise<Role> {
  const [before] = await ctx.sql<RoleRow[]>`SELECT * FROM roles WHERE id = ${roleId} AND server_id = ${serverId}`;
  if (!before) throw notFound('Role');
  const newPerms = input.permissions !== undefined ? parsePermissions(input.permissions) : parsePermissions(before.permissions);
  const changedBits = newPerms ^ parsePermissions(before.permissions);
  await assertCanGrant(ctx, actorId, serverId, changedBits);
  const server = await getServerRow(ctx, serverId);
  if (actorId !== server.owner_id && before.position >= (await ctx.perms.rank(serverId, actorId)) && roleId !== serverId) {
    throw forbidden('You can only edit roles below your highest role.');
  }
  if (roleId === serverId && (input.name !== undefined || input.hoist !== undefined || input.color !== undefined)) {
    throw badRequest('Only the permissions of @everyone can change.');
  }
  const name = input.name !== undefined ? input.name.trim().slice(0, L.roleNameMax) : before.name;
  if (!name) throw badRequest('Give the role a name.');
  const color = cleanColor(input.color);
  const [row] = await ctx.sql<RoleRow[]>`
    UPDATE roles SET name = ${name}, color = ${color === undefined ? before.color : color}, permissions = ${newPerms.toString()},
      hoist = ${input.hoist ?? before.hoist}, mentionable = ${input.mentionable ?? before.mentionable}
    WHERE id = ${roleId} RETURNING *`;
  ctx.perms.invalidateServer(serverId);
  await audit(ctx, {
    serverId,
    actorId,
    action: 'role_update',
    targetType: 'role',
    targetId: roleId,
    targetLabel: name,
    changes: {
      ...(name !== before.name ? { name: { from: before.name, to: name } } : {}),
      ...(changedBits ? { permissions: { from: String(before.permissions), to: newPerms.toString() } } : {}),
      ...(color !== undefined && color !== before.color ? { color: { from: before.color, to: color } } : {}),
    },
    reason,
  });
  ctx.hub.toServer(serverId, 'ROLE_UPDATE', toRole(row!));
  if (changedBits) await resyncServer(ctx, serverId);
  return toRole(row!);
}

export async function deleteRole(ctx: Ctx, actorId: string, serverId: string, roleId: string) {
  if (roleId === serverId) throw badRequest('@everyone can’t be deleted.');
  const [role] = await ctx.sql<RoleRow[]>`SELECT * FROM roles WHERE id = ${roleId} AND server_id = ${serverId}`;
  if (!role) throw notFound('Role');
  await ctx.perms.requireServer(actorId, serverId, Permission.MANAGE_ROLES);
  const server = await getServerRow(ctx, serverId);
  if (actorId !== server.owner_id && role.position >= (await ctx.perms.rank(serverId, actorId))) throw forbidden('You can only delete roles below your highest role.');
  await ctx.sql`DELETE FROM roles WHERE id = ${roleId}`;
  await ctx.sql`DELETE FROM permission_overwrites WHERE target_id = ${roleId}`;
  ctx.perms.invalidateServer(serverId);
  ctx.perms.invalidateAllMembers(serverId);
  await audit(ctx, { serverId, actorId, action: 'role_delete', targetType: 'role', targetId: roleId, targetLabel: role.name });
  ctx.hub.toServer(serverId, 'ROLE_DELETE', { id: roleId, serverId });
  await resyncServer(ctx, serverId);
}

/** Order is highest first. @everyone always stays at the bottom. */
export async function reorderRoles(ctx: Ctx, actorId: string, serverId: string, orderedIds: string[]) {
  await ctx.perms.requireServer(actorId, serverId, Permission.MANAGE_ROLES);
  const server = await getServerRow(ctx, serverId);
  const roles = await ctx.sql<RoleRow[]>`SELECT * FROM roles WHERE server_id = ${serverId} AND id <> ${serverId}`;
  const ids = orderedIds.filter((id) => id !== serverId);
  if (ids.length !== roles.length || !roles.every((r) => ids.includes(r.id))) throw badRequest('Send every role exactly once.');
  const actorRank = await ctx.perms.rank(serverId, actorId);
  const newPos = new Map(ids.map((id, i) => [id, ids.length - i]));
  if (actorId !== server.owner_id) {
    for (const r of roles) {
      const moved = newPos.get(r.id) !== r.position;
      if (moved && (r.position >= actorRank || newPos.get(r.id)! >= actorRank)) throw forbidden('You can only move roles below your highest role.');
    }
  }
  await ctx.sql.begin(async (tx) => {
    for (const [id, pos] of newPos) await tx`UPDATE roles SET position = ${pos} WHERE id = ${id}`;
  });
  ctx.perms.invalidateServer(serverId);
  await broadcastRoles(ctx, serverId);
}

export async function listRoles(ctx: Ctx, viewerId: string, serverId: string): Promise<Role[]> {
  await ctx.perms.requireServer(viewerId, serverId, 0n);
  const rows = await ctx.sql<RoleRow[]>`SELECT * FROM roles WHERE server_id = ${serverId} ORDER BY position DESC`;
  return rows.map(toRole);
}

export async function roleMemberCounts(ctx: Ctx, serverId: string): Promise<Record<string, number>> {
  const rows = await ctx.sql<{ role_id: string; n: number }[]>`SELECT role_id, count(*)::int AS n FROM member_roles WHERE server_id = ${serverId} GROUP BY role_id`;
  return Object.fromEntries(rows.map((r) => [r.role_id, r.n]));
}
