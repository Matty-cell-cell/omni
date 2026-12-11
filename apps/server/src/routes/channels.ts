import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { Limits as L } from '@omni/shared';
import type { Ctx } from '../context';
import * as channels from '../services/channels';
import { createInvite } from '../services/invites';
import * as msg from '../services/messages';
import * as priv from '../services/private';
import { authHook, id, limitParam, params, parse } from './util';
import { searchQuery } from './servers';

export function channelRoutes(app: FastifyInstance, ctx: Ctx) {
  const authed = { preHandler: authHook(ctx) };

  app.get('/channels/:channelId', authed, async (req) => {
    const { channelId } = params(req, 'channelId');
    const access = await ctx.perms.access(req.auth.userId, channelId);
    if (!access.channel.serverId) return priv.privateChannelFor(ctx, req.auth.userId, channelId);
    return channels.loadChannel(ctx, channelId);
  });

  app.patch('/channels/:channelId', authed, async (req) => {
    const { channelId } = params(req, 'channelId');
    const info = await ctx.perms.access(req.auth.userId, channelId);
    if (!info.channel.serverId) {
      const b = parse(z.object({ name: z.string().max(100).optional(), iconKey: z.string().max(200).nullable().optional() }), req.body);
      return priv.updateGroup(ctx, req.auth.userId, channelId, b);
    }
    const b = parse(
      z.object({
        name: z.string().max(L.threadTitleMax).optional(),
        topic: z.string().max(L.channelTopicMax).optional(),
        categoryId: id.nullable().optional(),
        ageRestricted: z.boolean().optional(),
        slowmode: z.number().int().min(0).max(21_600).optional(),
        userLimit: z.number().int().min(0).max(99).optional(),
        locked: z.boolean().optional(),
        pinned: z.boolean().optional(),
        tags: z.array(z.string().max(24)).max(5).optional(),
      }),
      req.body,
    );
    return channels.updateChannel(ctx, req.auth.userId, channelId, b);
  });

  app.delete('/channels/:channelId', authed, async (req, reply) => {
    const { channelId } = params(req, 'channelId');
    const info = await ctx.perms.access(req.auth.userId, channelId);
    if (!info.channel.serverId) {
      // Leaving a group, or closing a direct conversation.
      if (info.channel.type === 'group') await priv.removeRecipient(ctx, req.auth.userId, channelId, req.auth.userId);
      else await priv.setPrivatePrefs(ctx, req.auth.userId, channelId, { hidden: true });
    } else {
      await channels.deleteChannel(ctx, req.auth.userId, channelId);
    }
    reply.code(204);
  });

  app.put('/channels/:channelId/permissions/:targetId', authed, async (req) => {
    const { channelId, targetId } = params(req, 'channelId', 'targetId');
    const b = parse(z.object({ type: z.enum(['role', 'member']), allow: z.string().regex(/^\d{1,20}$/), deny: z.string().regex(/^\d{1,20}$/) }), req.body);
    return channels.setOverwrite(ctx, req.auth.userId, channelId, targetId, b);
  });

  app.delete('/channels/:channelId/permissions/:targetId', authed, async (req) => {
    const { channelId, targetId } = params(req, 'channelId', 'targetId');
    return channels.deleteOverwrite(ctx, req.auth.userId, channelId, targetId);
  });

  app.put('/channels/:channelId/recipients/:userId', authed, async (req, reply) => {
    const { channelId, userId } = params(req, 'channelId', 'userId');
    await priv.addRecipient(ctx, req.auth.userId, channelId, userId);
    reply.code(204);
  });

  app.delete('/channels/:channelId/recipients/:userId', authed, async (req, reply) => {
    const { channelId, userId } = params(req, 'channelId', 'userId');
    await priv.removeRecipient(ctx, req.auth.userId, channelId, userId);
    reply.code(204);
  });

  app.post('/channels/:channelId/invites', authed, async (req, reply) => {
    const { channelId } = params(req, 'channelId');
    const b = parse(z.object({ maxAge: z.number().int().optional(), maxUses: z.number().int().optional() }), req.body);
    reply.code(201);
    return createInvite(ctx, req.auth.userId, channelId, b);
  });

  // ---- messages ----
  app.get('/channels/:channelId/messages', authed, async (req) => {
    const { channelId } = params(req, 'channelId');
    const q = parse(z.object({ before: id.optional(), after: id.optional(), around: id.optional(), limit: limitParam(50, 100) }), req.query);
    return msg.listMessages(ctx, req.auth.userId, channelId, q);
  });

  app.get('/channels/:channelId/messages/:messageId', authed, async (req) => {
    const { channelId, messageId } = params(req, 'channelId', 'messageId');
    return msg.getMessage(ctx, req.auth.userId, channelId, messageId);
  });

  app.post('/channels/:channelId/messages', authed, async (req, reply) => {
    const { channelId } = params(req, 'channelId');
    const b = parse(
      z.object({
        content: z.string().max(L.messageMax + 100).default(''),
        replyToId: id.nullable().optional(),
        replyMention: z.boolean().optional(),
        attachmentIds: z.array(id).max(L.attachmentsPerMessage).optional(),
        nonce: z.string().max(64).nullable().optional(),
      }),
      req.body,
    );
    reply.code(201);
    return msg.createMessage(ctx, req.auth.userId, channelId, b);
  });

  app.patch('/channels/:channelId/messages/:messageId', authed, async (req) => {
    const { channelId, messageId } = params(req, 'channelId', 'messageId');
    const b = parse(z.object({ content: z.string().max(L.messageMax + 100) }), req.body);
    return msg.editMessage(ctx, req.auth.userId, channelId, messageId, b.content);
  });

  app.delete('/channels/:channelId/messages/:messageId', authed, async (req, reply) => {
    const { channelId, messageId } = params(req, 'channelId', 'messageId');
    const q = parse(z.object({ reason: z.string().max(L.reasonMax).optional() }), req.query);
    await msg.deleteMessage(ctx, req.auth.userId, channelId, messageId, q.reason);
    reply.code(204);
  });

  app.post('/channels/:channelId/messages/bulk-delete', authed, async (req) => {
    const { channelId } = params(req, 'channelId');
    const b = parse(z.object({ ids: z.array(id).min(1).max(100) }), req.body);
    return { deleted: await msg.bulkDelete(ctx, req.auth.userId, channelId, b.ids) };
  });

  const emojiParam = (req: { params: unknown }) => decodeURIComponent((req.params as { emoji: string }).emoji);

  app.put('/channels/:channelId/messages/:messageId/reactions/:emoji', authed, async (req, reply) => {
    const { channelId, messageId } = params(req, 'channelId', 'messageId');
    await msg.addReaction(ctx, req.auth.userId, channelId, messageId, emojiParam(req));
    reply.code(204);
  });

  app.delete('/channels/:channelId/messages/:messageId/reactions/:emoji', authed, async (req, reply) => {
    const { channelId, messageId } = params(req, 'channelId', 'messageId');
    const q = parse(z.object({ userId: id.optional() }), req.query);
    await msg.removeReaction(ctx, req.auth.userId, channelId, messageId, emojiParam(req), q.userId ?? req.auth.userId);
    reply.code(204);
  });

  app.get('/channels/:channelId/messages/:messageId/reactions/:emoji', authed, async (req) => {
    const { channelId, messageId } = params(req, 'channelId', 'messageId');
    return msg.listReactionUsers(ctx, req.auth.userId, channelId, messageId, emojiParam(req));
  });

  app.get('/channels/:channelId/pins', authed, async (req) => {
    const { channelId } = params(req, 'channelId');
    return msg.listPins(ctx, req.auth.userId, channelId);
  });

  app.put('/channels/:channelId/pins/:messageId', authed, async (req, reply) => {
    const { channelId, messageId } = params(req, 'channelId', 'messageId');
    await msg.setPinned(ctx, req.auth.userId, channelId, messageId, true);
    reply.code(204);
  });

  app.delete('/channels/:channelId/pins/:messageId', authed, async (req, reply) => {
    const { channelId, messageId } = params(req, 'channelId', 'messageId');
    await msg.setPinned(ctx, req.auth.userId, channelId, messageId, false);
    reply.code(204);
  });

  app.post('/channels/:channelId/typing', authed, async (req, reply) => {
    const { channelId } = params(req, 'channelId');
    await msg.startTyping(ctx, req.auth.userId, channelId);
    reply.code(204);
  });

  app.post('/channels/:channelId/ack', authed, async (req, reply) => {
    const { channelId } = params(req, 'channelId');
    const b = parse(z.object({ messageId: id.nullable().optional() }), req.body);
    await msg.ackChannel(ctx, req.auth.userId, channelId, b.messageId ?? null);
    reply.code(204);
  });

  app.get('/channels/:channelId/receipt', authed, async (req) => {
    const { channelId } = params(req, 'channelId');
    return { lastReadId: await msg.lastReadOfOther(ctx, req.auth.userId, channelId) };
  });

  app.get('/channels/:channelId/search', authed, async (req) => {
    const { channelId } = params(req, 'channelId');
    return msg.searchMessages(ctx, req.auth.userId, { channelId }, parse(searchQuery, req.query));
  });

  app.get('/users/@me/search', authed, async (req) => msg.searchMessages(ctx, req.auth.userId, {}, parse(searchQuery, req.query)));

  // ---- forum & media posts ----
  app.get('/channels/:channelId/threads', authed, async (req) => {
    const { channelId } = params(req, 'channelId');
    const q = parse(z.object({ before: id.optional(), limit: limitParam(25, 50), q: z.string().max(100).optional(), tag: z.string().max(24).optional() }), req.query);
    return channels.listThreads(ctx, req.auth.userId, channelId, { before: q.before, limit: q.limit, query: q.q, tag: q.tag });
  });

  app.post('/channels/:channelId/threads', authed, async (req, reply) => {
    const { channelId } = params(req, 'channelId');
    const b = parse(
      z.object({
        title: z.string().max(L.threadTitleMax),
        content: z.string().max(L.messageMax).default(''),
        attachmentIds: z.array(id).max(L.attachmentsPerMessage).optional(),
        tags: z.array(z.string().max(24)).max(5).optional(),
      }),
      req.body,
    );
    reply.code(201);
    return channels.createThread(ctx, req.auth.userId, channelId, b);
  });

  // ---- calls in private conversations ----
  app.post('/channels/:channelId/call', authed, async (req) => {
    const { channelId } = params(req, 'channelId');
    return ctx.voice.startCall(req.auth.userId, channelId);
  });

  app.post('/channels/:channelId/call/decline', authed, async (req, reply) => {
    const { channelId } = params(req, 'channelId');
    await ctx.voice.declineCall(req.auth.userId, channelId);
    reply.code(204);
  });
}
