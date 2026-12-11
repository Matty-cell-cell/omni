import type { PublicUser, ReadState, ReadyPayload } from '@omni/shared';
import type { Ctx } from '../context';
import { listOverrides, unreadNotificationCount } from './notifications';
import { listPrivateChannels } from './private';
import { settingsOf, toSelfUser } from './serialize';
import { buildSnapshots, listServerIdsFor } from './servers';
import { getFullUser, listRelationships, presenceOf, friendIds, blockedSet } from './users';

/** Everything a client needs to render the app after connecting. */
export async function buildReady(ctx: Ctx, userId: string, sessionId: string): Promise<ReadyPayload> {
  const row = await getFullUser(ctx, userId);
  const serverIds = await listServerIdsFor(ctx, userId);
  const servers = [];
  for (const id of serverIds) {
    const snap = (await buildSnapshots(ctx, id, [userId])).get(userId);
    if (snap) servers.push(snap);
  }
  const [privateChannels, relationships, readRows, overrides, unread, privateVoice, friends, blocked] = await Promise.all([
    listPrivateChannels(ctx, userId),
    listRelationships(ctx, userId),
    ctx.sql<{ channel_id: string; last_read_id: string | null; mention_count: number }[]>`
      SELECT channel_id, last_read_id, mention_count FROM read_states WHERE user_id = ${userId}`,
    listOverrides(ctx, userId),
    unreadNotificationCount(ctx, userId),
    ctx.voice.statesForUserPrivate(userId),
    friendIds(ctx, userId),
    blockedSet(ctx, userId),
  ]);
  const readStates: ReadState[] = readRows.map((r) => ({ channelId: r.channel_id, lastReadId: r.last_read_id, mentionCount: r.mention_count }));

  // Presence for friends and conversation partners; server member presence comes with member lists.
  const presenceIds = new Set<string>(friends);
  for (const c of privateChannels) for (const r of c.recipients ?? []) presenceIds.add(r.id);
  for (const b of blocked) presenceIds.delete(b);
  const presences = [...presenceIds].map((id) => ({ userId: id, ...presenceOf(ctx, id) }));

  const users = new Map<string, PublicUser>();
  for (const r of relationships) users.set(r.user.id, r.user);
  for (const c of privateChannels) for (const r of c.recipients ?? []) users.set(r.id, r);

  return {
    sessionId,
    user: toSelfUser(ctx, row),
    settings: settingsOf(row),
    servers,
    privateChannels,
    relationships,
    readStates,
    presences,
    notificationOverrides: overrides,
    unreadNotifications: unread,
    privateVoiceStates: privateVoice,
    users: [...users.values()],
  };
}
