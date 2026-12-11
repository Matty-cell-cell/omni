import { router } from 'expo-router';
import { memo } from 'react';
import { View } from 'react-native';
import type { Message, ReactionSummary } from '@omni/shared';
import { messageTimestamp, timeOfDay } from '@/lib/format';
import type { PendingMessage } from '@/lib/store';
import { useStore } from '@/lib/store';
import { useTheme, withAlpha } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { Avatar } from '@/ui/Avatar';
import { Icon, T, Touchable, haptic } from '@/ui/primitives';
import type { IconName } from '@/ui/icons';
import { Attachments, Embeds } from './Attachments';
import { Markdown } from './Markdown';
import { discardPending, retrySend } from './data';

const AVATAR = 38;
const GUTTER = AVATAR + space.md;

function ReplyLine({ m, onPress }: { m: Message; onPress?: () => void }) {
  const { c } = useTheme();
  const r = m.replyTo!;
  return (
    <Touchable onPress={onPress} accessibilityRole="button" accessibilityLabel={r.deleted ? 'Reply to a deleted message' : `Reply to ${r.author?.displayName}: ${r.content}`} style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs, marginLeft: GUTTER - 22, marginBottom: 2 }}>
      <View style={{ width: 18, height: 10, borderLeftWidth: 2, borderTopWidth: 2, borderColor: c.borderStrong, borderTopLeftRadius: 6, marginTop: 6 }} />
      {r.deleted ? (
        <T v="caption" tone="faint" style={{ fontStyle: 'italic' }}>
          Original message was deleted
        </T>
      ) : (
        <>
          {r.author ? <Avatar user={r.author} size={16} /> : null}
          <T v="caption" tone="muted" numberOfLines={1} style={{ flexShrink: 1 }}>
            <T v="caption" style={{ color: c.text }}>
              {r.author?.displayName ?? 'Someone'}
            </T>
            {'  '}
            {r.content ? r.content.replace(/\s+/g, ' ') : r.hasAttachments ? 'Sent an attachment' : ''}
          </T>
        </>
      )}
    </Touchable>
  );
}

export const Reactions = memo(function Reactions({ list, onToggle, onLongPress }: { list: ReactionSummary[]; onToggle: (emoji: string, mine: boolean) => void; onLongPress?: (emoji: string) => void }) {
  const { c } = useTheme();
  if (!list.length) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginTop: space.xs }}>
      {list.map((r) => (
        <Touchable
          key={r.emoji}
          onPress={() => {
            haptic('select');
            onToggle(r.emoji, r.me);
          }}
          onLongPress={onLongPress ? () => onLongPress(r.emoji) : undefined}
          accessibilityRole="button"
          accessibilityState={{ selected: r.me }}
          accessibilityLabel={`${r.emoji}, ${r.count} ${r.count === 1 ? 'reaction' : 'reactions'}${r.me ? ', including yours' : ''}`}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 5,
            paddingHorizontal: 8,
            height: 28,
            borderRadius: radius.sm,
            borderWidth: 1,
            borderColor: r.me ? c.accentInk : c.border,
            backgroundColor: r.me ? c.accentSoft : 'transparent',
          }}
        >
          <T v="small" style={{ fontSize: 15 }}>
            {r.emoji}
          </T>
          <T v="caption" style={{ color: r.me ? c.accentInk : c.textMuted }}>
            {r.count}
          </T>
        </Touchable>
      ))}
    </View>
  );
});

const SYSTEM: Partial<Record<Message['type'], IconName>> = {
  member_join: 'HandWaving',
  pin: 'PushPin',
  call: 'Phone',
  group_add: 'UserPlus',
  group_remove: 'UserMinus',
  group_rename: 'PencilSimple',
};

function systemText(m: Message): string {
  const who = m.author.displayName;
  switch (m.type) {
    case 'member_join':
      return `${who} joined. Say hello.`;
    case 'pin':
      return `${who} pinned a message.`;
    case 'call':
      return m.content || `${who} started a call.`;
    case 'group_add':
    case 'group_remove':
    case 'group_rename':
      return m.content || `${who} changed the group.`;
    default:
      return m.content;
  }
}

export const SystemMessage = memo(function SystemMessage({ m }: { m: Message }) {
  const { c, use24h } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.xs + 2 }}>
      <View style={{ width: AVATAR, alignItems: 'center' }}>
        <Icon name={SYSTEM[m.type] ?? 'Info'} size={18} color={m.type === 'member_join' ? c.success : c.textMuted} />
      </View>
      <T v="small" tone="muted" style={{ flex: 1 }}>
        {systemText(m)}
        <T v="caption" tone="faint">{`   ${messageTimestamp(m.createdAt, use24h)}`}</T>
      </T>
    </View>
  );
});

export const MessageItem = memo(function MessageItem({
  m,
  grouped,
  highlighted,
  mentionsMe,
  blurMedia,
  onLongPress,
  onReaction,
  onJump,
}: {
  m: Message;
  grouped: boolean;
  highlighted?: boolean;
  mentionsMe?: boolean;
  blurMedia?: boolean;
  onLongPress: (m: Message) => void;
  onReaction: (m: Message, emoji: string, mine: boolean) => void;
  onJump?: (id: string) => void;
}) {
  const { c, use24h, compact } = useTheme();
  const author = useStore((s) => s.users[m.author.id]) ?? m.author;
  const tint = highlighted ? withAlpha(c.accent, 0.16) : mentionsMe ? withAlpha(c.accent, 0.08) : undefined;
  const showHeader = !grouped || !!m.replyTo;
  return (
    <Touchable
      onLongPress={() => {
        haptic('light');
        onLongPress(m);
      }}
      delayLongPress={300}
      accessibilityHint="Long press for message actions"
      testID={`message-${m.id}`}
      style={{ paddingHorizontal: space.lg, paddingTop: showHeader ? (compact ? space.xs : space.sm + 2) : 1, paddingBottom: 1, backgroundColor: tint }}
      pressedStyle={{ backgroundColor: tint ?? c.surface }}
    >
      {mentionsMe || highlighted ? <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 2, backgroundColor: c.accent }} /> : null}
      {m.replyTo ? <ReplyLine m={m} onPress={!m.replyTo.deleted && onJump ? () => onJump(m.replyTo!.id) : undefined} /> : null}
      <View style={{ flexDirection: 'row', gap: space.md }}>
        <View style={{ width: AVATAR }}>
          {showHeader ? (
            <Touchable onPress={() => !author.deleted && router.push(`/user/${author.id}`)} accessibilityRole="button" accessibilityLabel={`${author.displayName}'s profile`}>
              <Avatar user={author} size={AVATAR} />
            </Touchable>
          ) : null}
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          {showHeader ? (
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: space.sm, marginBottom: 1 }}>
              <T v="bodyStrong" numberOfLines={1} style={{ flexShrink: 1 }} onPress={() => !author.deleted && router.push(`/user/${author.id}`)}>
                {author.displayName}
              </T>
              <T v="caption" tone="faint">
                {messageTimestamp(m.createdAt, use24h)}
              </T>
            </View>
          ) : null}
          {m.content ? <Markdown content={m.content} /> : null}
          {m.editedAt ? (
            <T v="caption" tone="faint" accessibilityLabel={`Edited at ${timeOfDay(new Date(m.editedAt), use24h)}`}>
              (edited)
            </T>
          ) : null}
          {m.attachments.length ? <Attachments list={m.attachments} blurAll={blurMedia} /> : null}
          {m.embeds.length ? <Embeds list={m.embeds} /> : null}
          <Reactions list={m.reactions} onToggle={(e, mine) => onReaction(m, e, mine)} />
        </View>
      </View>
    </Touchable>
  );
});

export const PendingItem = memo(function PendingItem({ p, grouped }: { p: PendingMessage; grouped: boolean }) {
  const { c, use24h } = useTheme();
  const me = useStore((s) => s.me);
  if (!me) return null;
  const failed = p.status === 'failed';
  return (
    <View style={{ paddingHorizontal: space.lg, paddingTop: grouped ? 1 : space.sm + 2, paddingBottom: 1 }} testID={`pending-${p.status}`}>
      <View style={{ flexDirection: 'row', gap: space.md }}>
        <View style={{ width: AVATAR }}>{grouped ? null : <Avatar user={me} size={AVATAR} />}</View>
        <View style={{ flex: 1, opacity: failed ? 1 : 0.55 }}>
          {grouped ? null : (
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: space.sm }}>
              <T v="bodyStrong">{me.displayName}</T>
              <T v="caption" tone="faint">
                {timeOfDay(new Date(p.createdAt), use24h)}
              </T>
            </View>
          )}
          {p.content ? <Markdown content={p.content} muted={failed} /> : null}
          {p.attachmentNames.map((n) => (
            <View key={n} style={{ flexDirection: 'row', gap: space.xs, alignItems: 'center' }}>
              <Icon name="Paperclip" size={14} color={c.textMuted} />
              <T v="small" tone="muted" numberOfLines={1}>
                {n}
              </T>
            </View>
          ))}
          {failed ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.md, marginTop: 2 }}>
              <T v="caption" tone="danger" style={{ flexShrink: 1 }}>
                {p.error ?? 'Couldn’t send.'}
              </T>
              <T v="caption" tone="accent" onPress={() => void retrySend(p)} accessibilityRole="button" testID="retry-send">
                Retry
              </T>
              <T v="caption" tone="muted" onPress={() => discardPending(p)} accessibilityRole="button">
                Discard
              </T>
            </View>
          ) : (
            <T v="caption" tone="faint">
              Sending…
            </T>
          )}
        </View>
      </View>
    </View>
  );
});

export function DayDivider({ label }: { label: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md }} accessibilityRole="header">
      <View style={{ flex: 1, height: 1, backgroundColor: c.border }} />
      <T v="caption" tone="muted">
        {label}
      </T>
      <View style={{ flex: 1, height: 1, backgroundColor: c.border }} />
    </View>
  );
}

export function UnreadDivider() {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingLeft: space.lg, paddingVertical: space.xs }} accessibilityLabel="New messages below">
      <View style={{ flex: 1, height: 1, backgroundColor: c.danger }} />
      <View style={{ backgroundColor: c.danger, paddingHorizontal: 6, borderTopLeftRadius: 4, borderBottomLeftRadius: 4 }}>
        <T v="caption" style={{ color: c.isDark ? '#1A0705' : '#fff' }}>
          New
        </T>
      </View>
    </View>
  );
}
