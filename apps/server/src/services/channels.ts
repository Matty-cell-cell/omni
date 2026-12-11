import {
  CHANNEL_SCOPED_PERMISSIONS,
  Limits as L,
  Permission,
  has,
  normalizeChannelName,
  parsePermissions,
  type Category,
  type Channel,
  type ServerChannelType,
} from '@omni/shared';
import type { Ctx } from '../context';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { audit, diff } from './audit';
import { resyncServer } from './servers';
import { toCategory, toChannel, toAttachment, type AttachmentRow, type CategoryRow, type ChannelRow, type OverwriteRow } from './serialize';

export async function loadChannel(ctx: Ctx, channelId: string): Promise<Channel> {
  const [row] = await ctx.sql<ChannelRow[]>`SELECT * FROM channels WHERE id = ${channelId}`;
  if (!row) throw notFound('Channel');
  const ows = await ctx.sql<OverwriteRow[]>`SELECT * FROM permission_overwrites WHERE channel_id = ${channelId}`;
  return toChannel(ctx, row, ows);
}

const SERVER_TYPES: ServerChannelType[] = ['text', 'voice', 'announcement', 'forum', 'media'];

export interface ChannelInput {
  name: string;
  type: ServerChannelType;
  categoryId?: string | null;
  topic?: string;
  /** Start as private: hidden from @everyone, visible to the creator and these roles. */
  private?: boolean;
  allowedRoleIds?: string[];
  ageRestricted?: boolean;
  slowmode?: number;
  userLimit?: number;
}

export async function createChannel(ctx: Ctx, actorId: string, serverId: string, input: ChannelInput): Promise<Channel> {
  await ctx.perms.requireServer(actorId, serverId, Permission.MANAGE_CHANNELS);
  if (!SERVER_TYPES.includes(input.type)) throw badRequest('Unknown channel type.');
  const name = normalizeChannelName(input.name, input.type);
  if (!name) throw badRequest('Give the channel a name.');
  if ((input.topic ?? '').length > L.channelTopicMax) throw badRequest('That description is too long.');
  const [{ count }] = await ctx.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM channels WHERE server_id = ${serverId} AND parent_id IS NULL`;
  if (count >= L.channelsPerServer) throw badRequest(`Servers can have up to ${L.channelsPerServer} channels.`);
  if (input.categoryId) {
    const [cat] = await ctx.sql`SELECT 1 FROM categories WHERE id = ${input.categoryId} AND server_id = ${serverId}`;
    if (!cat) throw badRequest('That category doesn’t exist.');
  }
  const id = ctx.ids.next();
  const [{ pos }] = await ctx.sql<{ pos: number }[]>`
    SELECT COALESCE(max(position) + 1, 0)::int AS pos FROM channels WHERE server_id = ${serverId} AND parent_id IS NULL
      AND category_id IS NOT DISTINCT FROM ${input.categoryId ?? null}`;
  await ctx.sql.begin(async (tx) => {
    await tx`
      INSERT INTO channels (id, type, server_id, category_id, name, topic, position, age_restricted, slowmode, user_limit)
      VALUES (${id}, ${input.type}, ${serverId}, ${input.categoryId ?? null}, ${name}, ${input.topic ?? ''}, ${pos},
              ${input.ageRestricted ?? false}, ${clampSlowmode(input.slowmode)}, ${clampUserLimit(input.userLimit)})`;
    if (input.type === 'announcement') {
      await tx`
        INSERT INTO permission_overwrites (channel_id, target_id, target_type, allow, deny)
        VALUES (${id}, ${serverId}, 'role', 0, ${(Permission.SEND_MESSAGES | Permission.CREATE_POSTS).toString()})`;
    }
    if (input.private) {
      const deny = Permission.VIEW_CHANNEL | (input.type === 'announcement' ? Permission.SEND_MESSAGES | Permission.CREATE_POSTS : 0n);
      await tx`
        INSERT INTO permission_overwrites (channel_id, target_id, target_type, allow, deny)
        VALUES (${id}, ${serverId}, 'role', 0, ${deny.toString()})
        ON CONFLICT (channel_id, target_id) DO UPDATE SET deny = EXCLUDED.deny`;
      await tx`
        INSERT INTO permission_overwrites (channel_id, target_id, target_type, allow, deny)
        VALUES (${id}, ${actorId}, 'member', ${Permission.VIEW_CHANNEL.toString()}, 0)`;
      for (const roleId of input.allowedRoleIds ?? []) {
        if (roleId === serverId) continue;
        const [role] = await tx`SELECT 1 FROM roles WHERE id = ${roleId} AND server_id = ${serverId}`;
        if (!role) continue;
        await tx`
          INSERT INTO permission_overwrites (channel_id, target_id, target_type, allow, deny)
          VALUES (${id}, ${roleId}, 'role', ${Permission.VIEW_CHANNEL.toString()}, 0) ON CONFLICT DO NOTHING`;
      }
    }
  });
  ctx.perms.invalidateServer(serverId);
  await audit(ctx, { serverId, actorId, action: 'channel_create', targetType: 'channel', targetId: id, targetLabel: name, changes: { type: { to: input.type } } });
  const channel = await loadChannel(ctx, id);
  const info = (await ctx.perms.channel(id))!;
  await ctx.hub.toServerChannel(info, 'CHANNEL_CREATE', channel);
  return channel;
}

function clampSlowmode(s?: number) {
  if (s === undefined) return 0;
  if (!Number.isInteger(s) || s < 0 || s > 21_600) throw badRequest('Slow mode is between 0 seconds and 6 hours.');
  return s;
}

function clampUserLimit(n?: number) {
  if (n === undefined) return 0;
  if (!Number.isInteger(n) || n < 0 || n > 99) throw badRequest('Voice limits are between 0 (no limit) and 99 people.');
  return n;
}

export async function updateChannel(
  ctx: Ctx,
  actorId: string,
  channelId: string,
  u: { name?: string; topic?: string; categoryId?: string | null; ageRestricted?: boolean; slowmode?: number; userLimit?: number; locked?: boolean; pinned?: boolean; tags?: string[] },
): Promise<Channel> {
  const info = await ctx.perms.channel(channelId);
  if (!info?.serverId) throw notFound('Channel');
  const access = await ctx.perms.access(actorId, channelId);
  const [before] = await ctx.sql<ChannelRow[]>`SELECT * FROM channels WHERE id = ${channelId}`;
  if (!before) throw notFound('Channel');

  if (info.type === 'thread') {
    // Post authors may rename their post and edit its tags; moderators may lock and pin.
    const isAuthor = info.threadAuthorId === actorId;
    const canManage = has(access.perms, Permission.MANAGE_MESSAGES) || has(access.perms, Permission.MANAGE_CHANNELS);
    if ((u.locked !== undefined || u.pinned !== undefined) && !canManage) throw forbidden();
    if ((u.name !== undefined || u.tags !== undefined) && !isAuthor && !canManage) throw forbidden();
  } else if (!has(access.perms, Permission.MANAGE_CHANNELS)) {
    throw forbidden();
  }

  const name = u.name !== undefined ? (info.type === 'thread' ? u.name.trim().slice(0, L.threadTitleMax) : normalizeChannelName(u.name, info.type)) : before.name;
  if (!name) throw badRequest('Give it a name.');
  if (u.topic !== undefined && u.topic.length > L.channelTopicMax) throw badRequest('That description is too long.');
  if (u.categoryId) {
    const [cat] = await ctx.sql`SELECT 1 FROM categories WHERE id = ${u.categoryId} AND server_id = ${info.serverId}`;
    if (!cat) throw badRequest('That category doesn’t exist.');
  }
  const tags = u.tags ? [...new Set(u.tags.map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 5) : before.thread_tags;
  const [row] = await ctx.sql<ChannelRow[]>`
    UPDATE channels SET
      name = ${name},
      topic = ${u.topic ?? before.topic},
      category_id = ${u.categoryId !== undefined ? u.categoryId : before.category_id},
      age_restricted = ${u.ageRestricted ?? before.age_restricted},
      slowmode = ${u.slowmode !== undefined ? clampSlowmode(u.slowmode) : before.slowmode},
      user_limit = ${u.userLimit !== undefined ? clampUserLimit(u.userLimit) : before.user_limit},
      thread_locked = ${u.locked ?? before.thread_locked},
      thread_pinned = ${u.pinned ?? before.thread_pinned},
      thread_tags = ${tags}
    WHERE id = ${channelId} RETURNING *`;
  ctx.perms.invalidateChannel(channelId);
  const changes = diff(
    { name: before.name, topic: before.topic, categoryId: before.category_id, ageRestricted: before.age_restricted, slowmode: before.slowmode, userLimit: before.user_limit, locked: before.thread_locked },
    { name: u.name !== undefined ? name : undefined, topic: u.topic, categoryId: u.categoryId, ageRestricted: u.ageRestricted, slowmode: u.slowmode, userLimit: u.userLimit, locked: u.locked },
  );
  if (Object.keys(changes).length && info.type !== 'thread') {
    await audit(ctx, { serverId: info.serverId, actorId, action: 'channel_update', targetType: 'channel', targetId: channelId, targetLabel: name, changes });
  }
  const ows = await ctx.sql<OverwriteRow[]>`SELECT * FROM permission_overwrites WHERE channel_id = ${channelId}`;
  const channel = toChannel(ctx, row!, ows);
  const fresh = (await ctx.perms.channel(channelId))!;
  await ctx.hub.toServerChannel(fresh, 'CHANNEL_UPDATE', channel);
  if (u.ageRestricted !== undefined && u.ageRestricted !== before.age_restricted) await resyncServer(ctx, info.serverId);
  return channel;
}

export async function deleteChannel(ctx: Ctx, actorId: string, channelId: string) {
  const info = await ctx.perms.channel(channelId);
  if (!info?.serverId) throw notFound('Channel');
  const access = await ctx.perms.access(actorId, channelId);
  if (info.type === 'thread') {
    if (info.threadAuthorId !== actorId && !has(access.perms, Permission.MANAGE_MESSAGES)) throw forbidden();
  } else if (!has(access.perms, Permission.MANAGE_CHANNELS)) {
    throw forbidden();
  }
  const [row] = await ctx.sql<{ name: string }[]>`SELECT name FROM channels WHERE id = ${channelId}`;
  // Tell viewers before the permission data disappears.
  await ctx.hub.toServerChannel(info, 'CHANNEL_DELETE', { id: channelId, serverId: info.serverId, parentId: info.parentId });
  if (info.type === 'voice') await ctx.voice.closeChannelRoom(channelId);
  await ctx.sql`DELETE FROM channels WHERE id = ${channelId}`;
  await ctx.sql`UPDATE servers SET system_channel_id = NULL WHERE system_channel_id = ${channelId}`;
  await ctx.sql`UPDATE servers SET rules_channel_id = NULL WHERE rules_channel_id = ${channelId}`;
  ctx.perms.invalidateChannel(channelId);
  ctx.perms.invalidateServer(info.serverId);
  if (info.type !== 'thread') {
    await audit(ctx, { serverId: info.serverId, actorId, action: 'channel_delete', targetType: 'channel', targetId: channelId, targetLabel: row?.name ?? null });
  }
}

/** Moves channels between categories and reorders channels and categories in one go. */
export async function reorderChannels(
  ctx: Ctx,
  actorId: string,
  serverId: string,
  input: { channels: { id: string; position: number; categoryId: string | null }[]; categories: { id: string; position: number }[] },
) {
  await ctx.perms.requireServer(actorId, serverId, Permission.MANAGE_CHANNELS);
  const channelIds = new Set((await ctx.sql<{ id: string }[]>`SELECT id FROM channels WHERE server_id = ${serverId} AND parent_id IS NULL`).map((r) => r.id));
  const categoryIds = new Set((await ctx.sql<{ id: string }[]>`SELECT id FROM categories WHERE server_id = ${serverId}`).map((r) => r.id));
  for (const c of input.channels) {
    if (!channelIds.has(c.id)) throw badRequest('Unknown channel in reorder.');
    if (c.categoryId && !categoryIds.has(c.categoryId)) throw badRequest('Unknown category in reorder.');
  }
  for (const c of input.categories) if (!categoryIds.has(c.id)) throw badRequest('Unknown category in reorder.');
  await ctx.sql.begin(async (tx) => {
    for (const c of input.channels) await tx`UPDATE channels SET position = ${c.position}, category_id = ${c.categoryId} WHERE id = ${c.id}`;
    for (const c of input.categories) await tx`UPDATE categories SET position = ${c.position} WHERE id = ${c.id}`;
  });
  for (const c of input.channels) ctx.perms.invalidateChannel(c.id);
  ctx.hub.toServer(serverId, 'CHANNELS_REORDER', { serverId, channels: input.channels, categories: input.categories });
}

// ---- categories ----------------------------------------------------------------------

export async function createCategory(ctx: Ctx, actorId: string, serverId: string, name: string): Promise<Category> {
  await ctx.perms.requireServer(actorId, serverId, Permission.MANAGE_CHANNELS);
  const clean = name.trim().slice(0, L.categoryNameMax);
  if (!clean) throw badRequest('Give the category a name.');
  const id = ctx.ids.next();
  const [row] = await ctx.sql<CategoryRow[]>`
    INSERT INTO categories (id, server_id, name, position)
    VALUES (${id}, ${serverId}, ${clean}, (SELECT COALESCE(max(position) + 1, 0) FROM categories WHERE server_id = ${serverId}))
    RETURNING *`;
  await audit(ctx, { serverId, actorId, action: 'category_create', targetType: 'category', targetId: id, targetLabel: clean });
  const cat = toCategory(row!);
  ctx.hub.toServer(serverId, 'CATEGORY_CREATE', cat);
  return cat;
}

export async function updateCategory(ctx: Ctx, actorId: string, categoryId: string, name: string): Promise<Category> {
  const [cat] = await ctx.sql<CategoryRow[]>`SELECT * FROM categories WHERE id = ${categoryId}`;
  if (!cat) throw notFound('Category');
  await ctx.perms.requireServer(actorId, cat.server_id, Permission.MANAGE_CHANNELS);
  const clean = name.trim().slice(0, L.categoryNameMax);
  if (!clean) throw badRequest('Give the category a name.');
  const [row] = await ctx.sql<CategoryRow[]>`UPDATE categories SET name = ${clean} WHERE id = ${categoryId} RETURNING *`;
  await audit(ctx, { serverId: cat.server_id, actorId, action: 'category_update', targetType: 'category', targetId: categoryId, targetLabel: clean, changes: { name: { from: cat.name, to: clean } } });
  const out = toCategory(row!);
  ctx.hub.toServer(cat.server_id, 'CATEGORY_UPDATE', out);
  return out;
}

export async function deleteCategory(ctx: Ctx, actorId: string, categoryId: string) {
  const [cat] = await ctx.sql<CategoryRow[]>`SELECT * FROM categories WHERE id = ${categoryId}`;
  if (!cat) throw notFound('Category');
  await ctx.perms.requireServer(actorId, cat.server_id, Permission.MANAGE_CHANNELS);
  // Channels inside move to the top level rather than being deleted.
  const moved = await ctx.sql<{ id: string; position: number }[]>`UPDATE channels SET category_id = NULL WHERE category_id = ${categoryId} RETURNING id, position`;
  await ctx.sql`DELETE FROM categories WHERE id = ${categoryId}`;
  for (const m of moved) ctx.perms.invalidateChannel(m.id);
  await audit(ctx, { serverId: cat.server_id, actorId, action: 'category_delete', targetType: 'category', targetId: categoryId, targetLabel: cat.name });
  ctx.hub.toServer(cat.server_id, 'CHANNELS_REORDER', { serverId: cat.server_id, channels: moved.map((m) => ({ id: m.id, position: m.position, categoryId: null })), categories: [] });
  ctx.hub.toServer(cat.server_id, 'CATEGORY_DELETE', { id: categoryId, serverId: cat.server_id });
}

// ---- permission overwrites --------------------------------------------------------------

export async function setOverwrite(ctx: Ctx, actorId: string, channelId: string, targetId: string, input: { type: 'role' | 'member'; allow: string; deny: string }) {
  const info = await ctx.perms.channel(channelId);
  if (!info?.serverId || info.type === 'thread') throw notFound('Channel');
  const access = await ctx.perms.access(actorId, channelId);
  const base = await ctx.perms.requireServer(actorId, info.serverId, 0n);
  if (!has(base.perms, Permission.MANAGE_ROLES) && !has(access.perms, Permission.MANAGE_CHANNELS)) throw forbidden();
  const rawAllow = parsePermissions(input.allow);
  const rawDeny = parsePermissions(input.deny);
  if (((rawAllow | rawDeny) & ~CHANNEL_SCOPED_PERMISSIONS) !== 0n) throw badRequest('Server-wide permissions like banning or managing roles can’t be set per channel. Use a role instead.');
  const allow = rawAllow;
  const deny = rawDeny & ~allow;
  // Don't let anyone grant powers they lack.
  if (((allow | deny) & ~access.perms) !== 0n && !ctx.perms.isAll(base.perms)) throw forbidden('You can only change permissions you have yourself.');
  if (input.type === 'role') {
    const [role] = await ctx.sql`SELECT 1 FROM roles WHERE id = ${targetId} AND server_id = ${info.serverId}`;
    if (!role) throw badRequest('That role doesn’t exist.');
  } else if (!(await ctx.perms.member(info.serverId, targetId))) {
    throw badRequest('That person isn’t a member.');
  }
  await ctx.sql`
    INSERT INTO permission_overwrites (channel_id, target_id, target_type, allow, deny)
    VALUES (${channelId}, ${targetId}, ${input.type}, ${allow.toString()}, ${deny.toString()})
    ON CONFLICT (channel_id, target_id) DO UPDATE SET allow = EXCLUDED.allow, deny = EXCLUDED.deny, target_type = EXCLUDED.target_type`;
  await audit(ctx, { serverId: info.serverId, actorId, action: 'overwrite_update', targetType: 'channel', targetId: channelId, changes: { [input.type === 'role' ? `role:${targetId}` : `member:${targetId}`]: { to: { allow: allow.toString(), deny: deny.toString() } } } });
  await resyncServer(ctx, info.serverId);
  return loadChannel(ctx, channelId);
}

export async function deleteOverwrite(ctx: Ctx, actorId: string, channelId: string, targetId: string) {
  const info = await ctx.perms.channel(channelId);
  if (!info?.serverId) throw notFound('Channel');
  const access = await ctx.perms.access(actorId, channelId);
  const base = await ctx.perms.requireServer(actorId, info.serverId, 0n);
  if (!has(base.perms, Permission.MANAGE_ROLES) && !has(access.perms, Permission.MANAGE_CHANNELS)) throw forbidden();
  await ctx.sql`DELETE FROM permission_overwrites WHERE channel_id = ${channelId} AND target_id = ${targetId}`;
  await audit(ctx, { serverId: info.serverId, actorId, action: 'overwrite_delete', targetType: 'channel', targetId: channelId, changes: { target: { from: targetId } } });
  await resyncServer(ctx, info.serverId);
  return loadChannel(ctx, channelId);
}

// ---- forum and media posts (threads) ----------------------------------------------------

export async function listThreads(ctx: Ctx, userId: string, channelId: string, opts: { before?: string; limit: number; query?: string; tag?: string }) {
  const access = await ctx.perms.require(userId, channelId, Permission.READ_HISTORY);
  if (access.channel.type !== 'forum' && access.channel.type !== 'media') throw badRequest('Only forum and media channels have posts.');
  const q = opts.query?.trim();
  const rows = await ctx.sql<ChannelRow[]>`
    SELECT * FROM channels WHERE parent_id = ${channelId}
      ${opts.before ? ctx.sql`AND COALESCE(last_message_id, id) < ${opts.before}` : ctx.sql``}
      ${q ? ctx.sql`AND name ILIKE ${'%' + q + '%'}` : ctx.sql``}
      ${opts.tag ? ctx.sql`AND ${opts.tag} = ANY(thread_tags)` : ctx.sql``}
    ORDER BY ${opts.before ? ctx.sql`` : ctx.sql`thread_pinned DESC,`} COALESCE(last_message_id, id) DESC LIMIT ${opts.limit}`;
  if (!rows.length) return [];
  // Starter message preview: the first message of each post.
  const starters = await ctx.sql<{ channel_id: string; id: string; content: string }[]>`
    SELECT DISTINCT ON (channel_id) channel_id, id, content FROM messages
    WHERE channel_id = ANY(${rows.map((r) => r.id)}::bigint[]) ORDER BY channel_id, id ASC`;
  const starterIds = starters.map((s) => s.id);
  const atts = starterIds.length
    ? await ctx.sql<AttachmentRow[]>`SELECT DISTINCT ON (message_id) * FROM attachments WHERE message_id = ANY(${starterIds}::bigint[]) ORDER BY message_id, id`
    : [];
  const byChannel = new Map(starters.map((s) => [s.channel_id, s]));
  const attByMessage = new Map(atts.map((a) => [a.message_id!, a]));
  return rows.map((r) => {
    const ch = toChannel(ctx, r);
    const s = byChannel.get(r.id);
    if (ch.thread) {
      ch.thread.starter = s ? { content: s.content.slice(0, 300), attachment: attByMessage.get(s.id) ? toAttachment(ctx, attByMessage.get(s.id)!) : null } : null;
    }
    return ch;
  });
}

export async function createThread(
  ctx: Ctx,
  userId: string,
  parentId: string,
  input: { title: string; content: string; attachmentIds?: string[]; tags?: string[] },
) {
  const access = await ctx.perms.require(userId, parentId, Permission.CREATE_POSTS, 'You can’t start posts in this channel.');
  const parent = access.channel;
  if (parent.type !== 'forum' && parent.type !== 'media') throw badRequest('Posts can only be created in forum and media channels.');
  const title = input.title.trim().slice(0, L.threadTitleMax);
  if (!title) throw badRequest('Give your post a title.');
  if (parent.type === 'media' && !(input.attachmentIds?.length)) throw badRequest('Posts in media channels need at least one image or video.');
  const id = ctx.ids.next();
  const tags = [...new Set((input.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 5);
  await ctx.sql`
    INSERT INTO channels (id, type, server_id, parent_id, name, thread_author_id, thread_tags)
    VALUES (${id}, 'thread', ${parent.serverId}, ${parentId}, ${title}, ${userId}, ${tags})`;
  const { createMessage } = await import('./messages');
  try {
    await createMessage(ctx, userId, id, { content: input.content, attachmentIds: input.attachmentIds ?? [], isThreadStarter: true });
  } catch (e) {
    await ctx.sql`DELETE FROM channels WHERE id = ${id}`;
    ctx.perms.invalidateChannel(id);
    throw e;
  }
  const [row] = await ctx.sql<ChannelRow[]>`SELECT * FROM channels WHERE id = ${id}`;
  const channel = toChannel(ctx, row!);
  const info = (await ctx.perms.channel(id))!;
  await ctx.hub.toServerChannel(info, 'CHANNEL_CREATE', channel);
  return channel;
}
