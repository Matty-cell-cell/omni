import { create } from 'zustand';
import {
  compareIds,
  type Category,
  type Channel,
  type DispatchEvents,
  type Id,
  type Member,
  type Message,
  type NotificationOverride,
  type PresenceInfo,
  type PublicUser,
  type ReadState,
  type ReadyPayload,
  type Relationship,
  type Role,
  type SelfUser,
  type Server,
  type ServerSnapshot,
  type UserSettings,
  type VoiceState,
} from '@omni/shared';

export type GatewayStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'offline';

/** A message the person sent that the server hasn't confirmed yet. */
export interface PendingMessage {
  nonce: string;
  channelId: Id;
  content: string;
  replyToId: Id | null;
  createdAt: string;
  status: 'sending' | 'failed';
  error?: string;
  attachmentNames: string[];
}

export interface ChannelMessages {
  /** Oldest first. */
  items: Message[];
  /** More history exists before items[0]. */
  hasMore: boolean;
  /** The cache may be missing messages (e.g. after a reconnect) and should be refetched. */
  stale: boolean;
}

interface State {
  ready: boolean;
  gateway: GatewayStatus;
  sessionId: string | null;
  me: SelfUser | null;
  settings: UserSettings | null;
  users: Record<Id, PublicUser>;
  servers: Record<Id, Server>;
  /** Server ids in the order the person sees them (most recently active first). */
  serverOrder: Id[];
  roles: Record<Id, Role[]>;
  categories: Record<Id, Category[]>;
  channels: Record<Id, Channel>;
  /** The person's own membership in each server. */
  members: Record<Id, Member>;
  privateChannelIds: Id[];
  relationships: Record<Id, Relationship>;
  readStates: Record<Id, ReadState>;
  presences: Record<Id, PresenceInfo>;
  voiceStates: Record<Id, VoiceState>;
  overrides: Record<Id, NotificationOverride>;
  unreadNotifications: number;
  typing: Record<Id, Record<Id, number>>;
  messages: Record<Id, ChannelMessages>;
  pending: Record<Id, PendingMessage[]>;
  /** Last message the other person read, per 1:1 conversation. */
  receipts: Record<Id, Id>;
  ringing: { channelId: Id; callerId: Id; startedAt: string } | null;
}

const empty: State = {
  ready: false,
  gateway: 'idle',
  sessionId: null,
  me: null,
  settings: null,
  users: {},
  servers: {},
  serverOrder: [],
  roles: {},
  categories: {},
  channels: {},
  members: {},
  privateChannelIds: [],
  relationships: {},
  readStates: {},
  presences: {},
  voiceStates: {},
  overrides: {},
  unreadNotifications: 0,
  typing: {},
  messages: {},
  pending: {},
  receipts: {},
  ringing: null,
};

export const useStore = create<State>(() => ({ ...empty }));

/**
 * Selectors must return stable references: `?? []` inside a selector creates a new array on
 * every call and makes React re-render forever. Use these instead.
 */
export const EMPTY_ARRAY: readonly never[] = Object.freeze([]);

const set = useStore.setState;
const get = useStore.getState;

export function resetStore() {
  set({ ...empty });
}

// ---- helpers --------------------------------------------------------------------------

function byId<T extends { id: Id }>(list: T[]): Record<Id, T> {
  const out: Record<Id, T> = {};
  for (const x of list) out[x.id] = x;
  return out;
}

function rememberUsers(users: (PublicUser | null | undefined)[], into: Record<Id, PublicUser>) {
  let changed = false;
  for (const u of users) {
    if (u && into[u.id] !== u) {
      into[u.id] = u;
      changed = true;
    }
  }
  return changed;
}

function applySnapshot(s: State, snap: ServerSnapshot): Partial<State> {
  const serverId = snap.server.id;
  const channels = { ...s.channels };
  for (const [id, ch] of Object.entries(channels)) if (ch.serverId === serverId) delete channels[id];
  for (const ch of snap.channels) channels[ch.id] = ch;
  const users = { ...s.users };
  rememberUsers([snap.member.user], users);
  const voiceStates = { ...s.voiceStates };
  for (const [uid, v] of Object.entries(voiceStates)) if (v.serverId === serverId) delete voiceStates[uid];
  for (const v of snap.voiceStates) voiceStates[v.userId] = v;
  rememberUsers(snap.voiceStates.map((v) => v.user), users);
  return {
    servers: { ...s.servers, [serverId]: snap.server },
    serverOrder: s.serverOrder.includes(serverId) ? s.serverOrder : [...s.serverOrder, serverId],
    roles: { ...s.roles, [serverId]: [...snap.roles].sort((a, b) => b.position - a.position) },
    categories: { ...s.categories, [serverId]: [...snap.categories].sort((a, b) => a.position - b.position) },
    channels,
    members: { ...s.members, [serverId]: snap.member },
    voiceStates,
    users,
  };
}

function removeServer(s: State, serverId: Id): Partial<State> {
  const servers = { ...s.servers };
  delete servers[serverId];
  const channels = { ...s.channels };
  for (const [id, ch] of Object.entries(channels)) if (ch.serverId === serverId) delete channels[id];
  const roles = { ...s.roles };
  delete roles[serverId];
  const categories = { ...s.categories };
  delete categories[serverId];
  const members = { ...s.members };
  delete members[serverId];
  return { servers, channels, roles, categories, members, serverOrder: s.serverOrder.filter((x) => x !== serverId) };
}

function upsertMessage(list: Message[], m: Message): Message[] {
  const idx = list.findIndex((x) => x.id === m.id);
  if (idx >= 0) {
    const next = list.slice();
    next[idx] = m;
    return next;
  }
  // Usually newest: append. Otherwise insert in order.
  if (!list.length || compareIds(list[list.length - 1]!.id, m.id) < 0) return [...list, m];
  const next = [...list, m];
  next.sort((a, b) => compareIds(a.id, b.id));
  return next;
}

function patchMessage(channelId: Id, messageId: Id, fn: (m: Message) => Message) {
  const cache = get().messages[channelId];
  if (!cache) return;
  const idx = cache.items.findIndex((m) => m.id === messageId);
  if (idx < 0) return;
  const items = cache.items.slice();
  items[idx] = fn(items[idx]!);
  set({ messages: { ...get().messages, [channelId]: { ...cache, items } } });
}

// ---- READY -----------------------------------------------------------------------------

export function applyReady(r: ReadyPayload) {
  const s = get();
  const users: Record<Id, PublicUser> = { ...s.users, ...byId(r.users) };
  rememberUsers([r.user], users);
  const channels: Record<Id, Channel> = {};
  const servers: Record<Id, Server> = {};
  const roles: Record<Id, Role[]> = {};
  const categories: Record<Id, Category[]> = {};
  const members: Record<Id, Member> = {};
  const voiceStates: Record<Id, VoiceState> = {};
  for (const snap of r.servers) {
    servers[snap.server.id] = snap.server;
    roles[snap.server.id] = [...snap.roles].sort((a, b) => b.position - a.position);
    categories[snap.server.id] = [...snap.categories].sort((a, b) => a.position - b.position);
    members[snap.server.id] = snap.member;
    for (const ch of snap.channels) channels[ch.id] = ch;
    for (const v of snap.voiceStates) voiceStates[v.userId] = v;
    rememberUsers(snap.voiceStates.map((v) => v.user), users);
  }
  for (const ch of r.privateChannels) {
    channels[ch.id] = ch;
    rememberUsers(ch.recipients ?? [], users);
  }
  for (const v of r.privateVoiceStates) voiceStates[v.userId] = v;
  rememberUsers(r.privateVoiceStates.map((v) => v.user), users);
  const relationships: Record<Id, Relationship> = {};
  for (const rel of r.relationships) {
    relationships[rel.userId] = rel;
    users[rel.userId] = rel.user;
  }
  const readStates: Record<Id, ReadState> = {};
  for (const rs of r.readStates) readStates[rs.channelId] = rs;
  const presences: Record<Id, PresenceInfo> = {};
  for (const p of r.presences) presences[p.userId] = p;
  const overrides: Record<Id, NotificationOverride> = {};
  for (const o of r.notificationOverrides) overrides[o.targetId] = o;

  // Keep the previous order for servers we already knew; new ones go to the end.
  const known = s.serverOrder.filter((id) => servers[id]);
  const fresh = r.servers.map((x) => x.server.id).filter((id) => !known.includes(id));

  // After a reconnect, cached history may have gaps: mark it stale so screens refetch.
  const messages: Record<Id, ChannelMessages> = {};
  for (const [cid, cache] of Object.entries(s.messages)) if (channels[cid]) messages[cid] = { ...cache, stale: true };

  set({
    ready: true,
    sessionId: r.sessionId,
    me: r.user,
    settings: r.settings,
    users,
    servers,
    serverOrder: [...known, ...fresh],
    roles,
    categories,
    channels,
    members,
    privateChannelIds: r.privateChannels.map((c) => c.id),
    relationships,
    readStates,
    presences,
    voiceStates,
    overrides,
    unreadNotifications: r.unreadNotifications,
    messages,
  });
}

// ---- dispatch ---------------------------------------------------------------------------

type Handlers = { [K in keyof DispatchEvents]?: (d: DispatchEvents[K]) => void };

const handlers: Handlers = {
  MESSAGE_CREATE(m) {
    const s = get();
    const users = { ...s.users };
    rememberUsers([m.author, m.replyTo?.author], users);
    const cache = s.messages[m.channelId];
    const pending = s.pending[m.channelId];
    const typing = s.typing[m.channelId];
    const ch = s.channels[m.channelId];
    const patch: Partial<State> = { users };
    if (cache) patch.messages = { ...s.messages, [m.channelId]: { ...cache, items: upsertMessage(cache.items, m) } };
    if (pending && m.nonce) patch.pending = { ...s.pending, [m.channelId]: pending.filter((p) => p.nonce !== m.nonce) };
    if (typing?.[m.author.id]) {
      const t = { ...typing };
      delete t[m.author.id];
      patch.typing = { ...s.typing, [m.channelId]: t };
    }
    if (ch) {
      const channels = { ...s.channels, [ch.id]: { ...ch, lastMessageId: m.id, lastMessageAt: m.createdAt } };
      if (ch.parentId && s.channels[ch.parentId]) channels[ch.parentId] = { ...s.channels[ch.parentId]!, lastMessageId: m.id, lastMessageAt: m.createdAt };
      patch.channels = channels;
      if (!ch.serverId) {
        patch.privateChannelIds = [ch.id, ...s.privateChannelIds.filter((x) => x !== ch.id)];
        // Hidden conversations come back when someone writes.
        if (ch.dm?.hidden) patch.channels[ch.id] = { ...patch.channels[ch.id]!, dm: { ...ch.dm, hidden: false } };
      } else {
        patch.serverOrder = [ch.serverId, ...s.serverOrder.filter((x) => x !== ch.serverId)];
      }
    }
    // Your own messages mean you've read the channel.
    if (s.me && m.author.id === s.me.id) {
      patch.readStates = { ...s.readStates, [m.channelId]: { channelId: m.channelId, lastReadId: m.id, mentionCount: 0 } };
    }
    set(patch);
  },
  MESSAGE_UPDATE(m) {
    patchMessage(m.channelId, m.id, () => m);
  },
  MESSAGE_DELETE({ id, channelId }) {
    const cache = get().messages[channelId];
    if (!cache) return;
    set({
      messages: {
        ...get().messages,
        [channelId]: {
          ...cache,
          items: cache.items
            .filter((m) => m.id !== id)
            .map((m) => (m.replyTo?.id === id ? { ...m, replyTo: { ...m.replyTo, deleted: true, content: '', author: null } } : m)),
        },
      },
    });
  },
  MESSAGE_DELETE_BULK({ ids, channelId }) {
    const cache = get().messages[channelId];
    if (!cache) return;
    const gone = new Set(ids);
    set({ messages: { ...get().messages, [channelId]: { ...cache, items: cache.items.filter((m) => !gone.has(m.id)) } } });
  },
  REACTION_ADD({ channelId, messageId, userId, emoji }) {
    const mine = userId === get().me?.id;
    patchMessage(channelId, messageId, (m) => {
      const existing = m.reactions.find((r) => r.emoji === emoji);
      if (existing && mine && existing.me) return m;
      const reactions = existing
        ? m.reactions.map((r) => (r.emoji === emoji ? { ...r, count: r.count + 1, me: r.me || mine } : r))
        : [...m.reactions, { emoji, count: 1, me: mine }];
      return { ...m, reactions };
    });
  },
  REACTION_REMOVE({ channelId, messageId, userId, emoji }) {
    const mine = userId === get().me?.id;
    patchMessage(channelId, messageId, (m) => ({
      ...m,
      reactions: m.reactions
        .map((r) => (r.emoji === emoji ? { ...r, count: r.count - 1, me: mine ? false : r.me } : r))
        .filter((r) => r.count > 0),
    }));
  },
  TYPING_START({ channelId, userId, at }) {
    if (userId === get().me?.id) return;
    const s = get();
    set({ typing: { ...s.typing, [channelId]: { ...(s.typing[channelId] ?? {}), [userId]: (at || Date.now()) + 9000 } } });
  },
  CHANNEL_CREATE(ch) {
    const s = get();
    const users = { ...s.users };
    rememberUsers(ch.recipients ?? [], users);
    const patch: Partial<State> = { channels: { ...s.channels, [ch.id]: ch }, users };
    if (!ch.serverId && !s.privateChannelIds.includes(ch.id)) patch.privateChannelIds = [ch.id, ...s.privateChannelIds];
    set(patch);
  },
  CHANNEL_UPDATE(ch) {
    const s = get();
    const users = { ...s.users };
    rememberUsers(ch.recipients ?? [], users);
    set({ channels: { ...s.channels, [ch.id]: ch }, users });
  },
  CHANNEL_DELETE({ id }) {
    const s = get();
    const channels = { ...s.channels };
    delete channels[id];
    set({ channels, privateChannelIds: s.privateChannelIds.filter((x) => x !== id) });
  },
  CHANNELS_REORDER({ channels: order, categories: catOrder, serverId }) {
    const s = get();
    const channels = { ...s.channels };
    for (const o of order) if (channels[o.id]) channels[o.id] = { ...channels[o.id]!, position: o.position, categoryId: o.categoryId };
    const cats = (s.categories[serverId] ?? []).map((c) => {
      const o = catOrder.find((x) => x.id === c.id);
      return o ? { ...c, position: o.position } : c;
    });
    cats.sort((a, b) => a.position - b.position);
    set({ channels, categories: { ...s.categories, [serverId]: cats } });
  },
  CATEGORY_CREATE(c) {
    const s = get();
    const list = [...(s.categories[c.serverId] ?? []).filter((x) => x.id !== c.id), c].sort((a, b) => a.position - b.position);
    set({ categories: { ...s.categories, [c.serverId]: list } });
  },
  CATEGORY_UPDATE(c) {
    handlers.CATEGORY_CREATE!(c);
  },
  CATEGORY_DELETE({ id, serverId }) {
    const s = get();
    set({ categories: { ...s.categories, [serverId]: (s.categories[serverId] ?? []).filter((c) => c.id !== id) } });
  },
  SERVER_CREATE(snap) {
    set(applySnapshot(get(), snap));
  },
  SERVER_RESYNC(snap) {
    set(applySnapshot(get(), snap));
  },
  SERVER_UPDATE(server) {
    set({ servers: { ...get().servers, [server.id]: server } });
  },
  SERVER_DELETE({ id }) {
    set(removeServer(get(), id));
  },
  ROLE_CREATE(role) {
    const s = get();
    const list = [...(s.roles[role.serverId] ?? []).filter((r) => r.id !== role.id), role].sort((a, b) => b.position - a.position);
    set({ roles: { ...s.roles, [role.serverId]: list } });
  },
  ROLE_UPDATE(role) {
    handlers.ROLE_CREATE!(role);
  },
  ROLE_DELETE({ id, serverId }) {
    const s = get();
    set({ roles: { ...s.roles, [serverId]: (s.roles[serverId] ?? []).filter((r) => r.id !== id) } });
  },
  MEMBER_ADD(m) {
    rememberUsers([m.user], get().users);
  },
  MEMBER_UPDATE(m) {
    const s = get();
    if (m.user.id === s.me?.id) set({ members: { ...s.members, [m.serverId]: m } });
    const users = { ...s.users };
    if (rememberUsers([m.user], users)) set({ users });
  },
  USER_UPDATE(user) {
    set({ me: user, users: { ...get().users, [user.id]: user } });
  },
  PUBLIC_USER_UPDATE(user) {
    const s = get();
    const relationships = s.relationships[user.id] ? { ...s.relationships, [user.id]: { ...s.relationships[user.id]!, user } } : s.relationships;
    set({ users: { ...s.users, [user.id]: user }, relationships });
  },
  SETTINGS_UPDATE(settings) {
    set({ settings });
  },
  PRESENCE_UPDATE(p) {
    set({ presences: { ...get().presences, [p.userId]: p } });
  },
  RELATIONSHIP_ADD(r) {
    const s = get();
    set({ relationships: { ...s.relationships, [r.userId]: r }, users: { ...s.users, [r.userId]: r.user } });
  },
  RELATIONSHIP_REMOVE({ userId }) {
    const relationships = { ...get().relationships };
    delete relationships[userId];
    set({ relationships });
  },
  READ_STATE_UPDATE(rs) {
    set({ readStates: { ...get().readStates, [rs.channelId]: rs } });
  },
  NOTIFICATION_CREATE() {
    set({ unreadNotifications: get().unreadNotifications + 1 });
  },
  NOTIFICATIONS_READ({ unread }) {
    set({ unreadNotifications: unread });
  },
  NOTIFICATION_OVERRIDE_UPDATE(o) {
    set({ overrides: { ...get().overrides, [o.targetId]: o } });
  },
  VOICE_STATE_UPDATE(v) {
    const s = get();
    const users = { ...s.users };
    const known = rememberUsers([v.user], users);
    set(known ? { voiceStates: { ...s.voiceStates, [v.userId]: v }, users } : { voiceStates: { ...s.voiceStates, [v.userId]: v } });
  },
  VOICE_STATE_DELETE({ userId, channelId }) {
    const s = get();
    if (s.voiceStates[userId]?.channelId !== channelId) return;
    const voiceStates = { ...s.voiceStates };
    delete voiceStates[userId];
    set({ voiceStates });
  },
  CALL_RING({ channel, ...ring }) {
    // A ring can be the first we hear of a DM (the caller just opened it), so keep the conversation it came with.
    if (channel && !get().channels[channel.id]) handlers.CHANNEL_CREATE!(channel);
    set({ ringing: ring });
  },
  CALL_END({ channelId }) {
    if (get().ringing?.channelId === channelId) set({ ringing: null });
  },
  RECEIPT_UPDATE({ channelId, lastReadId }) {
    set({ receipts: { ...get().receipts, [channelId]: lastReadId } });
  },
};

/** Listeners for events that screens care about beyond state (e.g. moderator disconnects). */
const extra = new Set<(t: string, d: unknown) => void>();
export function onDispatch(fn: (t: string, d: unknown) => void) {
  extra.add(fn);
  return () => {
    extra.delete(fn);
  };
}

export function applyDispatch(t: string, d: unknown) {
  const h = (handlers as Record<string, ((d: unknown) => void) | undefined>)[t];
  if (h) h(d);
  for (const fn of extra) fn(t, d);
}

// ---- local mutations ----------------------------------------------------------------------

export function setChannelMessages(channelId: Id, items: Message[], hasMore: boolean) {
  const s = get();
  const users = { ...s.users };
  rememberUsers(
    items.flatMap((m) => [m.author, m.replyTo?.author]),
    users,
  );
  set({ messages: { ...s.messages, [channelId]: { items, hasMore, stale: false } }, users });
}

export function prependChannelMessages(channelId: Id, older: Message[], hasMore: boolean) {
  const s = get();
  const cache = s.messages[channelId];
  const users = { ...s.users };
  rememberUsers(
    older.flatMap((m) => [m.author, m.replyTo?.author]),
    users,
  );
  const seen = new Set(cache?.items.map((m) => m.id));
  const items = [...older.filter((m) => !seen.has(m.id)), ...(cache?.items ?? [])];
  set({ messages: { ...s.messages, [channelId]: { items, hasMore, stale: cache?.stale ?? false } }, users });
}

export function addPending(p: PendingMessage) {
  const s = get();
  set({ pending: { ...s.pending, [p.channelId]: [...(s.pending[p.channelId] ?? []), p] } });
}

export function updatePending(channelId: Id, nonce: string, patch: Partial<PendingMessage> | null) {
  const s = get();
  const list = s.pending[channelId] ?? [];
  set({
    pending: {
      ...s.pending,
      [channelId]: patch === null ? list.filter((p) => p.nonce !== nonce) : list.map((p) => (p.nonce === nonce ? { ...p, ...patch } : p)),
    },
  });
}

export function upsertLocalMessage(m: Message) {
  handlers.MESSAGE_CREATE!(m);
}

export function setReadState(rs: ReadState) {
  set({ readStates: { ...get().readStates, [rs.channelId]: rs } });
}

export function setGatewayStatus(gateway: GatewayStatus) {
  if (get().gateway !== gateway) set({ gateway });
}

export function clearRinging() {
  set({ ringing: null });
}

export function rememberPublicUsers(list: PublicUser[]) {
  const users = { ...get().users };
  if (rememberUsers(list, users)) set({ users });
}

/** Drops typing indicators that have expired. Called on a timer. */
export function sweepTyping() {
  const s = get();
  const now = Date.now();
  let changed = false;
  const typing: State['typing'] = {};
  for (const [cid, users] of Object.entries(s.typing)) {
    const live: Record<Id, number> = {};
    for (const [uid, until] of Object.entries(users)) {
      if (until > now) live[uid] = until;
      else changed = true;
    }
    if (Object.keys(live).length) typing[cid] = live;
  }
  if (changed) set({ typing });
}

// ---- derived ----------------------------------------------------------------------------

export function isUnread(ch: Channel | undefined, rs: ReadState | undefined): boolean {
  if (!ch?.lastMessageId) return false;
  if (!rs?.lastReadId) return true;
  return compareIds(ch.lastMessageId, rs.lastReadId) > 0;
}

export function isMuted(overrides: Record<Id, NotificationOverride>, id: Id | null | undefined): boolean {
  if (!id) return false;
  const o = overrides[id];
  return !!o?.mutedUntil && Date.parse(o.mutedUntil) > Date.now();
}
