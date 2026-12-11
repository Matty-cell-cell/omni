import { router } from 'expo-router';
import { useMemo } from 'react';
import { SectionList, View } from 'react-native';
import type { Channel, Relationship } from '@omni/shared';
import { api, errorMessage } from '@/lib/api';
import { otherRecipient, visiblePrivateChannels } from '@/lib/derived';
import { shortAgo } from '@/lib/format';
import { useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Avatar } from '@/ui/Avatar';
import { toast } from '@/ui/overlays';
import { EmptyState, IconButton, T, Touchable } from '@/ui/primitives';
import { Header } from '@/ui/Screen';

type Item = { kind: 'message'; ch: Channel } | { kind: 'friend'; r: Relationship };

/** Message requests (from people who aren't friends) and incoming friend requests, in one place. */
export default function Requests() {
  const { c } = useTheme();
  const ids = useStore((s) => s.privateChannelIds);
  const channels = useStore((s) => s.channels);
  const relationships = useStore((s) => s.relationships);
  const meId = useStore((s) => s.me?.id);

  const sections = useMemo(() => {
    const msgs = visiblePrivateChannels({ privateChannelIds: ids, channels })
      .filter((ch) => ch.dm && !ch.dm.accepted && ch.lastMessageId)
      .map((ch): Item => ({ kind: 'message', ch }));
    const friends = Object.values(relationships)
      .filter((r) => r.type === 'incoming')
      .map((r): Item => ({ kind: 'friend', r }));
    const out: { title: string; data: Item[] }[] = [];
    if (msgs.length) out.push({ title: 'Message requests', data: msgs });
    if (friends.length) out.push({ title: 'Friend requests', data: friends });
    return out;
  }, [ids, channels, relationships]);

  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Requests" />
      <SectionList
        sections={sections}
        keyExtractor={(i) => (i.kind === 'message' ? `m${i.ch.id}` : `f${i.r.userId}`)}
        renderSectionHeader={({ section }) => (
          <T v="label" style={{ paddingHorizontal: space.lg, paddingTop: space.lg, paddingBottom: space.sm, backgroundColor: c.bg }}>
            {section.title.toUpperCase()}
          </T>
        )}
        renderItem={({ item }) => {
          if (item.kind === 'message') {
            const other = otherRecipient(item.ch, meId);
            if (!other) return null;
            return (
              <View style={{ flexDirection: 'row', alignItems: 'center', paddingRight: space.sm }}>
                <Touchable onPress={() => router.push(`/channel/${item.ch.id}`)} accessibilityRole="button" accessibilityLabel={`Message request from ${other.displayName}`} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.sm, minHeight: 60 }} testID={`msgreq-${other.username}`}>
                  <Avatar user={other} size={40} />
                  <View style={{ flex: 1 }}>
                    <T v="bodyStrong" numberOfLines={1}>
                      {other.displayName}
                    </T>
                    <T v="small" tone="muted" numberOfLines={1}>
                      {`@${other.username} · ${shortAgo(item.ch.lastMessageAt)}`}
                    </T>
                  </View>
                </Touchable>
                <IconButton name="X" label={`Decline request from ${other.displayName}`} onPress={() => void act(() => api('POST', `/users/@me/channels/${item.ch.id}/decline`, { block: false }))} />
              </View>
            );
          }
          const r = item.r;
          return (
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingRight: space.sm }}>
              <Touchable onPress={() => router.push(`/user/${r.userId}`)} accessibilityRole="button" accessibilityLabel={`Friend request from ${r.user.displayName}`} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.sm, minHeight: 60 }}>
                <Avatar user={r.user} size={40} />
                <View style={{ flex: 1 }}>
                  <T v="bodyStrong" numberOfLines={1}>
                    {r.user.displayName}
                  </T>
                  <T v="small" tone="muted" numberOfLines={1}>
                    {`@${r.user.username}`}
                  </T>
                </View>
              </Touchable>
              <IconButton name="Check" label={`Accept ${r.user.displayName}`} color={c.accentInk} onPress={() => void act(() => api('PUT', `/relationships/${r.userId}`, { type: 'friend' }))} />
              <IconButton name="X" label={`Ignore ${r.user.displayName}`} onPress={() => void act(() => api('DELETE', `/relationships/${r.userId}`))} />
            </View>
          );
        }}
        ListEmptyComponent={<EmptyState icon="Envelope" title="No requests" body="When someone who isn’t your friend messages you, it waits here until you accept. Who can message you is up to you in Privacy settings." />}
        stickySectionHeadersEnabled={false}
      />
    </View>
  );
}
