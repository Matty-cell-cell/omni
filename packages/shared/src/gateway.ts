import type {
  AppNotification,
  Category,
  Channel,
  CustomStatus,
  Id,
  Member,
  Message,
  NotificationOverride,
  PresenceStatus,
  ReadState,
  Relationship,
  Role,
  SelfUser,
  Server,
  ServerSnapshot,
  UserSettings,
  VoiceState,
  PublicUser,
} from './types';

/** Messages the client sends over the realtime connection. */
export type ClientFrame =
  /** `active`: whether the app is in the foreground (defaults to true). */
  | { op: 'identify'; d: { token: string; client: { platform: string; version: string }; active?: boolean } }
  | { op: 'heartbeat'; d: { seq: number } }
  /** The app moved to the foreground/background. Used to decide whether to send push notifications. */
  | { op: 'app_state'; d: { active: boolean } }
  | { op: 'voice_state'; d: { selfMute: boolean; selfDeaf: boolean; video: boolean; screen: boolean } };

/** Messages the server sends. */
export type ServerFrame =
  | { op: 'hello'; d: { heartbeatInterval: number } }
  | { op: 'ready'; d: ReadyPayload }
  | { op: 'heartbeat_ack'; d: null }
  | { op: 'dispatch'; t: keyof DispatchEvents; s: number; d: DispatchEvents[keyof DispatchEvents] }
  /** The server is asking the client to reconnect (deploy, overload). */
  | { op: 'reconnect'; d: null }
  | { op: 'invalid_session'; d: { reason: string } };

export interface PresenceInfo {
  userId: Id;
  status: PresenceStatus;
  customStatus: CustomStatus | null;
}

export interface ReadyPayload {
  sessionId: string;
  user: SelfUser;
  settings: UserSettings;
  servers: ServerSnapshot[];
  privateChannels: Channel[];
  relationships: Relationship[];
  readStates: ReadState[];
  presences: PresenceInfo[];
  notificationOverrides: NotificationOverride[];
  unreadNotifications: number;
  /** Voice states for private calls the user is part of. */
  privateVoiceStates: VoiceState[];
  /** Users referenced anywhere above, so clients can resolve ids. */
  users: PublicUser[];
}

export interface DispatchEvents {
  MESSAGE_CREATE: Message;
  MESSAGE_UPDATE: Message;
  MESSAGE_DELETE: { id: Id; channelId: Id; serverId: Id | null };
  MESSAGE_DELETE_BULK: { ids: Id[]; channelId: Id; serverId: Id | null };
  REACTION_ADD: { messageId: Id; channelId: Id; userId: Id; emoji: string };
  REACTION_REMOVE: { messageId: Id; channelId: Id; userId: Id; emoji: string };
  TYPING_START: { channelId: Id; userId: Id; serverId: Id | null; at: number };
  CHANNEL_CREATE: Channel;
  CHANNEL_UPDATE: Channel;
  CHANNEL_DELETE: { id: Id; serverId: Id | null; parentId: Id | null };
  /** Channel order or category changed in bulk. */
  CHANNELS_REORDER: { serverId: Id; channels: { id: Id; position: number; categoryId: Id | null }[]; categories: { id: Id; position: number }[] };
  CATEGORY_CREATE: Category;
  CATEGORY_UPDATE: Category;
  CATEGORY_DELETE: { id: Id; serverId: Id };
  SERVER_CREATE: ServerSnapshot;
  SERVER_UPDATE: Server;
  /** The user left, was removed, or the server was deleted. */
  SERVER_DELETE: { id: Id; reason: 'left' | 'kicked' | 'banned' | 'deleted' };
  ROLE_CREATE: Role;
  ROLE_UPDATE: Role;
  ROLE_DELETE: { id: Id; serverId: Id };
  MEMBER_ADD: Member;
  MEMBER_UPDATE: Member;
  MEMBER_REMOVE: { serverId: Id; userId: Id };
  /** Visible channels changed for this user (role or overwrite change). Client should refetch the server. */
  SERVER_RESYNC: ServerSnapshot;
  USER_UPDATE: SelfUser;
  /** Another user's public identity changed (name, avatar). */
  PUBLIC_USER_UPDATE: PublicUser;
  SETTINGS_UPDATE: UserSettings;
  PRESENCE_UPDATE: PresenceInfo;
  RELATIONSHIP_ADD: Relationship;
  RELATIONSHIP_REMOVE: { userId: Id };
  READ_STATE_UPDATE: ReadState;
  NOTIFICATION_CREATE: AppNotification;
  NOTIFICATIONS_READ: { ids: Id[] | 'all'; unread: number };
  NOTIFICATION_OVERRIDE_UPDATE: NotificationOverride;
  VOICE_STATE_UPDATE: VoiceState;
  VOICE_STATE_DELETE: { userId: Id; channelId: Id; serverId: Id | null };
  /** A moderator forced this client out of a voice channel. */
  VOICE_DISCONNECT: { channelId: Id; reason: string };
  /** Someone started a call in a private channel. */
  CALL_RING: { channelId: Id; callerId: Id; startedAt: string; channel?: Channel };
  CALL_END: { channelId: Id };
  /** Another participant in a 1:1 conversation read up to this message. */
  RECEIPT_UPDATE: { channelId: Id; userId: Id; lastReadId: Id };
  SESSION_REVOKED: { sessionId: Id };
}

export type DispatchName = keyof DispatchEvents;

export const HEARTBEAT_INTERVAL_MS = 30_000;
