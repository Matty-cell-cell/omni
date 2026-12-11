import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context';
import * as auth from '../services/auth';
import { authHook, clientIp, id, parse } from './util';

const device = { deviceName: z.string().max(80).optional(), platform: z.string().max(20).optional() };

export function authRoutes(app: FastifyInstance, ctx: Ctx) {
  const authed = { preHandler: authHook(ctx) };

  app.post('/auth/register', async (req, reply) => {
    const b = parse(
      z.object({
        email: z.string().max(320),
        username: z.string().max(40),
        password: z.string().max(200),
        displayName: z.string().max(40).optional(),
        dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD.'),
        ...device,
      }),
      req.body,
    );
    const res = await auth.register(ctx, b, { ...b, ip: clientIp(req) });
    reply.code(201);
    return res;
  });

  app.post('/auth/login', async (req) => {
    const b = parse(z.object({ login: z.string().min(1).max(320), password: z.string().min(1).max(200), ...device }), req.body);
    return auth.login(ctx, b, { ...b, ip: clientIp(req) });
  });

  app.post('/auth/mfa', async (req) => {
    const b = parse(z.object({ ticket: z.string().min(10).max(200), code: z.string().min(6).max(20), ...device }), req.body);
    return auth.completeMfa(ctx, b.ticket, b.code, { ...b, ip: clientIp(req) });
  });

  app.post('/auth/refresh', async (req) => {
    const b = parse(z.object({ refreshToken: z.string().min(10).max(300) }), req.body);
    return auth.refresh(ctx, b.refreshToken, clientIp(req));
  });

  app.post('/auth/logout', authed, async (req, reply) => {
    await auth.revokeSession(ctx, req.auth.userId, req.auth.sessionId);
    reply.code(204);
  });

  app.post('/auth/password/forgot', async (req, reply) => {
    const b = parse(z.object({ email: z.string().max(320) }), req.body);
    await auth.requestPasswordReset(ctx, b.email, clientIp(req));
    reply.code(202);
    return { ok: true };
  });

  app.post('/auth/password/reset', async (req, reply) => {
    const b = parse(z.object({ token: z.string().min(10).max(200), password: z.string().max(200) }), req.body);
    await auth.resetPassword(ctx, b.token, b.password);
    reply.code(204);
  });

  app.post('/auth/email/verify', async (req) => {
    const b = parse(z.object({ token: z.string().min(10).max(200) }), req.body);
    const userId = await auth.verifyEmail(ctx, b.token);
    const { getSelf } = await import('../services/users');
    const user = await getSelf(ctx, userId);
    ctx.hub.toUser(userId, 'USER_UPDATE', user);
    return { ok: true };
  });

  app.post('/auth/email/resend', authed, async (req, reply) => {
    await auth.resendVerification(ctx, req.auth.userId);
    reply.code(202);
    return { ok: true };
  });

  app.get('/auth/sessions', authed, async (req) => auth.listSessions(ctx, req.auth.userId, req.auth.sessionId));

  app.delete('/auth/sessions/:sessionId', authed, async (req, reply) => {
    const sessionId = parse(id, (req.params as { sessionId: string }).sessionId);
    await auth.revokeSession(ctx, req.auth.userId, sessionId);
    reply.code(204);
  });

  app.post('/auth/sessions/revoke-others', authed, async (req, reply) => {
    await auth.revokeOtherSessions(ctx, req.auth.userId, req.auth.sessionId);
    reply.code(204);
  });
}
