import type { Track } from 'livekit-client';
import { createElement, useEffect, useRef } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

/** Web: attaches the LiveKit track to a <video> element. */
export function VideoTile({ track, mirror, fit = 'cover', style }: { track: Track; mirror?: boolean; fit?: 'cover' | 'contain'; style?: StyleProp<ViewStyle> }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    track.attach(el);
    return () => {
      track.detach(el);
    };
  }, [track]);
  return (
    <View style={[{ flex: 1, overflow: 'hidden' }, style]}>
      {createElement('video', {
        ref,
        autoPlay: true,
        playsInline: true,
        muted: true,
        style: { width: '100%', height: '100%', objectFit: fit, transform: mirror ? 'scaleX(-1)' : undefined, background: '#000' },
      })}
    </View>
  );
}
