import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { IconButton, T } from './primitives';
import { ConnectionBanner } from '@/features/shell/ConnectionBanner';
import { VoiceStrip } from '@/features/voice/VoiceStrip';

/** Page header: back button, title (with optional subtitle) and up to a few actions. */
export function Header({
  title,
  subtitle,
  back = true,
  onBack,
  right,
  left,
  large,
  titleTestID,
  voiceStrip = !large,
  center,
}: {
  title?: string;
  subtitle?: string | null;
  back?: boolean;
  onBack?: () => void;
  right?: ReactNode;
  left?: ReactNode;
  /** Tab roots use a larger title and no back button. */
  large?: boolean;
  titleTestID?: string;
  /** Pushed screens show the voice strip under the header; tab roots show it above the tab bar. */
  voiceStrip?: boolean;
  /** Replaces the title block, e.g. an avatar with a name. */
  center?: ReactNode;
}) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ paddingTop: insets.top, backgroundColor: c.bg, borderBottomWidth: large ? 0 : 1, borderColor: c.border }}>
      <View style={{ minHeight: large ? 56 : 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.xs, gap: space.xs }}>
        {left ??
          (back && !large ? (
            <IconButton
              name="ArrowLeft"
              label="Back"
              color={c.text}
              onPress={() => {
                if (onBack) onBack();
                else if (router.canGoBack()) router.back();
                else router.replace('/');
              }}
              testID="header-back"
            />
          ) : (
            <View style={{ width: space.md }} />
          ))}
        <View style={{ flex: 1, paddingHorizontal: space.xs }}>
          {center}
          {title ? (
            <T v={large ? 'title' : 'heading'} numberOfLines={1} accessibilityRole="header" testID={titleTestID}>
              {title}
            </T>
          ) : null}
          {subtitle ? (
            <T v="caption" tone="muted" numberOfLines={1}>
              {subtitle}
            </T>
          ) : null}
        </View>
        {right ? <View style={{ flexDirection: 'row', alignItems: 'center', paddingRight: space.xs }}>{right}</View> : <View style={{ width: space.md }} />}
      </View>
      <ConnectionBanner />
      {voiceStrip ? <VoiceStrip /> : null}
    </View>
  );
}

/** A full page. `scroll` wraps content in a ScrollView that respects the keyboard. */
export function Screen({ children, scroll, style, contentStyle, testID }: { children: ReactNode; scroll?: boolean; style?: StyleProp<ViewStyle>; contentStyle?: StyleProp<ViewStyle>; testID?: string }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  if (!scroll) return <View testID={testID} style={[{ flex: 1, backgroundColor: c.bg }, style]}>{children}</View>;
  return (
    <KeyboardAvoidingView testID={testID} style={[{ flex: 1, backgroundColor: c.bg }, style]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[{ paddingBottom: insets.bottom + space.xxxl }, contentStyle]}>
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** Narrow column for forms, centred on tablets and the web. */
export function FormColumn({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ width: '100%', maxWidth: 520, alignSelf: 'center', paddingHorizontal: space.lg, gap: space.lg }, style]}>{children}</View>;
}
