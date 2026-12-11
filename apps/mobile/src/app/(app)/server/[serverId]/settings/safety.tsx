import { useLocalSearchParams } from 'expo-router';
import type { Server, VerificationLevel } from '@omni/shared';
import { api, errorMessage } from '@/lib/api';
import { applyDispatch, useStore } from '@/lib/store';
import { toast } from '@/ui/overlays';
import { Banner, ChoiceRows, Section, SwitchRow } from '@/ui/primitives';
import { Header, Screen } from '@/ui/Screen';

const LEVELS: { value: VerificationLevel; label: string; description: string }[] = [
  { value: 'none', label: 'None', description: 'Anyone who joins can talk right away.' },
  { value: 'email', label: 'Confirmed email', description: 'Members must have confirmed their email to send messages.' },
  { value: 'account_age', label: 'Account older than 10 minutes', description: 'Also requires a confirmed email.' },
  { value: 'member_age', label: 'Member for 10 minutes', description: 'Also the above. New members wait 10 minutes before they can talk, which slows drive-by spam.' },
];

export default function Safety() {
  const { serverId } = useLocalSearchParams<{ serverId: string }>();
  const server = useStore((s) => s.servers[serverId]);
  if (!server) return null;
  const patch = async (body: Partial<Server>) => {
    try {
      applyDispatch('SERVER_UPDATE', await api<Server>('PATCH', `/servers/${serverId}`, body));
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  return (
    <Screen scroll>
      <Header title="Safety" />
      {server.invitesPaused ? <Banner tone="warn" icon="ShieldWarning" text="Invites are paused. Nobody new can join until you turn them back on." /> : null}
      <Section label="Verification" footer="Applies to members without a role. Roles you give people skip these checks.">
        <ChoiceRows value={server.verificationLevel} options={LEVELS} onChange={(v) => void patch({ verificationLevel: v })} />
      </Section>
      <Section label="Raids" footer="Raid protection watches for an unusual burst of joins. If it sees one, it pauses invites and tells moderators in Activity. Nothing else changes.">
        <SwitchRow title="Raid protection" value={server.raidProtection} onChange={(v) => void patch({ raidProtection: v })} testID="raid-protection" />
        <SwitchRow title="Pause invites" subtitle="Stop new people from joining for now." value={server.invitesPaused} onChange={(v) => void patch({ invitesPaused: v })} last testID="pause-invites" />
      </Section>
    </Screen>
  );
}
