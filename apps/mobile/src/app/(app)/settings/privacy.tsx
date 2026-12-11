import { router } from 'expo-router';
import { useState } from 'react';
import type { DmPolicy, FriendRequestPolicy } from '@omni/shared';
import { get } from '@/lib/api';
import { saveSettings, useSettings } from '@/lib/settings';
import { useStore } from '@/lib/store';
import { toast } from '@/ui/overlays';
import { ChoiceRows, Row, Section, Spinner, SwitchRow } from '@/ui/primitives';
import { Header, Screen } from '@/ui/Screen';
import { saveJson } from '@/features/common/saveJson';

const DM_OPTIONS: { value: DmPolicy; label: string; description: string }[] = [
  { value: 'everyone', label: 'Anyone', description: 'People who aren’t friends land in Requests until you accept.' },
  { value: 'server_members', label: 'Friends and people in my servers', description: 'Others can’t start a conversation with you.' },
  { value: 'friends', label: 'Friends only', description: 'The quietest option.' },
];

const FR_OPTIONS: { value: FriendRequestPolicy; label: string; description?: string }[] = [
  { value: 'everyone', label: 'Anyone' },
  { value: 'mutual_servers', label: 'People in my servers' },
  { value: 'friends_of_friends', label: 'Friends of friends' },
  { value: 'nobody', label: 'Nobody', description: 'You can still send requests yourself.' },
];

export default function PrivacySettings() {
  const s = useSettings();
  const me = useStore((st) => st.me);
  const blocked = useStore((st) => Object.values(st.relationships).filter((r) => r.type === 'blocked').length);
  const [exporting, setExporting] = useState(false);
  if (!s || !me) return <Spinner />;
  return (
    <Screen scroll>
      <Header title="Privacy & safety" />
      {me.isMinor ? (
        <Section footer="Because you’re under 18, OMNI starts you with stricter settings and keeps age-restricted channels closed. You can loosen some of these, but not that one.">
          <Row icon="ShieldCheck" title="Extra protection is on" last />
        </Section>
      ) : null}
      <Section label="Who can message you">
        <ChoiceRows value={s.dmPolicy} options={DM_OPTIONS} onChange={(v) => void saveSettings({ dmPolicy: v })} />
      </Section>
      <Section label="Who can send you friend requests">
        <ChoiceRows value={s.friendRequestPolicy} options={FR_OPTIONS} onChange={(v) => void saveSettings({ friendRequestPolicy: v })} />
      </Section>
      <Section label="Visibility" footer="Turning off online status makes you appear offline to everyone, the same as Invisible.">
        <SwitchRow title="Show when I’m online" value={s.showOnlineStatus} onChange={(v) => void saveSettings({ showOnlineStatus: v })} />
        <SwitchRow title="Read receipts" subtitle="In one-to-one conversations, show the other person when you’ve read their messages. Off means you won’t see theirs either." value={s.sendReadReceipts} onChange={(v) => void saveSettings({ sendReadReceipts: v })} last />
      </Section>
      <Section label="Safety">
        <SwitchRow title="Blur media from people who aren’t friends" subtitle="Images and videos in direct messages stay blurred until you tap them." value={s.blurMediaFromStrangers} onChange={(v) => void saveSettings({ blurMediaFromStrangers: v })} />
        <Row icon="Prohibit" title="Blocked people" value={blocked ? String(blocked) : 'None'} onPress={() => router.push({ pathname: '/friends', params: { tab: 'blocked' } })} chevron />
        <Row icon="Flag" title="Your reports" onPress={() => router.push('/settings/reports')} chevron last />
      </Section>
      <Section label="Your data" footer="OMNI never sells or shares your data, and has no ads. The export has your account, settings, servers, friends, notes, devices, reports and the messages you’ve sent.">
        <Row
          icon="DownloadSimple"
          title={exporting ? 'Preparing…' : 'Download my data'}
          disabled={exporting}
          onPress={async () => {
            setExporting(true);
            try {
              const data = await get<unknown>('/users/@me/export');
              await saveJson(`omni-data-${me.username}.json`, data);
            } catch (e) {
              toast((e as Error).message || 'Couldn’t export your data.', 'error');
            } finally {
              setExporting(false);
            }
          }}
          last
        />
      </Section>
    </Screen>
  );
}
