import { Platform, View } from 'react-native';
import { FONT_SCALES, nearestScale, saveSettings, useSettings } from '@/lib/settings';
import { space } from '@/theme/tokens';
import { ChoiceRows, Section, Segmented, Spinner, SwitchRow, T } from '@/ui/primitives';
import { Header, Screen } from '@/ui/Screen';

export default function AccessibilitySettings() {
  const s = useSettings();
  if (!s) return <Spinner />;
  return (
    <Screen scroll>
      <Header title="Accessibility" />
      <Section label="Motion">
        <ChoiceRows
          value={s.reduceMotion}
          options={[
            { value: 'system', label: 'Follow device setting' },
            { value: 'on', label: 'Reduce motion', description: 'Sheets fade instead of sliding; no animated transitions.' },
            { value: 'off', label: 'Full motion' },
          ]}
          onChange={(v) => void saveSettings({ reduceMotion: v })}
        />
      </Section>
      <Section label="Reading">
        <View style={{ padding: space.md }}>
          <Segmented value={nearestScale(s.fontScale)} options={FONT_SCALES} onChange={(v) => void saveSettings({ fontScale: Number(v) })} />
        </View>
        <SwitchRow title="Higher contrast" subtitle="Stronger text and borders." value={s.highContrast} onChange={(v) => void saveSettings({ highContrast: v })} />
        <SwitchRow title="Underline links" subtitle="So links don’t rely on colour alone." value={s.underlineLinks} onChange={(v) => void saveSettings({ underlineLinks: v })} />
        <SwitchRow title="Wider letter and line spacing" subtitle="Can make text easier to follow, including for dyslexia." value={s.dyslexiaFriendlySpacing} onChange={(v) => void saveSettings({ dyslexiaFriendlySpacing: v })} />
        <SwitchRow title="Play GIFs automatically" value={s.autoplayGifs} onChange={(v) => void saveSettings({ autoplayGifs: v })} last />
      </Section>
      <T v="small" tone="muted" style={{ paddingHorizontal: space.lg, marginTop: space.xl }}>
        {Platform.OS === 'ios'
          ? 'OMNI works with VoiceOver: every control has a label, and presence uses shapes as well as colour.'
          : Platform.OS === 'android'
            ? 'OMNI works with TalkBack: every control has a label, and presence uses shapes as well as colour.'
            : 'OMNI works with screen readers: every control has a label, and presence uses shapes as well as colour.'}
      </T>
    </Screen>
  );
}
