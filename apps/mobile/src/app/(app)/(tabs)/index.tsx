import { router } from 'expo-router';
import { memo, useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';
import type { Id } from '@omni/shared';
import { useServerUnread } from '@/lib/derived';
import { isMuted, useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { ServerIcon } from '@/ui/Avatar';
import { ActionList, Sheet } from '@/ui/overlays';
import { Badge, Button, EmptyState, Icon, IconButton, T, Touchable } from '@/ui/primitives';
import { Header } from '@/ui/Screen';
import { ServerActionsSheet } from '@/features/server/ServerActions';

function useVoiceCount(serverId: Id) {
  const voiceStates = useStore((s) => s.voiceStates);
  return useMemo(() => Object.values(voiceStates).filter((v) => v.serverId === serverId).length, [voiceStates, serverId]);
}

const ServerRow = memo(function ServerRow({ serverId, onLongPress }: { serverId: Id; onLongPress: (id: Id) => void }) {
  const { c } = useTheme();
  const server = useStore((s) => s.servers[serverId]);
  const muted = useStore((s) => isMuted(s.overrides, serverId));
  const { unread, mentions } = useServerUnread(serverId);
  const inVoice = useVoiceCount(serverId);
  if (!server) return null;
  const details: string[] = [];
  if (inVoice) details.push(`${inVoice} in voice`);
  if (muted) details.push('Muted');
  return (
    <Touchable
      onPress={() => router.push(`/server/${serverId}`)}
      onLongPress={() => onLongPress(serverId)}
      delayLongPress={350}
      accessibilityRole="button"
      accessibilityLabel={`${server.name}${unread ? ', unread messages' : ''}${mentions ? `, ${mentions} mentions` : ''}`}
      accessibilityHint="Long press for more options"
      testID={`server-row-${server.name}`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.sm + 2 }}
    >
      {/* The unread marker sits in the margin, so the list stays calm when nothing is new. */}
      <View style={{ position: 'absolute', left: 0, width: 4, height: unread ? 20 : 0, borderTopRightRadius: 3, borderBottomRightRadius: 3, backgroundColor: c.text }} />
      <ServerIcon name={server.name} iconUrl={server.iconUrl} size={48} />
      <View style={{ flex: 1, gap: 2 }}>
        <T v={unread ? 'bodyStrong' : 'body'} numberOfLines={1} style={{ color: unread || mentions ? c.text : muted ? c.textFaint : c.text }}>
          {server.name}
        </T>
        {details.length ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
            {inVoice ? <Icon name="SpeakerHigh" size={14} color={c.success} /> : null}
            <T v="caption" tone="muted" numberOfLines={1}>
              {details.join('  ·  ')}
            </T>
          </View>
        ) : null}
      </View>
      {mentions ? <Badge count={mentions} tone="danger" /> : null}
    </Touchable>
  );
});

export default function HomeTab() {
  const { c } = useTheme();
  const order = useStore((s) => s.serverOrder);
  const [menu, setMenu] = useState<Id | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }} testID="home-tab">
      <Header
        large
        title="Home"
        right={<IconButton name="Plus" label="Add a server" onPress={() => setAddOpen(true)} color={c.text} testID="home-add" />}
      />
      <FlatList
        data={order}
        keyExtractor={(id) => id}
        renderItem={({ item }) => <ServerRow serverId={item} onLongPress={setMenu} />}
        contentContainerStyle={order.length ? { paddingBottom: space.xl } : { flexGrow: 1 }}
        ListEmptyComponent={
          <EmptyState
            icon="UsersThree"
            title="No servers yet"
            body="Servers are where communities talk, in text and voice. Start one for your friends, or join one with an invite."
            action={
              <View style={{ gap: space.sm, width: 260 }}>
                <Button title="Create a server" onPress={() => router.push('/create-server')} testID="empty-create-server" />
                <Button title="Join with an invite" variant="secondary" onPress={() => router.push('/join')} />
                <Button title="Browse communities" variant="ghost" onPress={() => router.navigate('/discover')} />
              </View>
            }
          />
        }
        initialNumToRender={14}
        windowSize={7}
      />
      {menu ? <ServerActionsSheet serverId={menu} visible={!!menu} onClose={() => setMenu(null)} /> : null}
      <Sheet visible={addOpen} onClose={() => setAddOpen(false)} title="Add a server">
        <ActionList
          onDone={() => setAddOpen(false)}
          actions={[
            { label: 'Create a server', icon: 'Plus', onPress: () => router.push('/create-server'), testID: 'add-create' },
            { label: 'Join with an invite', icon: 'Link', onPress: () => router.push('/join'), testID: 'add-join' },
            { label: 'Browse communities', icon: 'Compass', onPress: () => router.navigate('/discover') },
          ]}
        />
      </Sheet>
    </View>
  );
}

