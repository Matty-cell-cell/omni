import { useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams } from 'expo-router';
import { FlatList, View } from 'react-native';
import type { Invite } from '@omni/shared';
import { api, errorMessage, get } from '@/lib/api';
import { inviteLink } from '@/lib/config';
import { relativeTime } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Avatar } from '@/ui/Avatar';
import { confirm, toast } from '@/ui/overlays';
import { EmptyState, ErrorState, IconButton, Spinner, T } from '@/ui/primitives';
import { Header } from '@/ui/Screen';
import { MONO } from '@/features/chat/Markdown';

function expiry(i: Invite) {
  if (!i.expiresAt) return 'Never expires';
  const ms = Date.parse(i.expiresAt) - Date.now();
  if (ms < 3_600_000) return `Expires in ${Math.max(1, Math.round(ms / 60_000))} min`;
  if (ms < 86_400_000) return `Expires in ${Math.round(ms / 3_600_000)} h`;
  return `Expires in ${Math.round(ms / 86_400_000)} days`;
}

export default function Invites() {
  const { serverId } = useLocalSearchParams<{ serverId: string }>();
  const { c } = useTheme();
  const q = useQuery({ queryKey: ['invites', serverId], queryFn: () => get<Invite[]>(`/servers/${serverId}/invites`) });
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Invites" />
      <FlatList
        data={q.data ?? []}
        keyExtractor={(i) => i.code}
        onRefresh={() => void q.refetch()}
        refreshing={q.isRefetching}
        renderItem={({ item: i }) => (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingLeft: space.lg, paddingRight: space.sm, paddingVertical: space.md, borderBottomWidth: 1, borderColor: c.border }}>
            {i.inviter ? <Avatar user={i.inviter} size={32} /> : null}
            <View style={{ flex: 1 }}>
              <T v="bodyStrong" style={{ fontFamily: MONO }}>
                {i.code}
              </T>
              <T v="small" tone="muted">
                {`${i.inviter ? `By ${i.inviter.displayName}` : 'By someone who left'}${i.channel ? ` · #${i.channel.name}` : ''}`}
              </T>
              <T v="small" tone="muted">
                {`${i.uses}${i.maxUses ? ` of ${i.maxUses}` : ''} uses · ${expiry(i)} · created ${relativeTime(i.createdAt)}`}
              </T>
            </View>
            <IconButton name="Copy" label={`Copy invite ${i.code}`} onPress={() => void Clipboard.setStringAsync(inviteLink(i.code)).then(() => toast('Link copied'))} />
            <IconButton
              name="Trash"
              color={c.danger}
              label={`Revoke invite ${i.code}`}
              onPress={async () => {
                if (!(await confirm({ title: 'Revoke this invite?', body: 'The link stops working. People who already joined stay.', confirmLabel: 'Revoke', destructive: true }))) return;
                try {
                  await api('DELETE', `/invites/${i.code}`);
                  void q.refetch();
                } catch (e) {
                  toast(errorMessage(e), 'error');
                }
              }}
            />
          </View>
        )}
        ListEmptyComponent={q.isPending ? <Spinner /> : q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : <EmptyState icon="Link" title="No active invites" body="Invites people create appear here until they expire." />}
      />
    </View>
  );
}
