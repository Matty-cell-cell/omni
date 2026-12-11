import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, View, type ListViewToken } from 'react-native';
import { compareIds, type Id, type Message } from '@omni/shared';
import { get } from '@/lib/api';
import { conversationTitle, otherRecipient } from '@/lib/derived';
import { dayLabel } from '@/lib/format';
import { useStore, type PendingMessage } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Avatar } from '@/ui/Avatar';
import { Button, ErrorState, Icon, T } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { CHANNEL_ICON } from '../channel/meta';
import { Composer, type ComposerHandle } from './Composer';
import { useAutoAck, useChannelMessages } from './data';
import { MessageActions, toggleReaction } from './MessageActions';
import { DayDivider, MessageItem, PendingItem, SystemMessage, UnreadDivider } from './MessageItem';
import { Markdown } from './Markdown';

type Row =
  | { kind: 'msg'; key: string; m: Message; grouped: boolean }
  | { kind: 'pending'; key: string; p: PendingMessage; grouped: boolean }
  | { kind: 'day'; key: string; label: string }
  | { kind: 'unread'; key: string }
  | { kind: 'seen'; key: string };

const GROUP_MS = 7 * 60 * 1000;
const SYSTEM_TYPES = new Set(['member_join', 'pin', 'call', 'group_add', 'group_remove', 'group_rename']);

function sameDay(a: string, b: string) {
  const x = new Date(a);
  const y = new Date(b);
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
}

/** Rows in display order (oldest first). The list is inverted, so they are reversed before rendering. */
function buildRows(items: Message[], pending: PendingMessage[], unreadAfter: Id | null, meId: Id | undefined, seenId: Id | null): Row[] {
  const rows: Row[] = [];
  let prev: Message | null = null;
  let unreadPlaced = false;
  let lastMine: Message | null = null;
  for (const m of items) {
    if (!prev || !sameDay(prev.createdAt, m.createdAt)) rows.push({ kind: 'day', key: `day-${m.id}`, label: dayLabel(new Date(m.createdAt)) });
    if (!unreadPlaced && unreadAfter && compareIds(m.id, unreadAfter) > 0 && m.author.id !== meId) {
      rows.push({ kind: 'unread', key: 'unread' });
      unreadPlaced = true;
    }
    const grouped =
      !!prev &&
      prev.author.id === m.author.id &&
      !SYSTEM_TYPES.has(prev.type) &&
      !SYSTEM_TYPES.has(m.type) &&
      !m.replyTo &&
      sameDay(prev.createdAt, m.createdAt) &&
      Date.parse(m.createdAt) - Date.parse(prev.createdAt) < GROUP_MS &&
      rows[rows.length - 1]?.kind === 'msg';
    rows.push({ kind: 'msg', key: m.id, m, grouped });
    if (m.author.id === meId) lastMine = m;
    prev = m;
  }
  if (lastMine && seenId && compareIds(seenId, lastMine.id) >= 0 && rows[rows.length - 1]?.kind === 'msg' && (rows[rows.length - 1] as { m: Message }).m.id === lastMine.id) {
    rows.push({ kind: 'seen', key: 'seen' });
  }
  let prevAuthor = prev?.author.id ?? null;
  for (const p of pending) {
    rows.push({ kind: 'pending', key: p.nonce, p, grouped: prevAuthor === meId });
    prevAuthor = meId ?? null;
  }
  return rows;
}

function TypingLine({ channelId }: { channelId: Id }) {
  const typing = useStore((s) => s.typing[channelId]);
  const users = useStore((s) => s.users);
  const ids = Object.keys(typing ?? {});
  const text =
    ids.length === 0
      ? ''
      : ids.length === 1
        ? `${users[ids[0]!]?.displayName ?? 'Someone'} is typing…`
        : ids.length === 2
          ? `${users[ids[0]!]?.displayName ?? 'Someone'} and ${users[ids[1]!]?.displayName ?? 'someone'} are typing…`
          : 'Several people are typing…';
  return (
    <View style={{ height: 20, paddingHorizontal: space.lg, justifyContent: 'center' }} accessibilityLiveRegion="polite">
      {text ? (
        <T v="caption" tone="muted" numberOfLines={1} testID="typing-line">
          {text}
        </T>
      ) : null}
    </View>
  );
}

function ChannelStart({ channelId }: { channelId: Id }) {
  const { c } = useTheme();
  const ch = useStore((s) => s.channels[channelId]);
  const meId = useStore((s) => s.me?.id);
  const users = useStore((s) => s.users);
  if (!ch) return null;
  const other = otherRecipient(ch, meId);
  return (
    <View style={{ paddingHorizontal: space.lg, paddingTop: space.xxl, paddingBottom: space.md, gap: space.sm }}>
      {other ? (
        <Avatar user={users[other.id] ?? other} size={64} />
      ) : (
        <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: c.surface2, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={CHANNEL_ICON[ch.type]} size={28} color={c.textMuted} />
        </View>
      )}
      <T v="title">{ch.serverId ? (ch.type === 'thread' ? ch.name : `Welcome to #${ch.name}`) : conversationTitle(ch, meId, users)}</T>
      <T v="small" tone="muted">
        {ch.type === 'dm'
          ? `This is the beginning of your conversation with ${conversationTitle(ch, meId, users)}.`
          : ch.type === 'group'
            ? 'This is the beginning of this group.'
            : ch.type === 'thread'
              ? 'This is the start of this post.'
              : `This is the start of #${ch.name}.`}
      </T>
      {ch.topic ? <Markdown content={ch.topic} muted /> : null}
    </View>
  );
}

const EMPTY: Message[] = [];

/** The conversation itself: history, live updates, the composer. Used for channels, posts and DMs. */
export function ChatView({ channelId, focusMessageId, placeholder }: { channelId: Id; focusMessageId?: Id | null; placeholder: string }) {
  const { c } = useTheme();
  const { cache, error, loadingOlder, loadOlder, reload } = useChannelMessages(channelId);
  const pending = useStore((s) => s.pending[channelId]);
  const me = useStore((s) => s.me);
  const myRoles = useStore((s) => {
    const ch = s.channels[channelId];
    return ch?.serverId ? s.members[ch.serverId]?.roles : undefined;
  });
  const seenId = useStore((s) => (s.settings?.sendReadReceipts === false ? null : (s.receipts[channelId] ?? null)));
  const ch = useStore((s) => s.channels[channelId]);
  const isFriend = useStore((s) => {
    const other = otherRecipient(s.channels[channelId], s.me?.id);
    return other ? s.relationships[other.id]?.type === 'friend' : true;
  });
  const blurStrangers = useStore((s) => !!s.settings?.blurMediaFromStrangers);
  const composer = useRef<ComposerHandle>(null);
  const list = useRef<FlatList<Row>>(null);
  const [actionFor, setActionFor] = useState<Message | null>(null);
  const [unreadAfter] = useState<Id | null>(() => useStore.getState().readStates[channelId]?.lastReadId ?? null);
  const [focus, setFocus] = useState<{ items: Message[]; target: Id } | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  useAutoAck(channelId, !focus && atBottom);

  // Read receipts in one-to-one conversations.
  useEffect(() => {
    if (ch?.type !== 'dm') return;
    void get<{ lastReadId: Id | null }>(`/channels/${channelId}/receipt`)
      .then((r) => {
        if (r.lastReadId) useStore.setState({ receipts: { ...useStore.getState().receipts, [channelId]: r.lastReadId } });
      })
      .catch(() => {});
  }, [channelId, ch?.type]);

  const jumpTo = useCallback(
    async (id: Id) => {
      const local = useStore.getState().messages[channelId]?.items.find((m) => m.id === id);
      if (local && !focus) {
        setFocus(null);
      }
      try {
        const items = await get<Message[]>(`/channels/${channelId}/messages`, { around: id, limit: 50 });
        setFocus({ items: items.slice().reverse(), target: id });
      } catch {
        toast('That message isn’t available any more.', 'error');
      }
    },
    [channelId, focus],
  );

  useEffect(() => {
    if (focusMessageId) void jumpTo(focusMessageId);
  }, [focusMessageId]); // eslint-disable-line react-hooks/exhaustive-deps

  const items = focus?.items ?? cache?.items ?? EMPTY;
  const rows = useMemo(() => buildRows(items, focus ? [] : (pending ?? []), unreadAfter, me?.id, ch?.type === 'dm' ? seenId : null).reverse(), [items, pending, unreadAfter, me?.id, seenId, focus, ch?.type]);

  // Scroll the focused message into view once it renders.
  useEffect(() => {
    if (!focus) return;
    const index = rows.findIndex((r) => r.kind === 'msg' && r.m.id === focus.target);
    if (index >= 0) setTimeout(() => list.current?.scrollToIndex({ index, viewPosition: 0.5, animated: false }), 50);
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

  const mentionsMe = useCallback(
    (m: Message) => !!me && m.author.id !== me.id && (m.mentions.includes(me.id) || m.mentionEveryone || (!!myRoles && m.mentionRoles.some((r) => myRoles.includes(r)))),
    [me, myRoles],
  );

  const onReaction = useCallback((m: Message, emoji: string, mine: boolean) => void toggleReaction(m, emoji, mine), []);

  const renderItem = useCallback(
    ({ item }: { item: Row }) => {
      switch (item.kind) {
        case 'day':
          return <DayDivider label={item.label} />;
        case 'unread':
          return <UnreadDivider />;
        case 'seen':
          return (
            <T v="caption" tone="faint" style={{ textAlign: 'right', paddingHorizontal: space.lg }} testID="seen-receipt">
              Seen
            </T>
          );
        case 'pending':
          return <PendingItem p={item.p} grouped={item.grouped} />;
        case 'msg':
          return SYSTEM_TYPES.has(item.m.type) ? (
            <SystemMessage m={item.m} />
          ) : (
            <MessageItem
              m={item.m}
              grouped={item.grouped}
              highlighted={focus?.target === item.m.id}
              mentionsMe={mentionsMe(item.m)}
              blurMedia={blurStrangers && !isFriend && item.m.author.id !== me?.id}
              onLongPress={setActionFor}
              onReaction={onReaction}
              onJump={jumpTo}
            />
          );
      }
    },
    [focus?.target, mentionsMe, onReaction, jumpTo, blurStrangers, isFriend, me?.id],
  );

  const onViewable = useRef(({ viewableItems }: { viewableItems: ListViewToken[] }) => {
    setAtBottom(viewableItems.some((v) => v.index === 0 || v.index === 1));
  }).current;

  const hasMore = focus ? false : (cache?.hasMore ?? true);
  const loading = !cache && !error && !focus;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={0}>
      <View style={{ flex: 1 }}>
        {error && !cache ? (
          <ErrorState message={error} onRetry={() => void reload()} />
        ) : loading ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <ActivityIndicator color={c.accentInk} />
          </View>
        ) : (
          <FlatList
            ref={list}
            inverted
            data={rows}
            keyExtractor={(r) => r.key}
            renderItem={renderItem}
            onEndReached={() => void loadOlder()}
            onEndReachedThreshold={0.6}
            maintainVisibleContentPosition={Platform.OS === 'web' ? undefined : { minIndexForVisible: 1 }}
            onViewableItemsChanged={onViewable}
            viewabilityConfig={{ itemVisiblePercentThreshold: 10 }}
            onScrollToIndexFailed={(info) => setTimeout(() => list.current?.scrollToIndex({ index: info.index, viewPosition: 0.5, animated: false }), 200)}
            ListFooterComponent={hasMore ? <View style={{ padding: space.lg }}>{loadingOlder ? <ActivityIndicator color={c.textMuted} /> : undefined}</View> : <ChannelStart channelId={channelId} />}
            ListHeaderComponent={<View style={{ height: space.xs }} />}
            initialNumToRender={20}
            maxToRenderPerBatch={12}
            windowSize={11}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
            testID="message-list"
          />
        )}
        {focus || !atBottom ? (
          <View style={{ position: 'absolute', bottom: space.md, right: space.md }}>
            <Button
              title={focus ? 'Jump to present' : 'Latest'}
              icon="ArrowDown"
              size="sm"
              variant="secondary"
              onPress={() => {
                setFocus(null);
                setTimeout(() => list.current?.scrollToOffset({ offset: 0, animated: true }), 30);
              }}
              testID="jump-latest"
            />
          </View>
        ) : null}
      </View>
      <TypingLine channelId={channelId} />
      <Composer
        ref={composer}
        channelId={channelId}
        placeholder={placeholder}
        onSent={() => {
          if (focus) setFocus(null);
          list.current?.scrollToOffset({ offset: 0, animated: false });
        }}
      />
      <MessageActions
        m={actionFor}
        onClose={() => setActionFor(null)}
        onReply={(m) => composer.current?.reply(m)}
        onEdit={(m) => composer.current?.edit(m)}
      />
    </KeyboardAvoidingView>
  );
}

