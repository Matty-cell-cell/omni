import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context';
import { ApiError, badRequest } from '../lib/errors';
import { authenticate } from '../services/auth';

declare module 'fastify' {
  interface FastifyRequest {
    auth: { userId: string; sessionId: string };
  }
}

export const id = z.string().regex(/^\d{1,20}$/, 'Invalid id');
export const limitParam = (def: number, max: number) => z.coerce.number().int().min(1).max(max).default(def);

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data ?? {});
  if (!r.success) {
    const fields: Record<string, string> = {};
    for (const issue of r.error.issues) {
      const key = issue.path.join('.') || '_';
      if (!fields[key]) fields[key] = issue.message;
    }
    throw new ApiError(400, 'validation', 'Some details need another look.', { fields });
  }
  return r.data;
}

export function params(req: FastifyRequest, ...names: string[]): Record<string, string> {
  const p = req.params as Record<string, string>;
  const out: Record<string, string> = {};
  for (const n of names) {
    const v = p[n];
    if (!v || !/^\d{1,20}$/.test(v)) throw badRequest(`Invalid ${n}.`);
    out[n] = v;
  }
  return out;
}

export function authHook(ctx: Ctx) {
  return async (req: FastifyRequest, _reply: FastifyReply) => {
    req.auth = await authenticate(ctx, req.headers.authorization);
  };
}

export function clientIp(req: FastifyRequest): string {
  return req.ip || 'unknown';
}
