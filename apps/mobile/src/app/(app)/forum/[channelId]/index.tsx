import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { memo, useCallback, useEffect, useState } from 'react';
import { FlatList, View, useWindowDimensions } from 'react-native';
import { Permission, has, type Channel } from '@omni/shared';
import { errorMessage, get } from '@/lib/api';
import { shortAgo } from '@/lib/format';
import { useChannelPerms } from '@/lib/permissions';
import { applyDispatch, onDispatch, useStore } from '@/lib/store';
import { AgeGate } from '@/features/channel/AgeGate';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { Button, EmptyState, ErrorState, Field, Icon, IconButton, Spinner, T, Touchable } from '@/ui/primitives';
import { Header } from '@/ui/Screen';

const PAGE = 25;

/** Posts load on demand, so put the post in the shared store before opening it. */
function openPost(t: Channel) {
  if (!useStore.getState().channels[t.id]) applyDispatch('CHANNEL_CREATE', t);
  router.push(`/channel/${t.id}`);
}

const PostRow = memo(function PostRow({ t }: { t: Channel }) {
  const { c } = useTheme();
  const author = useStore((s) => (t.thread ? s.users[t.thread.authorId] : undefined));
  const info = t.thread;
  return (
    <Touchable onPress={() => openPost(t)} accessibilityRole="button" testID={`post-${t.name}`} style={{ paddingHorizontal: space.lg, paddingVertical: space.md, gap: 4, borderBottomWidth: 1, borderColor: c.border }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
        {info?.pinned ? <Icon name="PushPin" size={15} color={c.accentInk} weight="fill" /> : null}
        {info?.locked ? <Icon name="LockSimple" size={15} color={c.textMuted} /> : null}
        <T v="bodyStrong" numberOfLines={2} style={{ flex: 1 }}>
          {t.name}
        </T>
      </View>
      {info?.starter?.content ? (
        <T v="small" tone="muted" numberOfLines={2}>
          {info.starter.content}
        </T>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, flexWrap: 'wrap' }}>
        <T v="caption" tone="faint">
          {author?.displayName ?? 'Someone'}
        </T>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Icon name="ChatText" size={13} color={c.textFaint} />
          <T v="caption" tone="faint">
            {Math.max(0, (info?.messageCount ?? 1) - 1)}
          </T>
        </View>
        <T v="caption" tone="faint">
          {shortAgo(t.lastMessageAt ?? t.createdAt)}
        </T>
        {info?.tags.map((tag) => (
          <T key={tag} v="caption" tone="accent">
            #{tag}
          </T>
        ))}
      </View>
    </Touchable>
  );
});

const MediaTile = memo(function MediaTile({ t, size }: { t: Channel; size: number }) {
  const { c } = useTheme();
  const att = t.thread?.starter?.attachment;
  return (
    <Touchable onPress={() => openPost(t)} accessibilityRole="button" accessibilityLabel={t.name} style={{ width: size, gap: 4 }}>
      <View style={{ width: size, height: size, borderRadius: radius.md, backgroundColor: c.surface2, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
        {att?.previewUrl && !att.spoiler ? <Image source={{ uri: att.previewUrl }} style={{ width: size, height: size }} contentFit="cover" recyclingKey={t.id} /> : <Icon name={att?.spoiler ? 'EyeSlash' : att?.contentType.startsWith('video/') ? 'Play' : 'Image'} size={28} color={c.textMuted} />}
        {att?.contentType.startsWith('video/') && att.previewUrl ? (
          <View style={{ position: 'absolute', width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="Play" size={18} color="#fff" weight="fill" />
          </View>
        ) : null}
      </View>
      <T v="smallStrong" numberOfLines={1}>
        {t.name}
      </T>
      <T v="caption" tone="faint">
        {Math.max(0, (t.thread?.messageCount ?? 1) - 1)} replies · {shortAgo(t.lastMessageAt ?? t.createdAt)}
      </T>
    </Touchable>
  );
});

export default function ForumScreen() {
  const { channelId } = useLocalSearchParams<{ channelId: string }>();
  const { c } = useTheme();
  const qc = useQueryClient();
  const { width } = useWindowDimensions();
  const ch = useStore((s) => s.channels[channelId]);
  const perms = useChannelPerms(channelId);
  const [input, setInput] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(input.trim()), 300);
    return () => clearTimeout(t);
  }, [input]);
  const query = useInfiniteQuery({
    queryKey: ['threads', channelId, q],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => get<Channel[]>(`/channels/${channelId}/threads`, { before: pageParam, limit: PAGE, q: q || undefined }),
    getNextPageParam: (last) => (last.length === PAGE ? last[last.length - 1]!.id : undefined),
  });
  useEffect(
    () =>
      onDispatch((t, d) => {
        if ((t === 'CHANNEL_CREATE' || t === 'CHANNEL_UPDATE' || t === 'CHANNEL_DELETE') && (d as { parentId?: string }).parentId === channelId) void qc.invalidateQueries({ queryKey: ['threads', channelId] });
      }),
    [qc, channelId],
  );
  useFocusEffect(
    useCallback(() => {
      void query.refetch();
    }, []), // eslint-disable-line react-hooks/exhaustive-deps
  );
  if (!ch) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <Header title="Unavailable" />
        <EmptyState icon="Prohibit" title="This channel isn’t available" />
      </View>
    );
  }
  const media = ch.type === 'media';
  const cols = Math.max(2, Math.floor(Math.min(width, 900) / 180));
  const tile = Math.floor((Math.min(width, 900) - space.lg * 2 - space.md * (cols - 1)) / cols);
  const posts = query.data?.pages.flat() ?? [];
  const canPost = has(perms, Permission.CREATE_POSTS);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }} testID="forum-screen">
      <Header
        title={ch.name}
        subtitle={ch.topic ? ch.topic.split('\n')[0] : media ? 'Media' : 'Forum'}
        right={<IconButton name="DotsThreeVertical" label="Channel details" onPress={() => router.push(`/channel/${channelId}/info`)} color={c.text} />}
      />
      <AgeGate channel={ch}>
      <View style={{ flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.sm, alignItems: 'center' }}>
        <View style={{ flex: 1 }}>
          <Field value={input} onChangeText={setInput} placeholder="Search posts" accessibilityLabel="Search posts" autoCorrect={false} />
        </View>
        {canPost ? <Button title="New post" size="sm" icon="Plus" onPress={() => router.push(`/forum/${channelId}/new`)} testID="new-post" /> : null}
      </View>
      <FlatList
        key={media ? `grid-${cols}` : 'list'}
        data={posts}
        numColumns={media ? cols : 1}
        keyExtractor={(t) => t.id}
        columnWrapperStyle={media ? { gap: space.md, paddingHorizontal: space.lg } : undefined}
        contentContainerStyle={media ? { gap: space.lg, paddingTop: space.sm, paddingBottom: space.xl } : { paddingBottom: space.xl }}
        renderItem={({ item }) => (media ? <MediaTile t={item} size={tile} /> : <PostRow t={item} />)}
        onEndReached={() => query.hasNextPage && !query.isFetchingNextPage && void query.fetchNextPage()}
        ListEmptyComponent={
          query.isPending ? (
            <Spinner />
          ) : query.isError ? (
            <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
          ) : (
            <EmptyState icon={media ? 'Images' : 'ChatsTeardrop'} title={q ? 'No posts match' : 'No posts yet'} body={q ? undefined : canPost ? (media ? 'Share an image or video to start.' : 'Start the first discussion.') : undefined} />
          )
        }
        ListFooterComponent={query.isFetchingNextPage ? <Spinner /> : undefined}
      />
      </AgeGate>
    </View>
  );
}
