import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { memo, useMemo, useState, type ReactNode } from 'react';
import { Linking, Platform, Text, View, type TextStyle } from 'react-native';
import { parseMarkdown, type MdBlock, type MdInline } from '@omni/shared';
import { useStore } from '@/lib/store';
import { useTheme, withAlpha } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { confirm } from '@/ui/overlays';

export const MONO = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' });

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** Opens a link. Masked links (text that differs from the address) say where they really go first. */
export async function openLink(url: string, masked = false) {
  if (!/^https?:\/\//i.test(url)) return;
  if (masked) {
    const ok = await confirm({ title: 'Open this link?', body: `It goes to ${hostOf(url)}.\n\n${url}`, confirmLabel: 'Open link' });
    if (!ok) return;
  }
  if (Platform.OS === 'web') {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  try {
    await WebBrowser.openBrowserAsync(url);
  } catch {
    await Linking.openURL(url);
  }
}

function Spoiler({ children, base }: { children: ReactNode; base: TextStyle }) {
  const { c } = useTheme();
  const [shown, setShown] = useState(false);
  return (
    <Text
      onPress={shown ? undefined : () => setShown(true)}
      accessibilityRole={shown ? undefined : 'button'}
      accessibilityLabel={shown ? undefined : 'Spoiler, tap to reveal'}
      style={[base, shown ? { backgroundColor: withAlpha(c.textFaint, 0.18) } : { backgroundColor: c.textFaint, color: c.textFaint }]}
    >
      {children}
    </Text>
  );
}

function Mention({ kind, id, base }: { kind: 'user' | 'channel' | 'role'; id: string; base: TextStyle }) {
  const { c } = useTheme();
  const user = useStore((s) => (kind === 'user' ? s.users[id] : undefined));
  const channel = useStore((s) => (kind === 'channel' ? s.channels[id] : undefined));
  const role = useStore((s) => (kind === 'role' ? Object.values(s.roles).flat().find((r) => r.id === id) : undefined));
  const me = useStore((s) => s.me?.id);
  const style: TextStyle = { ...base, color: c.accentInk, backgroundColor: c.accentSoft, borderRadius: 4 };
  if (kind === 'user') {
    return (
      <Text style={[base, style, id === me ? { color: c.text, backgroundColor: withAlpha(c.accent, 0.3) } : null]} onPress={() => router.push(`/user/${id}`)} accessibilityRole="link">
        {` @${user?.displayName ?? 'unknown'} `}
      </Text>
    );
  }
  if (kind === 'channel') {
    return (
      <Text style={[base, style]} onPress={channel ? () => router.push(channel.type === 'forum' || channel.type === 'media' ? `/forum/${id}` : channel.type === 'voice' ? `/voice/${id}` : `/channel/${id}`) : undefined} accessibilityRole="link">
        {channel ? ` #${channel.name} ` : ' #private-channel '}
      </Text>
    );
  }
  const color = role?.color ?? c.accentInk;
  return <Text style={[base, style, { color, backgroundColor: withAlpha(color, 0.14) }]}>{` @${role?.name ?? 'deleted-role'} `}</Text>;
}

function Inline({ nodes, base }: { nodes: MdInline[]; base: TextStyle }): ReactNode {
  const { c, underlineLinks } = useTheme();
  return nodes.map((n, i) => {
    switch (n.type) {
      case 'text':
        return n.text;
      case 'br':
        return '\n';
      case 'strong':
        return (
          <Text key={i} style={[base, { fontFamily: 'AtkinsonHyperlegibleNext_700Bold' }]}>
            <Inline nodes={n.children} base={{ ...base, fontFamily: 'AtkinsonHyperlegibleNext_700Bold' }} />
          </Text>
        );
      case 'em':
        return (
          <Text key={i} style={[base, { fontFamily: 'AtkinsonHyperlegibleNext_400Regular_Italic', fontStyle: Platform.OS === 'web' ? 'italic' : undefined }]}>
            <Inline nodes={n.children} base={base} />
          </Text>
        );
      case 'underline':
        return (
          <Text key={i} style={{ textDecorationLine: 'underline' }}>
            <Inline nodes={n.children} base={base} />
          </Text>
        );
      case 'strike':
        return (
          <Text key={i} style={{ textDecorationLine: 'line-through' }}>
            <Inline nodes={n.children} base={base} />
          </Text>
        );
      case 'spoiler':
        return (
          <Spoiler key={i} base={base}>
            <Inline nodes={n.children} base={base} />
          </Spoiler>
        );
      case 'code':
        return (
          <Text key={i} style={{ fontFamily: MONO, fontSize: (base.fontSize ?? 16) * 0.88, backgroundColor: c.codeBg, color: c.text }}>
            {` ${n.text} `}
          </Text>
        );
      case 'link':
        return (
          <Text key={i} style={{ color: c.link, textDecorationLine: underlineLinks ? 'underline' : 'none' }} onPress={() => void openLink(n.url, n.masked)} accessibilityRole="link">
            <Inline nodes={n.children} base={base} />
          </Text>
        );
      case 'mention':
        return <Mention key={i} kind={n.kind} id={n.id} base={base} />;
      case 'broadcast':
        return (
          <Text key={i} style={{ color: c.accentInk, backgroundColor: c.accentSoft }}>
            {` @${n.kind} `}
          </Text>
        );
      default:
        return null;
    }
  });
}

function Block({ b, base }: { b: MdBlock; base: TextStyle }): ReactNode {
  const { c, t } = useTheme();
  switch (b.type) {
    case 'paragraph':
      return (
        <Text style={base} selectable={Platform.OS !== 'android'}>
          <Inline nodes={b.children} base={base} />
        </Text>
      );
    case 'heading': {
      const h = b.level === 1 ? t('title') : b.level === 2 ? t('heading') : t('bodyStrong');
      return (
        <Text style={[base, h, { marginTop: space.xs }]} accessibilityRole="header">
          <Inline nodes={b.children} base={{ ...base, ...h }} />
        </Text>
      );
    }
    case 'codeBlock':
      return (
        <View style={{ backgroundColor: c.codeBg, borderRadius: radius.sm, borderWidth: 1, borderColor: c.border, padding: space.sm, marginVertical: 2 }}>
          <Text style={{ fontFamily: MONO, fontSize: 13.5, lineHeight: 19, color: c.text }} selectable>
            {b.text}
          </Text>
        </View>
      );
    case 'blockquote':
      return (
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <View style={{ width: 3, borderRadius: 2, backgroundColor: c.borderStrong }} />
          <View style={{ flex: 1, gap: 2 }}>
            {b.children.map((x, i) => (
              <Block key={i} b={x} base={base} />
            ))}
          </View>
        </View>
      );
    case 'list':
      return (
        <View style={{ gap: 2 }}>
          {b.items.map((item, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: space.sm, paddingLeft: space.xs }}>
              <Text style={[base, { color: c.textMuted, minWidth: 14 }]}>{b.ordered ? `${b.start + i}.` : '•'}</Text>
              <Text style={[base, { flex: 1 }]}>
                <Inline nodes={item} base={base} />
              </Text>
            </View>
          ))}
        </View>
      );
    default:
      return null;
  }
}

/** Renders OMNI markdown. The parser never produces HTML, so nothing here can inject markup. */
export const Markdown = memo(function Markdown({ content, style, muted }: { content: string; style?: TextStyle; muted?: boolean }) {
  const { t, c } = useTheme();
  const blocks = useMemo(() => parseMarkdown(content), [content]);
  const base: TextStyle = { ...t('body'), ...(muted ? { color: c.textMuted } : null), ...style };
  // Messages made only of a few emoji read better a bit larger.
  const emojiOnly = blocks.length === 1 && blocks[0]!.type === 'paragraph' && /^(\p{Extended_Pictographic}|\p{Emoji_Component}|\s){1,24}$/u.test(content) && /\p{Extended_Pictographic}/u.test(content);
  if (emojiOnly) return <Text style={[base, { fontSize: 34, lineHeight: 42 }]}>{content}</Text>;
  return (
    <View style={{ gap: space.xs }}>
      {blocks.map((b, i) => (
        <Block key={i} b={b} base={base} />
      ))}
    </View>
  );
});
