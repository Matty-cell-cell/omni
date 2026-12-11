import type { Embed } from '@omni/shared';
import type { Ctx } from '../context';
import { fetchLinkPreview } from '../lib/linkpreview';
import type { ChannelInfo } from './permissions';

const inflight = new Map<string, Promise<Embed | null>>();

async function previewFor(ctx: Ctx, url: string): Promise<Embed | null> {
  const [cached] = await ctx.sql<{ embed: Embed | null; fresh: boolean }[]>`
    SELECT embed, fetched_at > now() - interval '1 day' AS fresh FROM link_previews WHERE url = ${url}`;
  if (cached?.fresh) return cached.embed;
  let p = inflight.get(url);
  if (!p) {
    p = fetchLinkPreview(url, ctx.config.LINK_PREVIEW_ALLOW_PRIVATE).catch(() => null);
    inflight.set(url, p);
  }
  try {
    const embed = await p;
    await ctx.sql`
      INSERT INTO link_previews (url, embed) VALUES (${url}, ${embed ? ctx.sql.json(embed as never) : null})
      ON CONFLICT (url) DO UPDATE SET embed = EXCLUDED.embed, fetched_at = now()`;
    return embed;
  } finally {
    inflight.delete(url);
  }
}

/** Fetches previews after the message is already delivered, then updates it. */
export async function attachLinkPreviews(ctx: Ctx, channel: ChannelInfo, messageId: string, urls: string[]) {
  const embeds = (await Promise.all(urls.map((u) => previewFor(ctx, u)))).filter((e): e is Embed => !!e);
  if (!embeds.length) return;
  const updated = await ctx.sql`UPDATE messages SET embeds = ${ctx.sql.json(embeds as never)} WHERE id = ${messageId} RETURNING id`;
  if (!updated.length) return;
  const { getMessageRow, hydrateMessages } = await import('./messages');
  const row = await getMessageRow(ctx, channel.id, messageId);
  const [m] = await hydrateMessages(ctx, [row], row.author_id);
  // Reaction "me" flags are viewer-specific; clients keep their own on update.
  await ctx.hub.toChannel(channel, 'MESSAGE_UPDATE', { ...m!, reactions: m!.reactions.map((r) => ({ ...r, me: false })) });
}
