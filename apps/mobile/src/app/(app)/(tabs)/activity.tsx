import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { memo, useCallback, useEffect, useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import type { AppNotification } from '@omni/shared';
import { api, errorMessage, get } from '@/lib/api';
import { shortAgo } from '@/lib/format';
import { onDispatch, useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Avatar } from '@/ui/Avatar';
import { Sheet, toast } from '@/ui/overlays';
import { Button, EmptyState, ErrorState, Icon, Segmented, Spinner, T, Touchable } from '@/ui/primitives';
import { Header } from '@/ui/Screen';
import { notificationIcon, notificationText } from '@/features/activity/text';

const PAGE = 30;
type Filter = 'all' | 'mentions';

function open(n: AppNotification, explain: (n: AppNotification) => void) {
  switch (n.type) {
    case 'mention':
    case 'reply':
    case 'announcement':
      if (n.channel) router.push({ pathname: '/channel/[channelId]', params: { channelId: n.channel.id, ...(n.message ? { message: n.message.id } : {}) } });
      return;
    case 'friend_request':
      router.push('/requests');
      return;
    case 'friend_accept':
      if (n.actor) router.push(`/user/${n.actor.id}`);
      return;
    case 'group_add':
    case 'missed_call':
      if (n.channel) router.push(`/channel/${n.channel.id}`);
      return;
    case 'server_invite': {
      const code = (n.data as { code?: string }).code;
      if (code) router.push(`/invite/${code}`);
      return;
    }
    case 'moderation': {
      const kind = (n.data as { kind?: string }).kind;
      if (kind === 'report' && n.server) router.push(`/server/${n.server.id}/settings/reports`);
      else if (kind === 'raid' && n.server) router.push(`/server/${n.server.id}/settings/safety`);
      else explain(n);
      return;
    }
    case 'report_update':
      router.push('/settings/reports');
      return;
  }
}

const NotificationRow = memo(function NotificationRow({ n, onOpen }: { n: AppNotification; onOpen: (n: AppNotification) => void }) {
  const { c } = useTheme();
  const unread = !n.readAt;
  return (
    <Touchable
      onPress={() => onOpen(n)}
      accessibilityRole="button"
      accessibilityLabel={`${unread ? 'Unread. ' : ''}${notificationText(n)}. ${shortAgo(n.createdAt)}`}
      testID={`notification-${n.type}`}
      style={{ flexDirection: 'row', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, backgroundColor: unread ? c.surface : undefined }}
    >
      <View style={{ width: 40 }}>
        {n.actor ? (
          <View>
            <Avatar user={n.actor} size={40} />
            <View style={{ position: 'absolute', right: -4, bottom: -4, width: 22, height: 22, borderRadius: 11, backgroundColor: c.bg, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={notificationIcon(n)} size={14} color={c.textMuted} weight="bold" />
            </View>
          </View>
        ) : (
          <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: c.surface2, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={notificationIcon(n)} size={20} color={n.type === 'moderation' ? c.warning : c.textMuted} />
          </View>
        )}
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <T v={unread ? 'bodyStrong' : 'body'} style={{ fontSize: 15 }}>
          {notificationText(n)}
        </T>
        {n.message?.content ? (
          <T v="small" tone="muted" numberOfLines={2}>
            {n.message.content}
          </T>
        ) : null}
        <T v="caption" tone="faint">
          {shortAgo(n.createdAt)}
        </T>
      </View>
      {unread ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.accent, marginTop: 8 }} accessibilityElementsHidden /> : null}
    </Touchable>
  );
});

export default function ActivityTab() {
  const { c } = useTheme();
  const qc = useQueryClient();
  const unreadCount = useStore((s) => s.unreadNotifications);
  const [filter, setFilter] = useState<Filter>('all');
  const [explaining, setExplaining] = useState<AppNotification | null>(null);
  const q = useInfiniteQuery({
    queryKey: ['notifications', filter],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => get<AppNotification[]>('/notifications', { before: pageParam, limit: PAGE, type: filter }),
    getNextPageParam: (last) => (last.length === PAGE ? last[last.length - 1]!.id : undefined),
  });

  // New notifications arrive over the realtime connection: refresh the list when they do.
  useEffect(
    () =>
      onDispatch((t) => {
        if (t === 'NOTIFICATION_CREATE') void qc.invalidateQueries({ queryKey: ['notifications'] });
      }),
    [qc],
  );
  useFocusEffect(
    useCallback(() => {
      void q.refetch();
    }, []), // eslint-disable-line react-hooks/exhaustive-deps
  );

  const markRead = async (ids: string[] | 'all') => {
    try {
      await api('POST', '/notifications/read', { ids });
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  const onOpen = (n: AppNotification) => {
    if (!n.readAt) void markRead([n.id]);
    open(n, setExplaining);
  };

  const list = q.data?.pages.flat() ?? [];
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }} testID="activity-tab">
      <Header large title="Activity" right={unreadCount ? <Button title="Mark all read" variant="ghost" size="sm" onPress={() => void markRead('all')} testID="mark-all-read" /> : null} />
      <View style={{ paddingHorizontal: space.lg, paddingBottom: space.sm }}>
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'All' },
            { value: 'mentions', label: 'Mentions' },
          ]}
        />
      </View>
      <FlatList
        data={list}
        keyExtractor={(n) => n.id}
        renderItem={({ item }) => <NotificationRow n={item} onOpen={onOpen} />}
        ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: c.border, marginLeft: 68 }} />}
        refreshControl={<RefreshControl refreshing={q.isRefetching && !q.isFetchingNextPage} onRefresh={() => void q.refetch()} tintColor={c.textMuted} />}
        onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && void q.fetchNextPage()}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={
          q.isPending ? (
            <Spinner />
          ) : q.isError ? (
            <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
          ) : (
            <EmptyState
              icon="Bell"
              title={filter === 'mentions' ? 'No mentions' : 'You’re all caught up'}
              body="Mentions, replies, friend requests and notices from moderators show up here. OMNI doesn’t send reminders to bring you back."
            />
          )
        }
        ListFooterComponent={q.isFetchingNextPage ? <Spinner /> : undefined}
        contentContainerStyle={list.length ? undefined : { flexGrow: 1 }}
      />
      <Sheet visible={!!explaining} onClose={() => setExplaining(null)} title={explaining?.server?.name ?? 'Moderation'}>
        {explaining ? (
          <View style={{ paddingHorizontal: space.lg, gap: space.md, paddingBottom: space.md }}>
            <T v="body">{notificationText(explaining)}</T>
            <T v="small" tone="muted">
              Moderators of a server decide its rules. If you think this was a mistake, you can message the server’s moderators, or report the server to OMNI if it breaks the platform rules.
            </T>
            <T v="caption" tone="faint">
              {new Date(explaining.createdAt).toLocaleString()}
            </T>
            <Button title="Done" variant="secondary" onPress={() => setExplaining(null)} />
          </View>
        ) : null}
      </Sheet>
    </View>
  );
}
