import { useQuery } from '@tanstack/react-query';
import { FlatList, View } from 'react-native';
import type { SessionInfo } from '@omni/shared';
import { api, errorMessage, get } from '@/lib/api';
import { relativeTime } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { confirm, toast } from '@/ui/overlays';
import { Button, ErrorState, Icon, Spinner, T } from '@/ui/primitives';
import { Header } from '@/ui/Screen';

function platformIcon(p: string) {
  return p === 'web' ? 'Globe' : 'DeviceMobile';
}

/** Where you’re signed in. Sign any device out if you don’t recognise it. */
export default function Sessions() {
  const { c } = useTheme();
  const q = useQuery({ queryKey: ['sessions'], queryFn: () => get<SessionInfo[]>('/auth/sessions') });
  const others = (q.data ?? []).filter((s) => !s.current);
  const revoke = async (s: SessionInfo) => {
    if (!(await confirm({ title: `Sign out ${s.deviceName}?`, confirmLabel: 'Sign out', destructive: true }))) return;
    try {
      await api('DELETE', `/auth/sessions/${s.id}`);
      void q.refetch();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Devices" />
      <FlatList
        data={q.data ?? []}
        keyExtractor={(s) => s.id}
        ListHeaderComponent={
          <T v="small" tone="muted" style={{ padding: space.lg }}>
            If you see a device you don’t recognise, sign it out and change your password.
          </T>
        }
        renderItem={({ item: s }) => (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, borderTopWidth: 1, borderColor: c.border }}>
            <Icon name={platformIcon(s.platform)} size={24} color={c.textMuted} />
            <View style={{ flex: 1 }}>
              <T v="bodyStrong">{s.deviceName}</T>
              <T v="small" tone="muted">
                {s.current ? 'This device' : `Active ${relativeTime(s.lastUsedAt)} · signed in ${new Date(s.createdAt).toLocaleDateString()}`}
              </T>
            </View>
            {!s.current ? <Button title="Sign out" size="sm" variant="dangerQuiet" onPress={() => void revoke(s)} /> : null}
          </View>
        )}
        ListEmptyComponent={q.isPending ? <Spinner /> : q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : undefined}
        ListFooterComponent={
          others.length > 1 ? (
            <View style={{ padding: space.lg }}>
              <Button
                title="Sign out all other devices"
                variant="secondary"
                onPress={async () => {
                  if (!(await confirm({ title: 'Sign out everywhere else?', body: 'You’ll stay signed in here.', confirmLabel: 'Sign out others', destructive: true }))) return;
                  try {
                    await api('POST', '/auth/sessions/revoke-others');
                    void q.refetch();
                  } catch (e) {
                    toast(errorMessage(e), 'error');
                  }
                }}
              />
            </View>
          ) : undefined
        }
      />
    </View>
  );
}
