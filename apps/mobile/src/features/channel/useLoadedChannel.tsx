import { useQuery } from '@tanstack/react-query';
import type { Channel, Id } from '@omni/shared';
import { View } from 'react-native';
import { get } from '@/lib/api';
import { applyDispatch, useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { EmptyState, Spinner } from '@/ui/primitives';
import { Header } from '@/ui/Screen';

/**
 * The channel from the store, loading it first when the app hasn't seen it yet:
 * deep links, notifications and calls can point at a conversation that isn't in memory.
 */
export function useLoadedChannel(channelId: Id) {
  const ch = useStore((s) => s.channels[channelId]);
  const fetched = useQuery({
    queryKey: ['channel', channelId],
    enabled: !ch,
    retry: false,
    queryFn: async () => {
      const loaded = await get<Channel>(`/channels/${channelId}`);
      applyDispatch('CHANNEL_CREATE', loaded);
      return loaded;
    },
  });
  return { ch, pending: !ch && fetched.isPending };
}

/** What to show while a channel loads, or once it turns out to be gone. */
export function MissingChannel({ pending }: { pending: boolean }) {
  const { c } = useTheme();
  if (pending)
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <Header title="" />
        <Spinner />
      </View>
    );
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Unavailable" />
      <EmptyState icon="Prohibit" title="This conversation isn’t available" body="It may have been deleted, or you may no longer have access to it." />
    </View>
  );
}
