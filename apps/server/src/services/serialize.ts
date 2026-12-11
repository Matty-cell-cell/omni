import type {
  Attachment,
  Category,
  Channel,
  CustomStatus,
  Embed,
  Member,
  PublicUser,
  Role,
  SelfUser,
  Server,
  ServerPreview,
  UserSettings,
} from '@omni/shared';
import type { Ctx } from '../context';

const iso = (d: Date | string | null | undefined): string | null => (d ? new Date(d).toISOString() : null);
export const isoReq = (d: Date | string): string => new Date(d).toISOString();

export interface UserRow {
  id: string;
  username: string;
  display_name: string;
  avatar_key: string | null;
  avatar_color: string;
  deleted_at: Date | null;
}

export const USER_PUBLIC_COLUMNS = ['id', 'username', 'display_name', 'avatar_key', 'avatar_color', 'deleted_at'] as const;

export function toPublicUser(ctx: Ctx, r: UserRow): PublicUser {
  if (r.deleted_at) {
    return { id: r.id, username: 'deleted', displayName: 'Deleted account', avatarUrl: null, avatarColor: '#6B6B66', deleted: true };
  }
  return {
    id: r.id,
    username: r.username,
    displayName: r.display_name,
    avatarUrl: ctx.media.public(r.avatar_key),
    avatarColor: r.avatar_color,
  };
}

export function ageFromBirthDate(dob: Date | string, now = new Date()): number {
  const d = new Date(dob);
  let age = now.getUTCFullYear() - d.getUTCFullYear();
  const m = now.getUTCMonth() - d.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < d.getUTCDate())) age--;
  return age;
}

export interface FullUserRow extends UserRow {
  email: string;
  password_hash: string;
  email_verified_at: Date | null;
  date_of_birth: Date;
  banner_key: string | null;
  banner_color: string | null;
  profile_color: string | null;
  bio: string;
  pronouns: string;
  status_preference: SelfUser['statusPreference'];
  custom_status_text: string | null;
  custom_status_emoji: string | null;
  custom_status_expires_at: Date | null;
  settings: Partial<UserSettings>;
  is_staff: boolean;
  totp_enabled_at: Date | null;
  created_at: Date;
  disabled_at: Date | null;
}

export function customStatusOf(r: Pick<FullUserRow, 'custom_status_text' | 'custom_status_emoji' | 'custom_status_expires_at'>): CustomStatus | null {
  if (!r.custom_status_text && !r.custom_status_emoji) return null;
  if (r.custom_status_expires_at && new Date(r.custom_status_expires_at).getTime() < Date.now()) return null;
  return { text: r.custom_status_text, emoji: r.custom_status_emoji, expiresAt: iso(r.custom_status_expires_at) };
}

export function toSelfUser(ctx: Ctx, r: FullUserRow): SelfUser {
  return {
    ...toPublicUser(ctx, r),
    email: r.email,
    emailVerified: !!r.email_verified_at,
    bio: r.bio,
    pronouns: r.pronouns,
    bannerUrl: ctx.media.public(r.banner_key),
    bannerColor: r.banner_color,
    profileColor: r.profile_color,
    createdAt: isoReq(r.created_at),
    customStatus: customStatusOf(r),
    statusPreference: r.status_preference,
    isMinor: ageFromBirthDate(r.date_of_birth) < 18,
    isStaff: r.is_staff,
    totpEnabled: !!r.totp_enabled_at,
  };
}

export function defaultSettings(isMinor: boolean): UserSettings {
  return {
    theme: 'system',
    accent: 'marigold',
    fontScale: 1,
    messageDensity: 'comfortable',
    use24HourClock: false,
    showLinkPreviews: true,
    autoplayGifs: true,
    reduceMotion: 'system',
    highContrast: false,
    underlineLinks: false,
    dyslexiaFriendlySpacing: false,
    // Safer defaults for people under 18.
    dmPolicy: isMinor ? 'friends' : 'server_members',
    friendRequestPolicy: isMinor ? 'mutual_servers' : 'everyone',
    showOnlineStatus: true,
    sendReadReceipts: true,
    blurMediaFromStrangers: true,
    pushEnabled: true,
    notificationSounds: true,
    notifyDirectMessages: true,
    notifyMessageRequests: !isMinor,
    notifyFriendRequests: true,
    notifyReplies: true,
    quietHours: { enabled: false, start: '22:00', end: '07:00', timezone: 'UTC' },
  };
}

export function settingsOf(r: Pick<FullUserRow, 'settings' | 'date_of_birth'>): UserSettings {
  const defaults = defaultSettings(ageFromBirthDate(r.date_of_birth) < 18);
  return { ...defaults, ...(r.settings ?? {}), quietHours: { ...defaults.quietHours, ...(r.settings?.quietHours ?? {}) } };
}

export interface ServerRow {
  id: string;
  name: string;
  description: string;
  icon_key: string | null;
  banner_key: string | null;
  owner_id: string;
  visibility: Server['visibility'];
  discoverable: boolean;
  category: string | null;
  tags: string[];
  member_count: number;
  verification_level: Server['verificationLevel'];
  default_notifications: Server['defaultNotifications'];
  system_channel_id: string | null;
  rules_channel_id: string | null;
  invites_paused_until: Date | null;
  raid_protection: boolean;
  featured_at: Date | null;
  created_at: Date;
}

export function toServer(ctx: Ctx, r: ServerRow): Server {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    iconUrl: ctx.media.public(r.icon_key),
    bannerUrl: ctx.media.public(r.banner_key),
    ownerId: r.owner_id,
    visibility: r.visibility,
    discoverable: r.discoverable,
    category: r.category,
    tags: r.tags,
    memberCount: r.member_count,
    createdAt: isoReq(r.created_at),
    verificationLevel: r.verification_level,
    defaultNotifications: r.default_notifications,
    systemChannelId: r.system_channel_id,
    rulesChannelId: r.rules_channel_id,
    invitesPaused: !!r.invites_paused_until && new Date(r.invites_paused_until).getTime() > Date.now(),
    raidProtection: r.raid_protection,
    featured: !!r.featured_at,
  };
}

export function toServerPreview(ctx: Ctx, r: ServerRow, onlineCount: number): ServerPreview {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    iconUrl: ctx.media.public(r.icon_key),
    bannerUrl: ctx.media.public(r.banner_key),
    memberCount: r.member_count,
    onlineCount,
    category: r.category,
    tags: r.tags,
    visibility: r.visibility,
    featured: !!r.featured_at,
    createdAt: isoReq(r.created_at),
  };
}

export interface RoleRow {
  id: string;
  server_id: string;
  name: string;
  color: string | null;
  position: number;
  permissions: string;
  hoist: boolean;
  mentionable: boolean;
}

export function toRole(r: RoleRow): Role {
  return {
    id: r.id,
    serverId: r.server_id,
    name: r.name,
    color: r.color,
    position: r.position,
    permissions: String(r.permissions),
    hoist: r.hoist,
    mentionable: r.mentionable,
    isDefault: r.id === r.server_id,
  };
}

export interface CategoryRow {
  id: string;
  server_id: string;
  name: string;
  position: number;
}

export const toCategory = (r: CategoryRow): Category => ({ id: r.id, serverId: r.server_id, name: r.name, position: r.position });

export interface ChannelRow {
  id: string;
  type: Channel['type'];
  server_id: string | null;
  category_id: string | null;
  parent_id: string | null;
  name: string;
  topic: string;
  position: number;
  slowmode: number;
  age_restricted: boolean;
  user_limit: number;
  icon_key: string | null;
  owner_id: string | null;
  last_message_id: string | null;
  last_message_at: Date | null;
  thread_author_id: string | null;
  thread_locked: boolean;
  thread_pinned: boolean;
  thread_tags: string[];
  message_count: number;
  created_at: Date;
}

export interface OverwriteRow {
  channel_id: string;
  target_id: string;
  target_type: 'role' | 'member';
  allow: string;
  deny: string;
}

export function toChannel(ctx: Ctx, r: ChannelRow, overwrites: OverwriteRow[] = [], extra: Partial<Channel> = {}): Channel {
  const base: Channel = {
    id: r.id,
    type: r.type,
    serverId: r.server_id,
    categoryId: r.category_id,
    parentId: r.parent_id,
    name: r.name,
    topic: r.topic,
    position: r.position,
    slowmode: r.slowmode,
    ageRestricted: r.age_restricted,
    lastMessageId: r.last_message_id,
    lastMessageAt: iso(r.last_message_at),
    overwrites: overwrites.map((o) => ({ id: o.target_id, type: o.target_type, allow: String(o.allow), deny: String(o.deny) })),
    createdAt: isoReq(r.created_at),
    userLimit: r.user_limit,
  };
  if (r.type === 'thread') {
    base.thread = {
      authorId: r.thread_author_id ?? '0',
      messageCount: r.message_count,
      locked: r.thread_locked,
      pinned: r.thread_pinned,
      tags: r.thread_tags,
      starter: null,
    };
  }
  if (r.type === 'group') {
    base.iconUrl = ctx.media.public(r.icon_key);
    base.ownerId = r.owner_id;
  }
  return { ...base, ...extra };
}

export interface MemberRow {
  server_id: string;
  user_id: string;
  nickname: string | null;
  joined_at: Date;
  timeout_until: Date | null;
}

export function toMember(r: MemberRow, user: PublicUser, roles: string[]): Member {
  const t = r.timeout_until && new Date(r.timeout_until).getTime() > Date.now() ? isoReq(r.timeout_until) : null;
  return { serverId: r.server_id, user, nickname: r.nickname, roles, joinedAt: isoReq(r.joined_at), timeoutUntil: t };
}

export interface AttachmentRow {
  id: string;
  message_id: string | null;
  filename: string;
  content_type: string;
  size: string | number;
  width: number | null;
  height: number | null;
  storage_key: string;
  preview_key: string | null;
  spoiler: boolean;
}

export function toAttachment(ctx: Ctx, r: AttachmentRow): Attachment {
  return {
    id: r.id,
    filename: r.filename,
    contentType: r.content_type,
    size: Number(r.size),
    url: ctx.media.signed(r.storage_key)!,
    previewUrl: r.content_type.startsWith('image/') ? ctx.media.signed(r.preview_key ?? r.storage_key) : null,
    width: r.width,
    height: r.height,
    spoiler: r.spoiler,
  };
}

export function toEmbed(ctx: Ctx, e: Embed): Embed {
  return { ...e, image: e.image ? { ...e.image, url: ctx.media.proxied(e.image.url)! } : null };
}
