import { router, useLocalSearchParams } from 'expo-router';
import { useState, useMemo } from 'react';
import { View } from 'react-native';
import { Limits, normalizeChannelName, type Channel, type ServerChannelType } from '@omni/shared';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { applyDispatch, useStore, EMPTY_ARRAY } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Button, ChoiceRows, Field, Icon, Row, Section, Segmented, SwitchRow, T } from '@/ui/primitives';
import { FormColumn, Header, Screen } from '@/ui/Screen';
import { CHANNEL_ICON, CHANNEL_TYPE_HELP, CHANNEL_TYPE_LABEL, channelHref } from '@/features/channel/meta';

const TYPES: ServerChannelType[] = ['text', 'voice', 'announcement', 'forum', 'media'];

export default function NewChannel() {
  const { serverId, categoryId: initialCategory } = useLocalSearchParams<{ serverId: string; categoryId?: string }>();
  const { c } = useTheme();
  const categories = useStore((s) => s.categories[serverId]) ?? EMPTY_ARRAY;
  const allRoles = useStore((s) => s.roles[serverId]);
  const roles = useMemo(() => (allRoles ?? []).filter((r) => !r.isDefault), [allRoles]);
  const [kind, setKind] = useState<'channel' | 'category'>('channel');
  const [type, setType] = useState<ServerChannelType>('text');
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [categoryId, setCategoryId] = useState<string>(initialCategory ?? categories[0]?.id ?? 'none');
  const [isPrivate, setPrivate] = useState(false);
  const [allowed, setAllowed] = useState<string[]>([]);
  const { busy, error, fields, run } = useSubmit();
  const finalName = kind === 'channel' ? normalizeChannelName(name, type) : name.trim();

  return (
    <Screen scroll>
      <Header title={kind === 'channel' ? 'New channel' : 'New category'} />
      <FormColumn style={{ paddingTop: space.md }}>
        <Segmented
          value={kind}
          onChange={setKind}
          options={[
            { value: 'channel', label: 'Channel' },
            { value: 'category', label: 'Category' },
          ]}
        />
      </FormColumn>
      {kind === 'channel' ? (
        <Section label="Type">
          {TYPES.map((t, i) => (
            <Row
              key={t}
              title={CHANNEL_TYPE_LABEL[t]}
              subtitle={CHANNEL_TYPE_HELP[t]}
              leading={<Icon name={CHANNEL_ICON[t]} size={22} color={type === t ? c.accentInk : c.textMuted} />}
              trailing={type === t ? <Icon name="CheckCircle" size={22} color={c.accentInk} weight="fill" /> : <View style={{ width: 22 }} />}
              onPress={() => setType(t)}
              last={i === TYPES.length - 1}
              testID={`type-${t}`}
            />
          ))}
        </Section>
      ) : null}
      <FormColumn style={{ paddingTop: space.lg }}>
        <Field
          label="Name"
          value={name}
          onChangeText={setName}
          maxLength={kind === 'channel' ? Limits.channelNameMax : Limits.categoryNameMax}
          placeholder={kind === 'category' ? 'e.g. Projects' : type === 'voice' ? 'e.g. Lounge' : 'e.g. book-club'}
          hint={kind === 'channel' && type !== 'voice' && finalName && finalName !== name ? `Will be #${finalName}` : undefined}
          error={fields.name ?? null}
          autoCapitalize={type === 'voice' || kind === 'category' ? 'sentences' : 'none'}
          testID="channel-name"
        />
        {kind === 'channel' && type !== 'voice' ? <Field label="Description (optional)" value={topic} onChangeText={setTopic} maxLength={Limits.channelTopicMax} multiline placeholder="What’s this channel for?" /> : null}
      </FormColumn>
      {kind === 'channel' ? (
        <>
          <Section label="Category">
            <ChoiceRows value={categoryId} onChange={setCategoryId} options={[{ value: 'none', label: 'No category' }, ...categories.map((cat) => ({ value: cat.id, label: cat.name }))]} />
          </Section>
          <Section label="Access" footer={isPrivate ? 'Only the roles you pick, plus people who can manage the server, can see this channel.' : 'Everyone in the server can see this channel.'}>
            <SwitchRow title="Private channel" value={isPrivate} onChange={setPrivate} last={!isPrivate} />
            {isPrivate
              ? roles.map((r, i) => (
                  <SwitchRow key={r.id} title={r.name} value={allowed.includes(r.id)} onChange={(v) => setAllowed((a) => (v ? [...a, r.id] : a.filter((x) => x !== r.id)))} last={i === roles.length - 1} />
                ))
              : null}
          </Section>
        </>
      ) : null}
      <FormColumn style={{ paddingTop: space.lg }}>
        {error ? (
          <T v="small" tone="danger">
            {error}
          </T>
        ) : null}
        <Button
          title={kind === 'channel' ? 'Create channel' : 'Create category'}
          loading={busy}
          disabled={!finalName}
          testID="create-channel-submit"
          onPress={() =>
            run(async () => {
              if (kind === 'category') {
                await api('POST', `/servers/${serverId}/categories`, { name: finalName });
                router.back();
                return;
              }
              const ch = await api<Channel>('POST', `/servers/${serverId}/channels`, {
                name: finalName,
                type,
                categoryId: categoryId === 'none' ? null : categoryId,
                topic: topic.trim() || undefined,
                private: isPrivate,
                allowedRoleIds: isPrivate ? allowed : undefined,
              });
              applyDispatch('CHANNEL_CREATE', ch);
              router.replace(channelHref(ch) as never);
            })
          }
        />
      </FormColumn>
    </Screen>
  );
}
