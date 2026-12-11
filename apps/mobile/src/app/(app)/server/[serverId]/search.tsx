import { useInfiniteQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { FlatList, ScrollView, View } from 'react-native';
import type { Message } from '@omni/shared';
import { errorMessage, get } from '@/lib/api';
import { messageTimestamp } from '@/lib/format';
import { rememberPublicUsers, useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { Avatar } from '@/ui/Avatar';
import { EmptyState, ErrorState, Field, Spinner, T, Touchable } from '@/ui/primitives';
import { Header } from '@/ui/Screen';
import { Markdown } from '@/features/chat/Markdown';

type Has = 'image' | 'video' | 'file' | 'link';
const PAGE = 25;

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Touchable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: active }} style={{ paddingHorizontal: space.md, height: 32, justifyContent: 'center', borderRadius: radius.sm, borderWidth: 1, borderColor: active ? c.accentInk : c.border, backgroundColor: active ? c.accentSoft : undefined }}>
      <T v="small" style={{ color: active ? c.accentInk : c.textMuted }}>
        {label}
      </T>
    </Touchable>
  );
}

/** Message search: words, plus filters for attachments, links and pins. Results only include channels you can read. */
export default function SearchScreen() {
  const { serverId, channelId } = useLocalSearchParams<{ serverId: string; channelId?: string }>();
  const { c, use24h } = useTheme();
  const server = useStore((s) => s.servers[serverId]);
  const channel = useStore((s) => (channelId ? s.channels[channelId] : undefined));
  const channels = useStore((s) => s.channels);
  const [input, setInput] = useState('');
  const [q, setQ] = useState('');
  const [has, setHas] = useState<Has | null>(null);
  const [pinned, setPinned] = useState(false);
  const [onlyHere, setOnlyHere] = useState(!!channelId);
  useEffect(() => {
    const t = setTimeout(() => setQ(input.trim()), 350);
    return () => clearTimeout(t);
  }, [input]);
  const active = !!q || !!has || pinned;
  const scopeChannel = onlyHere ? channelId : undefined;
  const query = useInfiniteQuery({
    queryKey: ['search', serverId, scopeChannel, q, has, pinned],
    enabled: active,
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const params = { q: q || undefined, has: has ?? undefined, pinned: pinned || undefined, offset: pageParam };
      const res = scopeChannel && !serverId ? await get<{ total: number; messages: Message[] }>(`/channels/${scopeChannel}/search`, params) : await get<{ total: number; messages: Message[] }>(`/servers/${serverId}/search`, { ...params, channelId: scopeChannel });
      rememberPublicUsers(res.messages.map((m) => m.author));
      return res;
    },
    getNextPageParam: (last, pages) => {
      const n = pages.reduce((a, p) => a + p.messages.length, 0);
      return n < last.total && last.messages.length === PAGE ? n : undefined;
    },
  });
  const results = query.data?.pages.flatMap((p) => p.messages) ?? [];
  const total = query.data?.pages[0]?.total ?? 0;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Search" subtitle={onlyHere && channel ? `in #${channel.name}` : server?.name} />
      <View style={{ paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.sm }}>
        <Field value={input} onChangeText={setInput} placeholder="Search messages" autoFocus returnKeyType="search" autoCorrect={false} accessibilityLabel="Search messages" testID="search-input" />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.sm }} style={{ flexGrow: 0 }}>
        {channelId ? <Chip label={`#${channel?.name ?? 'this channel'}`} active={onlyHere} onPress={() => setOnlyHere((v) => !v)} /> : null}
        <Chip label="Images" active={has === 'image'} onPress={() => setHas(has === 'image' ? null : 'image')} />
        <Chip label="Videos" active={has === 'video'} onPress={() => setHas(has === 'video' ? null : 'video')} />
        <Chip label="Files" active={has === 'file'} onPress={() => setHas(has === 'file' ? null : 'file')} />
        <Chip label="Links" active={has === 'link'} onPress={() => setHas(has === 'link' ? null : 'link')} />
        <Chip label="Pinned" active={pinned} onPress={() => setPinned((v) => !v)} />
      </ScrollView>
      {active && query.isSuccess ? (
        <T v="label" style={{ textTransform: 'uppercase', paddingHorizontal: space.lg, paddingBottom: space.xs }}>
          {total.toLocaleString()} {total === 1 ? 'result' : 'results'}
        </T>
      ) : null}
      <FlatList
        data={results}
        keyExtractor={(m) => m.id}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item: m }) => (
          <Touchable
            onPress={() => router.push({ pathname: '/channel/[channelId]', params: { channelId: m.channelId, message: m.id } })}
            accessibilityRole="button"
            style={{ flexDirection: 'row', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, borderBottomWidth: 1, borderColor: c.border }}
          >
            <Avatar user={m.author} size={32} />
            <View style={{ flex: 1, gap: 2 }}>
              <T v="caption" tone="muted" numberOfLines={1}>
                <T v="caption" style={{ color: c.text }}>
                  {m.author.displayName}
                </T>
                {`  ·  #${channels[m.channelId]?.name ?? 'channel'}  ·  ${messageTimestamp(m.createdAt, use24h)}`}
              </T>
              {m.content ? <Markdown content={m.content.length > 400 ? `${m.content.slice(0, 400)}…` : m.content} /> : null}
              {m.attachments.length ? (
                <T v="caption" tone="muted">
                  {m.attachments.length === 1 ? m.attachments[0]!.filename : `${m.attachments.length} attachments`}
                </T>
              ) : null}
            </View>
          </Touchable>
        )}
        onEndReached={() => query.hasNextPage && !query.isFetchingNextPage && void query.fetchNextPage()}
        ListEmptyComponent={
          !active ? (
            <EmptyState icon="MagnifyingGlass" title="Search this server" body="Type a word or pick a filter. You’ll only see messages from channels you can read." />
          ) : query.isPending ? (
            <Spinner />
          ) : query.isError ? (
            <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
          ) : (
            <EmptyState icon="MagnifyingGlass" title="No messages found" body="Try fewer or different words." />
          )
        }
        ListFooterComponent={query.isFetchingNextPage ? <Spinner /> : undefined}
      />
    </View>
  );
}
