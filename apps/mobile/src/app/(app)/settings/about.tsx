import { View } from 'react-native';
import { APP_VERSION, API_URL } from '@/lib/config';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Row, Section, T } from '@/ui/primitives';
import { Header, Screen } from '@/ui/Screen';
import { Wordmark } from '@/ui/Wordmark';

const PROMISES = [
  'Everything is free. No subscriptions, no premium tier, no paid cosmetics, no paid server features.',
  'No ads, and your data is never sold or used to target you.',
  'No algorithmic feed. Discover lists servers by plain, visible rules.',
  'Notifications are only about things that happened to you.',
  'Limits are the same for everyone and exist only to keep the service healthy.',
];

export default function About() {
  const { c } = useTheme();
  return (
    <Screen scroll>
      <Header title="About OMNI" />
      <View style={{ alignItems: 'center', paddingVertical: space.xxxl, gap: space.sm }}>
        <Wordmark size={36} />
        <T v="small" tone="muted">
          Communication should be free. All of it.
        </T>
      </View>
      <Section label="What OMNI promises">
        {PROMISES.map((p, i) => (
          <View key={i} style={{ flexDirection: 'row', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, borderBottomWidth: i === PROMISES.length - 1 ? 0 : 1, borderColor: c.border }}>
            <View style={{ width: 4, alignSelf: 'stretch', backgroundColor: c.accent, borderRadius: 2 }} />
            <T v="body" style={{ flex: 1 }}>
              {p}
            </T>
          </View>
        ))}
      </Section>
      <Section label="This app">
        <Row title="Version" value={APP_VERSION} />
        <Row title="Server" value={API_URL.replace(/^https?:\/\//, '')} last />
      </Section>
    </Screen>
  );
}
