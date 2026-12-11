import { router } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import type { Channel } from '@omni/shared';
import { localPrefs } from '@/lib/storage';
import { useStore } from '@/lib/store';
import { space } from '@/theme/tokens';
import { Button, EmptyState, Spinner } from '@/ui/primitives';

/**
 * Age-restricted channels ask once per channel on this device. The server separately refuses
 * these channels to anyone under 18, so this is a courtesy for adults, not the safeguard.
 */
export function AgeGate({ channel, children }: { channel: Channel; children: ReactNode }) {
  const parent = useStore((s) => (channel.parentId ? s.channels[channel.parentId] : undefined));
  const restricted = channel.ageRestricted || !!parent?.ageRestricted;
  const key = `age-ok.${parent?.id ?? channel.id}`;
  const [ok, setOk] = useState<boolean | null>(restricted ? null : true);
  useEffect(() => {
    if (!restricted) return setOk(true);
    void localPrefs.get(key).then((v) => setOk(v === '1'));
  }, [restricted, key]);
  if (ok === null) return <Spinner />;
  if (ok) return <>{children}</>;
  return (
    <View style={{ flex: 1, justifyContent: 'center' }}>
      <EmptyState
        icon="ShieldWarning"
        title="This channel is for adults"
        body="Its members marked it 18+. It may contain mature content."
        action={
          <View style={{ gap: space.sm, alignItems: 'stretch', minWidth: 220 }}>
            <Button
              title="I’m 18 or older"
              testID="age-confirm"
              onPress={() => {
                void localPrefs.set(key, '1');
                setOk(true);
              }}
            />
            <Button title="Go back" variant="ghost" onPress={() => router.back()} />
          </View>
        }
      />
    </View>
  );
}
