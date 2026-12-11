import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Permission, Limits, has, toPlainText, type Message } from '@omni/shared';
import { api, errorMessage } from '@/lib/api';
import { useComposerAccess } from '@/lib/derived';
import { useChannelPerms } from '@/lib/permissions';
import { useStore } from '@/lib/store';
import { space } from '@/theme/tokens';
import { ActionList, Sheet, confirm, toast, type SheetAction } from '@/ui/overlays';
import { Button, Field, T } from '@/ui/primitives';
import { EmojiPicker, QuickReactions, rememberEmoji } from './EmojiPicker';

export async function toggleReaction(m: Message, emoji: string, mine: boolean) {
  try {
    await api(mine ? 'DELETE' : 'PUT', `/channels/${m.channelId}/messages/${m.id}/reactions/${encodeURIComponent(emoji)}`);
    if (!mine) void rememberEmoji(emoji);
  } catch (e) {
    toast(errorMessage(e), 'error');
  }
}

export function MessageActions({ m, onClose, onReply, onEdit }: { m: Message | null; onClose: () => void; onReply: (m: Message) => void; onEdit: (m: Message) => void }) {
  const meId = useStore((s) => s.me?.id);
  const channel = useStore((s) => (m ? s.channels[m.channelId] : undefined));
  const perms = useChannelPerms(m?.channelId);
  const access = useComposerAccess(m?.channelId ?? '');
  const [picker, setPicker] = useState(false);
  const [deleting, setDeleting] = useState<Message | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const close = () => onClose();

  if (!m && !deleting && !picker) return null;
  const own = !!m && m.author.id === meId;
  const isPrivate = !channel?.serverId;
  const canManage = has(perms, Permission.MANAGE_MESSAGES);
  const system = !!m && m.type !== 'default' && m.type !== 'reply';
  const actions: SheetAction[] = [];
  if (m) {
    if (access.canSend && !system) actions.push({ label: 'Reply', icon: 'ArrowBendUpLeft', onPress: () => onReply(m), testID: 'action-reply' });
    if (own && !system) actions.push({ label: 'Edit', icon: 'PencilSimple', onPress: () => onEdit(m), testID: 'action-edit' });
    if (m.content)
      actions.push({
        label: 'Copy text',
        icon: 'Copy',
        onPress: () => {
          const st = useStore.getState();
          void Clipboard.setStringAsync(toPlainText(m.content, { user: (id) => st.users[id]?.displayName, channel: (id) => st.channels[id]?.name }));
          toast('Copied');
        },
      });
    if (!system && (isPrivate || canManage))
      actions.push({
        label: m.pinned ? 'Unpin' : 'Pin to channel',
        icon: 'PushPin',
        onPress: () => void api(m.pinned ? 'DELETE' : 'PUT', `/channels/${m.channelId}/pins/${m.id}`).then(() => toast(m.pinned ? 'Unpinned' : 'Pinned')).catch((e) => toast(errorMessage(e), 'error')),
        testID: 'action-pin',
      });
    if (!own && !m.author.deleted) actions.push({ label: 'Report message', icon: 'Flag', onPress: () => router.push({ pathname: '/report', params: { type: 'message', id: m.id, channelId: m.channelId } }), testID: 'action-report' });
    if (own || canManage)
      actions.push({
        label: 'Delete',
        icon: 'Trash',
        destructive: true,
        testID: 'action-delete',
        onPress: async () => {
          if (own) {
            const ok = await confirm({ title: 'Delete this message?', body: 'It will be removed for everyone. This can’t be undone.', confirmLabel: 'Delete', destructive: true });
            if (!ok) return;
            try {
              await api('DELETE', `/channels/${m.channelId}/messages/${m.id}`);
            } catch (e) {
              toast(errorMessage(e), 'error');
            }
          } else {
            setReason('');
            setDeleting(m);
          }
        },
      });
  }

  const canReact = !!m && !system && (access.canReact || m.reactions.length > 0);

  return (
    <>
      <Sheet visible={!!m && !picker} onClose={close} testID="message-actions">
        {m && canReact ? (
          <QuickReactions
            onPick={(e) => {
              const existing = m.reactions.find((r) => r.emoji === e);
              void toggleReaction(m, e, !!existing?.me);
              close();
            }}
            onMore={() => setPicker(true)}
          />
        ) : null}
        <ActionList actions={actions} onDone={close} />
      </Sheet>
      <EmojiPicker
        visible={picker}
        onClose={() => {
          setPicker(false);
          close();
        }}
        onPick={(e) => {
          if (m) void toggleReaction(m, e, !!m.reactions.find((r) => r.emoji === e)?.me);
        }}
      />
      <Sheet visible={!!deleting} onClose={() => setDeleting(null)} title="Delete this message?">
        <View style={{ paddingHorizontal: space.lg, gap: space.md, paddingBottom: space.md }}>
          <T v="small" tone="muted">
            The author will be told a moderator removed one of their messages, with your reason if you give one. Your name isn’t shown to them.
          </T>
          <Field label="Reason (optional)" value={reason} onChangeText={setReason} maxLength={Limits.reasonMax} placeholder="e.g. Spam" testID="delete-reason" />
          <Button
            title="Delete message"
            variant="danger"
            loading={busy}
            testID="confirm-mod-delete"
            onPress={async () => {
              if (!deleting) return;
              setBusy(true);
              try {
                await api('DELETE', `/channels/${deleting.channelId}/messages/${deleting.id}${reason.trim() ? `?reason=${encodeURIComponent(reason.trim())}` : ''}`);
                setDeleting(null);
                close();
              } catch (e) {
                toast(errorMessage(e), 'error');
              } finally {
                setBusy(false);
              }
            }}
          />
        </View>
      </Sheet>
    </>
  );
}
