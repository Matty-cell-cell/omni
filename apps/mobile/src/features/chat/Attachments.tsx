import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import { memo, useState } from 'react';
import { Modal, Platform, Pressable, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Attachment, Embed } from '@omni/shared';
import { fileSize } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { Icon, IconButton, T, Touchable } from '@/ui/primitives';
import { openLink } from './Markdown';

const MAX_W = 300;
const MAX_H = 320;

function fit(w: number | null, h: number | null, maxW: number) {
  if (!w || !h) return { width: Math.min(maxW, 240), height: 180 };
  const scale = Math.min(1, maxW / w, MAX_H / h);
  return { width: Math.max(80, Math.round(w * scale)), height: Math.max(60, Math.round(h * scale)) };
}

/** Full-screen image viewer. */
export function ImageViewer({ url, alt, onClose }: { url: string | null; alt?: string; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={!!url} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.94)' }}>
        {url ? <Image source={{ uri: url }} style={{ flex: 1 }} contentFit="contain" accessibilityLabel={alt} /> : null}
        <View style={{ position: 'absolute', top: insets.top + space.sm, right: space.sm, flexDirection: 'row', gap: space.xs }}>
          {url ? <IconButton name="ArrowSquareOut" label="Open original" color="#fff" onPress={() => void openLink(url)} /> : null}
          <IconButton name="X" label="Close" color="#fff" onPress={onClose} testID="viewer-close" />
        </View>
      </View>
    </Modal>
  );
}

function Spoilered({ children, blurred, onReveal }: { children: React.ReactNode; blurred: boolean; onReveal: () => void }) {
  const { c } = useTheme();
  if (!blurred) return <>{children}</>;
  return (
    <Pressable onPress={onReveal} accessibilityRole="button" accessibilityLabel="Hidden media. Tap to show" style={{ position: 'relative', overflow: 'hidden', borderRadius: radius.md }}>
      {children}
      <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: c.surface2, alignItems: 'center', justifyContent: 'center', gap: space.xs }}>
        <Icon name="EyeSlash" size={22} color={c.textMuted} />
        <T v="caption" tone="muted">
          Tap to show
        </T>
      </View>
    </Pressable>
  );
}

function InlinePlayer({ url, size }: { url: string; size: { width: number; height: number } }) {
  const { c } = useTheme();
  const player = useVideoPlayer(url, (p) => {
    p.play();
  });
  return (
    <View style={{ ...size, borderRadius: radius.md, overflow: 'hidden', backgroundColor: '#000', borderWidth: 1, borderColor: c.border }}>
      <VideoView player={player} style={{ flex: 1 }} nativeControls contentFit="contain" />
    </View>
  );
}

function VideoAttachment({ a, size }: { a: Attachment; size: { width: number; height: number } }) {
  const [playing, setPlaying] = useState(false);
  if (!playing) {
    return (
      <Pressable onPress={() => setPlaying(true)} accessibilityRole="button" accessibilityLabel={`Play video ${a.filename}`} style={{ ...size, borderRadius: radius.md, overflow: 'hidden', backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' }}>
        {a.previewUrl ? <Image source={{ uri: a.previewUrl }} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} contentFit="cover" /> : null}
        <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="Play" size={26} color="#fff" weight="fill" />
        </View>
        <T v="caption" style={{ position: 'absolute', bottom: 6, left: 8, color: '#fff' }}>
          {fileSize(a.size)}
        </T>
      </Pressable>
    );
  }
  return <InlinePlayer url={a.url} size={size} />;
}

function FileAttachment({ a }: { a: Attachment }) {
  const { c } = useTheme();
  const audio = a.contentType.startsWith('audio/');
  return (
    <Touchable
      onPress={() => void openLink(a.url)}
      accessibilityRole="link"
      accessibilityLabel={`File ${a.filename}, ${fileSize(a.size)}. Open`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, paddingHorizontal: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, maxWidth: MAX_W }}
    >
      <Icon name={audio ? 'Waveform' : a.contentType === 'application/pdf' ? 'FileText' : 'File'} size={28} color={c.textMuted} />
      <View style={{ flex: 1 }}>
        <T v="smallStrong" numberOfLines={1} tone="accent">
          {a.filename}
        </T>
        <T v="caption" tone="muted">
          {fileSize(a.size)}
        </T>
      </View>
      <Icon name="DownloadSimple" size={20} color={c.textMuted} />
    </Touchable>
  );
}

export const Attachments = memo(function Attachments({ list, blurAll }: { list: Attachment[]; blurAll?: boolean }) {
  const { width } = useWindowDimensions();
  const { c, autoplayGifs } = useTheme();
  const [viewer, setViewer] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const maxW = Math.min(MAX_W, width - 90);
  const images = list.filter((a) => a.contentType.startsWith('image/') && a.previewUrl);
  const others = list.filter((a) => !images.includes(a));
  const many = images.length > 1;
  return (
    <View style={{ gap: space.xs, marginTop: 2 }}>
      {images.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, maxWidth: maxW + 4 }}>
          {images.map((a) => {
            const size = many ? { width: Math.floor((maxW - 4) / 2), height: Math.floor((maxW - 4) / 2) } : fit(a.width, a.height, maxW);
            return (
              <Spoilered key={a.id} blurred={(a.spoiler || !!blurAll) && !revealed[a.id]} onReveal={() => setRevealed((r) => ({ ...r, [a.id]: true }))}>
                <Pressable onPress={() => setViewer(a.url)} accessibilityRole="imagebutton" accessibilityLabel={`Image ${a.filename}. Open`}>
                  <Image source={{ uri: a.previewUrl! }} style={{ ...size, borderRadius: radius.md, backgroundColor: c.surface2 }} contentFit="cover" transition={Platform.OS === 'web' ? 0 : 120} recyclingKey={a.id} autoplay={autoplayGifs} />
                  {!autoplayGifs && a.contentType === 'image/gif' ? (
                    <View style={{ position: 'absolute', left: space.sm, bottom: space.sm, paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.sm, backgroundColor: c.overlay }}>
                      <T v="caption" style={{ color: '#fff' }}>
                        GIF
                      </T>
                    </View>
                  ) : null}
                </Pressable>
              </Spoilered>
            );
          })}
        </View>
      ) : null}
      {others.map((a) =>
        a.contentType.startsWith('video/') ? (
          <Spoilered key={a.id} blurred={(a.spoiler || !!blurAll) && !revealed[a.id]} onReveal={() => setRevealed((r) => ({ ...r, [a.id]: true }))}>
            <VideoAttachment a={a} size={fit(a.width, a.height, maxW)} />
          </Spoilered>
        ) : (
          <FileAttachment key={a.id} a={a} />
        ),
      )}
      <ImageViewer url={viewer} onClose={() => setViewer(null)} />
    </View>
  );
});

/** Link previews: a thin rule, the site, the title and a picture when there is one. Not a card. */
export const Embeds = memo(function Embeds({ list }: { list: Embed[] }) {
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const maxW = Math.min(MAX_W, width - 90);
  const [viewer, setViewer] = useState<string | null>(null);
  return (
    <View style={{ gap: space.sm, marginTop: 4 }}>
      {list.map((e, i) =>
        e.type === 'image' && e.image ? (
          <Pressable key={i} onPress={() => setViewer(e.image!.url)} accessibilityRole="imagebutton" accessibilityLabel="Linked image. Open">
            <Image source={{ uri: e.image.url }} style={{ ...fit(e.image.width, e.image.height, maxW), borderRadius: radius.md, backgroundColor: c.surface2 }} contentFit="cover" />
          </Pressable>
        ) : (
          <Touchable key={i} onPress={() => void openLink(e.url)} accessibilityRole="link" style={{ flexDirection: 'row', gap: space.sm, maxWidth: maxW + 40 }}>
            <View style={{ width: 3, borderRadius: 2, backgroundColor: c.borderStrong }} />
            <View style={{ flex: 1, gap: 2, paddingVertical: 2 }}>
              {e.siteName ? (
                <T v="caption" tone="muted" numberOfLines={1}>
                  {e.siteName}
                </T>
              ) : null}
              {e.title ? (
                <T v="smallStrong" tone="accent" numberOfLines={2}>
                  {e.title}
                </T>
              ) : null}
              {e.description ? (
                <T v="small" tone="muted" numberOfLines={3}>
                  {e.description}
                </T>
              ) : null}
              {e.image ? <Image source={{ uri: e.image.url }} style={{ ...fit(e.image.width, e.image.height, maxW), marginTop: space.xs, borderRadius: radius.sm, backgroundColor: c.surface2 }} contentFit="cover" /> : null}
            </View>
          </Touchable>
        ),
      )}
      <ImageViewer url={viewer} onClose={() => setViewer(null)} />
    </View>
  );
});
