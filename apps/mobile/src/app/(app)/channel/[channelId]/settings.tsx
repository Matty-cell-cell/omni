import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { Limits, Permission, has, normalizeChannelName, parsePermissions, type Channel, type PermissionOverwrite } from '@omni/shared';
import { api, errorMessage } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { serverPerms, useChannelPerms } from '@/lib/permissions';
import { applyDispatch, useStore, EMPTY_ARRAY } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Avatar } from '@/ui/Avatar';
import { ActionList, Sheet, confirm, toast } from '@/ui/overlays';
import { Banner, Button, ChoiceRows, EmptyState, Field, Row, Section, SwitchRow, T } from '@/ui/primitives';
import { FormColumn, Header, Screen } from '@/ui/Screen';
import { CHANNEL_TYPE_LABEL } from '@/features/channel/meta';

const SLOWMODE = [
  { value: '0', label: 'Off' },
  { value: '5', label: '5 seconds' },
  { value: '10', label: '10 seconds' },
  { value: '30', label: '30 seconds' },
  { value: '60', label: '1 minute' },
  { value: '300', label: '5 minutes' },
  { value: '900', label: '15 minutes' },
  { value: '3600', label: '1 hour' },
  { value: '21600', label: '6 hours' },
];

function OverwriteRow({ ow, ch, last }: { ow: PermissionOverwrite; ch: Channel; last: boolean }) {
  const { c } = useTheme();
  const role = useStore((s) => (ow.type === 'role' ? s.roles[ch.serverId!]?.find((r) => r.id === ow.id) : undefined));
  const user = useStore((s) => (ow.type === 'member' ? s.users[ow.id] : undefined));
  const allow = parsePermissions(ow.allow);
  const deny = parsePermissions(ow.deny);
  const count = (x: bigint) => x.toString(2).split('').filter((b) => b === '1').length;
  const summary = [count(allow) ? `${count(allow)} allowed` : null, count(deny) ? `${count(deny)} denied` : null].filter(Boolean).join(', ') || 'No changes';
  const title = role ? (role.isDefault ? '@everyone' : role.name) : (user?.displayName ?? 'Member');
  return (
    <Row
      title={title}
      subtitle={summary}
      leading={role ? <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: role.color ?? c.textFaint }} /> : user ? <Avatar user={user} size={28} /> : undefined}
      onPress={() => router.push({ pathname: '/channel/[channelId]/permissions', params: { channelId: ch.id, target: ow.id, type: ow.type } })}
      chevron
      last={last}
    />
  );
}

export default function ChannelSettings() {
  const { channelId } = useLocalSearchParams<{ channelId: string }>();
  const { c } = useTheme();
  const ch = useStore((s) => s.channels[channelId]);
  const categories = useStore((s) => (ch?.serverId ? s.categories[ch.serverId] : undefined)) ?? EMPTY_ARRAY;
  const roles = useStore((s) => (ch?.serverId ? s.roles[ch.serverId] : undefined)) ?? EMPTY_ARRAY;
  const perms = useChannelPerms(channelId);
  const [name, setName] = useState(ch?.name ?? '');
  const [topic, setTopic] = useState(ch?.topic ?? '');
  const [categoryId, setCategoryId] = useState(ch?.categoryId ?? 'none');
  const [slowmode, setSlowmode] = useState(String(ch?.slowmode ?? 0));
  const [ageRestricted, setAgeRestricted] = useState(!!ch?.ageRestricted);
  const [userLimit, setUserLimit] = useState(String(ch?.userLimit ?? 0));
  const [adding, setAdding] = useState(false);
  const { busy, error, fields, run } = useSubmit();

  const everyone = roles.find((r) => r.isDefault);
  const isPrivate = useMemo(() => {
    const ow = ch?.overwrites.find((o) => o.id === everyone?.id);
    return !!ow && has(parsePermissions(ow.deny), Permission.VIEW_CHANNEL);
  }, [ch, everyone]);

  if (!ch || !ch.serverId) return null;
  if (!has(perms, Permission.MANAGE_CHANNELS)) {
    return (
      <Screen>
        <Header title="Channel settings" />
        <EmptyState icon="Lock" title="You can’t edit this channel" body="Ask someone with the Manage channels permission." />
      </Screen>
    );
  }

  const dirty =
    name !== ch.name || topic !== ch.topic || (categoryId === 'none' ? null : categoryId) !== ch.categoryId || Number(slowmode) !== ch.slowmode || ageRestricted !== ch.ageRestricted || Number(userLimit) !== ch.userLimit;

  const save = async () => {
    const res = await run(() =>
      api<Channel>('PATCH', `/channels/${channelId}`, {
        name: normalizeChannelName(name, ch.type),
        topic,
        categoryId: categoryId === 'none' ? null : categoryId,
        slowmode: ch.type === 'voice' ? undefined : Number(slowmode),
        ageRestricted,
        userLimit: ch.type === 'voice' ? Math.max(0, Math.min(99, Number(userLimit) || 0)) : undefined,
      }),
    );
    if (res) {
      applyDispatch('CHANNEL_UPDATE', res);
      setName(res.name);
      toast('Saved');
    }
  };

  const setPrivate = async (v: boolean) => {
    if (!everyone) return;
    const ow = ch.overwrites.find((o) => o.id === everyone.id);
    let allow = parsePermissions(ow?.allow);
    let deny = parsePermissions(ow?.deny);
    if (v) {
      deny |= Permission.VIEW_CHANNEL;
      allow &= ~Permission.VIEW_CHANNEL;
    } else deny &= ~Permission.VIEW_CHANNEL;
    try {
      // Someone who isn't an administrator would lock themselves out, so keep their own access.
      const st = useStore.getState();
      const isAdmin = st.servers[ch.serverId!]?.ownerId === st.me?.id || has(serverPerms(st, ch.serverId), Permission.ADMINISTRATOR);
      if (v && !isAdmin && st.me && !ch.overwrites.some((o) => o.id === st.me!.id)) {
        await api<Channel>('PUT', `/channels/${channelId}/permissions/${st.me.id}`, { type: 'member', allow: Permission.VIEW_CHANNEL.toString(), deny: '0' });
      }
      const res = await api<Channel>('PUT', `/channels/${channelId}/permissions/${everyone.id}`, { type: 'role', allow: allow.toString(), deny: deny.toString() });
      applyDispatch('CHANNEL_UPDATE', res);
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  const existing = new Set(ch.overwrites.map((o) => o.id));
  const addable = roles.filter((r) => !existing.has(r.id)).sort((a, b) => b.position - a.position);

  return (
    <Screen scroll>
      <Header title="Channel settings" subtitle={CHANNEL_TYPE_LABEL[ch.type]} right={dirty ? <Button title="Save" size="sm" loading={busy} onPress={() => void save()} testID="channel-save" /> : undefined} />
      {error ? <Banner tone="danger" text={error} /> : null}
      <FormColumn style={{ paddingTop: space.lg }}>
        <Field label="Name" value={name} onChangeText={setName} maxLength={Limits.channelNameMax} error={fields.name ?? null} autoCapitalize="none" testID="channel-name" />
        <Field label={ch.type === 'forum' || ch.type === 'media' ? 'Guidelines' : 'Description'} value={topic} onChangeText={setTopic} maxLength={Limits.channelTopicMax} multiline placeholder="What’s this channel for?" error={fields.topic ?? null} style={{ minHeight: 80, textAlignVertical: 'top' }} />
        {ch.type === 'voice' ? <Field label="User limit" value={userLimit} onChangeText={(t) => setUserLimit(t.replace(/\D/g, '').slice(0, 2))} keyboardType="number-pad" hint="0 means no limit. Up to 99." error={fields.userLimit ?? null} /> : null}
      </FormColumn>
      <Section label="Category">
        <ChoiceRows value={categoryId} onChange={setCategoryId} options={[{ value: 'none', label: 'No category' }, ...categories.map((cat) => ({ value: cat.id, label: cat.name }))]} />
      </Section>
      {ch.type !== 'voice' ? (
        <Section label="Slow mode" footer="Members wait this long between messages. People who can manage messages aren’t limited.">
          <ChoiceRows value={slowmode} onChange={setSlowmode} options={SLOWMODE} />
        </Section>
      ) : null}
      <Section>
        <SwitchRow title="Age-restricted (18+)" subtitle="Members under 18 can’t see or open this channel. Others confirm they’re 18 or older the first time they open it." value={ageRestricted} onChange={setAgeRestricted} last />
      </Section>
      <Section label="Access" footer={isPrivate ? 'Only roles and members listed below with View channel allowed can see it. Administrators always can.' : 'Everyone in the server can see this channel.'}>
        <SwitchRow title="Private channel" value={isPrivate} onChange={(v) => void setPrivate(v)} last testID="channel-private" />
      </Section>
      <Section label="Permissions">
        {ch.overwrites.map((ow) => (
          <OverwriteRow key={ow.id} ow={ow} ch={ch} last={false} />
        ))}
        <Row icon="Plus" title="Add a role" onPress={() => setAdding(true)} disabled={!addable.length} last />
      </Section>
      <Section>
        <Row
          icon="Trash"
          title="Delete channel"
          destructive
          last
          onPress={async () => {
            if (!(await confirm({ title: `Delete ${ch.name}?`, body: 'Its messages are deleted for everyone. This can’t be undone.', confirmLabel: 'Delete channel', destructive: true }))) return;
            try {
              await api('DELETE', `/channels/${channelId}`);
              router.dismissTo(`/server/${ch.serverId}`);
            } catch (e) {
              toast(errorMessage(e), 'error');
            }
          }}
        />
      </Section>
      <Sheet visible={adding} onClose={() => setAdding(false)} title="Add a role">
        {addable.length ? (
          <ActionList
            onDone={() => setAdding(false)}
            actions={addable.map((r) => ({
              label: r.isDefault ? '@everyone' : r.name,
              onPress: () => router.push({ pathname: '/channel/[channelId]/permissions', params: { channelId, target: r.id, type: 'role' } }),
            }))}
          />
        ) : (
          <T v="small" tone="muted" style={{ padding: space.lg }}>
            Every role already has settings here.
          </T>
        )}
      </Sheet>
      <View style={{ height: space.xl, backgroundColor: c.bg }} />
    </Screen>
  );
}
