import { router } from 'expo-router';
import { memo, useMemo, useState } from 'react';
import { SectionList, View } from 'react-native';
import { compareIds, type Channel } from '@omni/shared';
import { api, errorMessage } from '@/lib/api';
import { conversationTitle, otherRecipient, useMessagesBadge, visiblePrivateChannels } from '@/lib/derived';
import { shortAgo } from '@/lib/format';
import { isMuted, isUnread, useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Avatar, presenceLabel, usePresence } from '@/ui/Avatar';
import { ActionList, Sheet, confirm, toast, type SheetAction } from '@/ui/overlays';
import { Badge, Button, EmptyState, Icon, IconButton, T, Touchable } from '@/ui/primitives';
import { Header } from '@/ui/Screen';
import { MuteSheet } from '@/features/common/MuteSheet';
import { GroupIcon } from '@/features/social/GroupIcon';

const ConversationRow = memo(function ConversationRow({ ch, onLongPress }: { ch: Channel; onLongPress: (ch: Channel) => void }) {
  const { c } = useTheme();
  const meId = useStore((s) => s.me?.id);
  const users = useStore((s) => s.users);
  const rs = useStore((s) => s.readStates[ch.id]);
  const muted = useStore((s) => isMuted(s.overrides, ch.id));
  const other = otherRecipient(ch, meId);
  const status = usePresence(other?.id);
  const custom = useStore((s) => (other ? s.presences[other.id]?.customStatus : null));
  const inCall = useStore((s) => Object.values(s.voiceStates).some((v) => v.channelId === ch.id));
  const unread = !muted && isUnread(ch, rs);
  const title = conversationTitle(ch, meId, users);
  const subtitle = inCall
    ? 'Call in progress'
    : other
      ? custom?.text
        ? `${custom.emoji ? `${custom.emoji} ` : ''}${custom.text}`
        : presenceLabel(status)
      : `${(ch.recipients ?? []).length} members`;
  return (
    <Touchable
      onPress={() => router.push(`/channel/${ch.id}`)}
      onLongPress={() => onLongPress(ch)}
      delayLongPress={350}
      accessibilityRole="button"
      accessibilityLabel={`${title}${unread ? ', unread' : ''}${muted ? ', muted' : ''}`}
      testID={`conversation-${title}`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.sm + 2 }}
    >
      <View style={{ position: 'absolute', left: 0, width: 4, height: unread ? 20 : 0, borderTopRightRadius: 3, borderBottomRightRadius: 3, backgroundColor: c.text }} />
      {other ? <Avatar user={users[other.id] ?? other} size={48} presence={status} ringColor={c.bg} /> : <GroupIcon ch={ch} size={48} />}
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <T v={unread ? 'bodyStrong' : 'body'} numberOfLines={1} style={{ flex: 1, color: muted ? c.textMuted : c.text }}>
            {title}
          </T>
          {ch.lastMessageAt ? (
            <T v="caption" tone={unread ? 'default' : 'faint'}>
              {shortAgo(ch.lastMessageAt)}
            </T>
          ) : null}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
          {inCall ? <Icon name="Phone" size={14} color={c.success} /> : null}
          <T v="small" tone={inCall ? 'success' : 'muted'} numberOfLines={1} style={{ flex: 1 }}>
            {subtitle}
          </T>
          {muted ? <Icon name="BellSlash" size={14} color={c.textFaint} /> : null}
          {ch.dm?.pinned ? <Icon name="PushPin" size={14} color={c.textFaint} /> : null}
          {rs?.mentionCount ? <Badge count={rs.mentionCount} tone="danger" /> : null}
        </View>
      </View>
    </Touchable>
  );
});

export default function MessagesTab() {
  const { c } = useTheme();
  const ids = useStore((s) => s.privateChannelIds);
  const channels = useStore((s) => s.channels);
  const meId = useStore((s) => s.me?.id);
  const badge = useMessagesBadge();
  const [menu, setMenu] = useState<Channel | null>(null);
  const [muteFor, setMuteFor] = useState<Channel | null>(null);

  const sections = useMemo(() => {
    const list = visiblePrivateChannels({ privateChannelIds: ids, channels }).filter((ch) => ch.dm?.accepted !== false);
    const byRecent = (a: Channel, b: Channel) => compareIds(b.lastMessageId ?? b.id, a.lastMessageId ?? a.id);
    const pinned = list.filter((ch) => ch.dm?.pinned).sort(byRecent);
    const rest = list.filter((ch) => !ch.dm?.pinned).sort(byRecent);
    const out = [];
    if (pinned.length) out.push({ key: 'pinned', title: 'Pinned', data: pinned });
    if (rest.length) out.push({ key: 'recent', title: pinned.length ? 'Recent' : null, data: rest });
    return out;
  }, [ids, channels]);

  const menuActions = (ch: Channel): SheetAction[] => {
    const users = useStore.getState().users;
    const title = conversationTitle(ch, meId, users);
    const muted = isMuted(useStore.getState().overrides, ch.id);
    const acts: SheetAction[] = [
      { label: 'Mark as read', icon: 'Check', onPress: () => void api('POST', `/channels/${ch.id}/ack`, { messageId: ch.lastMessageId }).catch((e) => toast(errorMessage(e), 'error')) },
      {
        label: ch.dm?.pinned ? 'Unpin conversation' : 'Pin conversation',
        icon: 'PushPin',
        onPress: () => void api('PATCH', `/users/@me/channels/${ch.id}`, { pinned: !ch.dm?.pinned }).catch((e) => toast(errorMessage(e), 'error')),
      },
      { label: muted ? 'Unmute' : 'Mute', icon: muted ? 'Bell' : 'BellSlash', onPress: () => setMuteFor(ch) },
      {
        label: 'Close conversation',
        icon: 'X',
        onPress: () => void api('PATCH', `/users/@me/channels/${ch.id}`, { hidden: true }).then(() => toast(`Closed. It comes back if ${title} writes.`)).catch((e) => toast(errorMessage(e), 'error')),
      },
    ];
    if (ch.type === 'group')
      acts.push({
        label: 'Leave group',
        icon: 'SignOut',
        destructive: true,
        onPress: async () => {
          if (!(await confirm({ title: `Leave ${title}?`, body: 'You won’t get messages from this group unless someone adds you again.', confirmLabel: 'Leave', destructive: true }))) return;
          await api('DELETE', `/channels/${ch.id}/recipients/${meId}`).catch((e) => toast(errorMessage(e), 'error'));
        },
      });
    return acts;
  };

  const requests = badge.requests;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }} testID="messages-tab">
      <Header
        large
        title="Messages"
        right={
          <>
            <IconButton name="Users" label="Friends" onPress={() => router.push('/friends')} color={c.text} testID="open-friends" />
            <IconButton name="NotePencil" label="New message" onPress={() => router.push('/new-message')} color={c.text} testID="new-message" />
          </>
        }
      />
      <SectionList
        sections={sections}
        keyExtractor={(ch) => ch.id}
        stickySectionHeadersEnabled={false}
        ListHeaderComponent={
          requests ? (
            <Touchable onPress={() => router.push('/requests')} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, borderBottomWidth: 1, borderColor: c.border }} testID="open-requests">
              <View style={{ width: 48, alignItems: 'center' }}>
                <Icon name="Envelope" size={24} color={c.text} />
              </View>
              <T v="bodyStrong" style={{ flex: 1 }}>
                Requests
              </T>
              <Badge count={requests} tone="accent" />
              <Icon name="CaretRight" size={16} color={c.textFaint} />
            </Touchable>
          ) : undefined
        }
        renderSectionHeader={({ section }) =>
          section.title ? (
            <T v="label" style={{ textTransform: 'uppercase', paddingHorizontal: space.lg, paddingTop: space.lg, paddingBottom: space.xs }}>
              {section.title}
            </T>
          ) : null
        }
        renderItem={({ item }) => <ConversationRow ch={item} onLongPress={setMenu} />}
        ListEmptyComponent={
          <EmptyState
            icon="ChatsCircle"
            title="No conversations yet"
            body="Message a friend, or start a group with a few people. Conversations are private to the people in them."
            action={
              <View style={{ gap: space.sm, width: 260 }}>
                <Button title="New message" onPress={() => router.push('/new-message')} />
                <Button title="Add a friend" variant="secondary" onPress={() => router.push('/friends?add=1')} />
              </View>
            }
          />
        }
        contentContainerStyle={sections.length ? { paddingBottom: space.xl } : { flexGrow: 1 }}
      />
      <Sheet visible={!!menu} onClose={() => setMenu(null)} title={menu ? conversationTitle(menu, meId, useStore.getState().users) : undefined}>
        {menu ? <ActionList actions={menuActions(menu)} onDone={() => setMenu(null)} /> : null}
      </Sheet>
      {muteFor ? <MuteSheet targetId={muteFor.id} label={conversationTitle(muteFor, meId, useStore.getState().users)} visible onClose={() => setMuteFor(null)} /> : null}
    </View>
  );
}
