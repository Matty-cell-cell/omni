import { View } from 'react-native';
import { gateway } from '@/lib/gateway';
import { useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Icon, T, Touchable } from '@/ui/primitives';

/** A quiet line under the header when the realtime connection is down. Never shown for brief blips. */
export function ConnectionBanner() {
  const { c } = useTheme();
  const status = useStore((s) => s.gateway);
  const ready = useStore((s) => s.ready);
  if (!ready || status === 'connected' || status === 'idle') return null;
  const offline = status === 'offline';
  return (
    <Touchable
      accessibilityRole="button"
      accessibilityLabel={offline ? 'You’re offline. Try reconnecting' : 'Reconnecting'}
      onPress={() => gateway.connectNow()}
      testID="connection-banner"
      style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.xs + 2, backgroundColor: c.surface2, borderBottomWidth: 1, borderColor: c.border }}
    >
      <Icon name={offline ? 'WifiSlash' : 'ArrowClockwise'} size={16} color={c.textMuted} />
      <View style={{ flex: 1 }}>
        <T v="caption" tone="muted">
          {offline ? 'You’re offline. Messages will update when you’re back.' : 'Reconnecting…'}
        </T>
      </View>
      {offline ? (
        <T v="caption" tone="accent">
          Try now
        </T>
      ) : null}
    </Touchable>
  );
}
