/**
 * OMNI permission model.
 *
 * Permissions are a 64-bit bitfield carried as a decimal string over the wire
 * (JSON numbers cannot hold 64 bits) and as `bigint` in code.
 *
 * Resolution order for a member in a channel:
 *   1. Server owner          -> everything.
 *   2. Base = @everyone role | every role the member holds.
 *   3. ADMINISTRATOR in base -> everything.
 *   4. Channel overwrites: @everyone, then all of the member's roles combined,
 *      then the member-specific overwrite. Each step clears `deny` then sets `allow`.
 *   5. Without VIEW_CHANNEL nothing else applies.
 *   6. A member in timeout keeps only read access.
 *
 * The server is the only authority. Clients use the same code purely to hide
 * controls that would be rejected anyway.
 */

export const Permission = {
  VIEW_CHANNEL: 1n << 0n,
  SEND_MESSAGES: 1n << 1n,
  READ_HISTORY: 1n << 2n,
  ADD_REACTIONS: 1n << 3n,
  ATTACH_FILES: 1n << 4n,
  EMBED_LINKS: 1n << 5n,
  MENTION_EVERYONE: 1n << 6n,
  CREATE_POSTS: 1n << 7n,
  CONNECT: 1n << 8n,
  SPEAK: 1n << 9n,
  VIDEO: 1n << 10n,
  CREATE_INVITE: 1n << 11n,
  CHANGE_NICKNAME: 1n << 12n,
  MANAGE_MESSAGES: 1n << 13n,
  MANAGE_CHANNELS: 1n << 14n,
  MANAGE_ROLES: 1n << 15n,
  MANAGE_SERVER: 1n << 16n,
  MANAGE_NICKNAMES: 1n << 17n,
  KICK_MEMBERS: 1n << 18n,
  BAN_MEMBERS: 1n << 19n,
  TIMEOUT_MEMBERS: 1n << 20n,
  MUTE_MEMBERS: 1n << 21n,
  DEAFEN_MEMBERS: 1n << 22n,
  MOVE_MEMBERS: 1n << 23n,
  VIEW_AUDIT_LOG: 1n << 24n,
  MANAGE_REPORTS: 1n << 25n,
  ADMINISTRATOR: 1n << 26n,
} as const;

export type PermissionName = keyof typeof Permission;

export const ALL_PERMISSIONS: bigint = Object.values(Permission).reduce((a, b) => a | b, 0n);

/** Permissions every new server grants to @everyone. */
export const DEFAULT_EVERYONE_PERMISSIONS: bigint =
  Permission.VIEW_CHANNEL |
  Permission.SEND_MESSAGES |
  Permission.READ_HISTORY |
  Permission.ADD_REACTIONS |
  Permission.ATTACH_FILES |
  Permission.EMBED_LINKS |
  Permission.CREATE_POSTS |
  Permission.CONNECT |
  Permission.SPEAK |
  Permission.VIDEO |
  Permission.CREATE_INVITE |
  Permission.CHANGE_NICKNAME;

/** Permissions that may appear in a channel overwrite. Server-wide powers may not. */
export const CHANNEL_SCOPED_PERMISSIONS: bigint =
  Permission.VIEW_CHANNEL |
  Permission.SEND_MESSAGES |
  Permission.READ_HISTORY |
  Permission.ADD_REACTIONS |
  Permission.ATTACH_FILES |
  Permission.EMBED_LINKS |
  Permission.MENTION_EVERYONE |
  Permission.CREATE_POSTS |
  Permission.CONNECT |
  Permission.SPEAK |
  Permission.VIDEO |
  Permission.CREATE_INVITE |
  Permission.MANAGE_MESSAGES |
  Permission.MANAGE_CHANNELS |
  Permission.MUTE_MEMBERS |
  Permission.DEAFEN_MEMBERS |
  Permission.MOVE_MEMBERS;

/** What a member in timeout may still do. */
export const TIMEOUT_ALLOWED_PERMISSIONS: bigint = Permission.VIEW_CHANNEL | Permission.READ_HISTORY;

/** Permissions that only make sense for voice channels. */
export const VOICE_PERMISSIONS: bigint =
  Permission.CONNECT | Permission.SPEAK | Permission.VIDEO | Permission.MUTE_MEMBERS | Permission.DEAFEN_MEMBERS | Permission.MOVE_MEMBERS;

export interface PermissionOverwrite {
  /** Role id or user id. */
  id: string;
  type: 'role' | 'member';
  allow: string;
  deny: string;
}

export interface RoleLike {
  id: string;
  permissions: string;
  position: number;
}

export function parsePermissions(value: string | bigint | null | undefined): bigint {
  if (value === null || value === undefined || value === '') return 0n;
  if (typeof value === 'bigint') return value & ALL_PERMISSIONS;
  try {
    return BigInt(value) & ALL_PERMISSIONS;
  } catch {
    return 0n;
  }
}

export function has(perms: bigint, flag: bigint): boolean {
  return (perms & flag) === flag;
}

export interface BasePermissionInput {
  userId: string;
  ownerId: string;
  /** The @everyone role. Its id equals the server id. */
  everyoneRole: RoleLike;
  /** Roles the member holds, excluding @everyone. */
  memberRoles: RoleLike[];
}

export function computeBasePermissions(input: BasePermissionInput): bigint {
  if (input.userId === input.ownerId) return ALL_PERMISSIONS;
  let perms = parsePermissions(input.everyoneRole.permissions);
  for (const role of input.memberRoles) perms |= parsePermissions(role.permissions);
  if (has(perms, Permission.ADMINISTRATOR)) return ALL_PERMISSIONS;
  return perms;
}

export interface ChannelPermissionInput extends BasePermissionInput {
  overwrites: PermissionOverwrite[];
  /** ISO timestamp; a value in the future means the member is in timeout. */
  timeoutUntil?: string | null;
  now?: number;
}

export function isTimedOut(timeoutUntil: string | null | undefined, now: number = Date.now()): boolean {
  if (!timeoutUntil) return false;
  const t = Date.parse(timeoutUntil);
  return Number.isFinite(t) && t > now;
}

export function computeChannelPermissions(input: ChannelPermissionInput): bigint {
  const base = computeBasePermissions(input);
  if (base === ALL_PERMISSIONS) return ALL_PERMISSIONS;

  let perms = base;
  const everyoneId = input.everyoneRole.id;
  const roleIds = new Set(input.memberRoles.map((r) => r.id));

  const everyone = input.overwrites.find((o) => o.type === 'role' && o.id === everyoneId);
  if (everyone) {
    perms &= ~parsePermissions(everyone.deny);
    perms |= parsePermissions(everyone.allow);
  }

  let roleAllow = 0n;
  let roleDeny = 0n;
  for (const o of input.overwrites) {
    if (o.type === 'role' && o.id !== everyoneId && roleIds.has(o.id)) {
      roleAllow |= parsePermissions(o.allow);
      roleDeny |= parsePermissions(o.deny);
    }
  }
  perms &= ~roleDeny;
  perms |= roleAllow;

  const member = input.overwrites.find((o) => o.type === 'member' && o.id === input.userId);
  if (member) {
    perms &= ~parsePermissions(member.deny);
    perms |= parsePermissions(member.allow);
  }

  if (!has(perms, Permission.VIEW_CHANNEL)) return 0n;
  if (isTimedOut(input.timeoutUntil, input.now)) perms &= TIMEOUT_ALLOWED_PERMISSIONS;
  return perms;
}

/**
 * Position of a member's highest role. The owner outranks everyone.
 * Used to stop members from acting on people at or above their own rank.
 */
export function highestRolePosition(userId: string, ownerId: string, roles: RoleLike[]): number {
  if (userId === ownerId) return Number.POSITIVE_INFINITY;
  let top = 0;
  for (const r of roles) if (r.position > top) top = r.position;
  return top;
}

/** Human-readable descriptions, used by the role editor. */
export const PERMISSION_INFO: Record<PermissionName, { label: string; description: string; group: 'general' | 'text' | 'voice' | 'moderation' | 'admin' }> = {
  VIEW_CHANNEL: { label: 'View channels', description: 'See channels and read what is posted in them.', group: 'general' },
  CREATE_INVITE: { label: 'Create invites', description: 'Invite new people to this server.', group: 'general' },
  CHANGE_NICKNAME: { label: 'Change own nickname', description: 'Use a different name in this server.', group: 'general' },
  SEND_MESSAGES: { label: 'Send messages', description: 'Post messages in text channels and reply in posts.', group: 'text' },
  CREATE_POSTS: { label: 'Create posts', description: 'Start new posts in forum and media channels.', group: 'text' },
  READ_HISTORY: { label: 'Read message history', description: 'Scroll back through messages sent before they arrived.', group: 'text' },
  ADD_REACTIONS: { label: 'Add reactions', description: 'React to messages with emoji.', group: 'text' },
  ATTACH_FILES: { label: 'Attach files', description: 'Upload images, videos and files.', group: 'text' },
  EMBED_LINKS: { label: 'Show link previews', description: 'Links they post show a preview card.', group: 'text' },
  MENTION_EVERYONE: { label: 'Mention @everyone', description: 'Notify every member with @everyone or @here.', group: 'text' },
  CONNECT: { label: 'Join voice', description: 'Connect to voice channels.', group: 'voice' },
  SPEAK: { label: 'Speak', description: 'Talk in voice channels.', group: 'voice' },
  VIDEO: { label: 'Video and screen share', description: 'Turn on camera or share a screen in voice channels.', group: 'voice' },
  MUTE_MEMBERS: { label: 'Mute members', description: 'Mute other people in voice channels.', group: 'voice' },
  DEAFEN_MEMBERS: { label: 'Deafen members', description: 'Stop other people from hearing a voice channel.', group: 'voice' },
  MOVE_MEMBERS: { label: 'Disconnect members', description: 'Disconnect people from voice channels.', group: 'voice' },
  MANAGE_MESSAGES: { label: 'Manage messages', description: 'Delete or pin anyone’s messages and ignore slow mode.', group: 'moderation' },
  MANAGE_NICKNAMES: { label: 'Manage nicknames', description: 'Change other members’ nicknames.', group: 'moderation' },
  TIMEOUT_MEMBERS: { label: 'Time out members', description: 'Temporarily stop members from talking.', group: 'moderation' },
  KICK_MEMBERS: { label: 'Remove members', description: 'Remove members. They can rejoin with an invite.', group: 'moderation' },
  BAN_MEMBERS: { label: 'Ban members', description: 'Remove members and stop them from rejoining.', group: 'moderation' },
  MANAGE_REPORTS: { label: 'Review reports', description: 'See and resolve reports about this server’s content.', group: 'moderation' },
  VIEW_AUDIT_LOG: { label: 'View audit log', description: 'See a record of moderation and settings changes.', group: 'moderation' },
  MANAGE_CHANNELS: { label: 'Manage channels', description: 'Create, edit, reorder and delete channels.', group: 'admin' },
  MANAGE_ROLES: { label: 'Manage roles', description: 'Create and edit roles below their own.', group: 'admin' },
  MANAGE_SERVER: { label: 'Manage server', description: 'Change the server’s name, icon, invites and safety settings.', group: 'admin' },
  ADMINISTRATOR: { label: 'Administrator', description: 'Every permission, everywhere. Grant with care.', group: 'admin' },
};

export function permissionNames(perms: bigint): PermissionName[] {
  return (Object.keys(Permission) as PermissionName[]).filter((k) => has(perms, Permission[k]));
}
