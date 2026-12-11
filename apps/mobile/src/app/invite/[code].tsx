import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import type { Invite, ServerSnapshot } from '@omni/shared';
import { api, errorMessage, get } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { useSession } from '@/lib/session';
import { localPrefs } from '@/lib/storage';
import { applyDispatch, useStore } from '@/lib/store';
import { space } from '@/theme/tokens';
import { Button, EmptyState, Spinner, T } from '@/ui/primitives';
import { FormColumn, Header, Screen } from '@/ui/Screen';
import { ServerPreviewView } from '@/features/server/ServerPreviewView';

export default function InviteScreen() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const signedIn = useSession((s) => s.status === 'signedIn');
  const q = useQuery({ queryKey: ['invite', code], queryFn: () => get<Invite>(`/invites/${encodeURIComponent(code)}`, undefined, { anonymous: true }), retry: false });
  const member = useStore((s) => (q.data ? !!s.servers[q.data.server.id] : false));
  const { busy, error, run } = useSubmit();
  const inv = q.data;
  return (
    <Screen scroll>
      <Header title="Invite" />
      {q.isPending ? (
        <Spinner />
      ) : q.isError || !inv ? (
        <EmptyState icon="Link" title="This invite doesn’t work" body={q.error ? errorMessage(q.error) : 'It may have expired, been used up, or been deleted. Ask for a new one.'} />
      ) : (
        <View style={{ gap: space.lg }}>
          <ServerPreviewView s={inv.server} note={inv.inviter ? `${inv.inviter.displayName} invited you to join` : 'You’ve been invited to join'} />
          <FormColumn>
            {error ? (
              <T v="small" tone="danger">
                {error}
              </T>
            ) : null}
            {!signedIn ? (
              <>
                <T v="small" tone="muted">
                  You need an OMNI account to join. It’s free and takes a minute.
                </T>
                <Button
                  title="Create an account"
                  onPress={async () => {
                    await localPrefs.set('pendingInvite', code);
                    router.push('/sign-up');
                  }}
                />
                <Button
                  title="Sign in"
                  variant="secondary"
                  onPress={async () => {
                    await localPrefs.set('pendingInvite', code);
                    router.push('/sign-in');
                  }}
                />
              </>
            ) : member ? (
              <Button title="Open server" onPress={() => router.replace(`/server/${inv.server.id}`)} testID="invite-open" />
            ) : (
              <Button
                title="Join server"
                loading={busy}
                testID="invite-join"
                onPress={() =>
                  run(async () => {
                    const snap = await api<ServerSnapshot>('POST', `/invites/${encodeURIComponent(code)}`);
                    applyDispatch('SERVER_CREATE', snap);
                    router.replace(`/server/${snap.server.id}`);
                  })
                }
              />
            )}
            {inv.expiresAt ? (
              <T v="caption" tone="faint" style={{ textAlign: 'center' }}>
                This invite expires {new Date(inv.expiresAt).toLocaleString()}.
              </T>
            ) : null}
          </FormColumn>
        </View>
      )}
    </Screen>
  );
}
