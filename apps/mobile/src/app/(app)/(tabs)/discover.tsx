import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { memo, useEffect, useState } from 'react';
import { FlatList, ScrollView, View } from 'react-native';
import { DISCOVER_CATEGORIES, type ServerPreview } from '@omni/shared';
import { errorMessage, get } from '@/lib/api';
import { count } from '@/lib/format';
import { useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { ServerIcon } from '@/ui/Avatar';
import { EmptyState, ErrorState, Field, Icon, Spinner, T, Touchable } from '@/ui/primitives';
import { Header } from '@/ui/Screen';
import { PreviewRow } from '@/features/discover/PreviewRow';

type Sort = 'members' | 'newest' | 'name';
const SORTS: { value: Sort; label: string }[] = [
  { value: 'members', label: 'Most members' },
  { value: 'newest', label: 'Newest' },
  { value: 'name', label: 'A–Z' },
];
const PAGE = 20;

function Tab({ label, active, onPress, testID }: { label: string; active: boolean; onPress: () => void; testID?: string }) {
  const { c } = useTheme();
  return (
    <Touchable onPress={onPress} accessibilityRole="tab" accessibilityState={{ selected: active }} testID={testID} style={{ paddingHorizontal: space.sm, paddingVertical: space.sm, borderBottomWidth: 2, borderColor: active ? c.text : 'transparent' }}>
      <T v="smallStrong" style={{ color: active ? c.text : c.textMuted }}>
        {label}
      </T>
    </Touchable>
  );
}

export default function DiscoverTab() {
  const { c } = useTheme();
  const [input, setInput] = useState('');
  const [q, setQ] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [tag, setTag] = useState<string | null>(null);
  const [sort, setSort] = useState<Sort>('members');

  useEffect(() => {
    const t = setTimeout(() => setQ(input.trim()), 300);
    return () => clearTimeout(t);
  }, [input]);

  const browsing = !q && !category && !tag;
  const featured = useQuery({ queryKey: ['discover', 'featured'], queryFn: () => get<ServerPreview[]>('/discover/featured'), enabled: browsing });
  const tags = useQuery({ queryKey: ['discover', 'tags'], queryFn: () => get<{ tag: string; n: number }[]>('/discover/tags') });
  const results = useInfiniteQuery({
    queryKey: ['discover', q, category, tag, sort],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => get<{ total: number; servers: ServerPreview[] }>('/discover', { q: q || undefined, category: category ?? undefined, tag: tag ?? undefined, sort, offset: pageParam, limit: PAGE }),
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, p) => n + p.servers.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
  });
  const list = results.data?.pages.flatMap((p) => p.servers) ?? [];
  const total = results.data?.pages[0]?.total ?? 0;
  const featuredIds = new Set((browsing ? (featured.data ?? []) : []).map((s) => s.id));

  const header = (
    <View>
      <View style={{ paddingHorizontal: space.lg, paddingBottom: space.sm }}>
        <Field value={input} onChangeText={setInput} placeholder="Search by name, topic or interest" autoCorrect={false} returnKeyType="search" accessibilityLabel="Search communities" testID="discover-search" />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: space.md, gap: space.xs }} style={{ borderBottomWidth: 1, borderColor: c.border }}>
        <Tab label="All" active={!category} onPress={() => setCategory(null)} />
        {DISCOVER_CATEGORIES.map((cat) => (
          <Tab key={cat.id} label={cat.label} active={category === cat.id} onPress={() => setCategory(category === cat.id ? null : cat.id)} testID={`category-${cat.id}`} />
        ))}
      </ScrollView>
      {tags.data?.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: space.lg, gap: space.md, paddingVertical: space.sm }}>
          {tags.data.slice(0, 20).map((t) => (
            <T key={t.tag} v="small" onPress={() => setTag(tag === t.tag ? null : t.tag)} accessibilityRole="button" accessibilityState={{ selected: tag === t.tag }} style={{ color: tag === t.tag ? c.accentInk : c.textMuted, textDecorationLine: tag === t.tag ? 'underline' : 'none' }}>
              #{t.tag}
            </T>
          ))}
        </ScrollView>
      ) : null}
      {browsing && featured.data?.length ? (
        <View>
          <T v="label" style={{ textTransform: 'uppercase', paddingHorizontal: space.lg, paddingTop: space.md }}>
            Featured
          </T>
          <T v="caption" tone="faint" style={{ paddingHorizontal: space.lg }}>
            Picked by the OMNI team for being welcoming and well run.
          </T>
          {featured.data.map((s) => (
            <PreviewRow key={s.id} s={s} />
          ))}
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingTop: space.md, gap: space.md }}>
        <T v="label" style={{ textTransform: 'uppercase', flex: 1 }}>
          {results.isSuccess ? `${total.toLocaleString()} ${total === 1 ? 'community' : 'communities'}` : 'Communities'}
        </T>
        {SORTS.map((s) => (
          <T key={s.value} v="caption" onPress={() => setSort(s.value)} accessibilityRole="button" accessibilityState={{ selected: sort === s.value }} style={{ color: sort === s.value ? c.text : c.textFaint }}>
            {s.label}
          </T>
        ))}
      </View>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }} testID="discover-tab">
      <Header large title="Discover" />
      <FlatList
        data={list.filter((s) => !featuredIds.has(s.id))}
        keyExtractor={(s) => s.id}
        renderItem={({ item }) => <PreviewRow s={item} />}
        ListHeaderComponent={header}
        keyboardShouldPersistTaps="handled"
        onEndReached={() => results.hasNextPage && !results.isFetchingNextPage && void results.fetchNextPage()}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={
          results.isPending ? (
            <Spinner />
          ) : results.isError ? (
            <ErrorState message={errorMessage(results.error)} onRetry={() => void results.refetch()} />
          ) : featuredIds.size ? undefined : (
            <EmptyState
              icon="Compass"
              title={browsing ? 'No public communities yet' : 'Nothing matches'}
              body={browsing ? 'Servers show up here when their owners make them public and list them in Discover.' : 'Try a different word, or clear the category and tag.'}
            />
          )
        }
        ListFooterComponent={results.isFetchingNextPage ? <Spinner /> : <View style={{ height: space.xl }} />}
      />
    </View>
  );
}
