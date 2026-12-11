import { mediaUrl } from '@/lib/api';
import { Image } from 'expo-image';
import { View } from 'react-native';
import type { Channel } from '@omni/shared';
import { useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { Avatar } from '@/ui/Avatar';

/** A group's picture, or two members' avatars overlapping when it has none. */
export function GroupIcon({ ch, size }: { ch: Channel; size: number }) {
  const { c } = useTheme();
  const meId = useStore((s) => s.me?.id);
  const users = useStore((s) => s.users);
  if (ch.iconUrl) return <Image source={{ uri: mediaUrl(ch.iconUrl)! }} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: c.surface2 }} accessibilityIgnoresInvertColors />;
  const others = (ch.recipients ?? []).filter((u) => u.id !== meId).slice(0, 2);
  const small = Math.round(size * 0.68);
  if (others.length < 2) return others[0] ? <Avatar user={users[others[0].id] ?? others[0]} size={size} /> : <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: c.surface2 }} />;
  return (
    <View style={{ width: size, height: size }} accessibilityElementsHidden>
      <View style={{ position: 'absolute', top: 0, left: 0 }}>
        <Avatar user={users[others[0]!.id] ?? others[0]!} size={small} />
      </View>
      <View style={{ position: 'absolute', bottom: 0, right: 0, borderRadius: small / 2 + 2, borderWidth: 2, borderColor: c.bg }}>
        <Avatar user={users[others[1]!.id] ?? others[1]!} size={small} />
      </View>
    </View>
  );
}
