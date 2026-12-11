import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';
import type { PublicUser } from '@omni/shared';
import { api, errorMessage, get } from '@/lib/api';
import { relativeTime } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Avatar } from '@/ui/Avatar';
import { confirm, toast } from '@/ui/overlays';
import { Button, EmptyState, ErrorState, Field, Spinner, T } from '@/ui/primitives';
import { Header } from '@/ui/Screen';

interface Ban {
  user: PublicUser;
  reason: string | null;
  moderator: PublicUser | null;
  createdAt: string;
}

export default function Bans() {
  const { serverId } = useLocalSearchParams<{ serverId: string }>();
  const { c } = useTheme();
  const [filter, setFilter] = useState('');
  const q = useQuery({ queryKey: ['bans', serverId], queryFn: () => get<Ban[]>(`/servers/${serverId}/bans`) });
  const list = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return (q.data ?? []).filter((b) => !f || b.user.username.includes(f) || b.user.displayName.toLowerCase().includes(f));
  }, [q.data, filter]);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Bans" subtitle={q.data ? `${q.data.length}` : null} />
      {(q.data?.length ?? 0) > 8 ? (
        <View style={{ padding: space.md }}>
          <Field value={filter} onChangeText={setFilter} placeholder="Search bans" accessibilityLabel="Search bans" autoCapitalize="none" />
        </View>
      ) : null}
      <FlatList
        data={list}
        keyExtractor={(b) => b.user.id}
        renderItem={({ item: b }) => (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, borderBottomWidth: 1, borderColor: c.border }}>
            <Avatar user={b.user} size={36} />
            <View style={{ flex: 1 }}>
              <T v="bodyStrong">{b.user.displayName}</T>
              <T v="small" tone="muted">{`@${b.user.username} · ${relativeTime(b.createdAt)}${b.moderator ? ` by ${b.moderator.displayName}` : ''}`}</T>
              {b.reason ? <T v="small">{b.reason}</T> : null}
            </View>
            <Button
              title="Unban"
              size="sm"
              variant="secondary"
              onPress={async () => {
                if (!(await confirm({ title: `Unban ${b.user.displayName}?`, body: 'They’ll be able to join again with an invite.', confirmLabel: 'Unban' }))) return;
                try {
                  await api('DELETE', `/servers/${serverId}/bans/${b.user.id}`);
                  void q.refetch();
                } catch (e) {
                  toast(errorMessage(e), 'error');
                }
              }}
            />
          </View>
        )}
        ListEmptyComponent={q.isPending ? <Spinner /> : q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : <EmptyState icon="Prohibit" title="No bans" body="Ban someone from their profile in this server." />}
      />
    </View>
  );
}
