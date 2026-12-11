import type { Channel } from '@omni/shared';
import { api, errorMessage } from '@/lib/api';
import { applyDispatch } from '@/lib/store';
import { toast } from '@/ui/overlays';

/** Opens (or reuses) the 1:1 conversation with someone. The server applies their DM policy. */
export async function openDm(userId: string): Promise<Channel | null> {
  try {
    const ch = await api<Channel>('POST', '/users/@me/channels', { recipientIds: [userId] });
    applyDispatch('CHANNEL_CREATE', ch);
    return ch;
  } catch (e) {
    toast(errorMessage(e), 'error');
    return null;
  }
}
