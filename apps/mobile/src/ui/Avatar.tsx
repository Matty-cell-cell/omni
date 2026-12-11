import { Image } from 'expo-image';
import { memo } from 'react';
import { Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Rect } from 'react-native-svg';
import type { PresenceStatus, PublicUser } from '@omni/shared';
import { mediaUrl } from '@/lib/api';
import { useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { fonts, radius } from '@/theme/tokens';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = Array.from(parts[0]!)[0] ?? '';
  const second = parts.length > 1 ? (Array.from(parts[parts.length - 1]!)[0] ?? '') : '';
  return (first + second).toUpperCase();
}

/** Picks black or white text for an arbitrary background. */
function textOn(hex: string): string {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
  const lin = (x: number) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return L > 0.4 ? '#141412' : '#FFFFFF';
}

/**
 * Presence is shape-coded as well as colour-coded:
 * online = filled disc, idle = crescent, do not disturb = disc with a bar, offline = ring.
 */
export function PresenceShape({ status, size = 12, ring }: { status: PresenceStatus; size?: number; ring?: string }) {
  const { c } = useTheme();
  const s = size;
  const r = s / 2;
  const color = status === 'online' ? c.online : status === 'idle' ? c.idle : status === 'dnd' ? c.dnd : c.offline;
  return (
    <Svg width={s} height={s} viewBox={`0 0 ${s} ${s}`} accessibilityLabel={presenceLabel(status)}>
      {ring ? <Circle cx={r} cy={r} r={r} fill={ring} /> : null}
      {status === 'online' ? <Circle cx={r} cy={r} r={r * 0.72} fill={color} /> : null}
      {status === 'idle' ? (
        // A crescent: a disc with a smaller disc of the background taken out of it.
        <>
          <Circle cx={r} cy={r} r={r * 0.72} fill={color} />
          <Circle cx={r * 0.62} cy={r * 0.62} r={r * 0.46} fill={ring ?? c.bg} />
        </>
      ) : null}
      {status === 'dnd' ? (
        <>
          <Circle cx={r} cy={r} r={r * 0.72} fill={color} />
          <Rect x={r * 0.55} y={r - r * 0.14} width={r * 0.9} height={r * 0.28} rx={r * 0.14} fill={ring ?? c.bg} />
        </>
      ) : null}
      {status === 'offline' ? <Circle cx={r} cy={r} r={r * 0.52} fill="none" stroke={color} strokeWidth={r * 0.36} /> : null}
    </Svg>
  );
}

export function presenceLabel(status: PresenceStatus): string {
  return status === 'online' ? 'Online' : status === 'idle' ? 'Idle' : status === 'dnd' ? 'Do not disturb' : 'Offline';
}

export const Avatar = memo(function Avatar({
  user,
  size = 40,
  presence,
  ringColor,
  style,
}: {
  user: Pick<PublicUser, 'displayName' | 'avatarUrl' | 'avatarColor'> & { id?: string };
  size?: number;
  /** Show a presence badge. `true` looks the status up live. */
  presence?: PresenceStatus | true;
  /** Background behind the badge, so it reads as cut out of the avatar. */
  ringColor?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { c } = useTheme();
  const live = useStore((s) => (presence === true && user.id ? (s.presences[user.id]?.status ?? 'offline') : null));
  const status = presence === true ? (live ?? 'offline') : presence;
  const uri = mediaUrl(user.avatarUrl);
  const badge = Math.max(10, Math.round(size * 0.34));
  return (
    <View style={[{ width: size, height: size }, style]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {uri ? (
        <Image source={{ uri }} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: c.surface2 }} contentFit="cover" transition={0} recyclingKey={uri} />
      ) : (
        <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: user.avatarColor || c.surface2, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: textOn(user.avatarColor || '#777777'), fontFamily: fonts.semibold, fontSize: Math.max(10, size * 0.38) }} allowFontScaling={false}>
            {initials(user.displayName)}
          </Text>
        </View>
      )}
      {status ? (
        <View style={{ position: 'absolute', right: -2, bottom: -2 }}>
          <PresenceShape status={status} size={badge + 4} ring={ringColor ?? c.bg} />
        </View>
      ) : null}
    </View>
  );
});

/** Servers are rounded squares; people are circles. */
export const ServerIcon = memo(function ServerIcon({ name, iconUrl, size = 44 }: { name: string; iconUrl: string | null; size?: number }) {
  const { c, t } = useTheme();
  const uri = mediaUrl(iconUrl);
  const r = Math.round(size * (radius.server / 44));
  if (uri) return <Image source={{ uri }} style={{ width: size, height: size, borderRadius: r, backgroundColor: c.surface2 }} contentFit="cover" accessibilityIgnoresInvertColors />;
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => Array.from(w)[0] ?? '')
    .join('')
    .toUpperCase();
  return (
    <View style={{ width: size, height: size, borderRadius: r, backgroundColor: c.surface2, borderWidth: 1, borderColor: c.border, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={[t('bodyStrong'), { fontSize: Math.max(11, size * 0.34), lineHeight: Math.max(14, size * 0.42) }]} allowFontScaling={false}>
        {letters || '·'}
      </Text>
    </View>
  );
});

export function usePresence(userId: string | undefined): PresenceStatus {
  return useStore((s) => (userId ? (s.presences[userId]?.status ?? 'offline') : 'offline'));
}
