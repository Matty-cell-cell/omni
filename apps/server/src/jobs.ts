import type { Ctx } from './context';
import { isPublicKey } from './lib/media';

/** Deletes queued files that are due. Profile images still in use are kept. Exported for tests. */
export async function collectGarbage(ctx: Ctx): Promise<number> {
  const rows = await ctx.sql<{ key: string }[]>`SELECT key FROM storage_gc WHERE queued_at <= now() ORDER BY queued_at LIMIT 500`;
  let deleted = 0;
  for (const { key } of rows) {
    if (isPublicKey(key)) {
      const [used] = await ctx.sql`
        SELECT 1 FROM users WHERE avatar_key = ${key} OR banner_key = ${key}
        UNION ALL SELECT 1 FROM servers WHERE icon_key = ${key} OR banner_key = ${key}
        UNION ALL SELECT 1 FROM channels WHERE icon_key = ${key}
        LIMIT 1`;
      if (used) {
        await ctx.sql`DELETE FROM storage_gc WHERE key = ${key}`;
        continue;
      }
    }
    await ctx.storage.delete(key).catch(() => {});
    await ctx.sql`DELETE FROM storage_gc WHERE key = ${key}`;
    deleted++;
  }
  return deleted;
}

/** Periodic housekeeping. Each job is idempotent and safe to run on several instances. */
export function startJobs(ctx: Ctx): () => void {
  const timers: NodeJS.Timeout[] = [];
  const every = (ms: number, name: string, fn: () => Promise<unknown>) => {
    const run = () => fn().catch((e) => ctx.log.warn({ err: e }, `job ${name} failed`));
    const t = setInterval(run, ms);
    t.unref();
    timers.push(t);
  };

  // Attachments uploaded but never sent.
  every(15 * 60_000, 'orphan-attachments', () => ctx.sql`DELETE FROM attachments WHERE message_id IS NULL AND created_at < now() - interval '1 day'`);

  // Delete files whose rows are gone, and profile images nobody uses any more.
  every(5 * 60_000, 'storage-gc', () => collectGarbage(ctx));

  // Expired auth tokens, revoked/expired sessions, old read notifications, stale link previews.
  every(60 * 60_000, 'prune', async () => {
    await ctx.sql`DELETE FROM auth_tokens WHERE expires_at < now() - interval '1 day'`;
    await ctx.sql`DELETE FROM sessions WHERE (revoked_at IS NOT NULL AND revoked_at < now() - interval '30 days') OR expires_at < now() - interval '30 days'`;
    await ctx.sql`DELETE FROM notifications WHERE created_at < now() - interval '120 days'`;
    await ctx.sql`DELETE FROM link_previews WHERE fetched_at < now() - interval '30 days'`;
    await ctx.sql`DELETE FROM invites WHERE expires_at < now() - interval '7 days'`;
  });

  // Custom statuses that have expired.
  every(60_000, 'custom-status', async () => {
    await ctx.sql`
      UPDATE users SET custom_status_text = NULL, custom_status_emoji = NULL, custom_status_expires_at = NULL
      WHERE custom_status_expires_at IS NOT NULL AND custom_status_expires_at < now()`;
  });

  // Voice states the media server no longer knows about.
  every(60_000, 'voice-reconcile', () => ctx.voice.reconcile());

  return () => timers.forEach(clearInterval);
}
