import { useMemo } from 'react';
import { Permission, compareIds, has, type Category, type Channel, type Id, type Member, type PublicUser, type Role } from '@omni/shared';
import { channelPerms } from './permissions';
import { isMuted, isUnread, useStore } from './store';

type S = ReturnType<typeof useStore.getState>;

/** Name shown for a conversation: the other person, the group name, or the members' names. */
export function conversationTitle(ch: Channel, meId: Id | undefined, users: Record<Id, PublicUser>): string {
  if (ch.type === 'dm') {
    const other = ch.recipients?.find((u) => u.id !== meId) ?? ch.recipients?.[0];
    return other ? (users[other.id]?.displayName ?? other.displayName) : 'Conversation';
  }
  if (ch.type === 'group') {
    if (ch.name) return ch.name;
    const names = (ch.recipients ?? []).filter((u) => u.id !== meId).map((u) => users[u.id]?.displayName ?? u.displayName);
    return names.length ? names.join(', ') : 'Just you';
  }
  return ch.name;
}

export function otherRecipient(ch: Channel | undefined, meId: Id | undefined): PublicUser | undefined {
  if (!ch || ch.type !== 'dm') return undefined;
  return ch.recipients?.find((u) => u.id !== meId) ?? ch.recipients?.[0];
}

/** Channels a member actually reads messages in (not voice, not threads). */
const TEXTUAL = new Set(['text', 'announcement', 'forum', 'media']);

export function serverUnread(s: S, serverId: Id): { unread: boolean; mentions: number } {
  let unread = false;
  let mentions = 0;
  const serverMuted = isMuted(s.overrides, serverId);
  for (const ch of Object.values(s.channels)) {
    if (ch.serverId !== serverId || !TEXTUAL.has(ch.type)) continue;
    const rs = s.readStates[ch.id];
    mentions += rs?.mentionCount ?? 0;
    if (!serverMuted && !isMuted(s.overrides, ch.id) && !unread && isUnread(ch, rs)) unread = true;
  }
  return { unread, mentions };
}

export function useServerUnread(serverId: Id) {
  const channels = useStore((s) => s.channels);
  const readStates = useStore((s) => s.readStates);
  const overrides = useStore((s) => s.overrides);
  return useMemo(() => serverUnread(useStore.getState(), serverId), [channels, readStates, overrides, serverId]);
}

/** Mentions across all servers, for the Home tab. */
export function useHomeBadge(): number {
  const serverOrder = useStore((s) => s.serverOrder);
  const readStates = useStore((s) => s.readStates);
  const channels = useStore((s) => s.channels);
  return useMemo(() => {
    const s = useStore.getState();
    let n = 0;
    for (const id of serverOrder) n += serverUnread(s, id).mentions;
    return n;
  }, [serverOrder, readStates, channels]);
}

export function visiblePrivateChannels(s: Pick<S, 'privateChannelIds' | 'channels'>): Channel[] {
  return s.privateChannelIds.map((id) => s.channels[id]).filter((c): c is Channel => !!c && !c.dm?.hidden);
}

/** Unread conversations (accepted, not muted), for the Messages tab. */
export function useMessagesBadge(): { unread: number; requests: number } {
  const ids = useStore((s) => s.privateChannelIds);
  const channels = useStore((s) => s.channels);
  const readStates = useStore((s) => s.readStates);
  const overrides = useStore((s) => s.overrides);
  const relationships = useStore((s) => s.relationships);
  return useMemo(() => {
    let unread = 0;
    let requests = 0;
    for (const ch of visiblePrivateChannels({ privateChannelIds: ids, channels })) {
      if (ch.dm && !ch.dm.accepted) {
        if (ch.lastMessageId) requests++;
        continue;
      }
      if (!isMuted(overrides, ch.id) && isUnread(ch, readStates[ch.id])) unread++;
    }
    for (const r of Object.values(relationships)) if (r.type === 'incoming') requests++;
    return { unread, requests };
  }, [ids, channels, readStates, overrides, relationships]);
}

export interface ChannelSection {
  category: Category | null;
  channels: Channel[];
}

/** The server's channels as the person sees them: uncategorised first, then each category in order. */
export function useServerChannelSections(serverId: Id): ChannelSection[] {
  const channels = useStore((s) => s.channels);
  const categories = useStore((s) => s.categories[serverId]);
  return useMemo(() => {
    const mine = Object.values(channels)
      .filter((c) => c.serverId === serverId && c.type !== 'thread')
      .sort((a, b) => a.position - b.position || compareIds(a.id, b.id));
    const sections: ChannelSection[] = [{ category: null, channels: mine.filter((c) => !c.categoryId) }];
    for (const cat of categories ?? []) sections.push({ category: cat, channels: mine.filter((c) => c.categoryId === cat.id) });
    return sections;
  }, [channels, categories, serverId]);
}

/** Whether the person may send messages here, with the reason when not. */
export function useComposerAccess(channelId: Id): { canSend: boolean; canAttach: boolean; canReact: boolean; reason: string | null } {
  const ch = useStore((s) => s.channels[channelId]);
  const member = useStore((s) => (ch?.serverId ? s.members[ch.serverId] : undefined));
  const roles = useStore((s) => (ch?.serverId ? s.roles[ch.serverId] : undefined));
  const parent = useStore((s) => (ch?.parentId ? s.channels[ch.parentId] : undefined));
  const relationships = useStore((s) => s.relationships);
  const meId = useStore((s) => s.me?.id);
  return useMemo(() => {
    const s = useStore.getState();
    if (!ch) return { canSend: false, canAttach: false, canReact: false, reason: null };
    if (!ch.serverId) {
      const other = otherRecipient(ch, meId);
      if (other && relationships[other.id]?.type === 'blocked') return { canSend: false, canAttach: false, canReact: false, reason: 'You blocked this person. Unblock them to send messages.' };
      return { canSend: true, canAttach: true, canReact: true, reason: null };
    }
    const perms = channelPerms(s, ch);
    const timedOut = !!member?.timeoutUntil && Date.parse(member.timeoutUntil) > Date.now();
    const canSend = has(perms, Permission.SEND_MESSAGES);
    const locked = !!ch.thread?.locked && !has(perms, Permission.MANAGE_MESSAGES);
    let reason: string | null = null;
    if (timedOut) reason = `You’re timed out until ${new Date(member!.timeoutUntil!).toLocaleString()}. You can read, but not post.`;
    else if (locked) reason = 'This post is locked.';
    else if (!canSend) reason = ch.type === 'announcement' ? 'Only some members can post announcements here.' : 'You don’t have permission to send messages here.';
    return {
      canSend: canSend && !timedOut && !locked,
      canAttach: has(perms, Permission.ATTACH_FILES),
      canReact: has(perms, Permission.ADD_REACTIONS),
      reason,
    };
  }, [ch, member, roles, parent, relationships, meId]);
}

/** A member's highest role (roles are kept sorted highest first), optionally the highest with a colour. */
export function topRole(member: Member, roles: Role[] | undefined, opts: { colored?: boolean } = {}): Role | undefined {
  return roles?.find((r) => !r.isDefault && member.roles.includes(r.id) && (!opts.colored || r.color));
}

