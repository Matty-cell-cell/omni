import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Limits, type SelfUser, type StatusPreference } from '@omni/shared';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { applyDispatch, useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { PresenceShape } from '@/ui/Avatar';
import { Banner, Button, ChoiceRows, Field, Row, Section, T } from '@/ui/primitives';
import { FormColumn, Header, Screen } from '@/ui/Screen';

const STATUSES: { value: StatusPreference; label: string; description: string }[] = [
  { value: 'online', label: 'Online', description: 'People can see you’re around.' },
  { value: 'idle', label: 'Idle', description: 'Around, but maybe slow to reply.' },
  { value: 'dnd', label: 'Do not disturb', description: 'No push notifications or sounds. Messages still arrive.' },
  { value: 'invisible', label: 'Invisible', description: 'You appear offline but can use OMNI as usual.' },
];

const CLEAR_AFTER = [
  { value: '0', label: 'Don’t clear' },
  { value: '1800', label: '30 minutes' },
  { value: '3600', label: '1 hour' },
  { value: '14400', label: '4 hours' },
  { value: '86400', label: '1 day' },
  { value: '604800', label: '1 week' },
];

const QUICK_EMOJI = ['💬', '🎧', '📚', '🎮', '🏃', '🍜', '✈️', '🤒', '🌙', '🛠️'];

export default function StatusSettings() {
  const { c } = useTheme();
  const me = useStore((s) => s.me);
  const [status, setStatus] = useState<StatusPreference>(me?.statusPreference ?? 'online');
  const [text, setText] = useState(me?.customStatus?.text ?? '');
  const [emoji, setEmoji] = useState<string | null>(me?.customStatus?.emoji ?? null);
  const [clear, setClear] = useState('0');
  const { busy, error, fields, run } = useSubmit();
  if (!me) return null;

  const save = async (opts: { clearCustom?: boolean } = {}) => {
    const self = await run(() =>
      api<SelfUser>('PATCH', '/users/@me/status', {
        status,
        customStatus: opts.clearCustom || (!text.trim() && !emoji) ? null : { text: text.trim() || null, emoji, expiresInSeconds: Number(clear) || null },
      }),
    );
    if (self) {
      applyDispatch('USER_UPDATE', self);
      router.back();
    }
  };

  return (
    <Screen scroll>
      <Header title="Status" />
      {error ? <Banner tone="danger" text={error} /> : null}
      <Section label="Show me as">
        {STATUSES.map((s, i) => (
          <Row
            key={s.value}
            title={s.label}
            subtitle={s.description}
            leading={<PresenceShape status={s.value === 'invisible' ? 'offline' : s.value} size={14} ring={c.surface} />}
            onPress={() => setStatus(s.value)}
            trailing={status === s.value ? <T v="smallStrong" tone="accent">Selected</T> : undefined}
            last={i === STATUSES.length - 1}
            testID={`status-${s.value}`}
          />
        ))}
      </Section>
      <Section label="Custom status">
        <View style={{ padding: space.md, gap: space.md }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }} accessibilityLabel="Status emoji">
            {QUICK_EMOJI.map((e) => (
              <Button key={e} title={e} size="sm" variant={emoji === e ? 'primary' : 'ghost'} onPress={() => setEmoji(emoji === e ? null : e)} accessibilityLabel={`Use ${e}`} />
            ))}
          </View>
          <Field value={text} onChangeText={setText} maxLength={Limits.customStatusMax} placeholder="What’s happening?" accessibilityLabel="Custom status" error={fields['customStatus.text'] ?? null} testID="status-text" />
        </View>
      </Section>
      {text.trim() || emoji ? (
        <Section label="Clear after">
          <ChoiceRows value={clear} options={CLEAR_AFTER} onChange={setClear} />
        </Section>
      ) : null}
      <FormColumn style={{ paddingTop: space.xl }}>
        <Button title="Save" loading={busy} onPress={() => void save()} testID="status-save" />
        {me.customStatus ? <Button title="Clear custom status" variant="ghost" onPress={() => void save({ clearCustom: true })} /> : null}
      </FormColumn>
    </Screen>
  );
}
