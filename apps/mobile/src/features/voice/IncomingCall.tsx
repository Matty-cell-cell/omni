import { router } from 'expo-router';
import { useEffect } from 'react';
import { Platform, Vibration, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '@/lib/api';
import { clearRinging, useStore } from '@/lib/store';
import { joinVoice, useVoice } from '@/lib/voice';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { Avatar } from '@/ui/Avatar';
import { Button, T } from '@/ui/primitives';

/** Shown at the top of the screen while someone is calling. Calls stop ringing after a minute on the server. */
export function IncomingCall() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const ringing = useStore((s) => s.ringing);
  const me = useStore((s) => s.me);
  const caller = useStore((s) => (s.ringing ? s.users[s.ringing.callerId] : undefined));
  const channel = useStore((s) => (s.ringing ? s.channels[s.ringing.channelId] : undefined));
  const inThisCall = useVoice((s) => s.channelId === ringing?.channelId && s.status !== 'idle');
  const show = !!ringing && ringing.callerId !== me?.id && !inThisCall;

  useEffect(() => {
    if (!show || Platform.OS === 'web') return;
    Vibration.vibrate([0, 600, 900], true);
    return () => Vibration.cancel();
  }, [show]);

  if (!show || !ringing) return null;
  const group = channel?.type === 'group';
  const name = caller?.displayName ?? 'Someone';
  return (
    <View
      pointerEvents="box-none"
      style={{ position: 'absolute', top: insets.top + space.sm, left: space.md, right: space.md, alignItems: 'center' }}
    >
      <View
        testID="incoming-call"
        accessibilityLiveRegion="assertive"
        accessibilityLabel={`${name} is calling`}
        style={{ width: '100%', maxWidth: 520, backgroundColor: c.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: c.borderStrong, padding: space.md, gap: space.md, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 8 }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          {caller ? <Avatar user={caller} size={44} /> : null}
          <View style={{ flex: 1 }}>
            <T v="bodyStrong" numberOfLines={1}>
              {name}
            </T>
            <T v="small" tone="muted" numberOfLines={1}>
              {group ? `Calling ${channel?.name || 'your group'}` : 'Incoming call'}
            </T>
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button
            title="Decline"
            variant="dangerQuiet"
            icon="PhoneX"
            style={{ flex: 1 }}
            onPress={() => {
              clearRinging();
              void api('POST', `/channels/${ringing.channelId}/call/decline`).catch(() => {});
            }}
            testID="call-decline"
          />
          <Button
            title="Answer"
            icon="Phone"
            style={{ flex: 1 }}
            onPress={() => {
              clearRinging();
              void joinVoice(ringing.channelId);
              router.push(`/voice/${ringing.channelId}`);
            }}
            testID="call-answer"
          />
        </View>
      </View>
    </View>
  );
}
