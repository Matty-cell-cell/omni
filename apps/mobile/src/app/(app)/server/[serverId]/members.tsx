import { useInfiniteQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { memo, useEffect, useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';
import type { Member } from '@omni/shared';
import { errorMessage, get } from '@/lib/api';
import { rememberPublicUsers, useStore } from '@/lib/store';
import { topRole } from '@/lib/derived';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Avatar } from '@/ui/Avatar';
import { EmptyState, ErrorState, Field, Icon, Spinner, T, Touchable } from '@/ui/primitives';
import { Header } from '@/ui/Screen';
import { count } from '@/lib/format';

const PAGE = 100;

const MemberRow = memo(function MemberRow({ m, serverId, ownerId }: { m: Member; serverId: string; ownerId: string | undefined }) {
  const { c } = useTheme();
  const roles = useStore((s) => s.roles[serverId]);
  const colored = topRole(m, roles, { colored: true });
  const role = topRole(m, roles);
  const timedOut = !!m.timeoutUntil && Date.parse(m.timeoutUntil) > Date.now();
  return (
    <Touchable
      onPress={() => router.push({ pathname: '/user/[userId]', params: { userId: m.user.id, serverId } })}
      accessibilityRole="button"
      accessibilityLabel={`${m.nickname ?? m.user.displayName}${role ? `, ${role.name}` : ''}${m.user.id === ownerId ? ', owner' : ''}`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.sm }}
      testID={`member-${m.user.username}`}
    >
      <Avatar user={m.user} size={40} presence ringColor={c.bg} />
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
          <T v="bodyStrong" numberOfLines={1} style={{ color: colored?.color ?? c.text, flexShrink: 1 }}>
            {m.nickname ?? m.user.displayName}
          </T>
          {m.user.id === ownerId ? <Icon name="Crown" size={15} color={c.warning} weight="fill" /> : null}
          {timedOut ? <Icon name="Hourglass" size={15} color={c.danger} /> : null}
        </View>
        <T v="caption" tone="muted" numberOfLines={1}>
          @{m.user.username}
          {role ? `  ·  ${role.name}` : ''}
        </T>
      </View>
    </Touchable>
  );
});

export default function MembersScreen() {
  const { serverId } = useLocalSearchParams<{ serverId: string }>();
  const { c } = useTheme();
  const server = useStore((s) => s.servers[serverId]);
  const presences = useStore((s) => s.presences);
  const [input, setInput] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(input.trim()), 250);
    return () => clearTimeout(t);
  }, [input]);
  const query = useInfiniteQuery({
    queryKey: ['members', serverId, q],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const list = await get<Member[]>(`/servers/${serverId}/members`, { after: pageParam, limit: PAGE, q: q || undefined });
      rememberPublicUsers(list.map((m) => m.user));
      return list;
    },
    getNextPageParam: (last) => (last.length === PAGE && !q ? last[last.length - 1]!.user.id : undefined),
  });
  const all = query.data?.pages.flat() ?? [];
  const sorted = useMemo(() => {
    const online = (m: Member) => (presences[m.user.id]?.status ?? 'offline') !== 'offline';
    return [...all].sort((a, b) => Number(online(b)) - Number(online(a)) || (a.nickname ?? a.user.displayName).localeCompare(b.nickname ?? b.user.displayName));
  }, [all, presences]);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Members" subtitle={server ? count(server.memberCount, 'member') : null} />
      <View style={{ paddingHorizontal: space.lg, paddingVertical: space.sm }}>
        <Field value={input} onChangeText={setInput} placeholder="Search members" autoCapitalize="none" autoCorrect={false} accessibilityLabel="Search members" testID="members-search" />
      </View>
      <FlatList
        data={sorted}
        keyExtractor={(m) => m.user.id}
        renderItem={({ item }) => <MemberRow m={item} serverId={serverId} ownerId={server?.ownerId} />}
        onEndReached={() => query.hasNextPage && !query.isFetchingNextPage && void query.fetchNextPage()}
        ListEmptyComponent={query.isPending ? <Spinner /> : query.isError ? <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} /> : <EmptyState icon="Users" title="No one matches" />}
        ListFooterComponent={query.isFetchingNextPage ? <Spinner /> : undefined}
        keyboardShouldPersistTaps="handled"
      />
    </View>
  );
}
