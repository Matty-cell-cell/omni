import { router } from 'expo-router';
import { useState } from 'react';
import type { Id } from '@omni/shared';
import { api, errorMessage } from '@/lib/api';
import { MODERATION_PERMS, Permission, canAny, has, useServerPerms } from '@/lib/permissions';
import { isMuted, useStore } from '@/lib/store';
import { ActionList, Sheet, confirm, toast, type SheetAction } from '@/ui/overlays';
import { MuteSheet, NotificationLevelSheet } from '../common/MuteSheet';

export async function leaveServer(serverId: Id, name: string) {
  const ok = await confirm({ title: `Leave ${name}?`, body: 'You can rejoin later with an invite, unless the server is private and nobody invites you again.', confirmLabel: 'Leave', destructive: true });
  if (!ok) return false;
  try {
    await api('POST', `/servers/${serverId}/leave`);
    router.dismissTo('/');
    return true;
  } catch (e) {
    toast(errorMessage(e), 'error');
    return false;
  }
}

/** Long-press menu for a server: the things people do most, without opening settings. */
export function ServerActionsSheet({ serverId, visible, onClose }: { serverId: Id; visible: boolean; onClose: () => void }) {
  const server = useStore((s) => s.servers[serverId]);
  const meId = useStore((s) => s.me?.id);
  const muted = useStore((s) => isMuted(s.overrides, serverId));
  const perms = useServerPerms(serverId);
  const [sheet, setSheet] = useState<'mute' | 'level' | null>(null);
  if (!server) return null;
  const isOwner = server.ownerId === meId;
  const canManage = has(perms, Permission.MANAGE_SERVER) || has(perms, Permission.MANAGE_ROLES) || has(perms, Permission.MANAGE_CHANNELS) || canAny(perms, MODERATION_PERMS);
  const actions: SheetAction[] = [
    {
      label: 'Mark as read',
      icon: 'Check',
      onPress: () => void api('POST', `/servers/${serverId}/ack`).catch((e) => toast(errorMessage(e), 'error')),
    },
    { label: 'Invite people', icon: 'UserPlus', onPress: () => router.push(`/server/${serverId}/invite`), disabled: !has(perms, Permission.CREATE_INVITE) },
    { label: muted ? 'Unmute server' : 'Mute server', icon: muted ? 'Bell' : 'BellSlash', onPress: () => setSheet('mute') },
    { label: 'Notification settings', icon: 'BellSimple', onPress: () => setSheet('level') },
    { label: 'Members', icon: 'Users', onPress: () => router.push(`/server/${serverId}/members`) },
  ];
  if (canManage) actions.push({ label: 'Server settings', icon: 'Gear', onPress: () => router.push(`/server/${serverId}/settings`), testID: 'server-settings' });
  if (!isOwner) actions.push({ label: 'Report server', icon: 'Flag', onPress: () => router.push({ pathname: '/report', params: { type: 'server', id: serverId } }) });
  if (!isOwner) actions.push({ label: 'Leave server', icon: 'SignOut', destructive: true, onPress: () => void leaveServer(serverId, server.name), testID: 'leave-server' });
  return (
    <>
      <Sheet visible={visible && !sheet} onClose={onClose} title={server.name}>
        <ActionList actions={actions.filter((a) => !a.disabled)} onDone={() => (sheet ? undefined : onClose())} />
      </Sheet>
      <MuteSheet
        targetId={serverId}
        label={server.name}
        visible={sheet === 'mute'}
        onClose={() => {
          setSheet(null);
          onClose();
        }}
      />
      <NotificationLevelSheet
        targetId={serverId}
        label={server.name}
        defaultLevel={server.defaultNotifications}
        isServer
        visible={sheet === 'level'}
        onClose={() => {
          setSheet(null);
          onClose();
        }}
      />
    </>
  );
}
