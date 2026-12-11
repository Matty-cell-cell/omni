import { router, Stack } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Platform, View } from 'react-native';
import { IncomingCall } from '@/features/voice/IncomingCall';
import { gateway } from '@/lib/gateway';
import { registerPush } from '@/lib/push';
import { signOut } from '@/lib/session';
import { localPrefs } from '@/lib/storage';
import { useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Button, Spinner, T } from '@/ui/primitives';
import { Mark } from '@/ui/Wordmark';
import { useNotificationRouting } from '@/features/shell/notificationRouting';

export const unstable_settings = { anchor: '(tabs)' };

/** Until the first realtime snapshot arrives there is nothing meaningful to show. */
function Connecting() {
  const { c } = useTheme();
  const status = useStore((s) => s.gateway);
  const offline = status === 'offline';
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.bg, gap: space.lg, padding: space.xl }} testID="app-connecting">
      <Mark size={40} />
      {offline ? (
        <>
          <T v="body" tone="muted" style={{ textAlign: 'center', maxWidth: 320 }}>
            Can’t reach OMNI right now. Check your connection and try again.
          </T>
          <Button title="Try again" onPress={() => gateway.connectNow()} />
          <Button title="Sign out" variant="ghost" size="sm" onPress={() => void signOut()} />
        </>
      ) : (
        <Spinner />
      )}
    </View>
  );
}

export default function AppLayout() {
  const { c, reduceMotion } = useTheme();
  const ready = useStore((s) => s.ready);
  const pushEnabled = useStore((s) => s.settings?.pushEnabled);
  const registered = useRef(false);
  useNotificationRouting();

  useEffect(() => {
    if (!ready || registered.current || pushEnabled === false || Platform.OS === 'web') return;
    registered.current = true;
    void registerPush().catch(() => {});
  }, [ready, pushEnabled]);

  // Someone opened an invite before signing in: take them back to it.
  useEffect(() => {
    if (!ready) return;
    void localPrefs.get('pendingInvite').then(async (code) => {
      if (!code) return;
      await localPrefs.remove('pendingInvite');
      router.push(`/invite/${code}`);
    });
  }, [ready]);

  if (!ready) return <Connecting />;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg }, animation: reduceMotion ? 'none' : 'default' }}>
        <Stack.Screen name="(tabs)" />
      </Stack>
      <IncomingCall />
    </View>
  );
}
