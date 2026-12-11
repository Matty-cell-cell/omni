import type { WebSocket } from 'ws';
import { Permission, has, type DispatchEvents, type DispatchName, type PresenceStatus, type ServerFrame } from '@omni/shared';
import type { PermissionService, ChannelInfo } from '../services/permissions';

export interface Conn {
  id: string;
  userId: string;
  sessionId: string;
  socket: WebSocket;
  seq: number;
  servers: Set<string>;
  /** App is in the foreground (used to skip push notifications). */
  active: boolean;
  lastHeartbeat: number;
  platform: string;
}

/**
 * Tracks realtime connections and fans events out to them.
 *
 * This hub is in-process: one API instance holds all sockets. Running several
 * instances requires a shared bus (see docs/ARCHITECTURE.md); every dispatch
 * goes through the `toUsers`/`toServer`/`toChannel` methods so that is the
 * single seam to replace.
 */
export class Hub {
  private conns = new Set<Conn>();
  private byUser = new Map<string, Set<Conn>>();
  private byServer = new Map<string, Set<Conn>>();
  /** Status the user chose plus custom status, set at identify time and on change. */
  private statusPref = new Map<string, { pref: string; visible: boolean }>();
  onPresenceChange: (userId: string) => void = () => {};

  constructor(private readonly perms: PermissionService) {}

  add(conn: Conn) {
    const wasOnline = this.isOnline(conn.userId);
    this.conns.add(conn);
    let set = this.byUser.get(conn.userId);
    if (!set) this.byUser.set(conn.userId, (set = new Set()));
    set.add(conn);
    for (const s of conn.servers) this.joinServerTopic(conn, s);
    if (!wasOnline) this.onPresenceChange(conn.userId);
  }

  remove(conn: Conn) {
    if (!this.conns.delete(conn)) return;
    this.byUser.get(conn.userId)?.delete(conn);
    if (this.byUser.get(conn.userId)?.size === 0) this.byUser.delete(conn.userId);
    for (const s of conn.servers) {
      const set = this.byServer.get(s);
      set?.delete(conn);
      if (set?.size === 0) this.byServer.delete(s);
    }
    if (!this.isOnline(conn.userId)) this.onPresenceChange(conn.userId);
  }

  private joinServerTopic(conn: Conn, serverId: string) {
    conn.servers.add(serverId);
    let set = this.byServer.get(serverId);
    if (!set) this.byServer.set(serverId, (set = new Set()));
    set.add(conn);
  }

  subscribeServer(userId: string, serverId: string) {
    for (const c of this.byUser.get(userId) ?? []) this.joinServerTopic(c, serverId);
  }

  unsubscribeServer(userId: string, serverId: string) {
    for (const c of this.byUser.get(userId) ?? []) {
      c.servers.delete(serverId);
      this.byServer.get(serverId)?.delete(c);
    }
  }

  connectionsOf(userId: string): Conn[] {
    return [...(this.byUser.get(userId) ?? [])];
  }

  isOnline(userId: string): boolean {
    return (this.byUser.get(userId)?.size ?? 0) > 0;
  }

  /** True if any of the user's devices has the app open right now. */
  isActive(userId: string): boolean {
    for (const c of this.byUser.get(userId) ?? []) if (c.active) return true;
    return false;
  }

  setStatusPreference(userId: string, pref: string, visible: boolean) {
    this.statusPref.set(userId, { pref, visible });
  }

  /** What other people see. Invisible and hidden statuses read as offline. */
  presenceOf(userId: string): PresenceStatus {
    if (!this.isOnline(userId)) return 'offline';
    const p = this.statusPref.get(userId);
    if (!p || !p.visible || p.pref === 'invisible') return p ? 'offline' : 'online';
    return p.pref as PresenceStatus;
  }

  onlineUserIdsInServer(serverId: string): Set<string> {
    const out = new Set<string>();
    for (const c of this.byServer.get(serverId) ?? []) if (this.presenceOf(c.userId) !== 'offline') out.add(c.userId);
    return out;
  }

  connectedUserIdsInServer(serverId: string): string[] {
    const out = new Set<string>();
    for (const c of this.byServer.get(serverId) ?? []) out.add(c.userId);
    return [...out];
  }

  // ---- dispatch -------------------------------------------------------------

  private send<T extends DispatchName>(conn: Conn, t: T, d: DispatchEvents[T]) {
    if (conn.socket.readyState !== 1) return;
    conn.seq += 1;
    const frame: ServerFrame = { op: 'dispatch', t, s: conn.seq, d };
    conn.socket.send(JSON.stringify(frame));
  }

  toUsers<T extends DispatchName>(userIds: Iterable<string>, t: T, d: DispatchEvents[T], exceptSession?: string) {
    const seen = new Set<string>();
    for (const u of userIds) {
      if (seen.has(u)) continue;
      seen.add(u);
      for (const c of this.byUser.get(u) ?? []) if (c.sessionId !== exceptSession) this.send(c, t, d);
    }
  }

  toUser<T extends DispatchName>(userId: string, t: T, d: DispatchEvents[T], exceptSession?: string) {
    this.toUsers([userId], t, d, exceptSession);
  }

  /** Every connected member of a server. */
  toServer<T extends DispatchName>(serverId: string, t: T, d: DispatchEvents[T]) {
    for (const c of this.byServer.get(serverId) ?? []) this.send(c, t, d);
  }

  /**
   * Members of a server who can see a channel (and optionally hold another
   * permission). Permission checks run per user, against cached state.
   */
  async toServerChannel<T extends DispatchName>(channel: ChannelInfo, t: T, d: DispatchEvents[T], extra: bigint = 0n) {
    if (!channel.serverId) return;
    const conns = [...(this.byServer.get(channel.serverId) ?? [])];
    if (!conns.length) return;
    const userIds = [...new Set(conns.map((c) => c.userId))];
    await this.perms.primeMembers(channel.serverId, userIds);
    const allowed = new Set<string>();
    await Promise.all(
      userIds.map(async (u) => {
        const { perms } = await this.perms.computeFor(u, channel);
        if (has(perms, Permission.VIEW_CHANNEL | extra)) allowed.add(u);
      }),
    );
    for (const c of conns) if (allowed.has(c.userId)) this.send(c, t, d);
  }

  /** Any channel: server channels by permission, private ones by recipients. */
  async toChannel<T extends DispatchName>(channel: ChannelInfo, t: T, d: DispatchEvents[T]) {
    if (channel.serverId) return this.toServerChannel(channel, t, d);
    const recipients = await this.perms.channelRecipients(channel.id);
    this.toUsers(recipients, t, d);
  }

  /** Close every socket for a session (logout, revocation). */
  closeSession(sessionId: string, reason = 'session revoked') {
    for (const c of this.conns) {
      if (c.sessionId === sessionId) {
        this.send(c, 'SESSION_REVOKED', { sessionId });
        c.socket.close(4004, reason);
      }
    }
  }

  closeUser(userId: string, reason: string) {
    for (const c of this.byUser.get(userId) ?? []) c.socket.close(4004, reason);
  }

  get size() {
    return this.conns.size;
  }

  all(): Conn[] {
    return [...this.conns];
  }
}
