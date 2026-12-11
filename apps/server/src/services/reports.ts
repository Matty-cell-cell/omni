import { Limits as L, Permission, has, type Report, type ReportReason, type ReportStatus } from '@omni/shared';
import type { Ctx } from '../context';
import { badRequest, forbidden, notFound, rateLimited } from '../lib/errors';
import { Limits } from '../lib/ratelimit';
import { audit } from './audit';
import { getMessageRow, hydrateMessages } from './messages';
import { isoReq, toServerPreview, type ServerRow } from './serialize';
import { loadUsers } from './users';

/**
 * Reports go to two places: the server's moderators (for content in their
 * server) and OMNI's own trust & safety queue (everything). The reported
 * person is never told who reported them.
 */

export const REPORT_REASONS: ReportReason[] = ['spam', 'harassment', 'hate', 'violence', 'self_harm', 'sexual_content', 'child_safety', 'impersonation', 'scam', 'other'];

interface ReportRow {
  id: string;
  reporter_id: string | null;
  target_type: Report['targetType'];
  target_id: string;
  target_user_id: string | null;
  server_id: string | null;
  reason: ReportReason;
  details: string;
  snapshot: Record<string, unknown> | null;
  status: ReportStatus;
  created_at: Date;
  resolved_at: Date | null;
  resolution_note: string | null;
}

export async function createReport(
  ctx: Ctx,
  reporterId: string,
  input: { targetType: Report['targetType']; targetId: string; channelId?: string; reason: ReportReason; details?: string },
): Promise<Report> {
  const wait = ctx.limiter.take(`report:${reporterId}`, Limits.report);
  if (wait) throw rateLimited(wait);
  if (!REPORT_REASONS.includes(input.reason)) throw badRequest('Pick a reason for the report.');
  const details = (input.details ?? '').trim().slice(0, L.reportDetailsMax);
  let serverId: string | null = null;
  let targetUserId: string | null = null;
  let snapshot: Record<string, unknown> | null = null;

  if (input.targetType === 'message') {
    if (!input.channelId) throw badRequest('Missing channel for message report.');
    await ctx.perms.access(reporterId, input.channelId);
    const row = await getMessageRow(ctx, input.channelId, input.targetId);
    if (row.author_id === reporterId) throw badRequest('You can’t report your own message.');
    const [m] = await hydrateMessages(ctx, [row], reporterId);
    serverId = row.server_id;
    targetUserId = row.author_id;
    snapshot = { message: m, channelId: input.channelId };
  } else if (input.targetType === 'user') {
    if (input.targetId === reporterId) throw badRequest('You can’t report yourself.');
    const users = await loadUsers(ctx, [input.targetId]);
    if (!users.has(input.targetId)) throw notFound('User');
    targetUserId = input.targetId;
    const [u] = await ctx.sql<{ bio: string; display_name: string; username: string }[]>`SELECT bio, display_name, username FROM users WHERE id = ${input.targetId}`;
    snapshot = { user: users.get(input.targetId), bio: u?.bio };
  } else {
    const [s] = await ctx.sql<ServerRow[]>`SELECT * FROM servers WHERE id = ${input.targetId}`;
    if (!s) throw notFound('Server');
    // Members, or anyone who can see it in Discover.
    if (!(await ctx.perms.member(s.id, reporterId)) && !(s.visibility === 'public' && s.discoverable)) throw notFound('Server');
    snapshot = { server: toServerPreview(ctx, s, 0) };
  }

  const id = ctx.ids.next();
  const [row] = await ctx.sql<ReportRow[]>`
    INSERT INTO reports (id, reporter_id, target_type, target_id, target_user_id, server_id, reason, details, snapshot)
    VALUES (${id}, ${reporterId}, ${input.targetType}, ${input.targetId}, ${targetUserId}, ${serverId}, ${input.reason}, ${details}, ${ctx.sql.json(snapshot as never)})
    ON CONFLICT (reporter_id, target_type, target_id) WHERE status = 'open' DO UPDATE SET details = EXCLUDED.details, reason = EXCLUDED.reason
    RETURNING *`;
  // Re-reporting the same thing updates the open report; moderators are only told once.
  if (serverId && input.targetType === 'message' && row!.id === id) {
    const { notifyModerators } = await import('./notifications');
    await notifyModerators(ctx, serverId, Permission.MANAGE_REPORTS, { kind: 'report', reportId: id, message: 'A message in this server was reported. Review it in Server settings › Reports.' });
  }
  return (await serializeReports(ctx, [row!], false))[0]!;
}

async function serializeReports(ctx: Ctx, rows: ReportRow[], includeReporter: boolean): Promise<Report[]> {
  const users = await loadUsers(ctx, rows.flatMap((r) => [r.reporter_id ?? '', r.target_user_id ?? '']).filter(Boolean));
  return rows.map((r) => ({
    id: r.id,
    targetType: r.target_type,
    targetId: r.target_id,
    serverId: r.server_id,
    reason: r.reason,
    details: r.details,
    status: r.status,
    createdAt: isoReq(r.created_at),
    resolvedAt: r.resolved_at ? isoReq(r.resolved_at) : null,
    resolutionNote: r.resolution_note,
    reporter: includeReporter && r.reporter_id ? users.get(r.reporter_id) ?? null : undefined,
    target: {
      user: r.target_user_id ? users.get(r.target_user_id) ?? null : null,
      message: (r.snapshot?.message as Report['target'] extends infer T ? T extends { message?: infer M } ? M : never : never) ?? null,
      server: (r.snapshot?.server as never) ?? null,
    },
  }));
}

export async function listServerReports(ctx: Ctx, userId: string, serverId: string, status: ReportStatus | 'all', before?: string) {
  await ctx.perms.requireServer(userId, serverId, Permission.MANAGE_REPORTS);
  const rows = await ctx.sql<ReportRow[]>`
    SELECT * FROM reports WHERE server_id = ${serverId}
      ${status !== 'all' ? ctx.sql`AND status = ${status}` : ctx.sql``}
      ${before ? ctx.sql`AND id < ${before}` : ctx.sql``}
    ORDER BY id DESC LIMIT 50`;
  // Server moderators don't see who reported, to protect reporters.
  return serializeReports(ctx, rows, false);
}

export async function resolveReport(ctx: Ctx, userId: string, reportId: string, input: { status: 'actioned' | 'dismissed'; note?: string }) {
  const [r] = await ctx.sql<ReportRow[]>`SELECT * FROM reports WHERE id = ${reportId}`;
  if (!r) throw notFound('Report');
  const staff = (await ctx.perms.user(userId))?.isStaff ?? false;
  if (!staff) {
    if (!r.server_id) throw notFound('Report');
    const base = await ctx.perms.basePermissions(r.server_id, userId);
    if (!base || !has(base.perms, Permission.MANAGE_REPORTS)) throw forbidden();
  }
  const note = input.note?.trim().slice(0, L.reasonMax) || null;
  await ctx.sql`
    UPDATE reports SET status = ${input.status}, resolved_at = now(), resolved_by = ${userId}, resolution_note = ${note} WHERE id = ${reportId}`;
  if (r.server_id && !staff) {
    await audit(ctx, { serverId: r.server_id, actorId: userId, action: 'report_resolve', targetType: 'report', targetId: reportId, changes: { status: { from: r.status, to: input.status } }, reason: note });
  }
  if (r.reporter_id) {
    const { createNotification } = await import('./notifications');
    await createNotification(ctx, {
      userId: r.reporter_id,
      type: 'report_update',
      actorId: null,
      serverId: r.server_id,
      data: {
        status: input.status,
        message: input.status === 'actioned' ? 'Thanks for your report. Moderators reviewed it and took action.' : 'Thanks for your report. Moderators reviewed it and decided no action was needed.',
      },
    });
  }
}

export async function listMyReports(ctx: Ctx, userId: string) {
  const rows = await ctx.sql<ReportRow[]>`SELECT * FROM reports WHERE reporter_id = ${userId} ORDER BY id DESC LIMIT 50`;
  return serializeReports(ctx, rows, false);
}

/** OMNI trust & safety queue. */
export async function listAllReports(ctx: Ctx, userId: string, status: ReportStatus | 'all', before?: string) {
  if (!(await ctx.perms.user(userId))?.isStaff) throw forbidden();
  const rows = await ctx.sql<ReportRow[]>`
    SELECT * FROM reports WHERE true
      ${status !== 'all' ? ctx.sql`AND status = ${status}` : ctx.sql``}
      ${before ? ctx.sql`AND id < ${before}` : ctx.sql``}
    ORDER BY (reason IN ('child_safety', 'self_harm', 'violence')) DESC, id DESC LIMIT 50`;
  return serializeReports(ctx, rows, true);
}
