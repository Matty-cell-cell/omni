import { useMemo } from 'react';
import {
  ALL_PERMISSIONS,
  Permission,
  computeBasePermissions,
  computeChannelPermissions,
  has,
  highestRolePosition,
  type Channel,
  type Id,
} from '@omni/shared';
import { useStore } from './store';

/**
 * Client-side permission checks are only for showing the right controls. The server checks
 * every action again and is the authority.
 */
type S = ReturnType<typeof useStore.getState>;

export function serverPerms(s: S, serverId: Id | null | undefined): bigint {
  if (!serverId || !s.me) return 0n;
  const server = s.servers[serverId];
  const roles = s.roles[serverId];
  const member = s.members[serverId];
  if (!server || !roles || !member) return 0n;
  const everyone = roles.find((r) => r.isDefault);
  if (!everyone) return 0n;
  return computeBasePermissions({ userId: s.me.id, ownerId: server.ownerId, everyoneRole: everyone, memberRoles: roles.filter((r) => member.roles.includes(r.id)) });
}

export function channelPerms(s: S, channel: Channel | undefined): bigint {
  if (!channel || !s.me) return 0n;
  if (!channel.serverId) return ALL_PERMISSIONS & ~(Permission.ADMINISTRATOR | Permission.MANAGE_SERVER | Permission.MANAGE_ROLES);
  const source = channel.type === 'thread' && channel.parentId ? (s.channels[channel.parentId] ?? channel) : channel;
  const server = s.servers[channel.serverId];
  const roles = s.roles[channel.serverId];
  const member = s.members[channel.serverId];
  if (!server || !roles || !member) return 0n;
  const everyone = roles.find((r) => r.isDefault);
  if (!everyone) return 0n;
  return computeChannelPermissions({
    userId: s.me.id,
    ownerId: server.ownerId,
    everyoneRole: everyone,
    memberRoles: roles.filter((r) => member.roles.includes(r.id)),
    overwrites: source.overwrites,
    timeoutUntil: member.timeoutUntil,
  });
}

export function useServerPerms(serverId: Id | null | undefined): bigint {
  const server = useStore((s) => (serverId ? s.servers[serverId] : undefined));
  const roles = useStore((s) => (serverId ? s.roles[serverId] : undefined));
  const member = useStore((s) => (serverId ? s.members[serverId] : undefined));
  const me = useStore((s) => s.me);
  return useMemo(() => serverPerms(useStore.getState(), serverId), [server, roles, member, me, serverId]);
}

export function useChannelPerms(channelId: Id | null | undefined): bigint {
  const channel = useStore((s) => (channelId ? s.channels[channelId] : undefined));
  const parent = useStore((s) => (channel?.parentId ? s.channels[channel.parentId] : undefined));
  const roles = useStore((s) => (channel?.serverId ? s.roles[channel.serverId] : undefined));
  const member = useStore((s) => (channel?.serverId ? s.members[channel.serverId] : undefined));
  const server = useStore((s) => (channel?.serverId ? s.servers[channel.serverId] : undefined));
  return useMemo(() => channelPerms(useStore.getState(), channel), [channel, parent, roles, member, server]);
}

/** Can the person moderate (any moderation permission) in this server? */
export const MODERATION_PERMS = Permission.KICK_MEMBERS | Permission.BAN_MEMBERS | Permission.TIMEOUT_MEMBERS | Permission.MANAGE_MESSAGES | Permission.VIEW_AUDIT_LOG | Permission.MANAGE_REPORTS;

export function canAny(perms: bigint, flags: bigint) {
  return (perms & flags) !== 0n;
}

export { Permission, has };

/** The person's highest role position, for deciding which members and roles they can manage. */
export function useMyRank(serverId: Id): number {
  const server = useStore((s) => s.servers[serverId]);
  const roles = useStore((s) => s.roles[serverId]);
  const member = useStore((s) => s.members[serverId]);
  const me = useStore((s) => s.me);
  return useMemo(() => {
    if (!server || !roles || !member || !me) return -1;
    return highestRolePosition(me.id, server.ownerId, roles.filter((r) => member.roles.includes(r.id) || r.isDefault));
  }, [server, roles, member, me]);
}
