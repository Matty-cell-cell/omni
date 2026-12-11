import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Platform, ScrollView, View, useWindowDimensions } from 'react-native';
import { Permission, has, type Id, type VoiceState } from '@omni/shared';
import { api, errorMessage } from '@/lib/api';
import { conversationTitle } from '@/lib/derived';
import { useChannelPerms } from '@/lib/permissions';
import { useStore } from '@/lib/store';
import {
  SCREEN_SHARE_SUPPORTED,
  clearVoiceError,
  flipCamera,
  joinVoice,
  leaveVoice,
  listAudioOutputs,
  pickAudioOutput,
  selectAudioOutput,
  setUserVolume,
  toggleCamera,
  toggleDeafen,
  toggleMute,
  toggleScreen,
  useVoice,
  type VoiceParticipant,
} from '@/lib/voice';
import { useTheme, withAlpha } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { Avatar } from '@/ui/Avatar';
import type { IconName } from '@/ui/icons';
import { ActionList, Sheet, toast, type SheetAction } from '@/ui/overlays';
import { Banner, Button, Icon, IconButton, T, Touchable } from '@/ui/primitives';
import { Header } from '@/ui/Screen';
import { VideoTile } from '@/features/voice/VideoTile';
import { MissingChannel, useLoadedChannel } from '@/features/channel/useLoadedChannel';
import { voiceStatusText } from '@/features/voice/VoiceStrip';

function Control({ icon, label, onPress, active, danger, disabled, testID }: { icon: IconName; label: string; onPress: () => void; active?: boolean; danger?: boolean; disabled?: boolean; testID?: string }) {
  const { c } = useTheme();
  const bg = danger ? c.danger : active ? c.text : c.surface2;
  const fg = danger ? (c.isDark ? '#1A0705' : '#fff') : active ? c.bg : c.text;
  return (
    <View style={{ alignItems: 'center', gap: 4, opacity: disabled ? 0.4 : 1 }}>
      <Touchable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: !!active, disabled }} testID={testID} style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={24} color={fg} weight={active || danger ? 'fill' : 'regular'} />
      </Touchable>
      <T v="caption" tone="muted" style={{ fontSize: 11 }} numberOfLines={1}>
        {label}
      </T>
    </View>
  );
}

function Tile({ userId, state, live, width, height, onPress, local }: { userId: Id; state: VoiceState | undefined; live: VoiceParticipant | undefined; width: number; height: number; onPress: () => void; local: boolean }) {
  const { c } = useTheme();
  const user = useStore((s) => s.users[userId]);
  const speaking = !!live?.speaking;
  const muted = state ? state.selfMute || state.serverMute : !!live?.micMuted;
  const deaf = state ? state.selfDeaf || state.serverDeaf : false;
  const video = live?.camera ?? null;
  return (
    <Touchable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${user?.displayName ?? 'Someone'}${speaking ? ', speaking' : ''}${muted ? ', muted' : ''}${deaf ? ', deafened' : ''}${live ? '' : ', connecting'}`}
      testID={`voice-tile-${user?.username ?? userId}`}
      style={{ width, height, borderRadius: radius.lg, backgroundColor: c.surface, borderWidth: 2, borderColor: speaking ? c.success : c.border, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}
    >
      {video ? <VideoTile track={video} mirror={local} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} /> : user ? <Avatar user={user} size={Math.min(72, height * 0.45)} /> : null}
      <View style={{ position: 'absolute', left: space.sm, right: space.sm, bottom: space.sm, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <View style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.sm, backgroundColor: video ? 'rgba(0,0,0,0.55)' : 'transparent' }}>
          <T v="caption" numberOfLines={1} style={{ color: video ? '#fff' : c.text, flexShrink: 1 }}>
            {user?.displayName ?? 'Someone'}
            {local ? ' (you)' : ''}
          </T>
          {muted ? <Icon name="MicrophoneSlash" size={13} color={state?.serverMute ? c.danger : video ? '#fff' : c.textMuted} /> : null}
          {deaf ? <Icon name="SpeakerSlash" size={13} color={state?.serverDeaf ? c.danger : video ? '#fff' : c.textMuted} /> : null}
        </View>
      </View>
      {live?.quality === 'poor' || live?.quality === 'lost' ? (
        <View style={{ position: 'absolute', top: space.sm, right: space.sm }} accessibilityLabel="Weak connection">
          <Icon name="WifiSlash" size={16} color={c.warning} />
        </View>
      ) : null}
      {!live ? (
        <View style={{ position: 'absolute', top: space.sm, left: space.sm }}>
          <T v="caption" tone="faint">
            Connecting…
          </T>
        </View>
      ) : null}
    </Touchable>
  );
}

const VOLUMES = [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];

function ParticipantSheet({ userId, channelId, onClose }: { userId: Id | null; channelId: Id; onClose: () => void }) {
  const { c } = useTheme();
  const user = useStore((s) => (userId ? s.users[userId] : undefined));
  const meId = useStore((s) => s.me?.id);
  const ch = useStore((s) => s.channels[channelId]);
  const state = useStore((s) => (userId ? s.voiceStates[userId] : undefined));
  const volume = useVoice((s) => (userId ? (s.volumes[userId] ?? 1) : 1));
  const perms = useChannelPerms(channelId);
  if (!userId || !user) return null;
  const self = userId === meId;
  const mod = async (body: Record<string, unknown>) => {
    try {
      await api('POST', `/servers/${ch!.serverId}/members/${userId}/voice`, body);
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  const actions: SheetAction[] = [{ label: 'View profile', icon: 'User', onPress: () => router.push({ pathname: '/user/[userId]', params: { userId, ...(ch?.serverId ? { serverId: ch.serverId } : {}) } }) }];
  if (!self && ch?.serverId) {
    if (has(perms, Permission.MUTE_MEMBERS)) actions.push({ label: state?.serverMute ? 'Allow them to speak' : 'Mute for everyone', icon: 'MicrophoneSlash', onPress: () => void mod({ mute: !state?.serverMute }) });
    if (has(perms, Permission.DEAFEN_MEMBERS)) actions.push({ label: state?.serverDeaf ? 'Undeafen' : 'Deafen for everyone', icon: 'SpeakerSlash', onPress: () => void mod({ deafen: !state?.serverDeaf }) });
    if (has(perms, Permission.MOVE_MEMBERS)) actions.push({ label: 'Disconnect from voice', icon: 'PhoneDisconnect', destructive: true, onPress: () => void mod({ disconnect: true }) });
  }
  return (
    <Sheet visible onClose={onClose} title={user.displayName}>
      {!self ? (
        <View style={{ paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.sm }}>
          <T v="smallStrong" tone="muted">
            Volume for you: {Math.round(volume * 100)}%
          </T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
            {VOLUMES.map((v) => (
              <Touchable
                key={v}
                onPress={() => setUserVolume(userId, v)}
                accessibilityRole="button"
                accessibilityState={{ selected: Math.abs(volume - v) < 0.01 }}
                accessibilityLabel={`${Math.round(v * 100)} percent`}
                style={{ minWidth: 52, height: 36, borderRadius: radius.sm, borderWidth: 1, alignItems: 'center', justifyContent: 'center', borderColor: Math.abs(volume - v) < 0.01 ? c.accentInk : c.border, backgroundColor: Math.abs(volume - v) < 0.01 ? c.accentSoft : undefined }}
              >
                <T v="small">{v === 0 ? 'Off' : `${Math.round(v * 100)}%`}</T>
              </Touchable>
            ))}
          </View>
          <T v="caption" tone="faint">
            Only changes how loud they are on this device.
          </T>
        </View>
      ) : null}
      <ActionList actions={actions} onDone={onClose} />
    </Sheet>
  );
}

export default function VoiceRoom() {
  const { channelId } = useLocalSearchParams<{ channelId: string }>();
  const { c } = useTheme();
  const { width, height } = useWindowDimensions();
  const { ch, pending } = useLoadedChannel(channelId);
  const server = useStore((s) => (ch?.serverId ? s.servers[ch.serverId] : undefined));
  const meId = useStore((s) => s.me?.id);
  const users = useStore((s) => s.users);
  const voiceStates = useStore((s) => s.voiceStates);
  const perms = useChannelPerms(channelId);
  const v = useVoice();
  const [selected, setSelected] = useState<Id | null>(null);
  const [outputs, setOutputs] = useState<string[] | null>(null);
  const here = v.channelId === channelId && v.status !== 'idle';

  const states = useMemo(() => Object.values(voiceStates).filter((s) => s.channelId === channelId).sort((a, b) => a.joinedAt.localeCompare(b.joinedAt)), [voiceStates, channelId]);
  // Everyone the server says is here, plus anyone the media server already shows.
  const ids = useMemo(() => {
    const set = new Set(states.map((s) => s.userId));
    if (here) for (const id of Object.keys(v.participants)) set.add(id);
    return [...set];
  }, [states, here, v.participants]);

  if (!ch) return <MissingChannel pending={pending} />;
  const title = ch.serverId ? ch.name : conversationTitle(ch, meId, users);
  const screenShare = here ? Object.values(v.participants).find((p) => p.screen) : undefined;
  const cols = ids.length <= 1 ? 1 : ids.length <= 4 ? 2 : 3;
  const gap = space.sm;
  const usableW = Math.min(width, 900) - space.lg * 2;
  const tileW = Math.floor((usableW - gap * (cols - 1)) / cols);
  const tileH = Math.max(120, Math.min(Math.floor(tileW * (cols === 1 ? 0.75 : 1)), Math.floor((height - 360) / Math.ceil(Math.max(ids.length, 1) / cols))));
  const full = ch.userLimit > 0 && states.length >= ch.userLimit && !has(perms, Permission.MOVE_MEMBERS);
  const canConnect = !ch.serverId || has(perms, Permission.CONNECT);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }} testID="voice-room">
      <Header
        title={title}
        subtitle={here ? voiceStatusText(v.status, null) : server?.name ?? (ch.type === 'dm' ? 'Call' : 'Group call')}
        voiceStrip={false}
        right={ch.serverId ? <IconButton name="ChatText" label="Text chat for this channel" onPress={() => router.push(`/channel/${channelId}`)} color={c.text} /> : <IconButton name="ChatText" label="Open conversation" onPress={() => router.push(`/channel/${channelId}`)} color={c.text} />}
      />
      {v.error ? (
        <Banner tone="warn" text={v.error} action={<IconButton name="X" size={18} label="Dismiss" onPress={clearVoiceError} color={c.textMuted} />} />
      ) : null}
      {here && v.status === 'reconnecting' ? <Banner tone="warn" icon="ArrowClockwise" text="Connection dropped. Reconnecting…" /> : null}
      {here && !v.canSpeak ? <Banner tone="info" icon="MicrophoneSlash" text="You can listen here, but you don’t have permission to speak." /> : null}
      <ScrollView contentContainerStyle={{ padding: space.lg, gap, alignItems: 'center' }}>
        {screenShare?.screen ? (
          <View style={{ width: usableW, height: Math.round(usableW * 0.5625), borderRadius: radius.lg, overflow: 'hidden', backgroundColor: '#000', marginBottom: space.sm }} accessibilityLabel={`${users[screenShare.userId]?.displayName ?? 'Someone'} is sharing their screen`}>
            <VideoTile track={screenShare.screen} fit="contain" />
          </View>
        ) : null}
        {ids.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap, width: usableW }}>
            {ids.map((id) => (
              <Tile key={id} userId={id} state={voiceStates[id]} live={here ? v.participants[id] : undefined} width={tileW} height={tileH} onPress={() => setSelected(id)} local={id === meId} />
            ))}
          </View>
        ) : (
          <View style={{ alignItems: 'center', gap: space.sm, paddingVertical: space.xxxl }}>
            <Icon name="SpeakerHigh" size={36} color={c.textFaint} />
            <T v="heading">No one’s here yet</T>
            <T v="small" tone="muted" style={{ textAlign: 'center', maxWidth: 300 }}>
              {ch.serverId ? 'Join and others will see you in the channel list.' : 'Start a call and the others in this conversation will be rung.'}
            </T>
          </View>
        )}
      </ScrollView>
      <View style={{ borderTopWidth: 1, borderColor: c.border, paddingTop: space.md, paddingBottom: Math.max(space.lg, 24), paddingHorizontal: space.md, backgroundColor: withAlpha(c.bg, 0.98) }}>
        {here ? (
          <View style={{ flexDirection: 'row', justifyContent: 'space-evenly', flexWrap: 'wrap', rowGap: space.md }}>
            <Control icon={v.muted || v.deafened ? 'MicrophoneSlash' : 'Microphone'} label={v.muted || v.deafened ? 'Unmute' : 'Mute'} active={v.muted || v.deafened} onPress={() => void toggleMute()} disabled={!v.canSpeak} testID="voice-mute" />
            <Control icon={v.deafened ? 'SpeakerSlash' : 'Headphones'} label={v.deafened ? 'Undeafen' : 'Deafen'} active={v.deafened} onPress={() => void toggleDeafen()} testID="voice-deafen" />
            <Control icon={v.camera ? 'VideoCamera' : 'VideoCameraSlash'} label={v.camera ? 'Camera on' : 'Camera'} active={v.camera} onPress={() => void toggleCamera()} disabled={!v.canVideo} testID="voice-camera" />
            {v.camera && Platform.OS !== 'web' ? <Control icon="ArrowsDownUp" label="Flip" onPress={() => void flipCamera()} /> : null}
            {SCREEN_SHARE_SUPPORTED ? <Control icon="Screencast" label={v.screen ? 'Sharing' : 'Share screen'} active={v.screen} onPress={() => void toggleScreen()} disabled={!v.canVideo} testID="voice-screen" /> : null}
            {Platform.OS !== 'web' ? (
              <Control
                icon="SpeakerHigh"
                label="Output"
                onPress={async () => {
                  if (await pickAudioOutput()) return;
                  setOutputs(await listAudioOutputs());
                }}
              />
            ) : null}
            <Control icon="PhoneDisconnect" label="Leave" danger onPress={() => void leaveVoice()} testID="voice-leave" />
          </View>
        ) : (
          <View style={{ gap: space.sm, maxWidth: 520, width: '100%', alignSelf: 'center' }}>
            {!canConnect ? (
              <T v="small" tone="muted" style={{ textAlign: 'center' }}>
                You don’t have permission to join this voice channel.
              </T>
            ) : full ? (
              <T v="small" tone="muted" style={{ textAlign: 'center' }}>
                This channel is full ({ch.userLimit} people).
              </T>
            ) : null}
            <Button
              title={v.status === 'connecting' && v.channelId === channelId ? 'Connecting…' : ch.serverId ? 'Join voice' : states.length ? 'Join call' : 'Start call'}
              icon="Phone"
              loading={v.status === 'connecting' && v.channelId === channelId}
              disabled={!canConnect || full}
              onPress={() => void joinVoice(channelId, { ring: !ch.serverId && states.length === 0 })}
              testID="voice-join"
            />
            {v.channelId && v.channelId !== channelId ? (
              <T v="caption" tone="faint" style={{ textAlign: 'center' }}>
                Joining here will leave your current voice channel.
              </T>
            ) : null}
          </View>
        )}
      </View>
      {selected ? <ParticipantSheet userId={selected} channelId={channelId} onClose={() => setSelected(null)} /> : null}
      <Sheet visible={!!outputs} onClose={() => setOutputs(null)} title="Audio output">
        <ActionList
          onDone={() => setOutputs(null)}
          actions={(outputs ?? []).map((o) => ({ label: o === 'speaker' ? 'Speaker' : o === 'earpiece' ? 'Phone earpiece' : o === 'headset' ? 'Headphones' : o === 'bluetooth' ? 'Bluetooth' : o, onPress: () => void selectAudioOutput(o) }))}
        />
      </Sheet>
    </View>
  );
}
