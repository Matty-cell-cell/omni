import type { AuditAction, AuditLogEntry, ModerationActionType, ModerationCase } from '@omni/shared';
import type { Ctx } from '../context';
import type { AnySql } from '../db';
import { isoReq } from './serialize';
import { loadUsers } from './users';

export interface AuditInput {
  serverId: string;
  actorId: string | null;
  action: AuditAction;
  targetType?: AuditLogEntry['targetType'];
  targetId?: string | null;
  targetLabel?: string | null;
  changes?: AuditLogEntry['changes'];
  reason?: string | null;
}

export async function audit(ctx: Ctx, e: AuditInput, sql: AnySql = ctx.sql) {
  await sql`
    INSERT INTO audit_log (id, server_id, actor_id, action, target_type, target_id, target_label, changes, reason)
    VALUES (${ctx.ids.next()}, ${e.serverId}, ${e.actorId}, ${e.action}, ${e.targetType ?? null}, ${e.targetId ?? null},
            ${e.targetLabel ?? null}, ${sql.json((e.changes ?? {}) as never)}, ${e.reason ?? null})`;
}

/** Records only the fields that actually changed. */
export function diff<T extends Record<string, unknown>>(before: T, after: Partial<T>): AuditLogEntry['changes'] {
  const out: AuditLogEntry['changes'] = {};
  for (const [k, v] of Object.entries(after)) {
    if (v === undefined) continue;
    const prev = before[k];
    if (JSON.stringify(prev) !== JSON.stringify(v)) out[k] = { from: prev, to: v };
  }
  return out;
}

export async function listAudit(ctx: Ctx, serverId: string, opts: { before?: string; limit: number; action?: string; actorId?: string }): Promise<AuditLogEntry[]> {
  const rows = await ctx.sql<{ id: string; server_id: string; actor_id: string | null; action: AuditAction; target_type: AuditLogEntry['targetType']; target_id: string | null; target_label: string | null; changes: AuditLogEntry['changes']; reason: string | null; created_at: Date }[]>`
    SELECT * FROM audit_log
    WHERE server_id = ${serverId}
      ${opts.before ? ctx.sql`AND id < ${opts.before}` : ctx.sql``}
      ${opts.action ? ctx.sql`AND action = ${opts.action}` : ctx.sql``}
      ${opts.actorId ? ctx.sql`AND actor_id = ${opts.actorId}` : ctx.sql``}
    ORDER BY id DESC LIMIT ${opts.limit}`;
  // Member entries are labelled with the member's current name, so the log reads naturally.
  const ids = rows.flatMap((r) => [r.actor_id, r.target_type === 'member' ? r.target_id : null]).filter((x): x is string => !!x);
  const users = await loadUsers(ctx, ids);
  return rows.map((r) => ({
    id: r.id,
    serverId: r.server_id,
    action: r.action,
    actor: r.actor_id ? users.get(r.actor_id) ?? null : null,
    targetType: r.target_type,
    targetId: r.target_id,
    targetLabel: r.target_label ?? (r.target_type === 'member' && r.target_id ? (users.get(r.target_id)?.displayName ?? null) : null),
    changes: r.changes,
    reason: r.reason,
    createdAt: isoReq(r.created_at),
  }));
}

export async function recordCase(
  ctx: Ctx,
  c: { serverId: string; targetId: string; moderatorId: string | null; action: ModerationActionType; reason?: string | null; durationSeconds?: number | null },
  sql: AnySql = ctx.sql,
) {
  await sql`
    INSERT INTO moderation_cases (id, server_id, target_id, moderator_id, action, reason, duration_seconds)
    VALUES (${ctx.ids.next()}, ${c.serverId}, ${c.targetId}, ${c.moderatorId}, ${c.action}, ${c.reason ?? null}, ${c.durationSeconds ?? null})`;
}

export async function listCases(ctx: Ctx, serverId: string, opts: { targetId?: string; before?: string; limit: number }): Promise<ModerationCase[]> {
  const rows = await ctx.sql<{ id: string; server_id: string; target_id: string; moderator_id: string | null; action: ModerationActionType; reason: string | null; duration_seconds: number | null; created_at: Date }[]>`
    SELECT * FROM moderation_cases WHERE server_id = ${serverId}
      ${opts.targetId ? ctx.sql`AND target_id = ${opts.targetId}` : ctx.sql``}
      ${opts.before ? ctx.sql`AND id < ${opts.before}` : ctx.sql``}
    ORDER BY id DESC LIMIT ${opts.limit}`;
  const users = await loadUsers(ctx, rows.flatMap((r) => [r.target_id, r.moderator_id ?? '']));
  return rows
    .filter((r) => users.has(r.target_id))
    .map((r) => ({
      id: r.id,
      serverId: r.server_id,
      action: r.action,
      target: users.get(r.target_id)!,
      moderator: r.moderator_id ? users.get(r.moderator_id) ?? null : null,
      reason: r.reason,
      durationSeconds: r.duration_seconds,
      createdAt: isoReq(r.created_at),
    }));
}
