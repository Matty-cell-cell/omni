import { Permission, parsePermissions, type Channel, type ChannelType } from '@omni/shared';
import type { IconName } from '@/ui/icons';

export const CHANNEL_ICON: Record<ChannelType, IconName> = {
  text: 'Hash',
  voice: 'SpeakerHigh',
  announcement: 'Megaphone',
  forum: 'ChatsTeardrop',
  media: 'Images',
  thread: 'ChatText',
  dm: 'ChatCircleDots',
  group: 'UsersThree',
};

export const CHANNEL_TYPE_LABEL: Record<ChannelType, string> = {
  text: 'Text channel',
  voice: 'Voice channel',
  announcement: 'Announcement channel',
  forum: 'Forum',
  media: 'Media channel',
  thread: 'Post',
  dm: 'Conversation',
  group: 'Group',
};

export const CHANNEL_TYPE_HELP: Record<'text' | 'voice' | 'announcement' | 'forum' | 'media', string> = {
  text: 'Everyday conversation in one scrolling chat.',
  voice: 'Talk, share video and your screen. People drop in and out.',
  announcement: 'Updates that only some people can post. Everyone can read and react.',
  forum: 'Organised discussions. Each post is its own conversation.',
  media: 'A grid of posts that each start with an image or video.',
};

/** True when @everyone can’t see the channel, i.e. it’s limited to certain roles or people. */
export function isPrivateChannel(ch: Channel): boolean {
  if (!ch.serverId) return false;
  const everyone = ch.overwrites.find((o) => o.id === ch.serverId);
  return !!everyone && (parsePermissions(everyone.deny) & Permission.VIEW_CHANNEL) !== 0n;
}

/** Where tapping a channel goes. */
export function channelHref(ch: Channel): string {
  if (ch.type === 'voice') return `/voice/${ch.id}`;
  if (ch.type === 'forum' || ch.type === 'media') return `/forum/${ch.id}`;
  return `/channel/${ch.id}`;
}
