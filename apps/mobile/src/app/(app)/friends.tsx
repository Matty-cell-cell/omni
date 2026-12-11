import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';
import { normalizeUsername, type Relationship } from '@omni/shared';
import { api, errorMessage } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Avatar, presenceLabel } from '@/ui/Avatar';
import { Sheet, confirm, toast } from '@/ui/overlays';
import { Button, EmptyState, Field, IconButton, Segmented, T, Touchable } from '@/ui/primitives';
import { Header } from '@/ui/Screen';
import { openDm } from '@/features/social/dm';

type Tab = 'online' | 'all' | 'pending' | 'blocked';

function AddFriendSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const [name, setName] = useState('');
  const { busy, error, fields, run } = useSubmit();
  return (
    <Sheet visible={visible} onClose={onClose} title="Add a friend">
      <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
        <T v="small" tone="muted">
          Enter their username. They’ll get a request they can accept or ignore.
        </T>
        <Field
          label="Username"
          value={name}
          onChangeText={setName}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="e.g. sam.rivera"
          error={fields.username ?? error}
          autoFocus
          testID="add-friend-username"
          onSubmitEditing={() => undefined}
        />
        <Button
          title="Send request"
          loading={busy}
          disabled={!name.trim()}
          testID="add-friend-send"
          onPress={async () => {
            const res = await run(() => api('POST', '/relationships', { username: normalizeUsername(name) }));
            if (res !== undefined) {
              toast('Friend request sent');
              setName('');
              onClose();
            }
          }}
        />
      </View>
    </Sheet>
  );
}

export default function Friends() {
  const { add, tab: initialTab } = useLocalSearchParams<{ add?: string; tab?: Tab }>();
  const { c } = useTheme();
  const relationships = useStore((s) => s.relationships);
  const presences = useStore((s) => s.presences);
  const [tab, setTab] = useState<Tab>(initialTab && ['online', 'all', 'pending', 'blocked'].includes(initialTab) ? initialTab : 'online');
  const [adding, setAdding] = useState(add === '1');

  const lists = useMemo(() => {
    const all = Object.values(relationships).sort((a, b) => a.user.displayName.localeCompare(b.user.displayName));
    const friends = all.filter((r) => r.type === 'friend');
    return {
      online: friends.filter((r) => (presences[r.userId]?.status ?? 'offline') !== 'offline'),
      all: friends,
      pending: all.filter((r) => r.type === 'incoming' || r.type === 'outgoing').sort((a, b) => (a.type === b.type ? 0 : a.type === 'incoming' ? -1 : 1)),
      blocked: all.filter((r) => r.type === 'blocked'),
    };
  }, [relationships, presences]);

  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  const renderItem = ({ item: r }: { item: Relationship }) => {
    const status = presences[r.userId]?.status ?? 'offline';
    const custom = presences[r.userId]?.customStatus?.text;
    const sub = r.type === 'incoming' ? 'Wants to be friends' : r.type === 'outgoing' ? 'Request sent' : r.type === 'blocked' ? `@${r.user.username}` : (custom ?? presenceLabel(status));
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingRight: space.sm }}>
        <Touchable onPress={() => router.push(`/user/${r.userId}`)} accessibilityRole="button" accessibilityLabel={`${r.user.displayName}, ${sub}`} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.sm, minHeight: 60 }} testID={`friend-${r.user.username}`}>
          <Avatar user={r.user} size={40} presence={r.type === 'friend' ? true : undefined} />
          <View style={{ flex: 1 }}>
            <T v="bodyStrong" numberOfLines={1}>
              {r.user.displayName}
            </T>
            <T v="small" tone="muted" numberOfLines={1}>
              {sub}
            </T>
          </View>
        </Touchable>
        {r.type === 'friend' ? (
          <IconButton
            name="ChatsCircle"
            label={`Message ${r.user.displayName}`}
            onPress={async () => {
              const ch = await openDm(r.userId);
              if (ch) router.push(`/channel/${ch.id}`);
            }}
          />
        ) : null}
        {r.type === 'incoming' ? (
          <>
            <IconButton name="Check" label={`Accept ${r.user.displayName}`} color={c.accentInk} onPress={() => void act(() => api('PUT', `/relationships/${r.userId}`, { type: 'friend' }))} testID={`accept-${r.user.username}`} />
            <IconButton name="X" label={`Ignore ${r.user.displayName}`} onPress={() => void act(() => api('DELETE', `/relationships/${r.userId}`))} />
          </>
        ) : null}
        {r.type === 'outgoing' ? <IconButton name="X" label={`Cancel request to ${r.user.displayName}`} onPress={() => void act(() => api('DELETE', `/relationships/${r.userId}`))} /> : null}
        {r.type === 'blocked' ? (
          <Button
            title="Unblock"
            size="sm"
            variant="secondary"
            onPress={async () => {
              if (await confirm({ title: `Unblock ${r.user.displayName}?`, body: 'They’ll be able to message you and send requests again, depending on your privacy settings.', confirmLabel: 'Unblock' })) void act(() => api('DELETE', `/relationships/${r.userId}`));
            }}
          />
        ) : null}
      </View>
    );
  };

  const empty: Record<Tab, { title: string; body: string }> = {
    online: { title: 'No friends online', body: 'Friends who are online appear here. Invisible friends show as offline.' },
    all: { title: 'No friends yet', body: 'Add people by username, or from their profile in a server you share.' },
    pending: { title: 'No pending requests', body: 'Requests you send and receive appear here.' },
    blocked: { title: 'You haven’t blocked anyone', body: 'Blocked people can’t message you, call you or send friend requests.' },
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Friends" right={<IconButton name="UserPlus" label="Add friend" onPress={() => setAdding(true)} testID="friends-add" />} />
      <View style={{ padding: space.md }}>
        <Segmented
          value={tab}
          onChange={setTab}
          testID="friends-tabs"
          options={[
            { value: 'online', label: 'Online' },
            { value: 'all', label: 'All' },
            { value: 'pending', label: lists.pending.length ? `Pending ${lists.pending.length}` : 'Pending' },
            { value: 'blocked', label: 'Blocked' },
          ]}
        />
      </View>
      <FlatList
        data={lists[tab]}
        keyExtractor={(r) => r.userId}
        renderItem={renderItem}
        ListEmptyComponent={<EmptyState icon={tab === 'blocked' ? 'Prohibit' : 'Users'} title={empty[tab].title} body={empty[tab].body} action={tab === 'all' || tab === 'online' ? <Button title="Add friend" icon="UserPlus" variant="secondary" size="sm" onPress={() => setAdding(true)} /> : undefined} />}
      />
      <AddFriendSheet visible={adding} onClose={() => setAdding(false)} />
    </View>
  );
}
