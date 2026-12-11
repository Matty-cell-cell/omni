import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { FlatList, View } from 'react-native';
import type { Message } from '@omni/shared';
import { errorMessage, get } from '@/lib/api';
import { messageTimestamp } from '@/lib/format';
import { onDispatch, useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Avatar } from '@/ui/Avatar';
import { EmptyState, ErrorState, Spinner, T, Touchable } from '@/ui/primitives';
import { Header } from '@/ui/Screen';
import { Attachments } from '@/features/chat/Attachments';
import { Markdown } from '@/features/chat/Markdown';

export default function Pins() {
  const { channelId } = useLocalSearchParams<{ channelId: string }>();
  const { c, use24h } = useTheme();
  const qc = useQueryClient();
  const ch = useStore((s) => s.channels[channelId]);
  const q = useQuery({ queryKey: ['pins', channelId], queryFn: () => get<Message[]>(`/channels/${channelId}/pins`) });
  useEffect(
    () =>
      onDispatch((t, d) => {
        if ((t === 'MESSAGE_UPDATE' || t === 'MESSAGE_DELETE') && (d as { channelId?: string }).channelId === channelId) void qc.invalidateQueries({ queryKey: ['pins', channelId] });
      }),
    [qc, channelId],
  );
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Pinned messages" subtitle={ch?.name ? (ch.serverId ? `#${ch.name}` : ch.name) : null} />
      <FlatList
        data={q.data ?? []}
        keyExtractor={(m) => m.id}
        renderItem={({ item: m }) => (
          <Touchable onPress={() => router.push({ pathname: '/channel/[channelId]', params: { channelId, message: m.id } })} accessibilityRole="button" style={{ flexDirection: 'row', gap: space.md, padding: space.lg, borderBottomWidth: 1, borderColor: c.border }}>
            <Avatar user={m.author} size={36} />
            <View style={{ flex: 1, gap: 2 }}>
              <T v="caption" tone="muted">
                <T v="caption" style={{ color: c.text }}>
                  {m.author.displayName}
                </T>
                {`  ·  ${messageTimestamp(m.createdAt, use24h)}`}
              </T>
              {m.content ? <Markdown content={m.content} /> : null}
              {m.attachments.length ? <Attachments list={m.attachments} /> : null}
            </View>
          </Touchable>
        )}
        ListEmptyComponent={
          q.isPending ? <Spinner /> : q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : <EmptyState icon="PushPin" title="Nothing pinned yet" body="Pin important messages so they’re easy to find. Long-press a message and choose Pin." />
        }
      />
    </View>
  );
}
