import { router, usePathname } from 'expo-router';
import { View } from 'react-native';
import { leaveVoice, toggleDeafen, toggleMute, useVoice } from '@/lib/voice';
import { useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { IconButton, T, Touchable } from '@/ui/primitives';

/** Connection status words, shared by the strip and the room. */
export function voiceStatusText(status: string, error: string | null): string {
  if (status === 'connecting') return 'Connecting…';
  if (status === 'reconnecting') return 'Reconnecting…';
  if (status === 'connected') return 'Voice connected';
  return error ?? 'Not connected';
}

export function useVoiceChannelLabel(channelId: string | null): { title: string; subtitle: string | null } {
  const ch = useStore((s) => (channelId ? s.channels[channelId] : undefined));
  const server = useStore((s) => (ch?.serverId ? s.servers[ch.serverId] : undefined));
  const users = useStore((s) => s.users);
  const me = useStore((s) => s.me);
  if (!ch) return { title: 'Voice', subtitle: null };
  if (ch.type === 'dm') {
    const other = ch.recipients?.find((u) => u.id !== me?.id);
    return { title: other ? (users[other.id]?.displayName ?? other.displayName) : 'Call', subtitle: 'Call' };
  }
  if (ch.type === 'group') return { title: ch.name || (ch.recipients ?? []).map((u) => u.displayName).join(', '), subtitle: 'Group call' };
  return { title: ch.name, subtitle: server?.name ?? null };
}

/**
 * A slim bar that keeps voice reachable anywhere in the app: where you are, mute, deafen,
 * leave. Tapping it opens the room.
 */
export function VoiceStrip() {
  const { c } = useTheme();
  const status = useVoice((s) => s.status);
  const channelId = useVoice((s) => s.channelId);
  const muted = useVoice((s) => s.muted || s.deafened);
  const deafened = useVoice((s) => s.deafened);
  const canSpeak = useVoice((s) => s.canSpeak);
  const pathname = usePathname();
  const label = useVoiceChannelLabel(channelId);
  if (status === 'idle' || !channelId) return null;
  if (pathname.startsWith(`/voice/${channelId}`)) return null;
  const healthy = status === 'connected';
  return (
    <View
      testID="voice-strip"
      style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: c.surface, borderTopWidth: 1, borderBottomWidth: 1, borderColor: c.border, paddingLeft: space.lg, paddingRight: space.xs, minHeight: 48 }}
    >
      <Touchable
        accessibilityRole="button"
        accessibilityLabel={`${label.title}. ${voiceStatusText(status, null)}. Open voice`}
        onPress={() => router.push(`/voice/${channelId}`)}
        style={{ flex: 1, paddingVertical: space.sm }}
      >
        <T v="caption" style={{ color: healthy ? c.success : c.warning }} numberOfLines={1}>
          {voiceStatusText(status, null)}
        </T>
        <T v="smallStrong" numberOfLines={1}>
          {label.title}
          {label.subtitle ? <T v="small" tone="muted">{`  ·  ${label.subtitle}`}</T> : null}
        </T>
      </Touchable>
      <IconButton
        name={muted ? 'MicrophoneSlash' : 'Microphone'}
        label={muted ? 'Unmute' : 'Mute'}
        active={muted}
        disabled={!canSpeak}
        color={muted ? c.danger : c.text}
        onPress={() => void toggleMute()}
        testID="voice-strip-mute"
      />
      <IconButton name={deafened ? 'SpeakerSlash' : 'Headphones'} label={deafened ? 'Undeafen' : 'Deafen'} active={deafened} color={deafened ? c.danger : c.text} onPress={() => void toggleDeafen()} />
      <IconButton name="PhoneDisconnect" label="Leave voice" color={c.danger} onPress={() => void leaveVoice()} testID="voice-strip-leave" />
    </View>
  );
}
