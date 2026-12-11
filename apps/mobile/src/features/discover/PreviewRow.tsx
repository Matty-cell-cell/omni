import { router } from 'expo-router';
import { memo } from 'react';
import { View } from 'react-native';
import type { ServerPreview } from '@omni/shared';
import { count } from '@/lib/format';
import { useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { ServerIcon } from '@/ui/Avatar';
import { Icon, T, Touchable } from '@/ui/primitives';

/** A community in Discover: real member and online counts from the server, nothing estimated. */
export const PreviewRow = memo(function PreviewRow({ s }: { s: ServerPreview }) {
  const { c } = useTheme();
  const joined = useStore((st) => !!st.servers[s.id]);
  return (
    <Touchable
      onPress={() => router.push(`/discover/${s.id}`)}
      accessibilityRole="button"
      accessibilityLabel={`${s.name}. ${count(s.memberCount, 'member')}${joined ? '. You’re a member' : ''}`}
      testID={`discover-${s.name}`}
      style={{ flexDirection: 'row', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md }}
    >
      <ServerIcon name={s.name} iconUrl={s.iconUrl} size={52} />
      <View style={{ flex: 1, gap: 3 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
          <T v="bodyStrong" numberOfLines={1} style={{ flexShrink: 1 }}>
            {s.name}
          </T>
          {joined ? <Icon name="CheckCircle" size={16} color={c.success} /> : null}
        </View>
        {s.description ? (
          <T v="small" tone="muted" numberOfLines={2}>
            {s.description}
          </T>
        ) : null}
        <T v="caption" tone="faint" numberOfLines={1}>
          {count(s.memberCount, 'member')}
          {s.onlineCount ? `  ·  ${s.onlineCount.toLocaleString()} online` : ''}
          {s.tags.length ? `  ·  ${s.tags.map((t) => `#${t}`).join(' ')}` : ''}
        </T>
      </View>
    </Touchable>
  );
});

