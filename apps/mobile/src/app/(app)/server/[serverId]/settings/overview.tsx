import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { DISCOVER_CATEGORIES, Limits, type NotificationLevel, type Server } from '@omni/shared';
import { api, mediaUrl } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { applyDispatch, useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { ServerIcon } from '@/ui/Avatar';
import { Banner, Button, ChoiceRows, Field, IconButton, Section, SwitchRow, T } from '@/ui/primitives';
import { FormColumn, Header, Screen } from '@/ui/Screen';
import { ImageField } from '@/features/common/ImageUpload';

type Img = { key: string | null; url: string | null };

export default function ServerOverview() {
  const { serverId } = useLocalSearchParams<{ serverId: string }>();
  const { c } = useTheme();
  const server = useStore((s) => s.servers[serverId]);
  const [name, setName] = useState(server?.name ?? '');
  const [description, setDescription] = useState(server?.description ?? '');
  const [icon, setIcon] = useState<Img | undefined>();
  const [banner, setBanner] = useState<Img | undefined>();
  const [visibility, setVisibility] = useState(server?.visibility ?? 'private');
  const [discoverable, setDiscoverable] = useState(!!server?.discoverable);
  const [category, setCategory] = useState(server?.category ?? 'none');
  const [tags, setTags] = useState<string[]>(server?.tags ?? []);
  const [tagInput, setTagInput] = useState('');
  const [defaultNotifications, setDefaultNotifications] = useState<NotificationLevel>(server?.defaultNotifications ?? 'mentions');
  const { busy, error, fields, run } = useSubmit();
  if (!server) return null;

  const addTag = () => {
    const t = tagInput.trim().toLowerCase().replace(/^#/, '').slice(0, Limits.serverTagMax);
    if (t && !tags.includes(t) && tags.length < Limits.serverTags) setTags([...tags, t]);
    setTagInput('');
  };

  const save = async () => {
    const body: Record<string, unknown> = {
      name: name.trim(),
      description: description.trim(),
      visibility,
      discoverable: visibility === 'public' && discoverable,
      category: category === 'none' ? null : category,
      tags,
      defaultNotifications,
    };
    if (icon) body.iconKey = icon.key;
    if (banner) body.bannerKey = banner.key;
    const res = await run(() => api<Server>('PATCH', `/servers/${serverId}`, body));
    if (res) {
      applyDispatch('SERVER_UPDATE', res);
      router.back();
    }
  };

  const listedIssues = visibility === 'public' && discoverable && (description.trim().length < 1 || category === 'none') ? 'To appear in Discover, add a description and choose a category.' : null;

  return (
    <Screen scroll>
      <Header title="Overview" right={<Button title="Save" size="sm" loading={busy} onPress={() => void save()} testID="overview-save" />} />
      {error ? <Banner tone="danger" text={error} /> : null}
      <FormColumn style={{ paddingTop: space.lg }}>
        <ImageField purpose="server_banner" shape="wide" label="Banner" url={banner ? banner.url : mediaUrl(server.bannerUrl)} onChange={(v) => setBanner(v ? { key: v.key, url: v.url } : { key: null, url: null })} />
        <ImageField purpose="server_icon" shape="square" label="Icon" url={icon ? icon.url : mediaUrl(server.iconUrl)} onChange={(v) => setIcon(v ? { key: v.key, url: v.url } : { key: null, url: null })} fallback={<ServerIcon name={name || server.name} iconUrl={null} size={88} />} />
        <Field label="Server name" value={name} onChangeText={setName} maxLength={Limits.serverNameMax} error={fields.name ?? null} testID="overview-name" />
        <Field label="Description" value={description} onChangeText={setDescription} maxLength={Limits.serverDescriptionMax} multiline placeholder="What’s this community about?" error={fields.description ?? null} hint={`${description.length}/${Limits.serverDescriptionMax}`} style={{ minHeight: 96, textAlignVertical: 'top' }} />
      </FormColumn>
      <Section label="Who can join">
        <ChoiceRows
          value={visibility}
          onChange={(v) => setVisibility(v)}
          options={[
            { value: 'private', label: 'Invite only', description: 'People join with an invite link.' },
            { value: 'public', label: 'Public', description: 'Anyone with the server’s page can join, no invite needed.' },
          ]}
        />
      </Section>
      {visibility === 'public' ? (
        <>
          <Section footer={listedIssues ?? 'Discover lists servers by size, age or name — whichever the person browsing picks. There is no paid placement.'}>
            <SwitchRow title="List in Discover" value={discoverable} onChange={setDiscoverable} last testID="overview-discoverable" />
          </Section>
          <Section label="Category">
            <ChoiceRows value={category} onChange={setCategory} options={[{ value: 'none', label: 'None' }, ...DISCOVER_CATEGORIES.map((d) => ({ value: d.id, label: d.label }))]} />
          </Section>
          <Section label={`Tags · ${tags.length} of ${Limits.serverTags}`}>
            <View style={{ padding: space.md, gap: space.sm }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                {tags.map((t) => (
                  <View key={t} style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: space.sm, borderRadius: radius.sm, borderWidth: 1, borderColor: c.border }}>
                    <T v="small">{t}</T>
                    <IconButton name="X" size={14} label={`Remove ${t}`} onPress={() => setTags(tags.filter((x) => x !== t))} />
                  </View>
                ))}
              </View>
              {tags.length < Limits.serverTags ? <Field value={tagInput} onChangeText={setTagInput} onSubmitEditing={addTag} onBlur={addTag} placeholder="Add a tag and press return" autoCapitalize="none" maxLength={Limits.serverTagMax} accessibilityLabel="Add a tag" /> : null}
            </View>
          </Section>
        </>
      ) : null}
      <Section label="Default notifications" footer="What members get notified about unless they choose otherwise. Mentions-only is kinder for big servers.">
        <ChoiceRows
          value={defaultNotifications}
          onChange={setDefaultNotifications}
          options={[
            { value: 'all', label: 'All messages' },
            { value: 'mentions', label: 'Only mentions' },
            { value: 'nothing', label: 'Nothing' },
          ]}
        />
      </Section>
    </Screen>
  );
}
