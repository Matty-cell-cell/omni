import { useInfiniteQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { FlatList, View } from 'react-native';
import type { ModerationCase } from '@omni/shared';
import { errorMessage, get } from '@/lib/api';
import { duration, relativeTime } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Avatar } from '@/ui/Avatar';
import { EmptyState, ErrorState, Icon, Spinner, T, Touchable } from '@/ui/primitives';
import { Header } from '@/ui/Screen';
import type { IconName } from '@/ui/icons';

const ACTION: Record<ModerationCase['action'], { label: string; icon: IconName }> = {
  warn: { label: 'Warned', icon: 'Warning' },
  timeout: { label: 'Timed out', icon: 'Hourglass' },
  timeout_remove: { label: 'Timeout removed', icon: 'Hourglass' },
  kick: { label: 'Removed', icon: 'UserMinus' },
  ban: { label: 'Banned', icon: 'Gavel' },
  unban: { label: 'Unbanned', icon: 'Gavel' },
  message_delete: { label: 'Message deleted', icon: 'Trash' },
};

/** Every warning, timeout, removal and ban, newest first. Optionally for one member. */
export default function ModerationHistory() {
  const { serverId, userId } = useLocalSearchParams<{ serverId: string; userId?: string }>();
  const { c } = useTheme();
  const q = useInfiniteQuery({
    queryKey: ['cases', serverId, userId ?? null],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => get<ModerationCase[]>(`/servers/${serverId}/moderation/cases`, { userId, before: pageParam, limit: 50 }),
    getNextPageParam: (last) => (last.length === 50 ? last[last.length - 1]!.id : undefined),
  });
  const items = q.data?.pages.flat() ?? [];
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Moderation history" />
      <FlatList
        data={items}
        keyExtractor={(m) => m.id}
        onRefresh={() => void q.refetch()}
        refreshing={q.isRefetching}
        onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && void q.fetchNextPage()}
        renderItem={({ item: m }) => {
          const a = ACTION[m.action];
          return (
            <Touchable onPress={() => router.push({ pathname: '/user/[userId]', params: { userId: m.target.id, serverId } })} accessibilityRole="button" style={{ flexDirection: 'row', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, borderBottomWidth: 1, borderColor: c.border }}>
              <Avatar user={m.target} size={36} />
              <View style={{ flex: 1, gap: 2 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
                  <Icon name={a.icon} size={16} color={m.action === 'ban' || m.action === 'kick' ? c.danger : c.textMuted} />
                  <T v="bodyStrong" style={{ flex: 1 }} numberOfLines={1}>
                    {`${a.label}: ${m.target.displayName}`}
                  </T>
                </View>
                <T v="small" tone="muted">
                  {`${relativeTime(m.createdAt)}${m.moderator ? ` by ${m.moderator.displayName}` : ''}${m.durationSeconds ? ` · ${duration(m.durationSeconds)}` : ''}`}
                </T>
                {m.reason ? <T v="small">{m.reason}</T> : null}
              </View>
            </Touchable>
          );
        }}
        ListEmptyComponent={q.isPending ? <Spinner /> : q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : <EmptyState icon="Gavel" title="No moderation actions yet" />}
        ListFooterComponent={q.isFetchingNextPage ? <Spinner /> : undefined}
      />
    </View>
  );
}
