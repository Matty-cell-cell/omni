import { DISCOVER_CATEGORIES, type ServerPreview } from '@omni/shared';
import type { Ctx } from '../context';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { toServerPreview, type ServerRow } from './serialize';

/**
 * Discover lists public communities that opted in. Ordering is transparent
 * and chosen by the person browsing (size, newest, name); there is no
 * engagement-optimised ranking and no paid placement. "Featured" servers are
 * picked by OMNI staff and labelled as such.
 */
export type DiscoverSort = 'members' | 'newest' | 'name';

export async function discover(ctx: Ctx, opts: { q?: string; category?: string; tag?: string; sort: DiscoverSort; offset: number; limit: number }) {
  const q = opts.q?.trim().slice(0, 100);
  if (opts.category && !DISCOVER_CATEGORIES.some((c) => c.id === opts.category)) throw badRequest('Unknown category.');
  const where = ctx.sql`
    visibility = 'public' AND discoverable
    ${opts.category ? ctx.sql`AND category = ${opts.category}` : ctx.sql``}
    ${opts.tag ? ctx.sql`AND ${opts.tag.toLowerCase()} = ANY(tags)` : ctx.sql``}
    ${q ? ctx.sql`AND (to_tsvector('simple', name || ' ' || description) @@ websearch_to_tsquery('simple', ${q}) OR name ILIKE ${'%' + q + '%'} OR ${q.toLowerCase()} = ANY(tags))` : ctx.sql``}`;
  const order =
    opts.sort === 'newest' ? ctx.sql`created_at DESC` : opts.sort === 'name' ? ctx.sql`lower(name) ASC` : ctx.sql`member_count DESC, id ASC`;
  const rows = await ctx.sql<ServerRow[]>`SELECT * FROM servers WHERE ${where} ORDER BY ${order} OFFSET ${opts.offset} LIMIT ${opts.limit}`;
  const [{ total }] = await ctx.sql<{ total: number }[]>`SELECT count(*)::int AS total FROM servers WHERE ${where}`;
  return { total, servers: rows.map((r) => toServerPreview(ctx, r, ctx.hub.onlineUserIdsInServer(r.id).size)) };
}

export async function featured(ctx: Ctx): Promise<ServerPreview[]> {
  const rows = await ctx.sql<ServerRow[]>`
    SELECT * FROM servers WHERE visibility = 'public' AND discoverable AND featured_at IS NOT NULL ORDER BY featured_at DESC LIMIT 12`;
  return rows.map((r) => toServerPreview(ctx, r, ctx.hub.onlineUserIdsInServer(r.id).size));
}

export async function categoryCounts(ctx: Ctx) {
  const rows = await ctx.sql<{ category: string; n: number }[]>`
    SELECT category, count(*)::int AS n FROM servers WHERE visibility = 'public' AND discoverable AND category IS NOT NULL GROUP BY category`;
  const counts = new Map(rows.map((r) => [r.category, r.n]));
  return DISCOVER_CATEGORIES.map((c) => ({ ...c, count: counts.get(c.id) ?? 0 }));
}

export async function popularTags(ctx: Ctx) {
  const rows = await ctx.sql<{ tag: string; n: number }[]>`
    SELECT tag, count(*)::int AS n FROM servers, unnest(tags) AS tag
    WHERE visibility = 'public' AND discoverable GROUP BY tag ORDER BY n DESC, tag LIMIT 30`;
  return rows;
}

export async function publicPreview(ctx: Ctx, serverId: string): Promise<ServerPreview> {
  const [r] = await ctx.sql<ServerRow[]>`SELECT * FROM servers WHERE id = ${serverId} AND visibility = 'public' AND discoverable`;
  if (!r) throw notFound('Server');
  return toServerPreview(ctx, r, ctx.hub.onlineUserIdsInServer(r.id).size);
}

export async function setFeatured(ctx: Ctx, userId: string, serverId: string, featured: boolean) {
  const u = await ctx.perms.user(userId);
  if (!u?.isStaff) throw forbidden();
  const updated = await ctx.sql`
    UPDATE servers SET featured_at = ${featured ? new Date() : null} WHERE id = ${serverId} AND visibility = 'public' AND discoverable RETURNING id`;
  if (!updated.length) throw badRequest('Only public, listed servers can be featured.');
}
