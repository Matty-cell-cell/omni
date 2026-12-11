import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';
import { Limits, type Channel, type Id } from '@omni/shared';
import { api, errorMessage } from '@/lib/api';
import { applyDispatch, useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Avatar } from '@/ui/Avatar';
import { toast } from '@/ui/overlays';
import { Button, EmptyState, Field, Icon, T, Touchable } from '@/ui/primitives';
import { Header } from '@/ui/Screen';

/**
 * Start a conversation with one friend, or a group with several. With `addTo`, adds friends
 * to an existing group instead.
 */
export default function NewMessage() {
  const { addTo } = useLocalSearchParams<{ addTo?: string }>();
  const { c } = useTheme();
  const relationships = useStore((s) => s.relationships);
  const group = useStore((s) => (addTo ? s.channels[addTo] : undefined));
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<Id[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const existing = new Set((group?.recipients ?? []).map((u) => u.id));
  const room = addTo ? Limits.groupMembersMax - existing.size : Limits.groupMembersMax - 1;
  const friends = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return Object.values(relationships)
      .filter((r) => r.type === 'friend' && !existing.has(r.userId))
      .filter((r) => !needle || r.user.displayName.toLowerCase().includes(needle) || r.user.username.includes(needle))
      .sort((a, b) => a.user.displayName.localeCompare(b.user.displayName));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [relationships, q, group]);

  const submit = async () => {
    setBusy(true);
    try {
      if (addTo) {
        for (const id of sel) await api('PUT', `/channels/${addTo}/recipients/${id}`);
        router.back();
        return;
      }
      const ch = await api<Channel>('POST', '/users/@me/channels', { recipientIds: sel, name: sel.length > 1 && name.trim() ? name.trim() : undefined });
      applyDispatch('CHANNEL_CREATE', ch);
      router.replace(`/channel/${ch.id}`);
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const label = addTo ? (sel.length ? `Add ${sel.length}` : 'Add') : sel.length > 1 ? `Start group with ${sel.length}` : 'Start conversation';

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title={addTo ? 'Add people' : 'New message'} subtitle={sel.length ? `${sel.length} selected` : null} />
      <View style={{ padding: space.md, gap: space.sm }}>
        <Field value={q} onChangeText={setQ} placeholder="Search friends" autoCapitalize="none" autoCorrect={false} accessibilityLabel="Search friends" testID="newmsg-search" />
        {!addTo && sel.length > 1 ? <Field value={name} onChangeText={setName} placeholder="Group name (optional)" maxLength={100} accessibilityLabel="Group name" testID="newmsg-name" /> : null}
      </View>
      <FlatList
        data={friends}
        keyExtractor={(r) => r.userId}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item: r }) => {
          const on = sel.includes(r.userId);
          const full = !on && sel.length >= room;
          return (
            <Touchable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on, disabled: full }}
              accessibilityLabel={r.user.displayName}
              disabled={full}
              onPress={() => setSel((s) => (on ? s.filter((x) => x !== r.userId) : [...s, r.userId]))}
              style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.sm, opacity: full ? 0.4 : 1 }}
              testID={`pick-${r.user.username}`}
            >
              <Avatar user={r.user} size={40} presence />
              <View style={{ flex: 1 }}>
                <T v="bodyStrong" numberOfLines={1}>
                  {r.user.displayName}
                </T>
                <T v="small" tone="muted" numberOfLines={1}>{`@${r.user.username}`}</T>
              </View>
              <View style={{ width: 24, height: 24, borderRadius: 6, borderWidth: on ? 0 : 1.5, borderColor: c.borderStrong, backgroundColor: on ? c.accent : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                {on ? <Icon name="Check" size={16} color={c.onAccent} weight="bold" /> : null}
              </View>
            </Touchable>
          );
        }}
        ListEmptyComponent={
          <EmptyState
            icon="Users"
            title={q ? 'No friends match' : 'No friends to add'}
            body={q ? undefined : 'You can message friends here. To message someone else, open their profile from a server you share — their privacy settings decide whether it goes through.'}
            action={!q ? <Button title="Add friend" icon="UserPlus" variant="secondary" size="sm" onPress={() => router.push({ pathname: '/friends', params: { add: '1' } })} /> : undefined}
          />
        }
      />
      {sel.length ? (
        <View style={{ padding: space.lg, borderTopWidth: 1, borderColor: c.border, backgroundColor: c.surface }}>
          <Button title={label} loading={busy} onPress={() => void submit()} testID="newmsg-go" />
        </View>
      ) : null}
    </View>
  );
}
