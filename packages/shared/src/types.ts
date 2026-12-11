import type { PermissionOverwrite } from './permissions';

/** 64-bit, time-ordered identifiers, carried as decimal strings. */
export type Id = string;
export type ISODate = string;

export type PresenceStatus = 'online' | 'idle' | 'dnd' | 'offline';
/** What the user chose. `invisible` shows as `offline` to everyone else. */
export type StatusPreference = 'online' | 'idle' | 'dnd' | 'invisible';

export interface CustomStatus {
  text: string | null;
  emoji: string | null;
  expiresAt: ISODate | null;
}

/** The smallest view of a user, embedded everywhere (message authors, members...). */
export interface PublicUser {
  id: Id;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  /** Hex colour used behind the avatar initials when there is no picture. */
  avatarColor: string;
  /** Deleted accounts keep their messages but lose their identity. */
  deleted?: boolean;
}

export interface UserProfile extends PublicUser {
  bio: string;
  pronouns: string;
  bannerUrl: string | null;
  bannerColor: string | null;
  /** Profile theme colour. Free for everyone. */
  profileColor: string | null;
  createdAt: ISODate;
  customStatus: CustomStatus | null;
  status: PresenceStatus;
  relationship: RelationshipType | null;
  mutualServers: { id: Id; name: string; iconUrl: string | null; nickname: string | null }[];
  mutualFriends: PublicUser[];
  /** Private note the viewer wrote about this user. Only visible to the viewer. */
  note: string;
  /** Present when the profile is viewed from inside a server. */
  member?: { serverId: Id; nickname: string | null; roles: Id[]; joinedAt: ISODate } | null;
}

export interface SelfUser extends PublicUser {
  email: string;
  emailVerified: boolean;
  bio: string;
  pronouns: string;
  bannerUrl: string | null;
  bannerColor: string | null;
  profileColor: string | null;
  createdAt: ISODate;
  customStatus: CustomStatus | null;
  statusPreference: StatusPreference;
  /** Under 18. Drives safer defaults; the birth date itself is never shown to anyone. */
  isMinor: boolean;
  isStaff: boolean;
  totpEnabled: boolean;
}

export type RelationshipType = 'friend' | 'blocked' | 'incoming' | 'outgoing';

export interface Relationship {
  userId: Id;
  type: RelationshipType;
  user: PublicUser;
  since: ISODate;
}

export type ServerVisibility = 'public' | 'private';
export type VerificationLevel = 'none' | 'email' | 'account_age' | 'member_age';
export type NotificationLevel = 'all' | 'mentions' | 'nothing';

export interface Server {
  id: Id;
  name: string;
  description: string;
  iconUrl: string | null;
  bannerUrl: string | null;
  ownerId: Id;
  visibility: ServerVisibility;
  /** Listed in Discover. Requires visibility=public. */
  discoverable: boolean;
  category: string | null;
  tags: string[];
  memberCount: number;
  createdAt: ISODate;
  verificationLevel: VerificationLevel;
  defaultNotifications: NotificationLevel;
  systemChannelId: Id | null;
  rulesChannelId: Id | null;
  /** Anti-raid: when on, invites are paused because of a join spike or by a moderator. */
  invitesPaused: boolean;
  raidProtection: boolean;
  featured: boolean;
}

export interface Role {
  id: Id;
  serverId: Id;
  name: string;
  /** Hex colour or null for the default text colour. */
  color: string | null;
  position: number;
  permissions: string;
  /** Show members with this role separately in the member list. */
  hoist: boolean;
  mentionable: boolean;
  isDefault: boolean;
}

export interface Category {
  id: Id;
  serverId: Id;
  name: string;
  position: number;
}

export type ServerChannelType = 'text' | 'voice' | 'announcement' | 'forum' | 'media';
export type ChannelType = ServerChannelType | 'thread' | 'dm' | 'group';

export interface Channel {
  id: Id;
  type: ChannelType;
  serverId: Id | null;
  categoryId: Id | null;
  /** For threads (forum and media posts): the forum/media channel. */
  parentId: Id | null;
  name: string;
  topic: string;
  position: number;
  /** Seconds between messages for members without Manage messages. */
  slowmode: number;
  /** 18+ only. Members under 18 cannot open these. */
  ageRestricted: boolean;
  lastMessageId: Id | null;
  lastMessageAt: ISODate | null;
  overwrites: PermissionOverwrite[];
  createdAt: ISODate;
  /** Voice channels: maximum participants, 0 for no limit. */
  userLimit: number;
  /** Threads only. */
  thread?: ThreadInfo | null;
  /** Direct and group conversations only. */
  recipients?: PublicUser[];
  iconUrl?: string | null;
  ownerId?: Id | null;
  /** Private conversations: how the viewer has arranged this conversation. */
  dm?: PrivateChannelPrefs | null;
}

export interface ThreadInfo {
  authorId: Id;
  messageCount: number;
  locked: boolean;
  pinned: boolean;
  tags: string[];
  /** First message preview, for forum and media layouts. */
  starter: { content: string; attachment: Attachment | null } | null;
}

export interface PrivateChannelPrefs {
  pinned: boolean;
  /** False while the conversation is a message request from someone who isn't a friend. */
  accepted: boolean;
  hidden: boolean;
}

export interface Member {
  serverId: Id;
  user: PublicUser;
  nickname: string | null;
  roles: Id[];
  joinedAt: ISODate;
  timeoutUntil: ISODate | null;
}

export type MessageType =
  | 'default'
  | 'reply'
  | 'member_join'
  | 'pin'
  | 'call'
  | 'group_add'
  | 'group_remove'
  | 'group_rename'
  | 'thread_starter';

export interface Attachment {
  id: Id;
  filename: string;
  contentType: string;
  size: number;
  url: string;
  /** Downscaled image for lists and the message view. Null for non-images. */
  previewUrl: string | null;
  width: number | null;
  height: number | null;
  spoiler: boolean;
}

export interface Embed {
  url: string;
  type: 'link' | 'image' | 'video';
  title: string | null;
  description: string | null;
  siteName: string | null;
  image: { url: string; width: number | null; height: number | null } | null;
}

export interface ReactionSummary {
  emoji: string;
  count: number;
  me: boolean;
}

export interface MessageReference {
  id: Id;
  author: PublicUser | null;
  content: string;
  hasAttachments: boolean;
  deleted: boolean;
}

export interface Message {
  id: Id;
  channelId: Id;
  serverId: Id | null;
  author: PublicUser;
  content: string;
  type: MessageType;
  createdAt: ISODate;
  editedAt: ISODate | null;
  replyTo: MessageReference | null;
  attachments: Attachment[];
  embeds: Embed[];
  reactions: ReactionSummary[];
  mentions: Id[];
  mentionRoles: Id[];
  mentionEveryone: boolean;
  pinned: boolean;
  /** Echoed back so a sender can match its optimistic copy. */
  nonce?: string | null;
}

export interface ServerPreview {
  id: Id;
  name: string;
  description: string;
  iconUrl: string | null;
  bannerUrl: string | null;
  memberCount: number;
  onlineCount: number;
  category: string | null;
  tags: string[];
  visibility: ServerVisibility;
  featured: boolean;
  createdAt: ISODate;
}

export interface Invite {
  code: string;
  server: ServerPreview;
  channel: { id: Id; name: string; type: ChannelType } | null;
  inviter: PublicUser | null;
  expiresAt: ISODate | null;
  maxUses: number;
  uses: number;
  createdAt: ISODate;
}

export interface ReadState {
  channelId: Id;
  lastReadId: Id | null;
  mentionCount: number;
}

export interface VoiceState {
  userId: Id;
  channelId: Id;
  serverId: Id | null;
  selfMute: boolean;
  selfDeaf: boolean;
  serverMute: boolean;
  serverDeaf: boolean;
  video: boolean;
  screen: boolean;
  joinedAt: ISODate;
  /** Public profile of the person, so clients can label them without a separate lookup. */
  user?: PublicUser;
}

export type NotificationType =
  | 'mention'
  | 'reply'
  | 'friend_request'
  | 'friend_accept'
  | 'server_invite'
  | 'group_add'
  | 'moderation'
  | 'report_update'
  | 'announcement'
  | 'missed_call';

export interface AppNotification {
  id: Id;
  type: NotificationType;
  createdAt: ISODate;
  readAt: ISODate | null;
  actor: PublicUser | null;
  server: { id: Id; name: string; iconUrl: string | null } | null;
  channel: { id: Id; name: string; type: ChannelType } | null;
  message: { id: Id; content: string } | null;
  /** Type-specific details, e.g. moderation action and reason, invite code. */
  data: Record<string, unknown>;
}

export interface NotificationOverride {
  /** Server or channel id. */
  targetId: Id;
  targetType: 'server' | 'channel';
  level: NotificationLevel | null;
  mutedUntil: ISODate | null;
  /** Forever-muted is represented by a far-future date. */
  suppressEveryone: boolean;
}

export type AuditAction =
  | 'server_update'
  | 'channel_create'
  | 'channel_update'
  | 'channel_delete'
  | 'category_create'
  | 'category_update'
  | 'category_delete'
  | 'overwrite_update'
  | 'overwrite_delete'
  | 'role_create'
  | 'role_update'
  | 'role_delete'
  | 'member_update'
  | 'member_roles_update'
  | 'member_kick'
  | 'member_ban'
  | 'member_unban'
  | 'member_timeout'
  | 'member_warn'
  | 'member_voice_update'
  | 'member_voice_disconnect'
  | 'message_delete'
  | 'message_bulk_delete'
  | 'message_pin'
  | 'message_unpin'
  | 'invite_create'
  | 'invite_delete'
  | 'ownership_transfer'
  | 'raid_lockdown'
  | 'report_resolve';

export interface AuditLogEntry {
  id: Id;
  serverId: Id;
  action: AuditAction;
  actor: PublicUser | null;
  targetType: 'server' | 'channel' | 'category' | 'role' | 'member' | 'message' | 'invite' | 'report' | null;
  targetId: Id | null;
  targetLabel: string | null;
  changes: Record<string, { from?: unknown; to?: unknown }>;
  reason: string | null;
  createdAt: ISODate;
}

export type ModerationActionType = 'warn' | 'timeout' | 'timeout_remove' | 'kick' | 'ban' | 'unban' | 'message_delete';

export interface ModerationCase {
  id: Id;
  serverId: Id;
  action: ModerationActionType;
  target: PublicUser;
  moderator: PublicUser | null;
  reason: string | null;
  durationSeconds: number | null;
  createdAt: ISODate;
}

export type ReportReason =
  | 'spam'
  | 'harassment'
  | 'hate'
  | 'violence'
  | 'self_harm'
  | 'sexual_content'
  | 'child_safety'
  | 'impersonation'
  | 'scam'
  | 'other';

export type ReportStatus = 'open' | 'actioned' | 'dismissed';

export interface Report {
  id: Id;
  targetType: 'message' | 'user' | 'server';
  targetId: Id;
  serverId: Id | null;
  reason: ReportReason;
  details: string;
  status: ReportStatus;
  createdAt: ISODate;
  resolvedAt: ISODate | null;
  resolutionNote: string | null;
  /** Only shown to people allowed to review it. Never the reporter's identity to the reported user. */
  reporter?: PublicUser | null;
  target?: { user?: PublicUser | null; message?: Message | null; server?: ServerPreview | null };
}

export type ThemePreference = 'system' | 'light' | 'dark' | 'black';
export type DmPolicy = 'everyone' | 'server_members' | 'friends';
export type FriendRequestPolicy = 'everyone' | 'mutual_servers' | 'friends_of_friends' | 'nobody';

export interface UserSettings {
  theme: ThemePreference;
  accent: string;
  /** 0.85 .. 1.4, multiplies the OS text size. */
  fontScale: number;
  messageDensity: 'comfortable' | 'compact';
  use24HourClock: boolean;
  showLinkPreviews: boolean;
  autoplayGifs: boolean;
  reduceMotion: 'system' | 'on' | 'off';
  highContrast: boolean;
  underlineLinks: boolean;
  dyslexiaFriendlySpacing: boolean;

  dmPolicy: DmPolicy;
  friendRequestPolicy: FriendRequestPolicy;
  showOnlineStatus: boolean;
  sendReadReceipts: boolean;
  blurMediaFromStrangers: boolean;

  pushEnabled: boolean;
  notificationSounds: boolean;
  notifyDirectMessages: boolean;
  notifyMessageRequests: boolean;
  notifyFriendRequests: boolean;
  notifyReplies: boolean;
  quietHours: { enabled: boolean; start: string; end: string; timezone: string };
}

export interface SessionInfo {
  id: Id;
  deviceName: string;
  platform: string;
  createdAt: ISODate;
  lastUsedAt: ISODate;
  current: boolean;
}

export interface AuthResponse {
  user: SelfUser;
  accessToken: string;
  refreshToken: string;
  /** Seconds until the access token expires. */
  expiresIn: number;
}

export interface ServerSnapshot {
  server: Server;
  roles: Role[];
  categories: Category[];
  /** Only the channels this user can see. */
  channels: Channel[];
  /** The current user's membership. */
  member: Member;
  voiceStates: VoiceState[];
}

export interface DiscoverCategory {
  id: string;
  label: string;
}

export const DISCOVER_CATEGORIES: DiscoverCategory[] = [
  { id: 'gaming', label: 'Gaming' },
  { id: 'music', label: 'Music' },
  { id: 'art', label: 'Art & Design' },
  { id: 'tech', label: 'Science & Tech' },
  { id: 'learning', label: 'Learning' },
  { id: 'books', label: 'Books & Writing' },
  { id: 'film', label: 'Film & TV' },
  { id: 'sports', label: 'Sports & Fitness' },
  { id: 'local', label: 'Local & Clubs' },
  { id: 'hobbies', label: 'Hobbies' },
  { id: 'support', label: 'Support & Wellbeing' },
  { id: 'other', label: 'Other' },
];
