import { Image } from 'expo-image';
import { useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { errorMessage, upload } from '@/lib/api';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { toast } from '@/ui/overlays';
import { Icon, T, Touchable } from '@/ui/primitives';
import { pickMedia } from './pickers';

export type ImagePurpose = 'avatar' | 'banner' | 'server_icon' | 'server_banner' | 'group_icon';

/** Picks and uploads one image, returning its key. The server strips location data and resizes it. */
export async function chooseAndUpload(purpose: ImagePurpose, onProgress?: (f: number) => void): Promise<{ key: string; url: string } | null> {
  const [file] = await pickMedia({ imagesOnly: true });
  if (!file) return null;
  try {
    return await upload<{ key: string; url: string }>(`/images/${purpose}`, file, {}, onProgress);
  } catch (e) {
    toast(errorMessage(e), 'error');
    return null;
  }
}

/** A tappable picture with change and remove. Shape follows what it is: people round, servers squared. */
export function ImageField({
  purpose,
  url,
  onChange,
  label,
  shape,
  size = 88,
  fallback,
  testID,
}: {
  purpose: ImagePurpose;
  url: string | null;
  onChange: (v: { key: string; url: string } | null) => void;
  label: string;
  shape: 'circle' | 'square' | 'wide';
  size?: number;
  fallback?: React.ReactNode;
  testID?: string;
}) {
  const { c } = useTheme();
  const [busy, setBusy] = useState(false);
  const wide = shape === 'wide';
  const style = {
    width: wide ? ('100%' as const) : size,
    height: wide ? 120 : size,
    borderRadius: shape === 'circle' ? size / 2 : wide ? radius.md : radius.server + 4,
    backgroundColor: c.surface2,
    overflow: 'hidden' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    borderWidth: 1,
    borderColor: c.border,
  };
  return (
    <View style={{ gap: space.xs, alignItems: wide ? 'stretch' : 'flex-start' }}>
      <Touchable
        onPress={async () => {
          setBusy(true);
          const res = await chooseAndUpload(purpose);
          setBusy(false);
          if (res) onChange(res);
        }}
        accessibilityRole="button"
        accessibilityLabel={`${label}. ${url ? 'Change' : 'Add'} picture`}
        style={style}
        testID={testID}
      >
        {url ? <Image source={{ uri: url }} style={{ width: '100%', height: '100%' }} contentFit="cover" /> : (fallback ?? <Icon name="Camera" size={26} color={c.textMuted} />)}
        {busy ? (
          <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: c.overlay, alignItems: 'center', justifyContent: 'center' }}>
            <ActivityIndicator color="#fff" />
          </View>
        ) : null}
      </Touchable>
      <View style={{ flexDirection: 'row', gap: space.md }}>
        <T v="caption" tone="muted">
          {label}
        </T>
        {url ? (
          <T v="caption" tone="danger" onPress={() => onChange(null)} accessibilityRole="button">
            Remove
          </T>
        ) : null}
      </View>
    </View>
  );
}
