import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { Limits as L } from '@omni/shared';
import type { Ctx } from '../context';
import { ApiError, badRequest, forbidden, notFound } from '../lib/errors';
import { safeFetch } from '../lib/linkpreview';
import { contentTypeForKey, assertSafeKey } from '../lib/storage';
import { isPublicKey } from '../lib/media';
import { categoryCounts, discover, featured, popularTags, publicPreview, setFeatured } from '../services/discovery';
import * as notif from '../services/notifications';
import { REPORT_REASONS, createReport, listAllReports, listMyReports, resolveReport } from '../services/reports';
import { uploadAttachment, uploadProfileImage } from '../services/uploads';
import { authHook, id, limitParam, params, parse } from './util';

export function miscRoutes(app: FastifyInstance, ctx: Ctx) {
  const authed = { preHandler: authHook(ctx) };

  // ---- notifications ----
  app.get('/notifications', authed, async (req) => {
    const q = parse(z.object({ before: id.optional(), limit: limitParam(30, 100), unread: z.coerce.boolean().optional(), type: z.enum(['all', 'mentions']).optional() }), req.query);
    return notif.listNotifications(ctx, req.auth.userId, { before: q.before, limit: q.limit, unreadOnly: q.unread, type: q.type });
  });

  app.post('/notifications/read', authed, async (req) => {
    const b = parse(z.object({ ids: z.union([z.array(id).max(200), z.literal('all')]) }), req.body);
    return { unread: await notif.markNotificationsRead(ctx, req.auth.userId, b.ids) };
  });

  app.delete('/notifications/:notificationId', authed, async (req, reply) => {
    const { notificationId } = params(req, 'notificationId');
    await notif.deleteNotification(ctx, req.auth.userId, notificationId);
    reply.code(204);
  });

  app.get('/notification-overrides', authed, async (req) => notif.listOverrides(ctx, req.auth.userId));

  app.put('/notification-overrides/:targetId', authed, async (req) => {
    const { targetId } = params(req, 'targetId');
    const b = parse(
      z.object({
        level: z.enum(['all', 'mentions', 'nothing']).nullable().optional(),
        muteSeconds: z.number().int().min(-1).max(31_536_000).nullable().optional(),
        suppressEveryone: z.boolean().optional(),
      }),
      req.body,
    );
    return notif.setOverride(ctx, req.auth.userId, targetId, b);
  });

  // ---- discovery ----
  app.get('/discover', authed, async (req) => {
    const q = parse(
      z.object({
        q: z.string().max(100).optional(),
        category: z.string().max(30).optional(),
        tag: z.string().max(24).optional(),
        sort: z.enum(['members', 'newest', 'name']).default('members'),
        offset: z.coerce.number().int().min(0).max(5000).default(0),
        limit: limitParam(20, 50),
      }),
      req.query,
    );
    return discover(ctx, q);
  });
  app.get('/discover/featured', authed, async () => featured(ctx));
  app.get('/discover/categories', authed, async () => categoryCounts(ctx));
  app.get('/discover/tags', authed, async () => popularTags(ctx));
  app.get('/discover/servers/:serverId', authed, async (req) => publicPreview(ctx, params(req, 'serverId').serverId));

  // ---- reports ----
  app.get('/report-reasons', async () => REPORT_REASONS);

  app.post('/reports', authed, async (req, reply) => {
    const b = parse(
      z.object({
        targetType: z.enum(['message', 'user', 'server']),
        targetId: id,
        channelId: id.optional(),
        reason: z.enum(REPORT_REASONS as [string, ...string[]]),
        details: z.string().max(L.reportDetailsMax).optional(),
      }),
      req.body,
    );
    reply.code(201);
    return createReport(ctx, req.auth.userId, b as Parameters<typeof createReport>[2]);
  });

  app.get('/reports/mine', authed, async (req) => listMyReports(ctx, req.auth.userId));

  // ---- OMNI staff (trust & safety) ----
  app.get('/admin/reports', authed, async (req) => {
    const q = parse(z.object({ status: z.enum(['open', 'actioned', 'dismissed', 'all']).default('open'), before: id.optional() }), req.query);
    return listAllReports(ctx, req.auth.userId, q.status, q.before);
  });
  app.post('/admin/reports/:reportId/resolve', authed, async (req, reply) => {
    const { reportId } = params(req, 'reportId');
    const b = parse(z.object({ status: z.enum(['actioned', 'dismissed']), note: z.string().max(L.reasonMax).optional() }), req.body);
    await resolveReport(ctx, req.auth.userId, reportId, b);
    reply.code(204);
  });
  app.put('/admin/servers/:serverId/featured', authed, async (req, reply) => {
    const { serverId } = params(req, 'serverId');
    const b = parse(z.object({ featured: z.boolean() }), req.body);
    await setFeatured(ctx, req.auth.userId, serverId, b.featured);
    reply.code(204);
  });
  app.post('/admin/users/:userId/disable', authed, async (req, reply) => {
    const { userId } = params(req, 'userId');
    if (!(await ctx.perms.user(req.auth.userId))?.isStaff) throw forbidden();
    const b = parse(z.object({ disabled: z.boolean(), reason: z.string().max(L.reasonMax).optional() }), req.body);
    await ctx.sql`UPDATE users SET disabled_at = ${b.disabled ? new Date() : null}, disabled_reason = ${b.reason ?? null} WHERE id = ${userId}`;
    ctx.perms.invalidateUser(userId);
    if (b.disabled) ctx.hub.closeUser(userId, 'account disabled');
    reply.code(204);
  });

  // ---- voice ----
  app.get('/voice/status', async () => ({ enabled: ctx.voice.enabled }));

  app.post('/voice/join', authed, async (req) => {
    const b = parse(z.object({ channelId: id }), req.body);
    return ctx.voice.join(req.auth.userId, b.channelId);
  });

  app.post('/voice/leave', authed, async (req, reply) => {
    await ctx.voice.leave(req.auth.userId);
    reply.code(204);
  });

  app.get('/channels/:channelId/voice-states', authed, async (req) => {
    const { channelId } = params(req, 'channelId');
    await ctx.perms.access(req.auth.userId, channelId);
    return ctx.voice.statesForChannel(channelId);
  });

  app.post('/webhooks/livekit', async (req, reply) => {
    try {
      await ctx.voice.handleWebhook(String(req.body ?? ''), req.headers.authorization);
    } catch (e) {
      if (e instanceof ApiError) throw e;
      ctx.log.warn({ err: e }, 'rejected media server webhook');
      throw new ApiError(401, 'unauthorized', 'Invalid webhook signature.');
    }
    reply.code(204);
  });

  // ---- uploads ----
  app.post('/attachments', authed, async (req, reply) => {
    const file = await req.file({ limits: { fileSize: L.uploadMaxBytes, files: 1, fields: 5 } });
    if (!file) throw badRequest('Choose a file to upload.');
    const spoilerField = file.fields.spoiler as { value?: string } | undefined;
    const att = await uploadAttachment(ctx, req.auth.userId, file.file, file.filename, file.mimetype, spoilerField?.value === 'true');
    reply.code(201);
    return att;
  });

  app.post('/images/:purpose', authed, async (req, reply) => {
    const purpose = (req.params as { purpose: string }).purpose;
    if (!['avatar', 'banner', 'server_icon', 'server_banner', 'group_icon'].includes(purpose)) throw notFound('Upload type');
    const file = await req.file({ limits: { fileSize: 15 * 1024 * 1024, files: 1 } });
    if (!file) throw badRequest('Choose an image to upload.');
    const key = await uploadProfileImage(ctx, req.auth.userId, purpose as never, file.file);
    reply.code(201);
    return { key, url: ctx.media.public(key) };
  });

  // ---- development helpers ----
  if (ctx.config.DEV_OUTBOX) {
    app.get('/dev/outbox', async () => ctx.mailer.outbox);
  }
}

/** Served at the root so media URLs stay short: /media/<key> and /media-proxy. */
export function mediaRoutes(app: FastifyInstance, ctx: Ctx) {
  // ---- media serving (local storage) ----
  app.get('/media/*', async (req, reply) => {
    const key = (req.params as { '*': string })['*'];
    try {
      assertSafeKey(key);
    } catch {
      throw notFound('File');
    }
    const q = req.query as { ex?: string; sig?: string };
    if (!isPublicKey(key) && !ctx.media.verify(key, q.ex, q.sig)) throw notFound('File');
    const st = await ctx.storage.stat(key);
    if (!st) throw notFound('File');
    const { type, inline } = contentTypeForKey(key);
    reply.header('content-type', type);
    reply.header('x-content-type-options', 'nosniff');
    reply.header('cache-control', isPublicKey(key) ? 'public, max-age=31536000, immutable' : 'private, max-age=86400');
    reply.header('accept-ranges', 'bytes');
    reply.header('content-security-policy', "default-src 'none'; sandbox");
    if (!inline) reply.header('content-disposition', `attachment; filename="${key.split('/').pop()}"`);
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
    if (range && (range[1] || range[2])) {
      let start = range[1] ? Number(range[1]) : st.size - Number(range[2]);
      let end = range[1] && range[2] ? Number(range[2]) : st.size - 1;
      start = Math.max(0, start);
      end = Math.min(end, st.size - 1);
      if (start > end) {
        reply.code(416).header('content-range', `bytes */${st.size}`);
        return reply.send();
      }
      reply.code(206).header('content-range', `bytes ${start}-${end}/${st.size}`).header('content-length', end - start + 1);
      return reply.send(ctx.storage.read(key, { start, end }));
    }
    reply.header('content-length', st.size);
    return reply.send(ctx.storage.read(key));
  });

  /** Link-preview images, fetched by us so third parties never see viewers' addresses. */
  app.get('/media-proxy', async (req, reply) => {
    const q = parse(z.object({ url: z.string().url().max(2000), sig: z.string().max(100) }), req.query);
    if (!ctx.media.verifyProxy(q.url, q.sig)) throw notFound('Image');
    let res;
    try {
      res = await safeFetch(q.url, { allowPrivate: ctx.config.LINK_PREVIEW_ALLOW_PRIVATE, maxBytes: 8 * 1024 * 1024, accept: 'image/*', timeoutMs: 8000 });
    } catch {
      throw notFound('Image');
    }
    const type = res.contentType.split(';')[0]!.trim();
    if (res.status !== 200 || !/^image\/(png|jpe?g|gif|webp|avif)$/.test(type)) throw notFound('Image');
    reply.header('content-type', type).header('cache-control', 'public, max-age=86400').header('x-content-type-options', 'nosniff');
    return reply.send(res.body);
  });

}
