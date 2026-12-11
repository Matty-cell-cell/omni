import { router } from 'expo-router';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Button, T } from '@/ui/primitives';
import { Wordmark } from '@/ui/Wordmark';

export default function Welcome() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top + space.xxxl, paddingBottom: insets.bottom + space.xl, paddingHorizontal: space.xl }}>
      <View style={{ flex: 1, justifyContent: 'center', maxWidth: 480, width: '100%', alignSelf: 'center', gap: space.xl }}>
        <Wordmark size={34} />
        <T v="title" style={{ fontSize: 26, lineHeight: 33 }}>
          A place to talk with your people.
        </T>
        <T v="body" tone="muted">
          Servers, group chats, voice and video. Every feature is free for everyone. No ads, no subscriptions, nothing locked away.
        </T>
      </View>
      <View style={{ gap: space.sm, maxWidth: 480, width: '100%', alignSelf: 'center' }}>
        <Button title="Create an account" onPress={() => router.push('/sign-up')} testID="welcome-sign-up" />
        <Button title="I already have an account" variant="secondary" onPress={() => router.push('/sign-in')} testID="welcome-sign-in" />
      </View>
    </View>
  );
}
