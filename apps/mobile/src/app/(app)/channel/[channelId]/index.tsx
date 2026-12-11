import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { api, errorMessage } from '@/lib/api';
import { conversationTitle, otherRecipient } from '@/lib/derived';
import { useStore } from '@/lib/store';
import { joinVoice, useVoice } from '@/lib/voice';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Avatar, presenceLabel, usePresence } from '@/ui/Avatar';
import { confirm, toast } from '@/ui/overlays';
import { Button, Icon, IconButton, T, Touchable } from '@/ui/primitives';
import { Header } from '@/ui/Screen';
import { AgeGate } from '@/features/channel/AgeGate';
import { MissingChannel, useLoadedChannel } from '@/features/channel/useLoadedChannel';
import { ChatView } from '@/features/chat/ChatView';

function RequestBanner({ channelId }: { channelId: string }) {
  const { c } = useTheme();
  const ch = useStore((s) => s.channels[channelId]);
  const meId = useStore((s) => s.me?.id);
  const other = otherRecipient(ch, meId);
  const [busy, setBusy] = useState(false);
  if (!ch?.dm || ch.dm.accepted || !other) return null;
  const decide = async (kind: 'accept' | 'decline' | 'block') => {
    if (kind === 'block') {
      const ok = await confirm({ title: `Block ${other.displayName}?`, body: 'They won’t be able to message you or send you friend requests. They aren’t told.', confirmLabel: 'Block', destructive: true });
      if (!ok) return;
    }
    setBusy(true);
    try {
      if (kind === 'accept') await api('PATCH', `/users/@me/channels/${channelId}`, { accepted: true });
      else {
        await api('POST', `/users/@me/channels/${channelId}/decline`, { block: kind === 'block' });
        router.back();
      }
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ padding: space.lg, gap: space.md, backgroundColor: c.surface, borderBottomWidth: 1, borderColor: c.border }} testID="request-banner">
      <T v="smallStrong">Message request</T>
      <T v="small" tone="muted">
        {other.displayName} isn’t your friend. They won’t know you’ve seen this unless you reply. Links and media stay hidden until you accept.
      </T>
      <View style={{ flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' }}>
        <Button title="Accept" size="sm" onPress={() => void decide('accept')} loading={busy} testID="request-accept" />
        <Button title="Decline" size="sm" variant="secondary" onPress={() => void decide('decline')} disabled={busy} />
        <Button title="Block" size="sm" variant="dangerQuiet" onPress={() => void decide('block')} disabled={busy} />
        <Button title="Report" size="sm" variant="ghost" onPress={() => router.push({ pathname: '/report', params: { type: 'user', id: other.id } })} />
      </View>
    </View>
  );
}

function DmTitle({ channelId }: { channelId: string }) {
  const { c } = useTheme();
  const ch = useStore((s) => s.channels[channelId]);
  const meId = useStore((s) => s.me?.id);
  const users = useStore((s) => s.users);
  const other = otherRecipient(ch, meId);
  const status = usePresence(other?.id);
  const custom = useStore((s) => (other ? s.presences[other.id]?.customStatus : null));
  if (!ch) return null;
  const title = conversationTitle(ch, meId, users);
  const subtitle = other ? (custom?.text ? `${custom.emoji ? `${custom.emoji} ` : ''}${custom.text}` : presenceLabel(status)) : `${(ch.recipients ?? []).length} members`;
  return (
    <Touchable
      onPress={() => (other ? router.push(`/user/${other.id}`) : router.push(`/channel/${channelId}/info`))}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${subtitle}. Open details`}
      style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm }}
    >
      {other ? <Avatar user={users[other.id] ?? other} size={32} presence={status} ringColor={c.bg} /> : <Icon name="UsersThree" size={26} color={c.textMuted} />}
      <View style={{ flex: 1 }}>
        <T v="heading" numberOfLines={1} testID="chat-title">
          {title}
        </T>
        <T v="caption" tone="muted" numberOfLines={1}>
          {subtitle}
        </T>
      </View>
    </Touchable>
  );
}

export default function ChannelScreen() {
  const { channelId, message } = useLocalSearchParams<{ channelId: string; message?: string }>();
  const { c } = useTheme();
  const { ch, pending } = useLoadedChannel(channelId);
  const parent = useStore((s) => (ch?.parentId ? s.channels[ch.parentId] : undefined));
  const server = useStore((s) => (ch?.serverId ? s.servers[ch.serverId] : undefined));
  const meId = useStore((s) => s.me?.id);
  const users = useStore((s) => s.users);
  const inCall = useVoice((s) => s.channelId === channelId && s.status !== 'idle');
  const callActive = useStore((s) => Object.values(s.voiceStates).some((v) => v.channelId === channelId));

  if (!ch) return <MissingChannel pending={pending} />;

  const isPrivate = !ch.serverId;
  const call = async (video: boolean) => {
    if (inCall) return router.push(`/voice/${channelId}`);
    await joinVoice(channelId, { ring: !callActive });
    if (video) {
      const { toggleCamera } = await import('@/lib/voice');
      void toggleCamera();
    }
    router.push(`/voice/${channelId}`);
  };

  const right = isPrivate ? (
    <>
      <IconButton name="Phone" label={callActive ? 'Join call' : 'Start a voice call'} onPress={() => void call(false)} color={callActive ? c.success : c.text} testID="start-call" />
      <IconButton name="VideoCamera" label="Start a video call" onPress={() => void call(true)} color={c.text} />
      <IconButton name="DotsThreeVertical" label="Conversation details" onPress={() => router.push(`/channel/${channelId}/info`)} color={c.text} testID="chat-info" />
    </>
  ) : (
    <>
      <IconButton name="PushPin" label="Pinned messages" onPress={() => router.push(`/channel/${channelId}/pins`)} color={c.text} testID="open-pins" />
      <IconButton name="MagnifyingGlass" label="Search" onPress={() => router.push({ pathname: '/server/[serverId]/search', params: { serverId: ch.serverId!, channelId } })} color={c.text} />
      <IconButton name="DotsThreeVertical" label="Channel details" onPress={() => router.push(`/channel/${channelId}/info`)} color={c.text} testID="chat-info" />
    </>
  );

  const placeholder = isPrivate ? `Message ${conversationTitle(ch, meId, users)}` : ch.type === 'thread' ? `Reply in ${ch.name}` : `Message #${ch.name}`;

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }} testID="channel-screen">
      {isPrivate ? (
        <Header center={<DmTitle channelId={channelId} />} right={right} />
      ) : (
        <Header
          title={ch.type === 'thread' ? ch.name : `${ch.name}`}
          subtitle={ch.type === 'thread' ? (parent ? `in ${parent.name}` : null) : ch.topic ? ch.topic.split('\n')[0] : (server?.name ?? null)}
          right={right}
          titleTestID="chat-title"
        />
      )}
      <RequestBanner channelId={channelId} />
      <AgeGate channel={ch}>
        <ChatView channelId={channelId} focusMessageId={message ?? null} placeholder={placeholder} />
      </AgeGate>
    </View>
  );
}
