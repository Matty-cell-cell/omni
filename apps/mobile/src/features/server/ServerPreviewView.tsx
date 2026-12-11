import { mediaUrl } from '@/lib/api';
import { Image } from 'expo-image';
import { View } from 'react-native';
import { DISCOVER_CATEGORIES, type ServerPreview } from '@omni/shared';
import { count } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { ServerIcon } from '@/ui/Avatar';
import { T } from '@/ui/primitives';

/** What someone sees before joining: name, description and real counts. */
export function ServerPreviewView({ s, note }: { s: ServerPreview; note?: string | null }) {
  const { c } = useTheme();
  const category = DISCOVER_CATEGORIES.find((x) => x.id === s.category)?.label;
  return (
    <View>
      <View style={{ height: 120, backgroundColor: c.surface2 }}>{s.bannerUrl ? <Image source={{ uri: mediaUrl(s.bannerUrl)! }} style={{ flex: 1 }} contentFit="cover" /> : null}</View>
      <View style={{ paddingHorizontal: space.lg, marginTop: -32, gap: space.sm }}>
        <View style={{ borderRadius: 18, borderWidth: 4, borderColor: c.bg, alignSelf: 'flex-start' }}>
          <ServerIcon name={s.name} iconUrl={s.iconUrl} size={64} />
        </View>
        {note ? (
          <T v="small" tone="muted">
            {note}
          </T>
        ) : null}
        <T v="title" testID="preview-name">
          {s.name}
        </T>
        <T v="small" tone="muted">
          {count(s.memberCount, 'member')}
          {s.onlineCount ? `  ·  ${s.onlineCount.toLocaleString()} online` : ''}
          {category ? `  ·  ${category}` : ''}
        </T>
        {s.description ? <T v="body">{s.description}</T> : null}
        {s.tags.length ? (
          <T v="small" tone="accent">
            {s.tags.map((t) => `#${t}`).join('  ')}
          </T>
        ) : null}
        <T v="caption" tone="faint">
          Created {new Date(s.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'long' })}
        </T>
      </View>
    </View>
  );
}
