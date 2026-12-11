import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { SectionList, View } from 'react-native';
import type { Channel, Id } from '@omni/shared';
import { api, errorMessage, mediaUrl } from '@/lib/api';
import { useServerChannelSections } from '@/lib/derived';
import { Permission, has, useServerPerms, useChannelPerms } from '@/lib/permissions';
import { localPrefs } from '@/lib/storage';
import { isMuted, isUnread, useStore } from '@/lib/store';
import { useVoice } from '@/lib/voice';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Avatar } from '@/ui/Avatar';
import { ActionList, Sheet, toast, type SheetAction } from '@/ui/overlays';
import { Badge, EmptyState, Icon, IconButton, T, Touchable } from '@/ui/primitives';
import { Header } from '@/ui/Screen';
import { MuteSheet, NotificationLevelSheet } from '@/features/common/MuteSheet';
import { CHANNEL_ICON, channelHref, isPrivateChannel } from '@/features/channel/meta';
import { ServerActionsSheet } from '@/features/server/ServerActions';
import { count } from '@/lib/format';

const VoiceMembers = memo(function VoiceMembers({ channelId }: { channelId: Id }) {
  const { c } = useTheme();
  const voiceStates = useStore((s) => s.voiceStates);
  const users = useStore((s) => s.users);
  const speaking = useVoice((s) => (s.channelId === channelId ? s.participants : null));
  const list = useMemo(() => Object.values(voiceStates).filter((v) => v.channelId === channelId).sort((a, b) => a.joinedAt.localeCompare(b.joinedAt)), [voiceStates, channelId]);
  if (!list.length) return null;
  return (
    <View style={{ paddingLeft: 52, paddingRight: space.lg, paddingBottom: space.xs, gap: 2 }}>
      {list.map((v) => {
        const u = users[v.userId];
        const talking = !!speaking?.[v.userId]?.speaking;
        return (
          <View key={v.userId} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 30 }}>
            <View style={{ borderRadius: 13, borderWidth: 2, borderColor: talking ? c.success : 'transparent' }}>
              {u ? <Avatar user={u} size={22} /> : null}
            </View>
            <T v="small" tone="muted" numberOfLines={1} style={{ flex: 1 }}>
              {u?.displayName ?? 'Someone'}
            </T>
            {v.video ? <Icon name="VideoCamera" size={15} color={c.textMuted} /> : null}
            {v.screen ? <Icon name="Monitor" size={15} color={c.textMuted} /> : null}
            {v.selfMute || v.serverMute ? <Icon name="MicrophoneSlash" size={15} color={v.serverMute ? c.danger : c.textFaint} /> : null}
            {v.selfDeaf || v.serverDeaf ? <Icon name="SpeakerSlash" size={15} color={v.serverDeaf ? c.danger : c.textFaint} /> : null}
          </View>
        );
      })}
    </View>
  );
});

const ChannelRow = memo(function ChannelRow({ ch, onLongPress }: { ch: Channel; onLongPress: (ch: Channel) => void }) {
  const { c } = useTheme();
  const rs = useStore((s) => s.readStates[ch.id]);
  const muted = useStore((s) => isMuted(s.overrides, ch.id) || (ch.serverId ? isMuted(s.overrides, ch.serverId) : false));
  const inThisVoice = useVoice((s) => s.channelId === ch.id && s.status !== 'idle');
  const unread = ch.type !== 'voice' && !muted && isUnread(ch, rs);
  const mentions = rs?.mentionCount ?? 0;
  const color = unread || mentions ? c.text : muted ? c.textFaint : c.textMuted;
  return (
    <View>
      <Touchable
        onPress={() => router.push(channelHref(ch) as never)}
        onLongPress={() => onLongPress(ch)}
        delayLongPress={350}
        accessibilityRole="button"
        accessibilityLabel={`${ch.name}, ${ch.type === 'voice' ? 'voice channel' : ch.type}${unread ? ', unread' : ''}${mentions ? `, ${mentions} mentions` : ''}${muted ? ', muted' : ''}`}
        testID={`channel-row-${ch.name}`}
        style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, minHeight: 44 }}
      >
        <View style={{ position: 'absolute', left: 0, width: 4, height: unread ? 16 : 0, borderTopRightRadius: 3, borderBottomRightRadius: 3, backgroundColor: c.text }} />
        <View style={{ width: 24, alignItems: 'center' }}>
          <Icon name={CHANNEL_ICON[ch.type]} size={20} color={inThisVoice ? c.success : color} />
        </View>
        <T v={unread ? 'bodyStrong' : 'body'} numberOfLines={1} style={{ flex: 1, color: inThisVoice ? c.success : color }}>
          {ch.name}
        </T>
        {isPrivateChannel(ch) ? <Icon name="LockSimple" size={14} color={c.textFaint} /> : null}
        {ch.ageRestricted ? <T v="caption" tone="faint">18+</T> : null}
        {muted ? <Icon name="BellSlash" size={14} color={c.textFaint} /> : null}
        {mentions ? <Badge count={mentions} tone="danger" /> : null}
      </Touchable>
      {ch.type === 'voice' ? <VoiceMembers channelId={ch.id} /> : null}
    </View>
  );
});

function ChannelSheet({ ch, onClose }: { ch: Channel; onClose: () => void }) {
  const perms = useChannelPerms(ch.id);
  const server = useStore((s) => (ch.serverId ? s.servers[ch.serverId] : undefined));
  const muted = useStore((s) => isMuted(s.overrides, ch.id));
  const [sub, setSub] = useState<'mute' | 'level' | null>(null);
  const [hidden, setHidden] = useState(false);
  const actions: SheetAction[] = [];
  if (ch.type !== 'voice') {
    actions.push({
      label: 'Mark as read',
      icon: 'Check',
      onPress: () => void api('POST', `/channels/${ch.id}/ack`, { messageId: ch.lastMessageId }).catch((e) => toast(errorMessage(e), 'error')),
    });
    actions.push({ label: muted ? 'Unmute channel' : 'Mute channel', icon: muted ? 'Bell' : 'BellSlash', onPress: () => setSub('mute') });
    actions.push({ label: 'Notification settings', icon: 'BellSimple', onPress: () => setSub('level') });
  }
  // Actions that don't open another sheet finish the menu.
  for (const a of actions) if (!a.label.includes('Mute') && !a.label.includes('mute') && a.label !== 'Notification settings') {
    const run = a.onPress;
    a.onPress = () => {
      run();
      onClose();
    };
  }
  if (has(perms, Permission.CREATE_INVITE)) actions.push({ label: 'Invite people', icon: 'UserPlus', onPress: () => router.push({ pathname: '/server/[serverId]/invite', params: { serverId: ch.serverId!, channelId: ch.id } }) });
  if (has(perms, Permission.MANAGE_CHANNELS)) actions.push({ label: 'Edit channel', icon: 'PencilSimple', onPress: () => router.push(`/channel/${ch.id}/settings`), testID: 'edit-channel' });
  const last = actions.findIndex((a) => a.label === 'Invite people' || a.label === 'Edit channel');
  if (last >= 0)
    for (const a of actions.slice(last)) {
      const run = a.onPress;
      a.onPress = () => {
        run();
        onClose();
      };
    }
  const done = () => {
    setSub(null);
    onClose();
  };
  return (
    <>
      <Sheet visible={!sub && !hidden} onClose={onClose} title={ch.name}>
        <ActionList actions={actions} onDone={() => setHidden(true)} />
      </Sheet>
      <MuteSheet targetId={ch.id} label={`#${ch.name}`} visible={sub === 'mute'} onClose={done} />
      <NotificationLevelSheet targetId={ch.id} label={`#${ch.name}`} defaultLevel={server?.defaultNotifications ?? 'mentions'} visible={sub === 'level'} onClose={done} />
    </>
  );
}

export default function ServerScreen() {
  const { serverId } = useLocalSearchParams<{ serverId: string }>();
  const { c } = useTheme();
  const server = useStore((s) => s.servers[serverId]);
  const sections = useServerChannelSections(serverId);
  const perms = useServerPerms(serverId);
  const [menu, setMenu] = useState(false);
  const [channelMenu, setChannelMenu] = useState<Channel | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  useEffect(() => {
    void localPrefs.get(`collapsed:${serverId}`).then((raw) => raw && setCollapsed(JSON.parse(raw) as Record<string, boolean>));
  }, [serverId]);

  const toggle = useCallback(
    (id: string) => {
      setCollapsed((prev) => {
        const next = { ...prev, [id]: !prev[id] };
        void localPrefs.set(`collapsed:${serverId}`, JSON.stringify(next));
        return next;
      });
    },
    [serverId],
  );

  const data = useMemo(
    () =>
      sections
        .filter((s) => s.category || s.channels.length)
        .map((s) => {
          const key = s.category?.id ?? 'none';
          // A collapsed category still shows channels with something new in them.
          const st = useStore.getState();
          const list = collapsed[key] ? s.channels.filter((ch) => (st.readStates[ch.id]?.mentionCount ?? 0) > 0 || st.voiceStates && Object.values(st.voiceStates).some((v) => v.channelId === ch.id)) : s.channels;
          return { key, title: s.category?.name ?? null, data: list, total: s.channels.length };
        }),
    [sections, collapsed],
  );

  if (!server) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <Header title="Server" />
        <EmptyState icon="Prohibit" title="You’re not in this server" body="It may have been deleted, or you may have left or been removed." />
      </View>
    );
  }

  const canManageChannels = has(perms, Permission.MANAGE_CHANNELS);
  const empty = data.every((s) => s.total === 0);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }} testID="server-screen">
      <Header
        title={server.name}
        subtitle={count(server.memberCount, 'member')}
        titleTestID="server-title"
        right={
          <>
            <IconButton name="MagnifyingGlass" label="Search this server" onPress={() => router.push(`/server/${serverId}/search`)} color={c.text} />
            <IconButton name="Users" label="Members" onPress={() => router.push(`/server/${serverId}/members`)} color={c.text} />
            <IconButton name="DotsThreeVertical" label="Server options" onPress={() => setMenu(true)} color={c.text} testID="server-menu" />
          </>
        }
      />
      <SectionList
        sections={data}
        keyExtractor={(ch) => ch.id}
        stickySectionHeadersEnabled={false}
        ListHeaderComponent={
          <View>
            {server.bannerUrl ? <Image source={{ uri: mediaUrl(server.bannerUrl)! }} style={{ height: 112, backgroundColor: c.surface2 }} contentFit="cover" accessibilityIgnoresInvertColors /> : null}
            {server.invitesPaused && has(perms, Permission.MANAGE_SERVER) ? (
              <Touchable onPress={() => router.push(`/server/${serverId}/settings/safety`)} style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center', padding: space.md, paddingHorizontal: space.lg, backgroundColor: c.surface2 }}>
                <Icon name="ShieldWarning" size={18} color={c.warning} />
                <T v="small" style={{ flex: 1 }}>
                  Invites are paused. New people can’t join until you resume them.
                </T>
                <Icon name="CaretRight" size={16} color={c.textMuted} />
              </Touchable>
            ) : null}
            {canManageChannels ? (
              <Touchable
                onPress={() => router.push(`/server/${serverId}/new-channel`)}
                accessibilityRole="button"
                style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, minHeight: 44, marginTop: space.sm }}
                testID="new-channel"
              >
                <View style={{ width: 24, alignItems: 'center' }}>
                  <Icon name="Plus" size={20} color={c.accentInk} />
                </View>
                <T v="body" tone="accent">
                  New channel
                </T>
              </Touchable>
            ) : null}
          </View>
        }
        renderSectionHeader={({ section }) =>
          section.title ? (
            <Touchable
              onPress={() => toggle(section.key)}
              accessibilityRole="button"
              accessibilityState={{ expanded: !collapsed[section.key] }}
              accessibilityLabel={`${section.title} category`}
              style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.lg, paddingTop: space.lg, paddingBottom: space.xs }}
            >
              <T v="label" style={{ textTransform: 'uppercase', flex: 1 }} numberOfLines={1}>
                {section.title}
              </T>
              <Icon name={collapsed[section.key] ? 'CaretRight' : 'CaretDown'} size={14} color={c.textFaint} />
            </Touchable>
          ) : (
            <View style={{ height: space.sm }} />
          )
        }
        renderItem={({ item }) => <ChannelRow ch={item} onLongPress={setChannelMenu} />}
        ListFooterComponent={
          empty ? (
            <EmptyState icon="Hash" title="No channels you can see" body={canManageChannels ? 'Create a channel to get the conversation going.' : 'The people who run this server haven’t given you access to any channels yet.'} />
          ) : (
            <View style={{ height: space.xxl }} />
          )
        }
      />
      <ServerActionsSheet serverId={serverId} visible={menu} onClose={() => setMenu(false)} />
      {channelMenu ? <ChannelSheet ch={channelMenu} onClose={() => setChannelMenu(null)} /> : null}
    </View>
  );
}
