import { useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, View, useWindowDimensions } from 'react-native';
import { localPrefs } from '@/lib/storage';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { Sheet } from '@/ui/overlays';
import { Field, T, Touchable } from '@/ui/primitives';
import { EMOJI_GROUPS } from './emojiData';

const RECENT_KEY = 'recentEmoji';
export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

export async function rememberEmoji(e: string) {
  const raw = await localPrefs.get(RECENT_KEY);
  const list = raw ? (JSON.parse(raw) as string[]) : [];
  await localPrefs.set(RECENT_KEY, JSON.stringify([e, ...list.filter((x) => x !== e)].slice(0, 24)));
}

export function useRecentEmoji(): string[] {
  const [list, setList] = useState<string[]>([]);
  useEffect(() => {
    void localPrefs.get(RECENT_KEY).then((raw) => raw && setList(JSON.parse(raw) as string[]));
  }, []);
  return list;
}

const LABELS: Record<string, string> = { Smileys: 'Smileys', People: 'People', Nature: 'Nature', Food: 'Food & drink', Activities: 'Activities', Travel: 'Travel & places', Objects: 'Objects', Symbols: 'Symbols' };

export function EmojiPicker({ visible, onClose, onPick }: { visible: boolean; onClose: () => void; onPick: (emoji: string) => void }) {
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const [q, setQ] = useState('');
  const recent = useRecentEmoji();
  const cols = Math.max(6, Math.floor(Math.min(width, 640) / 48));
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const groups = needle
      ? [{ id: 'Results', emoji: EMOJI_GROUPS.flatMap((g) => g.emoji).filter(([, name]) => name.includes(needle)) }]
      : [...(recent.length ? [{ id: 'Recent', emoji: recent.map((e) => [e, ''] as [string, string]) }] : []), ...EMOJI_GROUPS];
    const out: ({ kind: 'label'; id: string } | { kind: 'row'; id: string; items: [string, string][] })[] = [];
    for (const g of groups) {
      if (!g.emoji.length) continue;
      out.push({ kind: 'label', id: g.id });
      for (let i = 0; i < g.emoji.length; i += cols) out.push({ kind: 'row', id: `${g.id}-${i}`, items: g.emoji.slice(i, i + cols) });
    }
    return out;
  }, [q, recent, cols]);
  const pick = (e: string) => {
    void rememberEmoji(e);
    onPick(e);
    onClose();
    setQ('');
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Choose an emoji" scroll={false}>
      <View style={{ paddingHorizontal: space.lg, paddingBottom: space.sm }}>
        <Field value={q} onChangeText={setQ} placeholder="Search emoji" autoCorrect={false} autoCapitalize="none" accessibilityLabel="Search emoji" testID="emoji-search" />
      </View>
      <FlatList
        style={{ height: 380 }}
        data={rows}
        keyExtractor={(r) => r.id}
        initialNumToRender={12}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <T v="small" tone="muted" style={{ textAlign: 'center', padding: space.xl }}>
            No emoji match “{q}”.
          </T>
        }
        renderItem={({ item }) =>
          item.kind === 'label' ? (
            <T v="label" style={{ textTransform: 'uppercase', paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.xs }}>
              {LABELS[item.id] ?? item.id}
            </T>
          ) : (
            <View style={{ flexDirection: 'row', paddingHorizontal: space.sm }}>
              {item.items.map(([e, name]) => (
                <Pressable
                  key={e}
                  onPress={() => pick(e)}
                  accessibilityRole="button"
                  accessibilityLabel={name || e}
                  style={({ pressed }) => ({ width: 48, height: 46, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm, backgroundColor: pressed ? c.surface2 : undefined })}
                >
                  <T v="title" style={{ fontSize: 28, lineHeight: 36 }} allowFontScaling={false}>
                    {e}
                  </T>
                </Pressable>
              ))}
            </View>
          )
        }
      />
    </Sheet>
  );
}

/** The row of common reactions at the top of the message menu. */
export function QuickReactions({ onPick, onMore }: { onPick: (e: string) => void; onMore: () => void }) {
  const { c } = useTheme();
  const recent = useRecentEmoji();
  const list = [...new Set([...recent.slice(0, 3), ...QUICK_REACTIONS])].slice(0, 6);
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: space.lg, paddingBottom: space.md }}>
      {list.map((e) => (
        <Touchable key={e} onPress={() => onPick(e)} accessibilityRole="button" accessibilityLabel={`React with ${e}`} style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: c.surface2, alignItems: 'center', justifyContent: 'center' }}>
          <T v="title" style={{ fontSize: 24, lineHeight: 30 }} allowFontScaling={false}>
            {e}
          </T>
        </Touchable>
      ))}
      <Touchable onPress={onMore} accessibilityRole="button" accessibilityLabel="More reactions" style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: c.surface2, alignItems: 'center', justifyContent: 'center' }} testID="more-reactions">
        <T v="heading" tone="muted">
          +
        </T>
      </Touchable>
    </View>
  );
}
