import { Permission, type ChannelType, type PermissionName } from '@omni/shared';

/** Which permissions are worth showing in a channel's editor, by channel type. */
export function channelPermissionNames(type: ChannelType): PermissionName[] {
  const base: PermissionName[] = ['VIEW_CHANNEL', 'CREATE_INVITE', 'MANAGE_CHANNELS'];
  if (type === 'voice') return [...base, 'CONNECT', 'SPEAK', 'VIDEO', 'MUTE_MEMBERS', 'DEAFEN_MEMBERS', 'MOVE_MEMBERS'];
  const text: PermissionName[] = ['SEND_MESSAGES', 'READ_HISTORY', 'ADD_REACTIONS', 'ATTACH_FILES', 'EMBED_LINKS', 'MENTION_EVERYONE', 'MANAGE_MESSAGES'];
  if (type === 'forum' || type === 'media') return [...base, 'CREATE_POSTS', ...text];
  return [...base, ...text];
}

export type TriState = 'allow' | 'inherit' | 'deny';

export function triState(allow: bigint, deny: bigint, flag: bigint): TriState {
  if ((allow & flag) === flag) return 'allow';
  if ((deny & flag) === flag) return 'deny';
  return 'inherit';
}

export function setTri(allow: bigint, deny: bigint, flag: bigint, v: TriState): { allow: bigint; deny: bigint } {
  allow &= ~flag;
  deny &= ~flag;
  if (v === 'allow') allow |= flag;
  if (v === 'deny') deny |= flag;
  return { allow, deny };
}

export { Permission };
