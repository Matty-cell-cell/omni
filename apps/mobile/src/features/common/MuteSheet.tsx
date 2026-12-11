import { View } from 'react-native';
import type { Id, NotificationLevel } from '@omni/shared';
import { api, errorMessage } from '@/lib/api';
import { isMuted, useStore } from '@/lib/store';
import { space } from '@/theme/tokens';
import { ActionList, Sheet, toast } from '@/ui/overlays';
import { ChoiceRows, Section, SwitchRow, T } from '@/ui/primitives';

const DURATIONS: { label: string; seconds: number }[] = [
  { label: 'For 15 minutes', seconds: 15 * 60 },
  { label: 'For 1 hour', seconds: 3600 },
  { label: 'For 8 hours', seconds: 8 * 3600 },
  { label: 'For 24 hours', seconds: 86_400 },
  { label: 'Until I turn it back on', seconds: -1 },
];

export async function setMute(targetId: Id, seconds: number | null) {
  try {
    await api('PUT', `/notification-overrides/${targetId}`, { muteSeconds: seconds });
    toast(seconds === null ? 'Unmuted' : 'Muted');
  } catch (e) {
    toast(errorMessage(e), 'error');
  }
}

/** Mute for a while, or unmute. Muting hides unread dots and stops notifications, except direct mentions in servers you chose. */
export function MuteSheet({ targetId, label, visible, onClose }: { targetId: Id; label: string; visible: boolean; onClose: () => void }) {
  const muted = useStore((s) => isMuted(s.overrides, targetId));
  return (
    <Sheet visible={visible} onClose={onClose} title={muted ? `Unmute ${label}?` : `Mute ${label}`}>
      <ActionList
        onDone={onClose}
        actions={
          muted
            ? [{ label: 'Unmute', icon: 'Bell', onPress: () => void setMute(targetId, null), testID: 'unmute' }]
            : DURATIONS.map((d) => ({ label: d.label, onPress: () => void setMute(targetId, d.seconds), testID: `mute-${d.seconds}` }))
        }
      />
    </Sheet>
  );
}

const LEVELS: { value: NotificationLevel | 'default'; label: string; description?: string }[] = [
  { value: 'default', label: 'Server default' },
  { value: 'all', label: 'All messages' },
  { value: 'mentions', label: 'Only mentions and replies' },
  { value: 'nothing', label: 'Nothing' },
];

/** Which messages notify you, per server or channel. */
export function NotificationLevelSheet({ targetId, label, visible, onClose, defaultLevel, isServer }: { targetId: Id; label: string; visible: boolean; onClose: () => void; defaultLevel: NotificationLevel; isServer?: boolean }) {
  const override = useStore((s) => s.overrides[targetId]);
  const value = override?.level ?? 'default';
  return (
    <Sheet visible={visible} onClose={onClose} title={`Notifications for ${label}`}>
      <View style={{ paddingHorizontal: space.lg, paddingBottom: space.sm }}>
        <T v="small" tone="muted">
          The server default is “{LEVELS.find((l) => l.value === defaultLevel)?.label.toLowerCase()}”.
        </T>
      </View>
      <Section>
        <ChoiceRows
          value={value}
          options={LEVELS}
          onChange={async (v) => {
            try {
              await api('PUT', `/notification-overrides/${targetId}`, { level: v === 'default' ? null : v });
            } catch (e) {
              toast(errorMessage(e), 'error');
            }
          }}
        />
      </Section>
      {isServer ? (
        <Section>
          <SwitchRow
            title="Ignore @everyone and @here"
            subtitle="Announcements to the whole server won’t notify you. Direct mentions still do."
            value={!!override?.suppressEveryone}
            onChange={async (v) => {
              try {
                await api('PUT', `/notification-overrides/${targetId}`, { suppressEveryone: v });
              } catch (e) {
                toast(errorMessage(e), 'error');
              }
            }}
            last
          />
        </Section>
      ) : null}
    </Sheet>
  );
}
