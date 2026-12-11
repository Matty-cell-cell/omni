import { AccessToken, RoomServiceClient, TrackSource, WebhookReceiver } from 'livekit-server-sdk';
import { Permission, has, type PublicUser, type VoiceState } from '@omni/shared';
import type { Ctx } from '../context';
import { badRequest, forbidden, notFound, unavailable } from '../lib/errors';
import { audit } from './audit';
import { loadUsers } from './users';

/**
 * Voice and video run on a self-hosted LiveKit SFU (open source, Apache-2.0).
 * This service decides who may join what (server-side permission checks),
 * mints short-lived join tokens with exactly the publish rights a member has,
 * and keeps the voice_states table in sync via LiveKit webhooks.
 */

interface VoiceRow {
  user_id: string;
  channel_id: string;
  server_id: string | null;
  self_mute: boolean;
  self_deaf: boolean;
  video: boolean;
  screen: boolean;
  joined_at: Date;
}

export interface JoinResult {
  url: string;
  token: string;
  room: string;
  channelId: string;
  canSpeak: boolean;
  canVideo: boolean;
}

const RING_TIMEOUT_MS = 45_000;

export class VoiceService {
  private rooms: RoomServiceClient | null = null;
  private webhooks: WebhookReceiver | null = null;
  private ringTimers = new Map<string, NodeJS.Timeout>();
  private ctx!: Ctx;

  bind(ctx: Ctx) {
    this.ctx = ctx;
    const c = ctx.config;
    if (c.voiceEnabled) {
      const http = c.LIVEKIT_HTTP_URL ?? c.LIVEKIT_URL!.replace(/^ws/, 'http');
      this.rooms = new RoomServiceClient(http, c.LIVEKIT_API_KEY, c.LIVEKIT_API_SECRET);
      this.webhooks = new WebhookReceiver(c.LIVEKIT_API_KEY!, c.LIVEKIT_API_SECRET!);
    }
  }

  get enabled() {
    return this.ctx.config.voiceEnabled;
  }

  roomName(channelId: string) {
    return `ch_${channelId}`;
  }

  private channelFromRoom(room: string): string | null {
    const m = /^ch_(\d{1,20})$/.exec(room);
    return m ? m[1]! : null;
  }

  // ---- state helpers ---------------------------------------------------------------

  private async toState(r: VoiceRow, user?: PublicUser): Promise<VoiceState> {
    let serverMute = false;
    let serverDeaf = false;
    if (r.server_id) {
      const m = await this.ctx.perms.member(r.server_id, r.user_id);
      serverMute = m?.serverMute ?? false;
      serverDeaf = m?.serverDeaf ?? false;
    }
    return {
      userId: r.user_id,
      channelId: r.channel_id,
      serverId: r.server_id,
      selfMute: r.self_mute,
      selfDeaf: r.self_deaf,
      serverMute,
      serverDeaf,
      video: r.video,
      screen: r.screen,
      joinedAt: new Date(r.joined_at).toISOString(),
      user: user ?? (await loadUsers(this.ctx, [r.user_id])).get(r.user_id),
    };
  }

  private async toStates(rows: VoiceRow[]): Promise<VoiceState[]> {
    const users = await loadUsers(this.ctx, rows.map((r) => r.user_id));
    return Promise.all(rows.map((r) => this.toState(r, users.get(r.user_id))));
  }

  private async broadcast(channelId: string, event: 'update' | 'delete', row: VoiceRow) {
    const info = await this.ctx.perms.channel(channelId);
    if (!info) return;
    if (event === 'update') await this.ctx.hub.toChannel(info, 'VOICE_STATE_UPDATE', await this.toState(row));
    else await this.ctx.hub.toChannel(info, 'VOICE_STATE_DELETE', { userId: row.user_id, channelId, serverId: row.server_id });
  }

  async statesForChannel(channelId: string): Promise<VoiceState[]> {
    const rows = await this.ctx.sql<VoiceRow[]>`SELECT * FROM voice_states WHERE channel_id = ${channelId}`;
    return this.toStates(rows);
  }

  async statesForUserPrivate(userId: string): Promise<VoiceState[]> {
    const rows = await this.ctx.sql<VoiceRow[]>`
      SELECT v.* FROM voice_states v JOIN channel_recipients r ON r.channel_id = v.channel_id
      WHERE r.user_id = ${userId} AND v.server_id IS NULL`;
    return this.toStates(rows);
  }

  // ---- joining ---------------------------------------------------------------------

  /** Checks that someone may be in this voice channel or call right now, and what they may do there. */
  private async authorize(userId: string, channelId: string) {
    const access = await this.ctx.perms.access(userId, channelId);
    const ch = access.channel;
    let canSpeak: boolean;
    let canVideo: boolean;
    let deafened = false;
    if (ch.serverId) {
      if (ch.type !== 'voice') throw badRequest('That isn’t a voice channel.');
      if (!has(access.perms, Permission.CONNECT)) throw forbidden('You can’t join this voice channel.');
      const [c] = await this.ctx.sql<{ user_limit: number }[]>`SELECT user_limit FROM channels WHERE id = ${channelId}`;
      if (c && c.user_limit > 0 && !has(access.perms, Permission.MOVE_MEMBERS)) {
        const [{ n }] = await this.ctx.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM voice_states WHERE channel_id = ${channelId} AND user_id <> ${userId}`;
        if (n >= c.user_limit) throw forbidden('This voice channel is full.');
      }
      canSpeak = has(access.perms, Permission.SPEAK) && !access.member?.serverMute;
      canVideo = has(access.perms, Permission.VIDEO) && !access.member?.serverMute;
      deafened = !!access.member?.serverDeaf;
    } else {
      if (ch.type === 'dm') {
        const other = access.recipients!.find((r) => r !== userId);
        const { isBlockedEitherWay } = await import('./users');
        if (other && (await isBlockedEitherWay(this.ctx, userId, other))) throw forbidden('You can’t call this person.');
      }
      canSpeak = true;
      canVideo = true;
    }
    return { ch, canSpeak, canVideo, deafened };
  }

  async join(userId: string, channelId: string): Promise<JoinResult> {
    if (!this.enabled) throw unavailable('Voice isn’t set up on this OMNI server yet. The operator needs to connect a LiveKit media server.');
    const { ch, canSpeak, canVideo, deafened } = await this.authorize(userId, channelId);

    // One voice connection per person: leaving the old channel first.
    const [prev] = await this.ctx.sql<VoiceRow[]>`SELECT * FROM voice_states WHERE user_id = ${userId}`;
    if (prev && prev.channel_id !== channelId) {
      await this.removeState(userId, prev.channel_id);
      await this.kickFromRoom(prev.channel_id, userId);
    }
    const [row] = await this.ctx.sql<VoiceRow[]>`
      INSERT INTO voice_states (user_id, channel_id, server_id) VALUES (${userId}, ${channelId}, ${ch.serverId})
      ON CONFLICT (user_id) DO UPDATE SET channel_id = EXCLUDED.channel_id, server_id = EXCLUDED.server_id,
        participant_sid = NULL,
        joined_at = CASE WHEN voice_states.channel_id = EXCLUDED.channel_id THEN voice_states.joined_at ELSE now() END,
        video = CASE WHEN voice_states.channel_id = EXCLUDED.channel_id THEN voice_states.video ELSE false END,
        screen = CASE WHEN voice_states.channel_id = EXCLUDED.channel_id THEN voice_states.screen ELSE false END
      RETURNING *`;
    await this.broadcast(channelId, 'update', row!);

    if (!ch.serverId) await this.onPrivateJoin(userId, channelId);

    const user = (await loadUsers(this.ctx, [userId])).get(userId)!;
    const token = new AccessToken(this.ctx.config.LIVEKIT_API_KEY, this.ctx.config.LIVEKIT_API_SECRET, {
      identity: userId,
      name: user.displayName,
      // Only needed to connect; the media server refreshes it for connected participants.
      ttl: '5m',
      metadata: JSON.stringify({ avatarUrl: user.avatarUrl, avatarColor: user.avatarColor }),
    });
    const sources: TrackSource[] = [];
    if (canSpeak) sources.push(TrackSource.MICROPHONE);
    if (canVideo) sources.push(TrackSource.CAMERA, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO);
    token.addGrant({
      roomJoin: true,
      room: this.roomName(channelId),
      canSubscribe: !deafened,
      canPublish: sources.length > 0,
      canPublishSources: sources,
      canPublishData: false,
      canUpdateOwnMetadata: false,
    });
    return { url: this.ctx.config.LIVEKIT_URL!, token: await token.toJwt(), room: this.roomName(channelId), channelId, canSpeak, canVideo };
  }

  async leave(userId: string) {
    const [prev] = await this.ctx.sql<VoiceRow[]>`SELECT * FROM voice_states WHERE user_id = ${userId}`;
    if (!prev) return;
    await this.removeState(userId, prev.channel_id);
    await this.kickFromRoom(prev.channel_id, userId);
  }

  private async removeState(userId: string, channelId: string) {
    const [row] = await this.ctx.sql<VoiceRow[]>`DELETE FROM voice_states WHERE user_id = ${userId} AND channel_id = ${channelId} RETURNING *`;
    if (!row) return;
    await this.broadcast(channelId, 'delete', row);
    if (!row.server_id) await this.maybeEndCall(channelId);
  }

  private async kickFromRoom(channelId: string, userId: string) {
    if (!this.rooms) return;
    try {
      await this.rooms.removeParticipant(this.roomName(channelId), userId);
    } catch {
      // Not connected to the media server: nothing to remove.
    }
  }

  async updateSelf(userId: string, s: { selfMute: boolean; selfDeaf: boolean; video: boolean; screen: boolean }) {
    const [row] = await this.ctx.sql<VoiceRow[]>`
      UPDATE voice_states SET self_mute = ${s.selfMute || s.selfDeaf}, self_deaf = ${s.selfDeaf}, video = ${s.video}, screen = ${s.screen}
      WHERE user_id = ${userId} RETURNING *`;
    if (row) await this.broadcast(row.channel_id, 'update', row);
  }

  // ---- moderation --------------------------------------------------------------------

  async moderate(actorId: string, serverId: string, targetId: string, input: { mute?: boolean; deafen?: boolean }, reason?: string) {
    const base = await this.ctx.perms.requireServer(actorId, serverId, 0n);
    if (input.mute !== undefined && !has(base.perms, Permission.MUTE_MEMBERS)) throw forbidden();
    if (input.deafen !== undefined && !has(base.perms, Permission.DEAFEN_MEMBERS)) throw forbidden();
    if (actorId !== targetId) await this.ctx.perms.requireOutranks(serverId, actorId, targetId);
    const member = await this.ctx.perms.member(serverId, targetId);
    if (!member) throw notFound('Member');
    await this.ctx.sql`
      UPDATE server_members SET server_mute = ${input.mute ?? member.serverMute}, server_deaf = ${input.deafen ?? member.serverDeaf}
      WHERE server_id = ${serverId} AND user_id = ${targetId}`;
    this.ctx.perms.invalidateMember(serverId, targetId);
    await audit(this.ctx, {
      serverId,
      actorId,
      action: 'member_voice_update',
      targetType: 'member',
      targetId,
      changes: {
        ...(input.mute !== undefined ? { serverMute: { from: member.serverMute, to: input.mute } } : {}),
        ...(input.deafen !== undefined ? { serverDeaf: { from: member.serverDeaf, to: input.deafen } } : {}),
      },
      reason,
    });
    const [row] = await this.ctx.sql<VoiceRow[]>`SELECT * FROM voice_states WHERE user_id = ${targetId} AND server_id = ${serverId}`;
    if (!row) return;
    if (this.rooms) {
      const mute = input.mute ?? member.serverMute;
      const deaf = input.deafen ?? member.serverDeaf;
      const channel = await this.ctx.perms.channel(row.channel_id);
      const { perms } = channel ? await this.ctx.perms.computeFor(targetId, channel) : { perms: 0n };
      const sources: TrackSource[] = [];
      if (!mute && has(perms, Permission.SPEAK)) sources.push(TrackSource.MICROPHONE);
      if (!mute && has(perms, Permission.VIDEO)) sources.push(TrackSource.CAMERA, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO);
      try {
        await this.rooms.updateParticipant(this.roomName(row.channel_id), targetId, {
          permission: { canSubscribe: !deaf, canPublish: sources.length > 0, canPublishSources: sources, canPublishData: false },
        });
      } catch (e) {
        this.ctx.log.warn({ err: e }, 'could not update participant permissions');
      }
    }
    await this.broadcast(row.channel_id, 'update', row);
  }

  async disconnectMember(actorId: string, serverId: string, targetId: string, reason?: string) {
    await this.ctx.perms.requireServer(actorId, serverId, Permission.MOVE_MEMBERS);
    if (actorId !== targetId) await this.ctx.perms.requireOutranks(serverId, actorId, targetId);
    const [row] = await this.ctx.sql<VoiceRow[]>`SELECT * FROM voice_states WHERE user_id = ${targetId} AND server_id = ${serverId}`;
    if (!row) throw notFound('Voice connection');
    await this.disconnectUserFromChannel(row.channel_id, targetId, 'A moderator disconnected you.');
    await audit(this.ctx, { serverId, actorId, action: 'member_voice_disconnect', targetType: 'member', targetId, reason });
  }

  async disconnectUserFromChannel(channelId: string, userId: string, reason: string) {
    const [row] = await this.ctx.sql<VoiceRow[]>`SELECT * FROM voice_states WHERE user_id = ${userId} AND channel_id = ${channelId}`;
    if (!row) return;
    await this.removeState(userId, channelId);
    await this.kickFromRoom(channelId, userId);
    this.ctx.hub.toUser(userId, 'VOICE_DISCONNECT', { channelId, reason });
  }

  async disconnectUserFromServer(serverId: string, userId: string, reason: string) {
    const [row] = await this.ctx.sql<VoiceRow[]>`SELECT * FROM voice_states WHERE user_id = ${userId} AND server_id = ${serverId}`;
    if (row) await this.disconnectUserFromChannel(row.channel_id, userId, reason);
  }

  async closeChannelRoom(channelId: string) {
    const rows = await this.ctx.sql<VoiceRow[]>`DELETE FROM voice_states WHERE channel_id = ${channelId} RETURNING *`;
    for (const r of rows) this.ctx.hub.toUser(r.user_id, 'VOICE_DISCONNECT', { channelId, reason: 'The channel was deleted.' });
    if (this.rooms) await this.rooms.deleteRoom(this.roomName(channelId)).catch(() => {});
  }

  async closeServerRooms(serverId: string) {
    const rows = await this.ctx.sql<{ channel_id: string }[]>`SELECT DISTINCT channel_id FROM voice_states WHERE server_id = ${serverId}`;
    for (const r of rows) await this.closeChannelRoom(r.channel_id);
  }

  // ---- private calls -----------------------------------------------------------------

  async startCall(userId: string, channelId: string): Promise<JoinResult> {
    const access = await this.ctx.perms.access(userId, channelId);
    if (access.channel.serverId) throw badRequest('Use the voice channel instead.');
    if (!this.enabled) throw unavailable('Calls aren’t set up on this OMNI server yet. The operator needs to connect a LiveKit media server.');
    const [existing] = await this.ctx.sql`SELECT 1 FROM calls WHERE channel_id = ${channelId}`;
    if (!existing) {
      if (access.channel.type === 'dm') {
        const other = access.recipients!.find((r) => r !== userId);
        const { dmAllowed } = await import('./private');
        if (other) {
          const check = await dmAllowed(this.ctx, userId, other);
          const [theirs] = await this.ctx.sql<{ accepted: boolean }[]>`SELECT accepted FROM channel_recipients WHERE channel_id = ${channelId} AND user_id = ${other}`;
          if (!check.allowed || !theirs?.accepted) throw forbidden('You can call people once they’ve accepted your messages.');
        }
      }
      const { postSystemMessage } = await import('./messages');
      const msg = await postSystemMessage(this.ctx, channelId, userId, 'call', { startedAt: new Date().toISOString() });
      await this.ctx.sql`INSERT INTO calls (channel_id, started_by, message_id) VALUES (${channelId}, ${userId}, ${msg?.id ?? null}) ON CONFLICT DO NOTHING`;
      const others = (access.recipients ?? []).filter((r) => r !== userId);
      const startedAt = new Date().toISOString();
      // Each person gets their own view of the conversation, so a ring for a DM they haven't opened yet still has a channel to show.
      const { privateChannelFor } = await import('./private');
      for (const other of others) {
        const channel = await privateChannelFor(this.ctx, other, channelId).catch(() => undefined);
        this.ctx.hub.toUsers([other], 'CALL_RING', { channelId, callerId: userId, startedAt, channel });
      }
      const caller = (await loadUsers(this.ctx, [userId])).get(userId);
      const { sendPush } = await import('./notifications');
      await sendPush(this.ctx, others, { title: 'Incoming call', body: `${caller?.displayName ?? 'Someone'} is calling you.`, data: { type: 'call', channelId, url: `/voice/${channelId}` }, kind: 'notifyDirectMessages' });
      this.ringTimers.set(
        channelId,
        setTimeout(() => void this.ringTimeout(channelId).catch((e) => this.ctx.log.warn({ err: e }, 'ring timeout failed')), RING_TIMEOUT_MS),
      );
    }
    return this.join(userId, channelId);
  }

  private async onPrivateJoin(userId: string, channelId: string) {
    const [call] = await this.ctx.sql<{ started_by: string | null; answered: boolean }[]>`SELECT started_by, answered FROM calls WHERE channel_id = ${channelId}`;
    if (call && !call.answered && call.started_by !== userId) {
      await this.ctx.sql`UPDATE calls SET answered = true WHERE channel_id = ${channelId}`;
    }
  }

  async declineCall(userId: string, channelId: string) {
    await this.ctx.perms.access(userId, channelId);
    // Only this person's devices stop ringing.
    this.ctx.hub.toUser(userId, 'CALL_END', { channelId });
    const recipients = await this.ctx.perms.channelRecipients(channelId);
    if (recipients.length === 2) {
      // In a one-to-one call, declining ends it for the caller too.
      const [{ n }] = await this.ctx.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM voice_states WHERE channel_id = ${channelId} AND user_id <> ${userId}`;
      const [call] = await this.ctx.sql<{ answered: boolean }[]>`SELECT answered FROM calls WHERE channel_id = ${channelId}`;
      if (call && !call.answered && n <= 1) await this.endCall(channelId, false);
    }
  }

  private async ringTimeout(channelId: string) {
    this.ringTimers.delete(channelId);
    const [call] = await this.ctx.sql<{ answered: boolean }[]>`SELECT answered FROM calls WHERE channel_id = ${channelId}`;
    if (call && !call.answered) await this.endCall(channelId, true);
  }

  private async maybeEndCall(channelId: string) {
    const [{ n }] = await this.ctx.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM voice_states WHERE channel_id = ${channelId}`;
    if (n > 0) return;
    const [call] = await this.ctx.sql<{ answered: boolean }[]>`SELECT answered FROM calls WHERE channel_id = ${channelId}`;
    if (call) await this.endCall(channelId, !call.answered);
  }

  private async endCall(channelId: string, missed: boolean) {
    const timer = this.ringTimers.get(channelId);
    if (timer) clearTimeout(timer);
    this.ringTimers.delete(channelId);
    const [call] = await this.ctx.sql<{ started_by: string | null; message_id: string | null; started_at: Date; answered: boolean }[]>`
      DELETE FROM calls WHERE channel_id = ${channelId} RETURNING started_by, message_id, started_at, answered`;
    if (!call) return;
    const recipients = await this.ctx.perms.channelRecipients(channelId);
    this.ctx.hub.toUsers(recipients, 'CALL_END', { channelId });
    const endedAt = new Date();
    if (call.message_id) {
      await this.ctx.sql`
        UPDATE messages SET data = COALESCE(data, '{}'::jsonb) || ${this.ctx.sql.json({ endedAt: endedAt.toISOString(), durationSeconds: Math.round((endedAt.getTime() - new Date(call.started_at).getTime()) / 1000), missed } as never)}
        WHERE id = ${call.message_id}`;
      const { getMessageRow, hydrateMessages } = await import('./messages');
      const row = await getMessageRow(this.ctx, channelId, call.message_id).catch(() => null);
      if (row) {
        const [m] = await hydrateMessages(this.ctx, [row], row.author_id);
        this.ctx.hub.toUsers(recipients, 'MESSAGE_UPDATE', m!);
      }
    }
    // Anyone still in the room is disconnected.
    const left = await this.ctx.sql<VoiceRow[]>`DELETE FROM voice_states WHERE channel_id = ${channelId} RETURNING *`;
    for (const r of left) this.ctx.hub.toUsers(recipients, 'VOICE_STATE_DELETE', { userId: r.user_id, channelId, serverId: null });
    if (this.rooms) await this.rooms.deleteRoom(this.roomName(channelId)).catch(() => {});
    if (missed && call.started_by) {
      const { createNotification } = await import('./notifications');
      for (const u of recipients) {
        if (u === call.started_by) continue;
        await createNotification(this.ctx, { userId: u, type: 'missed_call', actorId: call.started_by, channelId, data: {} });
      }
    }
  }

  // ---- media server feedback ---------------------------------------------------------

  async handleWebhook(body: string, auth: string | undefined) {
    if (!this.webhooks) throw notFound('Webhook');
    const event = await this.webhooks.receive(body, auth);
    const room = event.room?.name ? this.channelFromRoom(event.room.name) : null;
    const identity = event.participant?.identity;
    if (!room || !identity) return;
    const sid = event.participant?.sid ?? null;
    if (event.event === 'participant_joined') {
      const [row] = await this.ctx.sql<VoiceRow[]>`
        UPDATE voice_states SET confirmed = true, participant_sid = ${sid}
        WHERE user_id = ${identity} AND channel_id = ${room} RETURNING *`;
      if (row) return;
      // Connected without a matching state: a reconnect after the state was cleared, or a
      // token used after leaving. Let them stay only if they may still be here and aren't
      // in another channel; otherwise remove them from the room.
      const [elsewhere] = await this.ctx.sql`SELECT 1 FROM voice_states WHERE user_id = ${identity}`;
      const allowed = !elsewhere && (await this.authorize(identity, room).then(() => true, () => false));
      if (!allowed) {
        await this.kickFromRoom(room, identity);
        return;
      }
      const info = await this.ctx.perms.channel(room);
      const [created] = await this.ctx.sql<VoiceRow[]>`
        INSERT INTO voice_states (user_id, channel_id, server_id, confirmed, participant_sid)
        VALUES (${identity}, ${room}, ${info?.serverId ?? null}, true, ${sid})
        ON CONFLICT (user_id) DO NOTHING RETURNING *`;
      if (created) await this.broadcast(room, 'update', created);
    } else if (event.event === 'participant_left' || event.event === 'participant_connection_aborted') {
      // Only the connection the state belongs to may clear it. A state without a session id
      // is waiting for a fresh connection, so an old session leaving doesn't count.
      const [row] = await this.ctx.sql<VoiceRow[]>`
        DELETE FROM voice_states WHERE user_id = ${identity} AND channel_id = ${room} AND participant_sid = ${sid} RETURNING *`;
      if (row) {
        await this.broadcast(room, 'delete', row);
        if (!row.server_id) await this.maybeEndCall(room);
      }
    } else if (event.event === 'room_finished') {
      const rows = await this.ctx.sql<VoiceRow[]>`DELETE FROM voice_states WHERE channel_id = ${room} RETURNING *`;
      for (const r of rows) await this.broadcast(room, 'delete', r);
      await this.maybeEndCall(room);
    }
  }

  /**
   * Safety net for missed webhooks: drops states whose user never connected
   * (after a grace period) or is no longer in the room.
   */
  async reconcile() {
    if (!this.rooms) return;
    const rows = await this.ctx.sql<VoiceRow[]>`SELECT * FROM voice_states WHERE joined_at < now() - interval '45 seconds'`;
    const byChannel = new Map<string, VoiceRow[]>();
    for (const r of rows) byChannel.set(r.channel_id, [...(byChannel.get(r.channel_id) ?? []), r]);
    for (const [channelId, states] of byChannel) {
      let present: Set<string>;
      try {
        present = new Set((await this.rooms.listParticipants(this.roomName(channelId))).map((p) => p.identity));
      } catch {
        present = new Set();
      }
      for (const s of states) if (!present.has(s.user_id)) await this.removeState(s.user_id, channelId);
    }
  }
}
