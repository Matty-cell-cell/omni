import { useState } from 'react';
import { Platform, View } from 'react-native';
import type { Id, UserSettings } from '@omni/shared';
import { pushAvailability, registerPush } from '@/lib/push';
import { saveSettings, useSettings } from '@/lib/settings';
import { isMuted, useStore } from '@/lib/store';
import { space } from '@/theme/tokens';
import { ServerIcon } from '@/ui/Avatar';
import { Sheet } from '@/ui/overlays';
import { Banner, ChoiceRows, Row, Section, Spinner, SwitchRow, T } from '@/ui/primitives';
import { Header, Screen } from '@/ui/Screen';
import { NotificationLevelSheet } from '@/features/common/MuteSheet';

const TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);

function timeLabel(hhmm: string, use24h: boolean) {
  if (use24h) return hhmm;
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

function localTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

const LEVEL_LABEL = { all: 'All messages', mentions: 'Mentions', nothing: 'Nothing' } as const;

export default function NotificationSettings() {
  const s = useSettings();
  const me = useStore((st) => st.me);
  const servers = useStore((st) => st.servers);
  const order = useStore((st) => st.serverOrder);
  const overrides = useStore((st) => st.overrides);
  const [pushNote, setPushNote] = useState<string | null>(null);
  const [picking, setPicking] = useState<'start' | 'end' | null>(null);
  const [serverSheet, setServerSheet] = useState<Id | null>(null);
  if (!s || !me) return <Spinner />;
  const avail = pushAvailability();
  const use24h = s.use24HourClock;
  const qh = s.quietHours;
  const setQuiet = (patch: Partial<UserSettings['quietHours']>) => void saveSettings({ quietHours: { ...qh, ...patch, timezone: localTimeZone() } });
  const sheetServer = serverSheet ? servers[serverSheet] : undefined;

  return (
    <Screen scroll>
      <Header title="Notifications" />
      {!avail.ok ? <Banner tone="info" text={avail.reason} /> : pushNote ? <Banner tone="warn" text={pushNote} /> : null}
      {me.statusPreference === 'dnd' ? <Banner tone="info" icon="Moon" text="You’re on Do not disturb, so push notifications are paused." /> : null}
      <Section label="Push notifications" footer={Platform.OS === 'web' ? undefined : 'Sent through Apple or Google. Message previews are included unless you turn them off in your phone’s settings.'}>
        <SwitchRow
          title="Allow push notifications"
          value={s.pushEnabled}
          disabled={!avail.ok}
          onChange={async (v) => {
            const ok = await saveSettings({ pushEnabled: v });
            if (ok && v) {
              const r = await registerPush();
              setPushNote(r.ok ? null : r.reason);
            }
          }}
        />
        <SwitchRow title="Sounds" subtitle="Play a sound with notifications." value={s.notificationSounds} onChange={(v) => void saveSettings({ notificationSounds: v })} last />
      </Section>
      <Section label="Notify me about" footer="For mentions and messages in servers, choose per server below or per channel from its menu.">
        <SwitchRow title="Direct and group messages" value={s.notifyDirectMessages} onChange={(v) => void saveSettings({ notifyDirectMessages: v })} />
        <SwitchRow title="Message requests" value={s.notifyMessageRequests} onChange={(v) => void saveSettings({ notifyMessageRequests: v })} />
        <SwitchRow title="Friend requests" value={s.notifyFriendRequests} onChange={(v) => void saveSettings({ notifyFriendRequests: v })} />
        <SwitchRow title="Replies to my messages" value={s.notifyReplies} onChange={(v) => void saveSettings({ notifyReplies: v })} last />
      </Section>
      <Section label="Quiet hours" footer={qh.enabled ? `No push notifications between these times (${qh.timezone}). Everything still shows in Activity.` : 'Pause push notifications every night, or whenever you like.'}>
        <SwitchRow title="Quiet hours" value={qh.enabled} onChange={(v) => setQuiet({ enabled: v })} last={!qh.enabled} />
        {qh.enabled ? (
          <>
            <Row title="From" value={timeLabel(qh.start, use24h)} onPress={() => setPicking('start')} chevron />
            <Row title="Until" value={timeLabel(qh.end, use24h)} onPress={() => setPicking('end')} chevron last />
          </>
        ) : null}
      </Section>
      {order.length ? (
        <Section label="Servers">
          {order.map((id, i) => {
            const sv = servers[id];
            if (!sv) return null;
            const ov = overrides[id];
            const muted = isMuted(overrides, id);
            const level = ov?.level ?? sv.defaultNotifications;
            return (
              <Row
                key={id}
                title={sv.name}
                leading={<ServerIcon name={sv.name} iconUrl={sv.iconUrl} size={32} />}
                value={muted ? 'Muted' : `${LEVEL_LABEL[level]}${ov?.level ? '' : ' (default)'}`}
                onPress={() => setServerSheet(id)}
                chevron
                last={i === order.length - 1}
              />
            );
          })}
        </Section>
      ) : null}
      <Sheet visible={picking !== null} onClose={() => setPicking(null)} title={picking === 'start' ? 'Quiet from' : 'Quiet until'}>
        <View style={{ paddingBottom: space.md }}>
          <ChoiceRows
            value={picking === 'start' ? qh.start : qh.end}
            options={TIMES.map((t) => ({ value: t, label: timeLabel(t, use24h) }))}
            onChange={(t) => {
              setQuiet(picking === 'start' ? { start: t } : { end: t });
              setPicking(null);
            }}
          />
        </View>
      </Sheet>
      {sheetServer ? <NotificationLevelSheet targetId={sheetServer.id} label={sheetServer.name} defaultLevel={sheetServer.defaultNotifications} isServer visible onClose={() => setServerSheet(null)} /> : null}
      <T v="caption" tone="faint" style={{ textAlign: 'center', marginTop: space.xl, paddingHorizontal: space.xl }}>
        OMNI doesn’t send reminder or “you might like” notifications. Only things that happened to you.
      </T>
    </Screen>
  );
}
