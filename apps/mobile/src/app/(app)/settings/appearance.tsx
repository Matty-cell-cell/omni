import { View } from 'react-native';
import type { ThemePreference } from '@omni/shared';
import { FONT_SCALES, nearestScale, saveSettings, useSettings } from '@/lib/settings';
import { useStore } from '@/lib/store';
import { ACCENTS, useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { Avatar } from '@/ui/Avatar';
import { ChoiceRows, Icon, Section, Segmented, Spinner, SwitchRow, T, Touchable } from '@/ui/primitives';
import { Header, Screen } from '@/ui/Screen';
import { Markdown } from '@/features/chat/Markdown';

const THEMES: { value: ThemePreference; label: string; description: string }[] = [
  { value: 'system', label: 'Match device', description: 'Light or dark, following your phone.' },
  { value: 'light', label: 'Light', description: 'Warm paper tones.' },
  { value: 'dark', label: 'Dark', description: 'Soft charcoal, easy at night.' },
  { value: 'black', label: 'Black', description: 'True black, kind to OLED screens.' },
];

/** A sample message, so changes can be judged before leaving the page. */
function Preview() {
  const { c, t, compact } = useTheme();
  const me = useStore((s) => s.me);
  if (!me) return null;
  return (
    <View style={{ padding: space.lg, flexDirection: 'row', gap: space.md, backgroundColor: c.bg }} accessibilityLabel="Preview">
      {compact ? null : <Avatar user={me} size={38} />}
      <View style={{ flex: 1 }}>
        <T v="bodyStrong">
          {me.displayName}{' '}
          <T v="caption" tone="faint">
            Today
          </T>
        </T>
        <Markdown content={'This is how messages look. **Bold**, `code`, and a [link](https://example.org).'} />
        <View style={{ marginTop: space.xs, alignSelf: 'flex-start', paddingHorizontal: space.sm, paddingVertical: 2, borderRadius: radius.sm, backgroundColor: c.accentSoft, borderWidth: 1, borderColor: c.accent }}>
          <T style={[t('caption'), { color: c.text }]}>👍 2</T>
        </View>
      </View>
    </View>
  );
}

export default function AppearanceSettings() {
  const s = useSettings();
  const { c } = useTheme();
  if (!s) return <Spinner />;
  return (
    <Screen scroll>
      <Header title="Appearance" />
      <Preview />
      <Section label="Theme">
        <ChoiceRows value={s.theme} options={THEMES} onChange={(v) => void saveSettings({ theme: v })} />
      </Section>
      <Section label="Accent colour" footer="Used for buttons, unread markers and your selections. All colours are free.">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md, padding: space.lg }} accessibilityRole="radiogroup">
          {ACCENTS.map((a) => {
            const on = s.accent === a.id;
            const fill = a.id === 'graphite' && c.isDark ? '#D6D4CC' : a.fill;
            return (
              <Touchable key={a.id} onPress={() => void saveSettings({ accent: a.id })} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={a.label} style={{ alignItems: 'center', gap: space.xs, width: 64 }} testID={`accent-${a.id}`}>
                <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: fill, alignItems: 'center', justifyContent: 'center', borderWidth: on ? 3 : 0, borderColor: c.text }}>
                  {on ? <Icon name="Check" size={18} color={a.id === 'graphite' && c.isDark ? '#121211' : a.onFill} weight="bold" /> : null}
                </View>
                <T v="caption" tone={on ? 'default' : 'muted'}>
                  {a.label}
                </T>
              </Touchable>
            );
          })}
        </View>
      </Section>
      <Section label="Text size" footer="Multiplies your device’s text size.">
        <View style={{ padding: space.md }}>
          <Segmented value={nearestScale(s.fontScale)} options={FONT_SCALES} onChange={(v) => void saveSettings({ fontScale: Number(v) })} testID="font-scale" />
        </View>
      </Section>
      <Section label="Messages">
        <ChoiceRows
          value={s.messageDensity}
          options={[
            { value: 'comfortable', label: 'Comfortable', description: 'Avatars and more space between messages.' },
            { value: 'compact', label: 'Compact', description: 'More messages on screen.' },
          ]}
          onChange={(v) => void saveSettings({ messageDensity: v })}
        />
      </Section>
      <Section>
        <SwitchRow title="24-hour clock" value={s.use24HourClock} onChange={(v) => void saveSettings({ use24HourClock: v })} />
        <SwitchRow title="Show link previews" subtitle="A short summary under links people post." value={s.showLinkPreviews} onChange={(v) => void saveSettings({ showLinkPreviews: v })} />
        <SwitchRow title="Play GIFs automatically" value={s.autoplayGifs} onChange={(v) => void saveSettings({ autoplayGifs: v })} last />
      </Section>
    </Screen>
  );
}
