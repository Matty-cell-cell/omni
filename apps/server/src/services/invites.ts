import { Permission, has, type Invite } from '@omni/shared';
import type { Ctx } from '../context';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { inviteCode } from '../lib/crypto';
import { audit } from './audit';
import { getServerRow, joinServer } from './servers';
import { isoReq, toServerPreview, type ServerRow } from './serialize';
import { loadUsers } from './users';

interface InviteRow {
  code: string;
  server_id: string;
  channel_id: string | null;
  inviter_id: string | null;
  max_uses: number;
  uses: number;
  expires_at: Date | null;
  created_at: Date;
}

/** Allowed lifetimes, in seconds. 0 = never expires. */
export const INVITE_AGES = [1800, 3600, 21600, 43200, 86400, 604800, 0];

async function toInvite(ctx: Ctx, r: InviteRow, server?: ServerRow): Promise<Invite> {
  const s = server ?? (await getServerRow(ctx, r.server_id));
  const [ch] = r.channel_id ? await ctx.sql<{ id: string; name: string; type: string }[]>`SELECT id, name, type FROM channels WHERE id = ${r.channel_id}` : [];
  const inviter = r.inviter_id ? (await loadUsers(ctx, [r.inviter_id])).get(r.inviter_id) ?? null : null;
  return {
    code: r.code,
    server: toServerPreview(ctx, s, ctx.hub.onlineUserIdsInServer(s.id).size),
    channel: ch ? { id: ch.id, name: ch.name, type: ch.type as never } : null,
    inviter,
    expiresAt: r.expires_at ? isoReq(r.expires_at) : null,
    maxUses: r.max_uses,
    uses: r.uses,
    createdAt: isoReq(r.created_at),
  };
}

export async function createInvite(ctx: Ctx, userId: string, channelId: string, opts: { maxAge?: number; maxUses?: number }): Promise<Invite> {
  const access = await ctx.perms.require(userId, channelId, Permission.CREATE_INVITE, 'You can’t create invites here.');
  if (!access.channel.serverId) throw badRequest('Invites are for server channels.');
  const maxAge = opts.maxAge ?? 604800;
  if (!INVITE_AGES.includes(maxAge)) throw badRequest('Pick one of the offered expiry times.');
  const maxUses = opts.maxUses ?? 0;
  if (!Number.isInteger(maxUses) || maxUses < 0 || maxUses > 1000) throw badRequest('Uses can be 0 (no limit) to 1000.');
  const [s] = await ctx.sql<{ invites_paused_until: Date | null }[]>`SELECT invites_paused_until FROM servers WHERE id = ${access.channel.serverId}`;
  if (s?.invites_paused_until && new Date(s.invites_paused_until).getTime() > Date.now()) throw forbidden('Invites are paused for this server.');
  let row: InviteRow | undefined;
  for (let attempt = 0; attempt < 5 && !row; attempt++) {
    const code = inviteCode(8);
    [row] = await ctx.sql<InviteRow[]>`
      INSERT INTO invites (code, server_id, channel_id, inviter_id, max_uses, expires_at)
      VALUES (${code}, ${access.channel.serverId}, ${channelId}, ${userId}, ${maxUses}, ${maxAge ? new Date(Date.now() + maxAge * 1000) : null})
      ON CONFLICT (code) DO NOTHING RETURNING *`;
  }
  if (!row) throw new Error('could not allocate invite code');
  await audit(ctx, { serverId: access.channel.serverId, actorId: userId, action: 'invite_create', targetType: 'invite', targetLabel: row.code, changes: { maxAge: { to: maxAge }, maxUses: { to: maxUses } } });
  return toInvite(ctx, row);
}

async function validInvite(ctx: Ctx, code: string): Promise<InviteRow> {
  const clean = code.trim().replace(/^.*\//, '');
  if (!/^[A-Za-z0-9-]{2,32}$/.test(clean)) throw notFound('Invite');
  const [row] = await ctx.sql<InviteRow[]>`SELECT * FROM invites WHERE code = ${clean}`;
  if (!row) throw notFound('Invite');
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) throw notFound('Invite');
  if (row.max_uses && row.uses >= row.max_uses) throw notFound('Invite');
  return row;
}

/** Public preview: works without being a member, reveals only what the invite card shows. */
export async function previewInvite(ctx: Ctx, code: string): Promise<Invite> {
  return toInvite(ctx, await validInvite(ctx, code));
}

export async function acceptInvite(ctx: Ctx, userId: string, code: string) {
  const row = await validInvite(ctx, code);
  return joinServer(ctx, userId, row.server_id, { inviteCode: row.code });
}

export async function listInvites(ctx: Ctx, userId: string, serverId: string): Promise<Invite[]> {
  await ctx.perms.requireServer(userId, serverId, Permission.MANAGE_SERVER);
  const server = await getServerRow(ctx, serverId);
  const rows = await ctx.sql<InviteRow[]>`
    SELECT * FROM invites WHERE server_id = ${serverId} AND (expires_at IS NULL OR expires_at > now()) ORDER BY created_at DESC LIMIT 500`;
  return Promise.all(rows.map((r) => toInvite(ctx, r, server)));
}

export async function deleteInvite(ctx: Ctx, userId: string, code: string) {
  const [row] = await ctx.sql<InviteRow[]>`SELECT * FROM invites WHERE code = ${code}`;
  if (!row) throw notFound('Invite');
  const base = await ctx.perms.requireServer(userId, row.server_id, 0n);
  if (row.inviter_id !== userId && !has(base.perms, Permission.MANAGE_SERVER)) throw forbidden();
  await ctx.sql`DELETE FROM invites WHERE code = ${code}`;
  await audit(ctx, { serverId: row.server_id, actorId: userId, action: 'invite_delete', targetType: 'invite', targetLabel: code });
}
