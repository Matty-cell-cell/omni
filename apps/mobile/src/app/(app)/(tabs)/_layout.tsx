import { Tabs, type BottomTabBarProps } from 'expo-router/js-tabs';
import { View } from 'react-native';
import { useHomeBadge, useMessagesBadge } from '@/lib/derived';
import { useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Avatar } from '@/ui/Avatar';
import type { IconName } from '@/ui/icons';
import { Icon, T, Touchable, haptic } from '@/ui/primitives';
import { VoiceStrip } from '@/features/voice/VoiceStrip';

const TABS: Record<string, { label: string; icon: IconName; a11y: string }> = {
  index: { label: 'Home', icon: 'House', a11y: 'Home: your servers' },
  messages: { label: 'Messages', icon: 'ChatsCircle', a11y: 'Messages' },
  discover: { label: 'Discover', icon: 'Compass', a11y: 'Discover communities' },
  activity: { label: 'Activity', icon: 'Bell', a11y: 'Activity and notifications' },
  you: { label: 'You', icon: 'UserCircle', a11y: 'Your profile and settings' },
};

function Dot({ count }: { count: number }) {
  const { c } = useTheme();
  if (count <= 0) return null;
  return (
    <View
      style={{ position: 'absolute', top: -4, left: 14, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, backgroundColor: c.danger, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: c.bg }}
    >
      <T v="caption" style={{ color: '#fff', fontSize: 10.5, lineHeight: 13 }} allowFontScaling={false}>
        {count > 99 ? '99+' : String(count)}
      </T>
    </View>
  );
}

function TabBar({ state, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const { c } = useTheme();
  const home = useHomeBadge();
  const messages = useMessagesBadge();
  const activity = useStore((s) => s.unreadNotifications);
  const me = useStore((s) => s.me);
  const pref = useStore((s) => s.me?.statusPreference);
  const status = pref === 'invisible' ? 'offline' : pref;
  const badges: Record<string, number> = { index: home, messages: messages.unread + messages.requests, activity };
  return (
    <View style={{ backgroundColor: c.bg }}>
      <VoiceStrip />
      <View
        accessibilityRole="tablist"
        style={{ flexDirection: 'row', borderTopWidth: 1, borderColor: c.border, paddingBottom: Math.max(insets.bottom, space.xs), paddingTop: space.xs, backgroundColor: c.bg }}
      >
        {state.routes.map((route, index) => {
          const meta = TABS[route.name];
          if (!meta) return null;
          const focused = index === state.index;
          const badge = badges[route.name] ?? 0;
          const color = focused ? c.text : c.textMuted;
          return (
            <Touchable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={badge ? `${meta.a11y}, ${badge} unread` : meta.a11y}
              testID={`tab-${route.name}`}
              onPress={() => {
                const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                if (!focused && !event.defaultPrevented) {
                  haptic('select');
                  navigateToTab(route.key);
                }
              }}
              onLongPress={() => emitter.emit({ type: 'tabLongPress', target: route.key })}
              style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: space.xs, gap: 2, minHeight: 48 }}
              pressedStyle={{ opacity: 0.6 }}
            >
              <View>
                {route.name === 'you' && me ? (
                  <View style={{ borderRadius: 14, borderWidth: 2, borderColor: focused ? c.text : 'transparent', padding: 1 }}>
                    <Avatar user={me} size={22} presence={status ?? 'offline'} ringColor={c.bg} />
                  </View>
                ) : (
                  <Icon name={meta.icon} size={25} color={color} weight={focused ? 'fill' : 'regular'} />
                )}
                <Dot count={badge} />
              </View>
              <T v="caption" style={{ color, fontSize: 11, lineHeight: 14 }} numberOfLines={1} maxFontSizeMultiplier={1.3}>
                {meta.label}
              </T>
            </Touchable>
          );
        })}
      </View>
    </View>
  );
}

export default function TabsLayout() {
  const { c } = useTheme();
  return (
    <Tabs tabBar={(props) => <TabBar {...props} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: c.bg }, animation: 'none' }}>
      <Tabs.Screen name="index" options={{ title: 'Home' }} />
      <Tabs.Screen name="messages" options={{ title: 'Messages' }} />
      <Tabs.Screen name="discover" options={{ title: 'Discover' }} />
      <Tabs.Screen name="activity" options={{ title: 'Activity' }} />
      <Tabs.Screen name="you" options={{ title: 'You' }} />
    </Tabs>
  );
}
