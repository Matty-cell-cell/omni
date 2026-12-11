import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import type { ServerPreview, ServerSnapshot } from '@omni/shared';
import { api, errorMessage, get } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { applyDispatch, useStore } from '@/lib/store';
import { space } from '@/theme/tokens';
import { Button, EmptyState, Spinner, T } from '@/ui/primitives';
import { FormColumn, Header, Screen } from '@/ui/Screen';
import { ServerPreviewView } from '@/features/server/ServerPreviewView';

export default function DiscoverServer() {
  const { serverId } = useLocalSearchParams<{ serverId: string }>();
  const q = useQuery({ queryKey: ['discover-server', serverId], queryFn: () => get<ServerPreview>(`/discover/servers/${serverId}`) });
  const member = useStore((s) => !!s.servers[serverId]);
  const { busy, error, run } = useSubmit();
  return (
    <Screen scroll>
      <Header title={q.data?.name ?? 'Community'} />
      {q.isPending ? (
        <Spinner />
      ) : q.isError || !q.data ? (
        <EmptyState icon="Compass" title="This community isn’t listed" body={q.error ? errorMessage(q.error) : undefined} />
      ) : (
        <View style={{ gap: space.lg }}>
          <ServerPreviewView s={q.data} />
          <FormColumn>
            {error ? (
              <T v="small" tone="danger">
                {error}
              </T>
            ) : null}
            {member ? (
              <Button title="Open server" onPress={() => router.replace(`/server/${serverId}`)} />
            ) : (
              <Button
                title="Join"
                loading={busy}
                testID="discover-join"
                onPress={() =>
                  run(async () => {
                    const snap = await api<ServerSnapshot>('POST', `/servers/${serverId}/join`);
                    applyDispatch('SERVER_CREATE', snap);
                    router.replace(`/server/${serverId}`);
                  })
                }
              />
            )}
            <T v="caption" tone="faint">
              Joining shares your display name, username and avatar with the members. You can leave whenever you like.
            </T>
          </FormColumn>
        </View>
      )}
    </Screen>
  );
}
