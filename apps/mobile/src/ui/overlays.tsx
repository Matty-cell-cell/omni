import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { create } from 'zustand';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { IconName } from './icons';
import { Button, Icon, T, Touchable, haptic } from './primitives';

// ---- bottom sheet -------------------------------------------------------------------------

/**
 * A sheet that rises from the bottom. Used for actions and short forms, so the thumb stays
 * near the bottom of the screen.
 */
export function Sheet({ visible, onClose, title, children, scroll = true, testID }: { visible: boolean; onClose: () => void; title?: string; children: ReactNode; scroll?: boolean; testID?: string }) {
  const { c, reduceMotion } = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  return (
    <Modal visible={visible} transparent animationType={reduceMotion ? 'fade' : 'slide'} onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <View style={{ flex: 1, justifyContent: 'flex-end' }}>
          <Pressable accessibilityLabel="Close" accessibilityRole="button" onPress={onClose} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: c.overlay }} />
          <View
            testID={testID}
            accessibilityViewIsModal
            style={{
              maxHeight: height * 0.88,
              backgroundColor: c.surface,
              borderTopLeftRadius: radius.lg,
              borderTopRightRadius: radius.lg,
              borderTopWidth: 1,
              borderColor: c.border,
              paddingBottom: Math.max(insets.bottom, space.md),
              width: '100%',
              maxWidth: 640,
              alignSelf: 'center',
            }}
          >
            <View style={{ alignItems: 'center', paddingTop: space.sm }}>
              <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: c.borderStrong }} />
            </View>
            {title ? (
              <T v="heading" accessibilityRole="header" style={{ paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.sm }}>
                {title}
              </T>
            ) : null}
            {scroll ? (
              <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: space.sm }}>
                {children}
              </ScrollView>
            ) : (
              children
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export interface SheetAction {
  label: string;
  icon?: IconName;
  onPress: () => void;
  destructive?: boolean;
  disabled?: boolean;
  testID?: string;
}

export function ActionList({ actions, onDone }: { actions: SheetAction[]; onDone: () => void }) {
  const { c } = useTheme();
  return (
    <View>
      {actions.map((a) => (
        <Touchable
          key={a.label}
          testID={a.testID}
          accessibilityRole="button"
          accessibilityLabel={a.label}
          disabled={a.disabled}
          onPress={() => {
            onDone();
            // Let the sheet close before the action opens anything else.
            setTimeout(a.onPress, Platform.OS === 'web' ? 0 : 250);
          }}
          style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, minHeight: 50, opacity: a.disabled ? 0.4 : 1 }}
        >
          {a.icon ? <Icon name={a.icon} size={22} color={a.destructive ? c.danger : c.textMuted} /> : null}
          <T v="body" tone={a.destructive ? 'danger' : 'default'}>
            {a.label}
          </T>
        </Touchable>
      ))}
    </View>
  );
}

// ---- confirm dialogs (work the same on web, iOS and Android) ------------------------------

interface DialogState {
  open: boolean;
  title: string;
  body?: string;
  confirmLabel: string;
  destructive: boolean;
  resolve?: (ok: boolean) => void;
}

const useDialog = create<DialogState>(() => ({ open: false, title: '', confirmLabel: 'OK', destructive: false }));

export function confirm(opts: { title: string; body?: string; confirmLabel?: string; destructive?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    if (opts.destructive) haptic('warn');
    useDialog.setState({ open: true, title: opts.title, body: opts.body, confirmLabel: opts.confirmLabel ?? 'OK', destructive: !!opts.destructive, resolve });
  });
}

export function DialogHost() {
  const d = useDialog();
  const close = (ok: boolean) => {
    d.resolve?.(ok);
    useDialog.setState({ open: false, resolve: undefined });
  };
  return (
    <Sheet visible={d.open} onClose={() => close(false)} title={d.title} testID="confirm-dialog">
      {d.body ? (
        <T v="body" tone="muted" style={{ paddingHorizontal: space.lg, paddingBottom: space.md }}>
          {d.body}
        </T>
      ) : null}
      <View style={{ flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.sm }}>
        <Button title="Cancel" variant="secondary" onPress={() => close(false)} style={{ flex: 1 }} />
        <Button title={d.confirmLabel} variant={d.destructive ? 'danger' : 'primary'} onPress={() => close(true)} style={{ flex: 1 }} testID="confirm-ok" />
      </View>
    </Sheet>
  );
}

// ---- toasts -------------------------------------------------------------------------------

interface ToastState {
  message: string | null;
  tone: 'info' | 'error';
  key: number;
}

const useToast = create<ToastState>(() => ({ message: null, tone: 'info', key: 0 }));

export function toast(message: string, tone: 'info' | 'error' = 'info') {
  useToast.setState((s) => ({ message, tone, key: s.key + 1 }));
}

export function ToastHost() {
  const { message, tone, key } = useToast();
  const { c, reduceMotion } = useTheme();
  const insets = useSafeAreaInsets();
  const opacity = useRef(new Animated.Value(0)).current;
  const [shown, setShown] = useState<string | null>(null);

  useEffect(() => {
    if (!message) return;
    setShown(message);
    Animated.timing(opacity, { toValue: 1, duration: reduceMotion ? 0 : 150, useNativeDriver: Platform.OS !== 'web' }).start();
    const timer = setTimeout(() => {
      Animated.timing(opacity, { toValue: 0, duration: reduceMotion ? 0 : 200, useNativeDriver: Platform.OS !== 'web' }).start(() => {
        setShown(null);
        useToast.setState({ message: null });
      });
    }, 3200);
    return () => clearTimeout(timer);
  }, [key, message, opacity, reduceMotion]);

  if (!shown) return null;
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
      style={{ position: 'absolute', left: space.lg, right: space.lg, bottom: insets.bottom + 92, alignItems: 'center', opacity }}
    >
      <View style={{ backgroundColor: c.isDark ? '#EDECE7' : '#1B1B19', borderRadius: radius.sm, paddingHorizontal: space.lg, paddingVertical: space.md, maxWidth: 480, flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
        {tone === 'error' ? <Icon name="Warning" size={18} color={c.isDark ? '#9A2B1F' : '#F2705F'} /> : null}
        <T v="small" style={{ color: c.isDark ? '#1B1B19' : '#EDECE7' }}>
          {shown}
        </T>
      </View>
    </Animated.View>
  );
}
