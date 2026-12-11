import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { Limits as L, Permission } from '@omni/shared';
import type { Ctx } from '../context';
import { badRequest, forbidden } from '../lib/errors';
import { listAudit, listCases } from '../services/audit';
import * as channels from '../services/channels';
import { INVITE_AGES, acceptInvite, deleteInvite, listInvites, previewInvite } from '../services/invites';
import * as members from '../services/members';
import { ackServer, searchMessages } from '../services/messages';
import { listServerReports, resolveReport } from '../services/reports';
import * as servers from '../services/servers';
import { roleMemberCounts } from '../services/members';
import { assertOwnImage } from '../services/uploads';
import { authHook, id, limitParam, params, parse } from './util';

const reason = z.string().max(L.reasonMax).optional();

export function serverRoutes(app: FastifyInstance, ctx: Ctx) {
  const authed = { preHandler: authHook(ctx) };

  app.post('/servers', authed, async (req, reply) => {
    const b = parse(
      z.object({ name: z.string().max(L.serverNameMax), template: z.enum(['basic', 'community', 'study', 'gaming']).optional(), iconKey: z.string().max(200).nullable().optional() }),
      req.body,
    );
    assertOwnImage(b.iconKey, 'server_icon', req.auth.userId);
    reply.code(201);
    return servers.createServer(ctx, req.auth.userId, b);
  });

  app.get('/servers/:serverId', authed, async (req) => {
    const { serverId } = params(req, 'serverId');
    await ctx.perms.requireServer(req.auth.userId, serverId, 0n);
    const snap = (await servers.buildSnapshots(ctx, serverId, [req.auth.userId])).get(req.auth.userId);
    return snap;
  });

  app.patch('/servers/:serverId', authed, async (req) => {
    const { serverId } = params(req, 'serverId');
    const b = parse(
      z.object({
        name: z.string().max(L.serverNameMax).optional(),
        description: z.string().max(L.serverDescriptionMax).optional(),
        iconKey: z.string().max(200).nullable().optional(),
        bannerKey: z.string().max(200).nullable().optional(),
        visibility: z.enum(['public', 'private']).optional(),
        discoverable: z.boolean().optional(),
        category: z.string().max(30).nullable().optional(),
        tags: z.array(z.string().max(L.serverTagMax)).max(L.serverTags).optional(),
        verificationLevel: z.enum(['none', 'email', 'account_age', 'member_age']).optional(),
        defaultNotifications: z.enum(['all', 'mentions', 'nothing']).optional(),
        systemChannelId: id.nullable().optional(),
        rulesChannelId: id.nullable().optional(),
        raidProtection: z.boolean().optional(),
        invitesPaused: z.boolean().optional(),
        reason,
      }),
      req.body,
    );
    const { reason: r, ...rest } = b;
    return servers.updateServer(ctx, req.auth.userId, serverId, rest, r);
  });

  app.post('/servers/:serverId/delete', authed, async (req, reply) => {
    const { serverId } = params(req, 'serverId');
    const b = parse(z.object({ confirmName: z.string().max(L.serverNameMax) }), req.body);
    await servers.deleteServer(ctx, req.auth.userId, serverId, b.confirmName);
    reply.code(204);
  });

  app.post('/servers/:serverId/transfer', authed, async (req, reply) => {
    const { serverId } = params(req, 'serverId');
    const b = parse(z.object({ userId: id, password: z.string().max(200) }), req.body);
    await servers.transferOwnership(ctx, req.auth.userId, serverId, b.userId, b.password);
    reply.code(204);
  });

  app.post('/servers/:serverId/join', authed, async (req) => {
    const { serverId } = params(req, 'serverId');
    return servers.joinServer(ctx, req.auth.userId, serverId, { discovery: true });
  });

  app.post('/servers/:serverId/leave', authed, async (req, reply) => {
    const { serverId } = params(req, 'serverId');
    await servers.leaveServer(ctx, req.auth.userId, serverId);
    reply.code(204);
  });

  app.post('/servers/:serverId/ack', authed, async (req, reply) => {
    const { serverId } = params(req, 'serverId');
    await ackServer(ctx, req.auth.userId, serverId);
    reply.code(204);
  });

  // ---- members ----
  app.get('/servers/:serverId/members', authed, async (req) => {
    const { serverId } = params(req, 'serverId');
    const q = parse(z.object({ after: id.optional(), limit: limitParam(100, 1000), q: z.string().max(40).optional() }), req.query);
    return members.listMembers(ctx, req.auth.userId, serverId, { after: q.after, limit: q.limit, query: q.q });
  });

  app.get('/servers/:serverId/members/:userId', authed, async (req) => {
    const { serverId, userId } = params(req, 'serverId', 'userId');
    return members.getMember(ctx, req.auth.userId, serverId, userId);
  });

  app.patch('/servers/:serverId/members/:userId', authed, async (req) => {
    const { serverId, userId } = params(req, 'serverId', 'userId');
    const b = parse(z.object({ nickname: z.string().max(L.displayNameMax).nullable().optional(), roles: z.array(id).max(250).optional(), reason }), req.body);
    return members.updateMember(ctx, req.auth.userId, serverId, userId, b, b.reason);
  });

  app.post('/servers/:serverId/members/:userId/timeout', authed, async (req) => {
    const { serverId, userId } = params(req, 'serverId', 'userId');
    const b = parse(z.object({ seconds: z.number().int().min(0).max(28 * 86_400), reason }), req.body);
    return members.timeoutMember(ctx, req.auth.userId, serverId, userId, b.seconds, b.reason);
  });

  app.post('/servers/:serverId/members/:userId/warn', authed, async (req, reply) => {
    const { serverId, userId } = params(req, 'serverId', 'userId');
    const b = parse(z.object({ reason: z.string().min(1).max(L.reasonMax) }), req.body);
    await members.warnMember(ctx, req.auth.userId, serverId, userId, b.reason);
    reply.code(204);
  });

  app.post('/servers/:serverId/members/:userId/kick', authed, async (req, reply) => {
    const { serverId, userId } = params(req, 'serverId', 'userId');
    const b = parse(z.object({ reason }), req.body);
    await members.kickMember(ctx, req.auth.userId, serverId, userId, b.reason);
    reply.code(204);
  });

  app.post('/servers/:serverId/members/:userId/voice', authed, async (req, reply) => {
    const { serverId, userId } = params(req, 'serverId', 'userId');
    const b = parse(z.object({ mute: z.boolean().optional(), deafen: z.boolean().optional(), disconnect: z.boolean().optional(), reason }), req.body);
    if (b.disconnect) await ctx.voice.disconnectMember(req.auth.userId, serverId, userId, b.reason);
    else await ctx.voice.moderate(req.auth.userId, serverId, userId, b, b.reason);
    reply.code(204);
  });

  // ---- bans ----
  app.get('/servers/:serverId/bans', authed, async (req) => {
    const { serverId } = params(req, 'serverId');
    return members.listBans(ctx, req.auth.userId, serverId);
  });

  app.put('/servers/:serverId/bans/:userId', authed, async (req, reply) => {
    const { serverId, userId } = params(req, 'serverId', 'userId');
    const b = parse(z.object({ reason, deleteMessageSeconds: z.number().int().min(0).max(7 * 86_400).optional() }), req.body);
    await members.banMember(ctx, req.auth.userId, serverId, userId, b);
    reply.code(204);
  });

  app.delete('/servers/:serverId/bans/:userId', authed, async (req, reply) => {
    const { serverId, userId } = params(req, 'serverId', 'userId');
    await members.unbanMember(ctx, req.auth.userId, serverId, userId);
    reply.code(204);
  });

  // ---- roles ----
  const roleBody = z.object({
    name: z.string().max(L.roleNameMax).optional(),
    color: z.string().max(7).nullable().optional(),
    permissions: z.string().regex(/^\d{1,20}$/).optional(),
    hoist: z.boolean().optional(),
    mentionable: z.boolean().optional(),
    reason,
  });

  app.get('/servers/:serverId/roles', authed, async (req) => {
    const { serverId } = params(req, 'serverId');
    const roles = await members.listRoles(ctx, req.auth.userId, serverId);
    const counts = await roleMemberCounts(ctx, serverId);
    return roles.map((r) => ({ ...r, memberCount: r.isDefault ? null : counts[r.id] ?? 0 }));
  });

  app.post('/servers/:serverId/roles', authed, async (req, reply) => {
    const { serverId } = params(req, 'serverId');
    reply.code(201);
    return members.createRole(ctx, req.auth.userId, serverId, parse(roleBody, req.body));
  });

  app.patch('/servers/:serverId/roles/:roleId', authed, async (req) => {
    const { serverId, roleId } = params(req, 'serverId', 'roleId');
    const b = parse(roleBody, req.body);
    return members.updateRole(ctx, req.auth.userId, serverId, roleId, b, b.reason);
  });

  app.delete('/servers/:serverId/roles/:roleId', authed, async (req, reply) => {
    const { serverId, roleId } = params(req, 'serverId', 'roleId');
    await members.deleteRole(ctx, req.auth.userId, serverId, roleId);
    reply.code(204);
  });

  app.put('/servers/:serverId/roles-order', authed, async (req, reply) => {
    const { serverId } = params(req, 'serverId');
    const b = parse(z.object({ roleIds: z.array(id).max(L.rolesPerServer) }), req.body);
    await members.reorderRoles(ctx, req.auth.userId, serverId, b.roleIds);
    reply.code(204);
  });

  // ---- channels & categories ----
  app.post('/servers/:serverId/channels', authed, async (req, reply) => {
    const { serverId } = params(req, 'serverId');
    const b = parse(
      z.object({
        name: z.string().max(L.channelNameMax),
        type: z.enum(['text', 'voice', 'announcement', 'forum', 'media']),
        categoryId: id.nullable().optional(),
        topic: z.string().max(L.channelTopicMax).optional(),
        private: z.boolean().optional(),
        allowedRoleIds: z.array(id).max(50).optional(),
        ageRestricted: z.boolean().optional(),
        slowmode: z.number().int().min(0).max(21_600).optional(),
        userLimit: z.number().int().min(0).max(99).optional(),
      }),
      req.body,
    );
    reply.code(201);
    return channels.createChannel(ctx, req.auth.userId, serverId, b);
  });

  app.put('/servers/:serverId/layout', authed, async (req, reply) => {
    const { serverId } = params(req, 'serverId');
    const b = parse(
      z.object({
        channels: z.array(z.object({ id, position: z.number().int().min(0).max(10_000), categoryId: id.nullable() })).max(L.channelsPerServer),
        categories: z.array(z.object({ id, position: z.number().int().min(0).max(10_000) })).max(200),
      }),
      req.body,
    );
    await channels.reorderChannels(ctx, req.auth.userId, serverId, b);
    reply.code(204);
  });

  app.post('/servers/:serverId/categories', authed, async (req, reply) => {
    const { serverId } = params(req, 'serverId');
    const b = parse(z.object({ name: z.string().max(L.categoryNameMax) }), req.body);
    reply.code(201);
    return channels.createCategory(ctx, req.auth.userId, serverId, b.name);
  });

  app.patch('/categories/:categoryId', authed, async (req) => {
    const { categoryId } = params(req, 'categoryId');
    const b = parse(z.object({ name: z.string().max(L.categoryNameMax) }), req.body);
    return channels.updateCategory(ctx, req.auth.userId, categoryId, b.name);
  });

  app.delete('/categories/:categoryId', authed, async (req, reply) => {
    const { categoryId } = params(req, 'categoryId');
    await channels.deleteCategory(ctx, req.auth.userId, categoryId);
    reply.code(204);
  });

  // ---- invites ----
  app.get('/servers/:serverId/invites', authed, async (req) => {
    const { serverId } = params(req, 'serverId');
    return listInvites(ctx, req.auth.userId, serverId);
  });

  app.get('/invites/:code', async (req) => previewInvite(ctx, (req.params as { code: string }).code));

  app.post('/invites/:code', authed, async (req) => acceptInvite(ctx, req.auth.userId, (req.params as { code: string }).code));

  app.delete('/invites/:code', authed, async (req, reply) => {
    await deleteInvite(ctx, req.auth.userId, (req.params as { code: string }).code);
    reply.code(204);
  });

  app.get('/invite-options', async () => ({ maxAges: INVITE_AGES }));

  // ---- moderation records ----
  app.get('/servers/:serverId/audit-log', authed, async (req) => {
    const { serverId } = params(req, 'serverId');
    await ctx.perms.requireServer(req.auth.userId, serverId, Permission.VIEW_AUDIT_LOG);
    const q = parse(z.object({ before: id.optional(), limit: limitParam(50, 100), action: z.string().max(40).optional(), actorId: id.optional() }), req.query);
    return listAudit(ctx, serverId, q);
  });

  app.get('/servers/:serverId/moderation/cases', authed, async (req) => {
    const { serverId } = params(req, 'serverId');
    const base = await ctx.perms.requireServer(req.auth.userId, serverId, 0n);
    const q = parse(z.object({ userId: id.optional(), before: id.optional(), limit: limitParam(50, 100) }), req.query);
    const allowed = Permission.TIMEOUT_MEMBERS | Permission.KICK_MEMBERS | Permission.BAN_MEMBERS | Permission.VIEW_AUDIT_LOG;
    if ((base.perms & allowed) === 0n) throw forbidden('You need a moderation permission to see moderation history.');
    return listCases(ctx, serverId, { targetId: q.userId, before: q.before, limit: q.limit });
  });

  app.get('/servers/:serverId/reports', authed, async (req) => {
    const { serverId } = params(req, 'serverId');
    const q = parse(z.object({ status: z.enum(['open', 'actioned', 'dismissed', 'all']).default('open'), before: id.optional() }), req.query);
    return listServerReports(ctx, req.auth.userId, serverId, q.status, q.before);
  });

  app.post('/reports/:reportId/resolve', authed, async (req, reply) => {
    const { reportId } = params(req, 'reportId');
    const b = parse(z.object({ status: z.enum(['actioned', 'dismissed']), note: z.string().max(L.reasonMax).optional() }), req.body);
    await resolveReport(ctx, req.auth.userId, reportId, b);
    reply.code(204);
  });

  // ---- search ----
  app.get('/servers/:serverId/search', authed, async (req) => {
    const { serverId } = params(req, 'serverId');
    const q = parse(searchQuery, req.query);
    return searchMessages(ctx, req.auth.userId, { serverId }, q);
  });
}

export const searchQuery = z.object({
  q: z.string().max(200).optional(),
  authorId: id.optional(),
  channelId: id.optional(),
  mentions: id.optional(),
  has: z.enum(['image', 'video', 'file', 'link']).optional(),
  before: z.string().max(40).optional(),
  after: z.string().max(40).optional(),
  pinned: z.coerce.boolean().optional(),
  offset: z.coerce.number().int().min(0).max(975).default(0),
  limit: limitParam(25, 25),
});
