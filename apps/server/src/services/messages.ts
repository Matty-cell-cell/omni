import {
  Limits as L,
  Permission,
  compareIds,
  extractMentions,
  has,
  timestampToId,
  truncate,
  toPlainText,
  type Embed,
  type Message,
  type MessageReference,
  type MessageType,
  type ReactionSummary,
} from '@omni/shared';
import type { Ctx } from '../context';
import { ApiError, badRequest, forbidden, notFound, rateLimited } from '../lib/errors';
import { Limits } from '../lib/ratelimit';
import { audit, recordCase } from './audit';
import type { ChannelAccess, ChannelInfo } from './permissions';
import { toAttachment, toEmbed, type AttachmentRow } from './serialize';
import { dmAllowed, privateChannelFor } from './private';
import { blockedSet, loadUsers } from './users';

export interface MessageRow {
  id: string;
  channel_id: string;
  server_id: string | null;
  author_id: string;
  content: string;
  type: MessageType;
  reply_to_id: string | null;
  edited_at: Date | null;
  pinned_at: Date | null;
  mentions: string[];
  mention_roles: string[];
  mention_everyone: boolean;
  embeds: Embed[];
  data: Record<string, unknown> | null;
}

const MESSAGE_COLUMNS = ['id', 'channel_id', 'server_id', 'author_id', 'content', 'type', 'reply_to_id', 'edited_at', 'pinned_at', 'mentions', 'mention_roles', 'mention_everyone', 'embeds', 'data'] as const;

/** Turns rows into API messages: authors, attachments, reactions and reply previews in four queries. */
export async function hydrateMessages(ctx: Ctx, rows: MessageRow[], viewerId: string): Promise<Message[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const replyIds = [...new Set(rows.map((r) => r.reply_to_id).filter((x): x is string => !!x))];
  const [atts, reactions, replies] = await Promise.all([
    ctx.sql<AttachmentRow[]>`SELECT * FROM attachments WHERE message_id = ANY(${ids}::bigint[]) ORDER BY id`,
    ctx.sql<{ message_id: string; emoji: string; count: number; me: boolean; first: Date }[]>`
      SELECT message_id, emoji, count(*)::int AS count, bool_or(user_id = ${viewerId}) AS me, min(created_at) AS first
      FROM reactions WHERE message_id = ANY(${ids}::bigint[]) GROUP BY message_id, emoji ORDER BY first`,
    replyIds.length
      ? ctx.sql<{ id: string; author_id: string; content: string; has_attachments: boolean }[]>`
          SELECT m.id, m.author_id, m.content, EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = m.id) AS has_attachments
          FROM messages m WHERE m.id = ANY(${replyIds}::bigint[])`
      : Promise.resolve([]),
  ]);
  const userIds = new Set<string>(rows.map((r) => r.author_id));
  for (const r of replies) userIds.add(r.author_id);
  for (const r of rows) if (r.data && typeof r.data.userId === 'string') userIds.add(r.data.userId);
  const users = await loadUsers(ctx, userIds);
  const attByMsg = new Map<string, AttachmentRow[]>();
  for (const a of atts) attByMsg.set(a.message_id!, [...(attByMsg.get(a.message_id!) ?? []), a]);
  const reactByMsg = new Map<string, ReactionSummary[]>();
  for (const r of reactions) reactByMsg.set(r.message_id, [...(reactByMsg.get(r.message_id) ?? []), { emoji: r.emoji, count: r.count, me: r.me }]);
  const replyMap = new Map(replies.map((r) => [r.id, r]));
  const fallbackUser = { id: '0', username: 'deleted', displayName: 'Deleted account', avatarUrl: null, avatarColor: '#6B6B66', deleted: true };

  return rows.map((r) => {
    let replyTo: MessageReference | null = null;
    if (r.reply_to_id) {
      const ref = replyMap.get(r.reply_to_id);
      replyTo = ref
        ? { id: ref.id, author: users.get(ref.author_id) ?? null, content: truncate(ref.content, 200), hasAttachments: ref.has_attachments, deleted: false }
        : { id: r.reply_to_id, author: null, content: '', hasAttachments: false, deleted: true };
    }
    return {
      id: r.id,
      channelId: r.channel_id,
      serverId: r.server_id,
      author: users.get(r.author_id) ?? fallbackUser,
      content: r.content,
      type: r.type,
      createdAt: new Date(Number(BigInt(r.id) >> 22n) + 1735689600000).toISOString(),
      editedAt: r.edited_at ? new Date(r.edited_at).toISOString() : null,
      replyTo,
      attachments: (attByMsg.get(r.id) ?? []).map((a) => toAttachment(ctx, a)),
      embeds: (r.embeds ?? []).map((e) => toEmbed(ctx, e)),
      reactions: reactByMsg.get(r.id) ?? [],
      mentions: r.mentions.map(String),
      mentionRoles: r.mention_roles.map(String),
      mentionEveryone: r.mention_everyone,
      pinned: !!r.pinned_at,
      ...(r.data ? { data: r.data } : {}),
    } as Message;
  });
}

export async function getMessageRow(ctx: Ctx, channelId: string, messageId: string): Promise<MessageRow> {
  if (!/^\d{1,20}$/.test(messageId)) throw notFound('Message');
  const [row] = await ctx.sql<MessageRow[]>`SELECT ${ctx.sql(MESSAGE_COLUMNS as unknown as string[])} FROM messages WHERE id = ${messageId} AND channel_id = ${channelId}`;
  if (!row) throw notFound('Message');
  return row;
}

// ---- reading -----------------------------------------------------------------------

export async function listMessages(ctx: Ctx, userId: string, channelId: string, q: { before?: string; after?: string; around?: string; limit: number }): Promise<Message[]> {
  const access = await ctx.perms.access(userId, channelId);
  if (access.channel.type === 'voice') {
    // Voice channels carry a text chat too.
  }
  const limit = Math.min(Math.max(q.limit, 1), 100);
  // Without Read message history, members only see what was sent after they joined.
  const floor = !has(access.perms, Permission.READ_HISTORY) && access.member ? timestampToId(Date.parse(access.member.joinedAt)) : '0';
  let rows: MessageRow[];
  const cols = ctx.sql(MESSAGE_COLUMNS as unknown as string[]);
  if (q.around) {
    const half = Math.floor(limit / 2);
    const older = await ctx.sql<MessageRow[]>`SELECT ${cols} FROM messages WHERE channel_id = ${channelId} AND id <= ${q.around} AND id >= ${floor} ORDER BY id DESC LIMIT ${half + 1}`;
    const newer = await ctx.sql<MessageRow[]>`SELECT ${cols} FROM messages WHERE channel_id = ${channelId} AND id > ${q.around} ORDER BY id ASC LIMIT ${limit - half - 1}`;
    rows = [...newer.reverse(), ...older];
  } else if (q.after) {
    const r = await ctx.sql<MessageRow[]>`SELECT ${cols} FROM messages WHERE channel_id = ${channelId} AND id > ${q.after} AND id >= ${floor} ORDER BY id ASC LIMIT ${limit}`;
    rows = r.reverse();
  } else {
    rows = await ctx.sql<MessageRow[]>`
      SELECT ${cols} FROM messages WHERE channel_id = ${channelId} AND id >= ${floor}
        ${q.before ? ctx.sql`AND id < ${q.before}` : ctx.sql``}
      ORDER BY id DESC LIMIT ${limit}`;
  }
  // Newest first.
  return hydrateMessages(ctx, rows, userId);
}

export async function getMessage(ctx: Ctx, userId: string, channelId: string, messageId: string): Promise<Message> {
  await ctx.perms.access(userId, channelId);
  const row = await getMessageRow(ctx, channelId, messageId);
  return (await hydrateMessages(ctx, [row], userId))[0]!;
}

// ---- sending -----------------------------------------------------------------------

export interface SendInput {
  content: string;
  replyToId?: string | null;
  attachmentIds?: string[];
  nonce?: string | null;
  /** Internal: first message of a forum/media post (checked against Create posts instead). */
  isThreadStarter?: boolean;
  /** Ping the author of the message being replied to (default true). */
  replyMention?: boolean;
}

const recentContent = new Map<string, { text: string; at: number; count: number }>();

function checkDuplicateSpam(userId: string, content: string) {
  const text = content.trim().toLowerCase();
  if (text.length < 8) return;
  const prev = recentContent.get(userId);
  const now = Date.now();
  if (prev && prev.text === text && now - prev.at < 30_000) {
    prev.count += 1;
    prev.at = now;
    if (prev.count >= 4) throw rateLimited(10_000, 'You’re sending the same message over and over. Wait a moment before trying again.');
  } else {
    recentContent.set(userId, { text, at: now, count: 1 });
    if (recentContent.size > 50_000) recentContent.delete(recentContent.keys().next().value!);
  }
}

async function enforceVerification(ctx: Ctx, userId: string, access: ChannelAccess) {
  if (!access.channel.serverId || !access.member) return;
  const server = await ctx.perms.server(access.channel.serverId);
  if (!server || server.verificationLevel === 'none') return;
  // Members with any role, and moderators, skip verification gates.
  if (access.member.roles.length || has(access.perms, Permission.MANAGE_MESSAGES)) return;
  const user = await ctx.perms.user(userId);
  if (!user) throw forbidden();
  if (!user.emailVerified) throw forbidden('This server asks members to confirm their email before chatting. Check your inbox, or resend the email from Settings.');
  if (server.verificationLevel === 'account_age' || server.verificationLevel === 'member_age') {
    if (Date.now() - user.createdAt < 10 * 60_000) throw forbidden('This server asks for accounts older than 10 minutes before chatting.');
  }
  if (server.verificationLevel === 'member_age' && Date.now() - Date.parse(access.member.joinedAt) < 10 * 60_000) {
    throw forbidden('New members can chat here 10 minutes after joining. Have a look around in the meantime.');
  }
}

export async function createMessage(ctx: Ctx, userId: string, channelId: string, input: SendInput): Promise<Message> {
  const access = await ctx.perms.access(userId, channelId);
  const ch = access.channel;
  const content = (input.content ?? '').replace(/\r\n?/g, '\n').trim();
  const attachmentIds = [...new Set(input.attachmentIds ?? [])];

  if (!content && !attachmentIds.length) throw badRequest('Messages can’t be empty.');
  if (content.length > L.messageMax) throw badRequest(`Messages can be up to ${L.messageMax} characters. Try splitting it up or attaching a file.`);
  if (attachmentIds.length > L.attachmentsPerMessage) throw badRequest(`Attach up to ${L.attachmentsPerMessage} files per message.`);

  if (ch.type === 'forum' || ch.type === 'media') throw badRequest('Start a post to talk in this channel.');
  if (input.isThreadStarter) {
    if (!has(access.perms, Permission.CREATE_POSTS)) throw forbidden('You can’t start posts in this channel.');
  } else if (!has(access.perms, Permission.SEND_MESSAGES)) {
    throw forbidden(access.member?.timeoutUntil && Date.parse(access.member.timeoutUntil) > Date.now()
      ? 'You’re in a timeout and can’t send messages right now.'
      : 'You don’t have permission to send messages here.');
  }
  if (ch.type === 'thread' && ch.locked && !has(access.perms, Permission.MANAGE_MESSAGES)) throw forbidden('This post is locked.');
  if (attachmentIds.length && !has(access.perms, Permission.ATTACH_FILES)) throw forbidden('You can’t attach files in this channel.');

  // Rate limits: overall burst, per-channel, slow mode, duplicate spam.
  let wait = ctx.limiter.take(`msg:${userId}`, Limits.messageBurst);
  if (!wait) wait = ctx.limiter.take(`msg:${userId}:${channelId}`, Limits.messageChannel);
  if (wait) throw rateLimited(wait, 'You’re sending messages too quickly.');
  checkDuplicateSpam(userId, content);
  if (ch.slowmode > 0 && !has(access.perms, Permission.MANAGE_MESSAGES)) {
    const slow = ctx.limiter.take(`slow:${userId}:${channelId}`, { capacity: 1, windowMs: ch.slowmode * 1000 });
    if (slow) throw new ApiError(429, 'rate_limited', `Slow mode is on. You can send another message in ${Math.ceil(slow / 1000)}s.`, { retryAfter: Math.ceil(slow / 1000), slowmode: true });
  }

  // Private conversations: blocks and messaging preferences.
  let dmOther: string | null = null;
  if (!ch.serverId && ch.type === 'dm') {
    dmOther = access.recipients!.find((r) => r !== userId) ?? null;
    if (dmOther) {
      const [theirRow] = await ctx.sql<{ accepted: boolean }[]>`SELECT accepted FROM channel_recipients WHERE channel_id = ${channelId} AND user_id = ${dmOther}`;
      const check = await dmAllowed(ctx, userId, dmOther);
      const blocked = !check.allowed && check.reason === 'You can’t message this person.';
      if (blocked || (!check.allowed && !theirRow?.accepted)) throw forbidden(check.reason ?? 'You can’t message this person.');
    }
  }
  await enforceVerification(ctx, userId, access);

  // Mentions.
  const extracted = extractMentions(content);
  let mentions = extracted.users.filter((u) => u !== userId);
  let mentionRoles: string[] = [];
  let mentionEveryone = false;
  if (ch.serverId) {
    const server = await ctx.perms.server(ch.serverId);
    const canEveryone = has(access.perms, Permission.MENTION_EVERYONE);
    mentionEveryone = (extracted.everyone || extracted.here) && canEveryone;
    mentionRoles = extracted.roles.filter((r) => {
      const role = server?.roles.get(r);
      return role && r !== ch.serverId && (role.mentionable || canEveryone);
    });
    if (mentions.length) {
      const members = await ctx.sql<{ user_id: string }[]>`SELECT user_id FROM server_members WHERE server_id = ${ch.serverId} AND user_id = ANY(${mentions}::bigint[])`;
      const valid = new Set(members.map((m) => m.user_id));
      mentions = mentions.filter((m) => valid.has(m));
    }
  } else {
    const recips = new Set(access.recipients ?? []);
    mentions = mentions.filter((m) => recips.has(m));
  }
  if (extracted.users.length + extracted.roles.length > L.mentionsPerMessage) throw badRequest(`Mention up to ${L.mentionsPerMessage} people or roles in one message.`);

  // Replies.
  let replyTo: MessageRow | null = null;
  if (input.replyToId) {
    const [r] = await ctx.sql<MessageRow[]>`SELECT id, author_id FROM messages WHERE id = ${input.replyToId} AND channel_id = ${channelId}`;
    if (!r) throw badRequest('The message you’re replying to was deleted.');
    replyTo = r;
    if (input.replyMention !== false && r.author_id !== userId && !mentions.includes(r.author_id)) {
      if (!ch.serverId || (await ctx.perms.member(ch.serverId, r.author_id))) mentions.push(r.author_id);
    }
  }

  const id = ctx.ids.next();
  const type: MessageType = input.isThreadStarter ? 'thread_starter' : replyTo ? 'reply' : 'default';
  await ctx.sql.begin(async (tx) => {
    if (attachmentIds.length) {
      const owned = await tx<{ id: string }[]>`
        SELECT id FROM attachments WHERE id = ANY(${attachmentIds}::bigint[]) AND uploader_id = ${userId} AND message_id IS NULL FOR UPDATE`;
      if (owned.length !== attachmentIds.length) throw badRequest('Some attachments are missing. Try uploading them again.');
    }
    if (ch.type === 'media' || (input.isThreadStarter && ch.parentId)) {
      // Media posts need media.
      const parent = ch.parentId ? await ctx.perms.channel(ch.parentId) : null;
      if (parent?.type === 'media') {
        const media = await tx<{ n: number }[]>`
          SELECT count(*)::int AS n FROM attachments WHERE id = ANY(${attachmentIds}::bigint[]) AND (content_type LIKE 'image/%' OR content_type LIKE 'video/%')`;
        if (!media[0]!.n) throw badRequest('Posts in media channels need at least one image or video.');
      }
    }
    await tx`
      INSERT INTO messages (id, channel_id, server_id, author_id, content, type, reply_to_id, mentions, mention_roles, mention_everyone)
      VALUES (${id}, ${channelId}, ${ch.serverId}, ${userId}, ${content}, ${type}, ${replyTo?.id ?? null}, ${mentions}::bigint[], ${mentionRoles}::bigint[], ${mentionEveryone})`;
    if (attachmentIds.length) await tx`UPDATE attachments SET message_id = ${id} WHERE id = ANY(${attachmentIds}::bigint[])`;
    await tx`UPDATE channels SET last_message_id = ${id}, last_message_at = now(), message_count = message_count + 1 WHERE id = ${channelId}`;
    if (ch.parentId) await tx`UPDATE channels SET last_message_id = ${id}, last_message_at = now() WHERE id = ${ch.parentId}`;
    // Sending a message means you've read everything before it.
    await tx`
      INSERT INTO read_states (user_id, channel_id, last_read_id, mention_count) VALUES (${userId}, ${channelId}, ${id}, 0)
      ON CONFLICT (user_id, channel_id) DO UPDATE SET last_read_id = EXCLUDED.last_read_id, mention_count = 0, updated_at = now()`;
  });

  const row = await getMessageRow(ctx, channelId, id);
  const [message] = await hydrateMessages(ctx, [row], userId);
  const outgoing = { ...message!, nonce: input.nonce ?? null };

  if (!ch.serverId) await revealPrivateChannel(ctx, channelId, userId, dmOther);
  await ctx.hub.toChannel(ch, 'MESSAGE_CREATE', outgoing);
  ctx.hub.toUser(userId, 'READ_STATE_UPDATE', { channelId, lastReadId: id, mentionCount: 0 });

  const { fanOutMessage } = await import('./notifications');
  ctx.defer(() => fanOutMessage(ctx, ch, row, { replyToAuthor: replyTo?.author_id ?? null, mentionHere: extracted.here && mentionEveryone }));
  if (extracted.embedUrls.length && has(access.perms, Permission.EMBED_LINKS) && ctx.config.LINK_PREVIEWS) {
    const { attachLinkPreviews } = await import('./linkpreviews');
    ctx.defer(() => attachLinkPreviews(ctx, ch, id, extracted.embedUrls.slice(0, 3)));
  }
  return outgoing;
}

/** First message in a hidden conversation makes it appear for everyone in it. */
async function revealPrivateChannel(ctx: Ctx, channelId: string, senderId: string, dmOther: string | null) {
  const revealed = await ctx.sql<{ user_id: string }[]>`
    UPDATE channel_recipients SET hidden = false WHERE channel_id = ${channelId} AND hidden = true RETURNING user_id`;
  // Replying to a request accepts it.
  if (dmOther) await ctx.sql`UPDATE channel_recipients SET accepted = true WHERE channel_id = ${channelId} AND user_id = ${senderId} AND accepted = false`;
  for (const r of revealed) ctx.hub.toUser(r.user_id, 'CHANNEL_CREATE', await privateChannelFor(ctx, r.user_id, channelId));
}

export async function postSystemMessage(ctx: Ctx, channelId: string, actorId: string, type: MessageType, data: Record<string, unknown> | null = null) {
  const info = await ctx.perms.channel(channelId);
  if (!info) return;
  const id = ctx.ids.next();
  await ctx.sql`
    INSERT INTO messages (id, channel_id, server_id, author_id, content, type, data)
    VALUES (${id}, ${channelId}, ${info.serverId}, ${actorId}, '', ${type}, ${data ? ctx.sql.json(data as never) : null})`;
  await ctx.sql`UPDATE channels SET last_message_id = ${id}, last_message_at = now() WHERE id = ${channelId}`;
  const row = await getMessageRow(ctx, channelId, id);
  const [m] = await hydrateMessages(ctx, [row], actorId);
  await ctx.hub.toChannel(info, 'MESSAGE_CREATE', m!);
  return m!;
}

// ---- editing and deleting ------------------------------------------------------------

export async function editMessage(ctx: Ctx, userId: string, channelId: string, messageId: string, content: string): Promise<Message> {
  const access = await ctx.perms.access(userId, channelId);
  const row = await getMessageRow(ctx, channelId, messageId);
  if (row.author_id !== userId) throw forbidden('You can only edit your own messages.');
  if (row.type !== 'default' && row.type !== 'reply' && row.type !== 'thread_starter') throw badRequest('System messages can’t be edited.');
  if (access.member?.timeoutUntil && Date.parse(access.member.timeoutUntil) > Date.now()) throw forbidden('You’re in a timeout and can’t edit messages right now.');
  const clean = content.replace(/\r\n?/g, '\n').trim();
  if (clean.length > L.messageMax) throw badRequest(`Messages can be up to ${L.messageMax} characters.`);
  const [{ n }] = await ctx.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM attachments WHERE message_id = ${messageId}`;
  if (!clean && !n) throw badRequest('Messages can’t be empty. Delete it instead.');
  if (clean === row.content) return (await hydrateMessages(ctx, [row], userId))[0]!;
  const ex = extractMentions(clean);
  // Editing never adds new notifications, but keeps highlight data accurate.
  const mentions = ex.users.filter((u) => row.mentions.includes(u) || u !== userId);
  await ctx.sql`
    UPDATE messages SET content = ${clean}, edited_at = now(), mentions = ${mentions}::bigint[],
      embeds = CASE WHEN ${ex.embedUrls.length === 0} THEN '[]'::jsonb ELSE embeds END
    WHERE id = ${messageId}`;
  const updated = await getMessageRow(ctx, channelId, messageId);
  const [m] = await hydrateMessages(ctx, [updated], userId);
  await ctx.hub.toChannel(access.channel, 'MESSAGE_UPDATE', m!);
  if (ex.embedUrls.length && has(access.perms, Permission.EMBED_LINKS) && ctx.config.LINK_PREVIEWS) {
    const { attachLinkPreviews } = await import('./linkpreviews');
    ctx.defer(() => attachLinkPreviews(ctx, access.channel, messageId, ex.embedUrls.slice(0, 3)));
  }
  return m!;
}

export async function deleteMessage(ctx: Ctx, userId: string, channelId: string, messageId: string, reason?: string) {
  const access = await ctx.perms.access(userId, channelId);
  const row = await getMessageRow(ctx, channelId, messageId);
  const own = row.author_id === userId;
  if (!own && !has(access.perms, Permission.MANAGE_MESSAGES)) throw forbidden('You can only delete your own messages.');
  if (row.type === 'thread_starter' && access.channel.type === 'thread') {
    throw badRequest('Delete the whole post instead of its first message.');
  }
  await ctx.sql`DELETE FROM messages WHERE id = ${messageId}`;
  // Keep last_message pointers accurate for unread indicators.
  await ctx.sql`
    UPDATE channels SET last_message_id = (SELECT max(id) FROM messages WHERE channel_id = ${channelId}),
      message_count = GREATEST(message_count - 1, 0)
    WHERE id = ${channelId} AND last_message_id = ${messageId}`;
  await ctx.hub.toChannel(access.channel, 'MESSAGE_DELETE', { id: messageId, channelId, serverId: access.channel.serverId });
  if (!own && access.channel.serverId) {
    const [author] = await ctx.sql<{ display_name: string }[]>`SELECT display_name FROM users WHERE id = ${row.author_id}`;
    await audit(ctx, { serverId: access.channel.serverId, actorId: userId, action: 'message_delete', targetType: 'message', targetId: messageId, targetLabel: author?.display_name ?? null, changes: { channel: { to: channelId } }, reason });
    await recordCase(ctx, { serverId: access.channel.serverId, targetId: row.author_id, moderatorId: userId, action: 'message_delete', reason });
    // The author is told what was removed and why; the moderator's identity stays in the audit log.
    const { createNotification } = await import('./notifications');
    await createNotification(ctx, {
      userId: row.author_id,
      type: 'moderation',
      actorId: null,
      serverId: access.channel.serverId,
      channelId,
      data: { action: 'message_delete', reason: reason ?? null, excerpt: truncate(row.content, 120) },
    });
  }
}

/** Moderators can clear up to 100 recent messages at once (e.g. after a spam wave). */
export async function bulkDelete(ctx: Ctx, userId: string, channelId: string, ids: string[]) {
  const access = await ctx.perms.require(userId, channelId, Permission.MANAGE_MESSAGES);
  if (!access.channel.serverId) throw badRequest('Bulk delete is only for server channels.');
  const unique = [...new Set(ids)].slice(0, 100);
  const deleted = await ctx.sql<{ id: string }[]>`DELETE FROM messages WHERE channel_id = ${channelId} AND id = ANY(${unique}::bigint[]) AND type <> 'thread_starter' RETURNING id`;
  if (!deleted.length) return 0;
  await ctx.sql`UPDATE channels SET last_message_id = (SELECT max(id) FROM messages WHERE channel_id = ${channelId}) WHERE id = ${channelId}`;
  await ctx.hub.toChannel(access.channel, 'MESSAGE_DELETE_BULK', { ids: deleted.map((d) => d.id), channelId, serverId: access.channel.serverId });
  await audit(ctx, { serverId: access.channel.serverId, actorId: userId, action: 'message_bulk_delete', targetType: 'channel', targetId: channelId, changes: { count: { to: deleted.length } } });
  return deleted.length;
}

// ---- reactions -----------------------------------------------------------------------

const EMOJI_RE = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[#*0-9]️?⃣)(?:[\p{Emoji_Modifier}️‍\p{Extended_Pictographic}\p{Regional_Indicator}\u{E0020}-\u{E007F}])*$/u;

export function validEmoji(emoji: string): boolean {
  return emoji.length > 0 && emoji.length <= 32 && EMOJI_RE.test(emoji);
}

export async function addReaction(ctx: Ctx, userId: string, channelId: string, messageId: string, emoji: string) {
  const access = await ctx.perms.access(userId, channelId);
  if (!validEmoji(emoji)) throw badRequest('That isn’t an emoji we recognise.');
  const row = await getMessageRow(ctx, channelId, messageId);
  const [existing] = await ctx.sql`SELECT 1 FROM reactions WHERE message_id = ${messageId} AND emoji = ${emoji} LIMIT 1`;
  // Joining an existing reaction needs only to see the channel; new ones need Add reactions.
  if (!existing && !has(access.perms, Permission.ADD_REACTIONS)) throw forbidden('You can’t add new reactions here.');
  if (access.member?.timeoutUntil && Date.parse(access.member.timeoutUntil) > Date.now()) throw forbidden('You’re in a timeout right now.');
  if (!access.channel.serverId && row.author_id !== userId && (await blockedSet(ctx, userId)).has(row.author_id)) throw forbidden();
  const wait = ctx.limiter.take(`react:${userId}`, Limits.reaction);
  if (wait) throw rateLimited(wait);
  if (!existing) {
    const [{ n }] = await ctx.sql<{ n: number }[]>`SELECT count(DISTINCT emoji)::int AS n FROM reactions WHERE message_id = ${messageId}`;
    if (n >= L.reactionsPerMessage) throw badRequest('This message has as many different reactions as it can hold.');
  }
  const ins = await ctx.sql`INSERT INTO reactions (message_id, emoji, user_id) VALUES (${messageId}, ${emoji}, ${userId}) ON CONFLICT DO NOTHING RETURNING user_id`;
  if (ins.length) await ctx.hub.toChannel(access.channel, 'REACTION_ADD', { messageId, channelId, userId, emoji });
}

export async function removeReaction(ctx: Ctx, userId: string, channelId: string, messageId: string, emoji: string, targetUserId = userId) {
  const access = await ctx.perms.access(userId, channelId);
  if (targetUserId !== userId && !has(access.perms, Permission.MANAGE_MESSAGES)) throw forbidden();
  await getMessageRow(ctx, channelId, messageId);
  const del = await ctx.sql`DELETE FROM reactions WHERE message_id = ${messageId} AND emoji = ${emoji} AND user_id = ${targetUserId} RETURNING user_id`;
  if (del.length) await ctx.hub.toChannel(access.channel, 'REACTION_REMOVE', { messageId, channelId, userId: targetUserId, emoji });
}

export async function listReactionUsers(ctx: Ctx, userId: string, channelId: string, messageId: string, emoji: string) {
  await ctx.perms.access(userId, channelId);
  const rows = await ctx.sql<{ user_id: string }[]>`SELECT user_id FROM reactions WHERE message_id = ${messageId} AND emoji = ${emoji} ORDER BY created_at LIMIT 100`;
  const users = await loadUsers(ctx, rows.map((r) => r.user_id));
  return rows.map((r) => users.get(r.user_id)).filter(Boolean);
}

// ---- pins ---------------------------------------------------------------------------

export async function setPinned(ctx: Ctx, userId: string, channelId: string, messageId: string, pinned: boolean) {
  const access = await ctx.perms.access(userId, channelId);
  // Anyone can pin in private conversations; servers need Manage messages.
  if (access.channel.serverId && !has(access.perms, Permission.MANAGE_MESSAGES)) throw forbidden('You need Manage messages to pin.');
  const row = await getMessageRow(ctx, channelId, messageId);
  if (pinned && !row.pinned_at) {
    const [{ n }] = await ctx.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM messages WHERE channel_id = ${channelId} AND pinned_at IS NOT NULL`;
    if (n >= 100) throw badRequest('This channel has 100 pins. Unpin something first.');
  }
  if (!!row.pinned_at === pinned) return;
  await ctx.sql`UPDATE messages SET pinned_at = ${pinned ? new Date() : null} WHERE id = ${messageId}`;
  const updated = await getMessageRow(ctx, channelId, messageId);
  const [m] = await hydrateMessages(ctx, [updated], userId);
  await ctx.hub.toChannel(access.channel, 'MESSAGE_UPDATE', m!);
  if (pinned) await postSystemMessage(ctx, channelId, userId, 'pin', { messageId });
  if (access.channel.serverId) {
    await audit(ctx, { serverId: access.channel.serverId, actorId: userId, action: pinned ? 'message_pin' : 'message_unpin', targetType: 'message', targetId: messageId });
  }
}

export async function listPins(ctx: Ctx, userId: string, channelId: string): Promise<Message[]> {
  await ctx.perms.access(userId, channelId);
  const rows = await ctx.sql<MessageRow[]>`
    SELECT ${ctx.sql(MESSAGE_COLUMNS as unknown as string[])} FROM messages WHERE channel_id = ${channelId} AND pinned_at IS NOT NULL ORDER BY pinned_at DESC LIMIT 100`;
  return hydrateMessages(ctx, rows, userId);
}

// ---- typing and read state ------------------------------------------------------------

export async function startTyping(ctx: Ctx, userId: string, channelId: string) {
  const access = await ctx.perms.require(userId, channelId, Permission.SEND_MESSAGES);
  if (ctx.limiter.take(`typing:${userId}`, Limits.typing)) return;
  const payload = { channelId, userId, serverId: access.channel.serverId, at: Date.now() };
  if (access.channel.serverId) await ctx.hub.toServerChannel(access.channel, 'TYPING_START', payload);
  else {
    const blocked = await blockedSet(ctx, userId);
    ctx.hub.toUsers((access.recipients ?? []).filter((r) => r !== userId && !blocked.has(r)), 'TYPING_START', payload);
  }
}

export async function ackChannel(ctx: Ctx, userId: string, channelId: string, messageId: string | null) {
  const access = await ctx.perms.access(userId, channelId);
  const [ch] = await ctx.sql<{ last_message_id: string | null }[]>`SELECT last_message_id FROM channels WHERE id = ${channelId}`;
  const target = messageId ?? ch?.last_message_id ?? null;
  if (!target) return;
  const [rs] = await ctx.sql<{ last_read_id: string | null; mention_count: number }[]>`
    INSERT INTO read_states (user_id, channel_id, last_read_id, mention_count) VALUES (${userId}, ${channelId}, ${target}, 0)
    ON CONFLICT (user_id, channel_id) DO UPDATE SET
      last_read_id = CASE WHEN read_states.last_read_id IS NULL OR read_states.last_read_id < EXCLUDED.last_read_id THEN EXCLUDED.last_read_id ELSE read_states.last_read_id END,
      mention_count = CASE WHEN EXCLUDED.last_read_id >= COALESCE(${ch?.last_message_id ?? null}::bigint, 0) THEN 0 ELSE read_states.mention_count END,
      updated_at = now()
    RETURNING last_read_id, mention_count`;
  ctx.hub.toUser(userId, 'READ_STATE_UPDATE', { channelId, lastReadId: rs!.last_read_id, mentionCount: rs!.mention_count });
  // Seen receipts: one-to-one conversations only, and only if both people share them.
  if (access.channel.type === 'dm') {
    const { getSettings } = await import('./users');
    const mine = await getSettings(ctx, userId);
    const other = (access.recipients ?? []).find((r) => r !== userId);
    if (mine.sendReadReceipts && other && (await getSettings(ctx, other)).sendReadReceipts) {
      ctx.hub.toUser(other, 'RECEIPT_UPDATE', { channelId, userId, lastReadId: rs!.last_read_id! });
    }
  }
}

/** Mark everything unread in a server as read. */
export async function ackServer(ctx: Ctx, userId: string, serverId: string) {
  await ctx.perms.requireServer(userId, serverId, 0n);
  const rows = await ctx.sql<{ id: string; last_message_id: string }[]>`
    SELECT id, last_message_id FROM channels WHERE server_id = ${serverId} AND last_message_id IS NOT NULL`;
  for (const r of rows) {
    const info = await ctx.perms.channel(r.id);
    if (!info || !(await ctx.perms.canView(userId, info))) continue;
    await ctx.sql`
      INSERT INTO read_states (user_id, channel_id, last_read_id, mention_count) VALUES (${userId}, ${r.id}, ${r.last_message_id}, 0)
      ON CONFLICT (user_id, channel_id) DO UPDATE SET last_read_id = EXCLUDED.last_read_id, mention_count = 0, updated_at = now()`;
    ctx.hub.toUser(userId, 'READ_STATE_UPDATE', { channelId: r.id, lastReadId: r.last_message_id, mentionCount: 0 });
  }
}

export async function lastReadOfOther(ctx: Ctx, userId: string, channelId: string): Promise<string | null> {
  const access = await ctx.perms.access(userId, channelId);
  if (access.channel.type !== 'dm') return null;
  const { getSettings } = await import('./users');
  if (!(await getSettings(ctx, userId)).sendReadReceipts) return null;
  const other = (access.recipients ?? []).find((r) => r !== userId);
  if (!other || !(await getSettings(ctx, other)).sendReadReceipts) return null;
  const [rs] = await ctx.sql<{ last_read_id: string | null }[]>`SELECT last_read_id FROM read_states WHERE user_id = ${other} AND channel_id = ${channelId}`;
  return rs?.last_read_id ?? null;
}

// ---- search ---------------------------------------------------------------------------

export interface SearchQuery {
  q?: string;
  authorId?: string;
  channelId?: string;
  has?: 'image' | 'video' | 'file' | 'link';
  mentions?: string;
  before?: string;
  after?: string;
  pinned?: boolean;
  offset: number;
  limit: number;
}

export async function searchMessages(ctx: Ctx, userId: string, scope: { serverId?: string; channelId?: string }, q: SearchQuery) {
  const wait = ctx.limiter.take(`search:${userId}`, Limits.search);
  if (wait) throw rateLimited(wait);
  let channelIds: string[];
  if (scope.serverId) {
    await ctx.perms.requireServer(userId, scope.serverId, 0n);
    const rows = await ctx.sql<{ id: string }[]>`SELECT id FROM channels WHERE server_id = ${scope.serverId}`;
    const visible: string[] = [];
    for (const r of rows) {
      const info = await ctx.perms.channel(r.id);
      if (!info) continue;
      const { perms } = await ctx.perms.computeFor(userId, info);
      if (has(perms, Permission.VIEW_CHANNEL | Permission.READ_HISTORY)) visible.push(r.id);
    }
    channelIds = q.channelId ? visible.filter((v) => v === q.channelId) : visible;
  } else if (scope.channelId) {
    await ctx.perms.require(userId, scope.channelId, Permission.READ_HISTORY);
    channelIds = [scope.channelId];
  } else {
    const rows = await ctx.sql<{ channel_id: string }[]>`SELECT channel_id FROM channel_recipients WHERE user_id = ${userId}`;
    channelIds = rows.map((r) => r.channel_id);
  }
  if (!channelIds.length) return { total: 0, messages: [] as Message[] };
  const text = q.q?.trim() ?? '';
  const conds = ctx.sql`
    channel_id = ANY(${channelIds}::bigint[]) AND type IN ('default', 'reply', 'thread_starter')
    ${text ? ctx.sql`AND search @@ websearch_to_tsquery('simple', ${text})` : ctx.sql``}
    ${q.authorId ? ctx.sql`AND author_id = ${q.authorId}` : ctx.sql``}
    ${q.mentions ? ctx.sql`AND ${q.mentions}::bigint = ANY(mentions)` : ctx.sql``}
    ${q.before ? ctx.sql`AND id < ${timestampToId(Date.parse(q.before))}` : ctx.sql``}
    ${q.after ? ctx.sql`AND id >= ${timestampToId(Date.parse(q.after))}` : ctx.sql``}
    ${q.pinned ? ctx.sql`AND pinned_at IS NOT NULL` : ctx.sql``}
    ${q.has === 'link' ? ctx.sql`AND content ~ 'https?://'` : ctx.sql``}
    ${q.has === 'image' ? ctx.sql`AND EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = messages.id AND a.content_type LIKE 'image/%')` : ctx.sql``}
    ${q.has === 'video' ? ctx.sql`AND EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = messages.id AND a.content_type LIKE 'video/%')` : ctx.sql``}
    ${q.has === 'file' ? ctx.sql`AND EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = messages.id)` : ctx.sql``}`;
  if (!text && !q.authorId && !q.has && !q.mentions && !q.pinned && !q.before && !q.after) return { total: 0, messages: [] };
  const [{ total }] = await ctx.sql<{ total: number }[]>`SELECT count(*)::int AS total FROM (SELECT 1 FROM messages WHERE ${conds} LIMIT 1000) t`;
  const rows = await ctx.sql<MessageRow[]>`
    SELECT ${ctx.sql(MESSAGE_COLUMNS as unknown as string[])} FROM messages WHERE ${conds}
    ORDER BY id DESC OFFSET ${q.offset} LIMIT ${q.limit}`;
  return { total, messages: await hydrateMessages(ctx, rows, userId) };
}

export function previewText(ctx: Ctx, row: Pick<MessageRow, 'content'>, names: Map<string, string>): string {
  return truncate(toPlainText(row.content, { user: (id) => names.get(id) }), 140);
}

export { compareIds };
export type { ChannelInfo };
