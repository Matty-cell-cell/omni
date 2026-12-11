import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Limits, type ServerSnapshot } from '@omni/shared';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { applyDispatch, useStore } from '@/lib/store';
import { space } from '@/theme/tokens';
import { ImageField } from '@/features/common/ImageUpload';
import { Button, ChoiceRows, Field, Section, T } from '@/ui/primitives';
import { FormColumn, Header, Screen } from '@/ui/Screen';

type Template = 'basic' | 'community' | 'study' | 'gaming';
const TEMPLATES: { value: Template; label: string; description: string }[] = [
  { value: 'basic', label: 'Friends', description: '#general and a voice channel. Add more later.' },
  { value: 'community', label: 'Community', description: 'Welcome and rules channels, general chat, a help forum, a showcase and two voice rooms.' },
  { value: 'study', label: 'Study group', description: 'General chat, a resources forum and two study rooms.' },
  { value: 'gaming', label: 'Gaming', description: 'General, clips, looking-for-group and three voice channels.' },
];

export default function CreateServer() {
  const me = useStore((s) => s.me);
  const [name, setName] = useState(me ? `${me.displayName}’s server` : '');
  const [icon, setIcon] = useState<{ key: string; url: string } | null>(null);
  const [template, setTemplate] = useState<Template>('basic');
  const { busy, error, fields, run } = useSubmit();
  return (
    <Screen scroll>
      <Header title="Create a server" />
      <FormColumn style={{ paddingTop: space.lg }}>
        <T v="small" tone="muted">
          Your server is where you and your people talk. It’s private until you decide otherwise, and every feature is free.
        </T>
        <ImageField purpose="server_icon" url={icon?.url ?? null} onChange={setIcon} label="Server icon (optional)" shape="square" />
        <Field label="Server name" value={name} onChangeText={setName} maxLength={Limits.serverNameMax} error={fields.name ?? null} testID="create-server-name" autoFocus />
      </FormColumn>
      <Section label="Start from">
        <ChoiceRows value={template} options={TEMPLATES} onChange={setTemplate} />
      </Section>
      <FormColumn style={{ paddingTop: space.lg }}>
        {error ? (
          <T v="small" tone="danger">
            {error}
          </T>
        ) : null}
        <Button
          title="Create server"
          loading={busy}
          disabled={name.trim().length < Limits.serverNameMin}
          testID="create-server-submit"
          onPress={() =>
            run(async () => {
              const snap = await api<ServerSnapshot>('POST', '/servers', { name: name.trim(), template, iconKey: icon?.key ?? null });
              applyDispatch('SERVER_CREATE', snap);
              router.replace(`/server/${snap.server.id}`);
            })
          }
        />
        <View style={{ height: space.md }} />
      </FormColumn>
    </Screen>
  );
}
