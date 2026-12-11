import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Platform, Share, View } from 'react-native';
import { Permission, has, type Invite } from '@omni/shared';
import { api } from '@/lib/api';
import { inviteLink } from '@/lib/config';
import { useSubmit } from '@/lib/forms';
import { channelPerms } from '@/lib/permissions';
import { useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { toast } from '@/ui/overlays';
import { Button, ChoiceRows, Section, T } from '@/ui/primitives';
import { FormColumn, Header, Screen } from '@/ui/Screen';

const AGES: { value: string; label: string }[] = [
  { value: '1800', label: '30 minutes' },
  { value: '3600', label: '1 hour' },
  { value: '21600', label: '6 hours' },
  { value: '43200', label: '12 hours' },
  { value: '86400', label: '1 day' },
  { value: '604800', label: '7 days' },
  { value: '0', label: 'Never' },
];
const USES: { value: string; label: string }[] = [
  { value: '0', label: 'No limit' },
  { value: '1', label: '1 use' },
  { value: '5', label: '5 uses' },
  { value: '10', label: '10 uses' },
  { value: '25', label: '25 uses' },
  { value: '100', label: '100 uses' },
];

export default function CreateInvite() {
  const { serverId, channelId: fromChannel } = useLocalSearchParams<{ serverId: string; channelId?: string }>();
  const { c } = useTheme();
  const server = useStore((s) => s.servers[serverId]);
  const channels = useStore((s) => s.channels);
  // The invite lands people in a channel they can create invites for.
  const target = useMemo(() => {
    const st = useStore.getState();
    if (fromChannel && channels[fromChannel]) return channels[fromChannel]!;
    return Object.values(channels)
      .filter((ch) => ch.serverId === serverId && ch.type !== 'thread' && has(channelPerms(st, ch), Permission.CREATE_INVITE))
      .sort((a, b) => (a.type === 'text' ? 0 : 1) - (b.type === 'text' ? 0 : 1) || a.position - b.position)[0];
  }, [channels, serverId, fromChannel]);
  const [age, setAge] = useState('604800');
  const [uses, setUses] = useState('0');
  const [invite, setInvite] = useState<Invite | null>(null);
  const { busy, error, run } = useSubmit();
  const link = invite ? inviteLink(invite.code) : null;

  return (
    <Screen scroll>
      <Header title="Invite people" subtitle={server?.name} />
      {invite && link ? (
        <FormColumn style={{ paddingTop: space.lg }}>
          <T v="small" tone="muted">
            Send this link to people you want to invite. Anyone with it can join while it’s valid.
          </T>
          <View style={{ padding: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface2 }}>
            <T v="bodyStrong" selectable testID="invite-link">
              {link}
            </T>
            <T v="caption" tone="muted">
              Code: {invite.code}  ·  {invite.expiresAt ? `Expires ${new Date(invite.expiresAt).toLocaleString()}` : 'Never expires'}
              {invite.maxUses ? `  ·  ${invite.maxUses} uses` : ''}
            </T>
          </View>
          <Button
            title="Copy link"
            icon="Copy"
            onPress={async () => {
              await Clipboard.setStringAsync(link);
              toast('Link copied');
            }}
            testID="invite-copy"
          />
          {Platform.OS !== 'web' ? <Button title="Share" variant="secondary" icon="ArrowSquareOut" onPress={() => void Share.share({ message: `Join me in ${server?.name} on OMNI: ${link}` })} /> : null}
          <Button title="Make a different link" variant="ghost" onPress={() => setInvite(null)} />
        </FormColumn>
      ) : (
        <>
          <Section label="Expires after">
            <ChoiceRows value={age} options={AGES} onChange={setAge} />
          </Section>
          <Section label="Can be used">
            <ChoiceRows value={uses} options={USES} onChange={setUses} />
          </Section>
          <FormColumn style={{ paddingTop: space.lg }}>
            {!target ? (
              <T v="small" tone="danger">
                You don’t have permission to create invites in this server.
              </T>
            ) : (
              <T v="small" tone="muted">
                New members arrive in #{target.name}.
              </T>
            )}
            {error ? (
              <T v="small" tone="danger">
                {error}
              </T>
            ) : null}
            <Button
              title="Create link"
              loading={busy}
              disabled={!target}
              testID="invite-create"
              onPress={() => run(async () => setInvite(await api<Invite>('POST', `/channels/${target!.id}/invites`, { maxAge: Number(age), maxUses: Number(uses) })))}
            />
          </FormColumn>
        </>
      )}
    </Screen>
  );
}
