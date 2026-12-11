import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Limits, Permission, has, type Channel } from '@omni/shared';
import { api, errorMessage, mediaUrl } from '@/lib/api';
import { conversationTitle, otherRecipient } from '@/lib/derived';
import { useChannelPerms } from '@/lib/permissions';
import { isMuted, useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Avatar } from '@/ui/Avatar';
import { confirm, toast } from '@/ui/overlays';
import { Button, Field, Icon, IconButton, Row, Section, T } from '@/ui/primitives';
import { FormColumn, Header, Screen } from '@/ui/Screen';
import { MuteSheet, NotificationLevelSheet } from '@/features/common/MuteSheet';
import { ImageField } from '@/features/common/ImageUpload';
import { GroupIcon } from '@/features/social/GroupIcon';
import { CHANNEL_ICON, CHANNEL_TYPE_LABEL } from '@/features/channel/meta';
import { Markdown } from '@/features/chat/Markdown';

function GroupEditor({ ch }: { ch: Channel }) {
  const [name, setName] = useState(ch.name);
  const [busy, setBusy] = useState(false);
  const save = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      await api('PATCH', `/channels/${ch.id}`, body);
      toast('Saved');
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormColumn style={{ paddingTop: space.lg }}>
      <Field label="Group name" value={name} onChangeText={setName} maxLength={100} placeholder="Name this group" testID="group-name" />
      {name !== ch.name ? <Button title="Save name" size="sm" loading={busy} onPress={() => void save({ name: name.trim() })} testID="group-save" /> : null}
    </FormColumn>
  );
}

export default function ChannelInfo() {
  const { channelId } = useLocalSearchParams<{ channelId: string }>();
  const { c } = useTheme();
  const ch = useStore((s) => s.channels[channelId]);
  const meId = useStore((s) => s.me?.id);
  const users = useStore((s) => s.users);
  const server = useStore((s) => (ch?.serverId ? s.servers[ch.serverId] : undefined));
  const muted = useStore((s) => isMuted(s.overrides, channelId));
  const relationships = useStore((s) => s.relationships);
  const perms = useChannelPerms(channelId);
  const [sheet, setSheet] = useState<'mute' | 'level' | null>(null);
  if (!ch) return null;
  const title = conversationTitle(ch, meId, users);
  const other = otherRecipient(ch, meId);
  const isGroup = ch.type === 'group';
  const owner = isGroup && ch.ownerId === meId;
  const blocked = other ? relationships[other.id]?.type === 'blocked' : false;

  return (
    <Screen scroll>
      <Header title={ch.serverId ? 'Channel details' : isGroup ? 'Group details' : 'Conversation'} />
      <View style={{ alignItems: 'center', paddingTop: space.xl, gap: space.sm, paddingHorizontal: space.lg }}>
        {other ? (
          <Avatar user={users[other.id] ?? other} size={72} presence />
        ) : isGroup ? (
          <ImageField
            purpose="group_icon"
            url={mediaUrl(ch.iconUrl)}
            label="Group picture"
            shape="circle"
            size={72}
            onChange={(v) => void api('PATCH', `/channels/${ch.id}`, { iconKey: v?.key ?? null }).catch((e) => toast(errorMessage(e), 'error'))}
            fallback={<GroupIcon ch={ch} size={72} />}
          />
        ) : (
          <Icon name={CHANNEL_ICON[ch.type]} size={40} color={c.textMuted} />
        )}
        <T v="title" style={{ textAlign: 'center' }}>
          {ch.serverId ? ch.name : title}
        </T>
        <T v="small" tone="muted">
          {ch.serverId ? `${CHANNEL_TYPE_LABEL[ch.type]} in ${server?.name ?? 'a server'}` : other ? `@${other.username}` : `${(ch.recipients ?? []).length} members`}
        </T>
        {ch.topic ? <Markdown content={ch.topic} muted /> : null}
      </View>
      {isGroup ? <GroupEditor ch={ch} /> : null}
      <Section>
        {ch.type !== 'voice' && ch.type !== 'forum' && ch.type !== 'media' ? <Row icon="PushPin" title="Pinned messages" onPress={() => router.push(`/channel/${channelId}/pins`)} chevron /> : null}
        {ch.serverId ? <Row icon="MagnifyingGlass" title="Search" onPress={() => router.push({ pathname: '/server/[serverId]/search', params: { serverId: ch.serverId!, channelId } })} chevron /> : null}
        <Row icon={muted ? 'BellSlash' : 'Bell'} title={muted ? 'Unmute' : 'Mute'} onPress={() => setSheet('mute')} chevron />
        {ch.serverId ? <Row icon="BellSimple" title="Notification settings" onPress={() => setSheet('level')} chevron /> : null}
        {other ? <Row icon="User" title="View profile" onPress={() => router.push(`/user/${other.id}`)} chevron /> : null}
        {ch.type === 'thread' && ch.thread && has(perms, Permission.MANAGE_MESSAGES) ? (
          <>
            <Row icon="Lock" title={ch.thread.locked ? 'Unlock post' : 'Lock post'} subtitle={ch.thread.locked ? null : 'Only moderators can reply while it’s locked.'} onPress={() => void api('PATCH', `/channels/${channelId}`, { locked: !ch.thread!.locked }).catch((e) => toast(errorMessage(e), 'error'))} testID="thread-lock" />
            <Row icon="PushPin" title={ch.thread.pinned ? 'Unpin from the top' : 'Pin to the top'} onPress={() => void api('PATCH', `/channels/${channelId}`, { pinned: !ch.thread!.pinned }).catch((e) => toast(errorMessage(e), 'error'))} />
          </>
        ) : null}
        {ch.serverId && ch.type !== 'thread' && has(perms, Permission.MANAGE_CHANNELS) ? <Row icon="Gear" title="Edit channel" onPress={() => router.push(`/channel/${channelId}/settings`)} chevron testID="edit-channel" /> : null}
        {ch.serverId && has(perms, Permission.CREATE_INVITE) ? <Row icon="UserPlus" title="Invite people" onPress={() => router.push({ pathname: '/server/[serverId]/invite', params: { serverId: ch.serverId!, channelId } })} chevron last /> : <View />}
      </Section>
      {isGroup ? (
        <Section label={`Members · ${(ch.recipients ?? []).length} of ${Limits.groupMembersMax}`}>
          {(ch.recipients ?? []).map((u, i, all) => (
            <Row
              key={u.id}
              title={users[u.id]?.displayName ?? u.displayName}
              subtitle={`@${u.username}${u.id === ch.ownerId ? '  ·  Owner' : ''}`}
              leading={<Avatar user={users[u.id] ?? u} size={36} presence />}
              onPress={() => router.push(`/user/${u.id}`)}
              trailingPressable
              trailing={
                owner && u.id !== meId ? (
                  <IconButton
                    name="UserMinus"
                    label={`Remove ${u.displayName}`}
                    color={c.textMuted}
                    onPress={async () => {
                      if (!(await confirm({ title: `Remove ${u.displayName}?`, confirmLabel: 'Remove', destructive: true }))) return;
                      await api('DELETE', `/channels/${channelId}/recipients/${u.id}`).catch((e) => toast(errorMessage(e), 'error'));
                    }}
                  />
                ) : undefined
              }
              last={i === all.length - 1 && (ch.recipients ?? []).length >= Limits.groupMembersMax}
            />
          ))}
          {(ch.recipients ?? []).length < Limits.groupMembersMax ? <Row icon="UserPlus" title="Add people" onPress={() => router.push({ pathname: '/new-message', params: { addTo: channelId } })} last testID="group-add" /> : <View />}
        </Section>
      ) : null}
      <Section>
        {isGroup ? (
          <Row
            icon="SignOut"
            title="Leave group"
            destructive
            last
            onPress={async () => {
              if (!(await confirm({ title: `Leave ${title}?`, body: owner ? 'Someone else will become the owner.' : undefined, confirmLabel: 'Leave', destructive: true }))) return;
              try {
                await api('DELETE', `/channels/${channelId}/recipients/${meId}`);
                router.dismissTo('/messages');
              } catch (e) {
                toast(errorMessage(e), 'error');
              }
            }}
          />
        ) : other ? (
          <>
            <Row
              icon="Prohibit"
              title={blocked ? `Unblock ${other.displayName}` : `Block ${other.displayName}`}
              destructive={!blocked}
              onPress={async () => {
                if (blocked) {
                  await api('DELETE', `/relationships/${other.id}`).catch((e) => toast(errorMessage(e), 'error'));
                  return;
                }
                if (!(await confirm({ title: `Block ${other.displayName}?`, body: 'They can’t message you, call you or send friend requests. They aren’t told.', confirmLabel: 'Block', destructive: true }))) return;
                await api('PUT', `/relationships/${other.id}`, { type: 'blocked' }).catch((e) => toast(errorMessage(e), 'error'));
              }}
            />
            <Row icon="Flag" title="Report" destructive last onPress={() => router.push({ pathname: '/report', params: { type: 'user', id: other.id } })} />
          </>
        ) : (
          <View />
        )}
      </Section>
      <MuteSheet targetId={channelId} label={ch.serverId ? `#${ch.name}` : title} visible={sheet === 'mute'} onClose={() => setSheet(null)} />
      {server ? <NotificationLevelSheet targetId={channelId} label={`#${ch.name}`} defaultLevel={server.defaultNotifications} visible={sheet === 'level'} onClose={() => setSheet(null)} /> : null}
    </Screen>
  );
}
