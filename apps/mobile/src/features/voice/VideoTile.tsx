import { VideoView } from '@livekit/react-native';
import type { Track, VideoTrack } from 'livekit-client';
import type { StyleProp, ViewStyle } from 'react-native';

export function VideoTile({ track, mirror, fit = 'cover', style }: { track: Track; mirror?: boolean; fit?: 'cover' | 'contain'; style?: StyleProp<ViewStyle> }) {
  return <VideoView videoTrack={track as VideoTrack} mirror={mirror} objectFit={fit} style={[{ flex: 1 }, style] as never} />;
}
