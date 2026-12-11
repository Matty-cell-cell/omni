import type { AppNotification } from '@omni/shared';
import type { IconName } from '@/ui/icons';

/** Plain words for each notification. Moderation notices explain what happened and what it means. */
export function notificationText(n: AppNotification): string {
  const actor = n.actor?.displayName ?? 'Someone';
  const where = n.channel ? (n.server ? `#${n.channel.name} in ${n.server.name}` : n.channel.name || 'a conversation') : (n.server?.name ?? '');
  const d = n.data as { action?: string; reason?: string | null; until?: string; kind?: string; message?: string; serverName?: string; status?: string };
  switch (n.type) {
    case 'mention':
      return `${actor} mentioned you${where ? ` in ${where}` : ''}`;
    case 'reply':
      return `${actor} replied to you${where ? ` in ${where}` : ''}`;
    case 'friend_request':
      return `${actor} sent you a friend request`;
    case 'friend_accept':
      return `You and ${actor} are now friends`;
    case 'server_invite':
      return `${actor} invited you to ${n.server?.name ?? 'a server'}`;
    case 'group_add':
      return `${actor} added you to ${n.channel?.name || 'a group'}`;
    case 'missed_call':
      return `You missed a call from ${actor}`;
    case 'announcement':
      return `New announcement${where ? ` in ${where}` : ''}`;
    case 'report_update':
      return d.message ?? 'Moderators reviewed your report.';
    case 'moderation': {
      const place = n.server?.name ?? d.serverName ?? 'a server';
      const why = d.reason ? ` Reason: ${d.reason}` : '';
      switch (d.action) {
        case 'warn':
          return `A moderator in ${place} sent you a warning.${why}`;
        case 'timeout':
          return `You’re timed out in ${place} until ${d.until ? new Date(d.until).toLocaleString() : 'later'}. You can read, but not send messages, react or speak.${why}`;
        case 'timeout_remove':
          return `Your timeout in ${place} ended early. You can talk again.`;
        case 'kick':
          return `You were removed from ${place}. You can rejoin with a new invite.${why}`;
        case 'ban':
          return `You were banned from ${place}.${why}`;
        case 'message_delete':
          return `A moderator in ${place} removed one of your messages.${why}`;
      }
      return d.message ?? 'There’s an update from moderators.';
    }
    default:
      return 'Something new';
  }
}

export function notificationIcon(n: AppNotification): IconName {
  switch (n.type) {
    case 'mention':
      return 'At';
    case 'reply':
      return 'ArrowBendUpLeft';
    case 'friend_request':
    case 'friend_accept':
      return 'UserPlus';
    case 'missed_call':
      return 'PhoneX';
    case 'moderation':
      return 'Gavel';
    case 'report_update':
      return 'Flag';
    case 'announcement':
      return 'Megaphone';
    default:
      return 'Bell';
  }
}
