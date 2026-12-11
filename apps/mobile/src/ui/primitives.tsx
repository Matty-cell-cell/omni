import * as Haptics from 'expo-haptics';
import { forwardRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  Switch as RNSwitch,
  Text,
  TextInput,
  View,
  type PressableProps,
  type StyleProp,
  type TextInputInstance,
  type TextInputProps,
  type TextProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space, type TextVariant } from '@/theme/tokens';
import { Icons, type IconName } from './icons';

// ---- text -------------------------------------------------------------------------------

type Tone = 'default' | 'muted' | 'faint' | 'accent' | 'danger' | 'success' | 'onAccent';

export function T({ v = 'body', tone = 'default', style, children, ...rest }: TextProps & { v?: TextVariant; tone?: Tone; children?: ReactNode }) {
  const { t, c } = useTheme();
  const color =
    tone === 'muted' ? c.textMuted : tone === 'faint' ? c.textFaint : tone === 'accent' ? c.accentInk : tone === 'danger' ? c.danger : tone === 'success' ? c.success : tone === 'onAccent' ? c.onAccent : undefined;
  return (
    <Text {...rest} maxFontSizeMultiplier={2} style={[t(v), color ? { color } : null, style]}>
      {children}
    </Text>
  );
}

// ---- icons ------------------------------------------------------------------------------

export function Icon({ name, size = 22, color, weight = 'regular', style }: { name: IconName; size?: number; color?: string; weight?: 'regular' | 'bold' | 'fill' | 'light'; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  const Cmp = Icons[name];
  return <Cmp size={size} color={color ?? c.text} weight={weight} style={style} />;
}

// ---- pressables ---------------------------------------------------------------------------

export function haptic(kind: 'light' | 'select' | 'warn' = 'light') {
  if (Platform.OS === 'web') return;
  if (kind === 'select') void Haptics.selectionAsync();
  else if (kind === 'warn') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
  else void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
}

/** A pressable area with a quiet pressed state. Used for rows and custom controls. */
export function Touchable({ style, children, pressedStyle, ...rest }: PressableProps & { style?: StyleProp<ViewStyle>; pressedStyle?: StyleProp<ViewStyle>; children?: ReactNode }) {
  const { c } = useTheme();
  return (
    <Pressable {...rest} style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [style, (pressed || hovered) && !rest.disabled ? (pressedStyle ?? { backgroundColor: c.surface2 }) : null]}>
      {children}
    </Pressable>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'dangerQuiet';

export function Button({
  title,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  loading,
  disabled,
  style,
  accessibilityLabel,
  testID,
}: {
  title: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: 'md' | 'sm';
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  testID?: string;
}) {
  const { c, t } = useTheme();
  const palette: Record<ButtonVariant, { bg: string; fg: string; border?: string; pressed: string }> = {
    primary: { bg: c.accent, fg: c.onAccent, pressed: c.accent },
    secondary: { bg: c.surface2, fg: c.text, border: c.border, pressed: c.border },
    ghost: { bg: 'transparent', fg: c.text, pressed: c.surface2 },
    danger: { bg: c.danger, fg: c.isDark ? '#1A0705' : '#FFFFFF', pressed: c.danger },
    dangerQuiet: { bg: 'transparent', fg: c.danger, pressed: c.dangerSoft },
  };
  const p = palette[variant];
  const height = size === 'md' ? 46 : 36;
  const off = disabled || loading;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        {
          minHeight: height,
          paddingHorizontal: size === 'md' ? space.lg : space.md,
          borderRadius: radius.sm,
          backgroundColor: pressed ? p.pressed : p.bg,
          borderWidth: p.border ? 1 : 0,
          borderColor: p.border,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: space.sm,
          opacity: off && !loading ? 0.45 : pressed && (variant === 'primary' || variant === 'danger') ? 0.85 : 1,
        },
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={p.fg} size="small" /> : icon ? <Icon name={icon} size={size === 'md' ? 20 : 18} color={p.fg} /> : null}
      <Text style={[t(size === 'md' ? 'bodyStrong' : 'smallStrong'), { color: p.fg }]} numberOfLines={1}>
        {title}
      </Text>
    </Pressable>
  );
}

export function IconButton({
  name,
  onPress,
  label,
  size = 22,
  color,
  active,
  disabled,
  weight,
  style,
  testID,
}: {
  name: IconName;
  onPress?: () => void;
  label: string;
  size?: number;
  color?: string;
  active?: boolean;
  disabled?: boolean;
  weight?: 'regular' | 'bold' | 'fill';
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, selected: !!active }}
      hitSlop={6}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        { width: 40, height: 40, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.4 : 1 },
        pressed ? { backgroundColor: c.surface2 } : null,
        style,
      ]}
    >
      <Icon name={name} size={size} color={color ?? (active ? c.accentInk : c.textMuted)} weight={weight ?? (active ? 'fill' : 'regular')} />
    </Pressable>
  );
}

// ---- inputs -------------------------------------------------------------------------------

export const Field = forwardRef<
  TextInputInstance,
  TextInputProps & { label?: string; error?: string | null; hint?: string; containerStyle?: StyleProp<ViewStyle>; secureToggle?: boolean }
>(function Field({ label, error, hint, containerStyle, style, secureToggle, secureTextEntry, ...rest }, ref) {
  const { c, t } = useTheme();
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(true);
  return (
    <View style={[{ gap: space.xs }, containerStyle]}>
      {label ? (
        <T v="smallStrong" tone="muted" nativeID={`${label}-label`}>
          {label}
        </T>
      ) : null}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: c.surface2,
          borderRadius: radius.sm,
          borderWidth: 1,
          borderColor: error ? c.danger : focused ? c.accentInk : c.border,
        }}
      >
        <TextInput
          ref={ref}
          accessibilityLabel={label}
          placeholderTextColor={c.textFaint}
          selectionColor={c.accentInk}
          secureTextEntry={secureToggle ? hidden : secureTextEntry}
          {...rest}
          onFocus={(e) => {
            setFocused(true);
            rest.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            rest.onBlur?.(e);
          }}
          style={[
            t('body'),
            { flex: 1, minHeight: 46, paddingHorizontal: space.md, paddingVertical: Platform.OS === 'ios' ? 12 : 8 },
            Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as TextStyle) : null,
            style,
          ]}
        />
        {secureToggle ? (
          <IconButton name={hidden ? 'Eye' : 'EyeSlash'} label={hidden ? 'Show password' : 'Hide password'} onPress={() => setHidden((h) => !h)} size={20} />
        ) : null}
      </View>
      {error ? (
        <T v="small" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </T>
      ) : hint ? (
        <T v="small" tone="faint">
          {hint}
        </T>
      ) : null}
    </View>
  );
});

export function Switch({ value, onValueChange, disabled, label }: { value: boolean; onValueChange: (v: boolean) => void; disabled?: boolean; label?: string }) {
  const { c } = useTheme();
  return (
    <RNSwitch
      accessibilityLabel={label}
      value={value}
      onValueChange={(v) => {
        haptic('select');
        onValueChange(v);
      }}
      disabled={disabled}
      trackColor={{ false: c.borderStrong, true: c.accent }}
      thumbColor={Platform.OS === 'android' ? (value ? c.onAccent : c.surface) : undefined}
      ios_backgroundColor={c.borderStrong}
      {...(Platform.OS === 'web' ? ({ activeThumbColor: c.onAccent } as object) : {})}
    />
  );
}

/** A small set of mutually exclusive choices. */
export function Segmented<V extends string>({ value, options, onChange, testID }: { value: V; options: { value: V; label: string }[]; onChange: (v: V) => void; testID?: string }) {
  const { c, t } = useTheme();
  return (
    <View testID={testID} accessibilityRole="tablist" style={{ flexDirection: 'row', backgroundColor: c.surface2, borderRadius: radius.sm, padding: 3, gap: 3 }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => {
              haptic('select');
              onChange(o.value);
            }}
            style={{ flex: 1, paddingVertical: 7, borderRadius: radius.sm - 2, alignItems: 'center', backgroundColor: on ? c.surface : 'transparent', borderWidth: on ? 1 : 0, borderColor: c.border }}
          >
            <Text style={[t('smallStrong'), { color: on ? c.text : c.textMuted }]} numberOfLines={1}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

// ---- layout helpers -----------------------------------------------------------------------

export function Divider({ inset = 0, style }: { inset?: number; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  return <View style={[{ height: 1, backgroundColor: c.border, marginLeft: inset }, style]} />;
}

/** A labelled group of rows. Flat: rows sit on the page, separated by hairlines. */
export function Section({ label, footer, children, style }: { label?: string; footer?: string; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  return (
    <View style={[{ marginTop: space.xl }, style]}>
      {label ? (
        <T v="label" accessibilityRole="header" style={{ paddingHorizontal: space.lg, marginBottom: space.sm }}>
          {label.toUpperCase()}
        </T>
      ) : null}
      <View style={{ borderTopWidth: 1, borderBottomWidth: 1, borderColor: c.border, backgroundColor: c.surface }}>{children}</View>
      {footer ? (
        <T v="small" tone="faint" style={{ paddingHorizontal: space.lg, marginTop: space.sm }}>
          {footer}
        </T>
      ) : null}
    </View>
  );
}

export function Row({
  title,
  subtitle,
  icon,
  iconColor,
  leading,
  trailing,
  value,
  onPress,
  chevron,
  destructive,
  disabled,
  last,
  testID,
  accessibilityHint,
  trailingPressable,
}: {
  title: string;
  subtitle?: string | null;
  icon?: IconName;
  iconColor?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  value?: string | null;
  onPress?: () => void;
  chevron?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  last?: boolean;
  testID?: string;
  accessibilityHint?: string;
  /** The trailing element is its own button, so it must sit outside the row's pressable area. */
  trailingPressable?: boolean;
}) {
  const { c } = useTheme();
  // Interactive trailing controls sit beside the pressable area, never inside it (no nested buttons).
  const split = !!onPress && !!trailing && !!trailingPressable;
  const content = (
    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingLeft: space.lg, paddingRight: split ? 0 : space.lg, gap: space.md, opacity: disabled ? 0.5 : 1 }}>
      {leading ?? (icon ? <Icon name={icon} size={22} color={destructive ? c.danger : (iconColor ?? c.textMuted)} /> : null)}
      <View style={{ flex: 1, paddingVertical: space.md, borderBottomWidth: last ? 0 : 1, borderColor: c.border, marginRight: split ? 0 : -space.lg, paddingRight: split ? space.sm : space.lg, flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <View style={{ flex: 1, gap: 2 }}>
          <T v="body" tone={destructive ? 'danger' : 'default'} numberOfLines={2}>
            {title}
          </T>
          {subtitle ? (
            <T v="small" tone="muted" numberOfLines={3}>
              {subtitle}
            </T>
          ) : null}
        </View>
        {value ? (
          <T v="small" tone="muted" numberOfLines={1} style={{ maxWidth: '45%' }}>
            {value}
          </T>
        ) : null}
        {split ? null : trailing}
        {chevron && !split ? <Icon name="CaretRight" size={16} color={c.textFaint} /> : null}
      </View>
    </View>
  );
  if (!onPress) return <View testID={testID}>{content}</View>;
  const pressable = (
    <Touchable testID={testID} accessibilityRole="button" accessibilityLabel={title} accessibilityHint={accessibilityHint} onPress={onPress} disabled={disabled} style={split ? { flex: 1 } : undefined}>
      {content}
    </Touchable>
  );
  if (!split) return pressable;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'stretch' }}>
      {pressable}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingRight: space.lg, borderBottomWidth: last ? 0 : 1, borderColor: c.border, opacity: disabled ? 0.5 : 1 }}>
        {trailing}
        {chevron ? <Icon name="CaretRight" size={16} color={c.textFaint} /> : null}
      </View>
    </View>
  );
}

export function SwitchRow({ title, subtitle, value, onChange, disabled, last, icon, testID }: { title: string; subtitle?: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean; last?: boolean; icon?: IconName; testID?: string }) {
  return (
    <Touchable testID={testID} accessibilityRole="switch" accessibilityState={{ checked: value, disabled }} accessibilityLabel={title} onPress={() => !disabled && onChange(!value)} disabled={disabled}>
      <Row
        title={title}
        subtitle={subtitle}
        icon={icon}
        last={last}
        disabled={disabled}
        trailing={
          // The whole row is the control; the switch is its visual state.
          <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Switch value={value} onValueChange={onChange} disabled={disabled} label={title} />
          </View>
        }
      />
    </Touchable>
  );
}

/** A choice among options, shown as rows with a check mark. */
export function ChoiceRows<V extends string>({ value, options, onChange }: { value: V; options: { value: V; label: string; description?: string }[]; onChange: (v: V) => void }) {
  const { c } = useTheme();
  return (
    <>
      {options.map((o, i) => (
        <Row
          key={o.value}
          title={o.label}
          subtitle={o.description}
          last={i === options.length - 1}
          onPress={() => {
            haptic('select');
            onChange(o.value);
          }}
          trailing={o.value === value ? <Icon name="Check" size={20} color={c.accentInk} weight="bold" /> : <View style={{ width: 20 }} />}
        />
      ))}
    </>
  );
}

export function Badge({ count, tone = 'accent', testID }: { count: number; tone?: 'accent' | 'danger' | 'muted'; testID?: string }) {
  const { c, t } = useTheme();
  if (count <= 0) return null;
  const bg = tone === 'accent' ? c.accent : tone === 'danger' ? c.danger : c.surface2;
  const fg = tone === 'accent' ? c.onAccent : tone === 'danger' ? (c.isDark ? '#1A0705' : '#FFFFFF') : c.textMuted;
  return (
    <View testID={testID} accessibilityLabel={`${count} unread`} style={{ minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: radius.sm, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={[t('caption'), { color: fg, lineHeight: 15 }]}>{count > 99 ? '99+' : count}</Text>
    </View>
  );
}

export function Spinner({ style }: { style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  return (
    <View style={[{ padding: space.xl, alignItems: 'center', justifyContent: 'center' }, style]} accessibilityLabel="Loading">
      <ActivityIndicator color={c.accentInk} />
    </View>
  );
}

/** For empty lists. Plain and specific: what this is, and what the person can do. */
export function EmptyState({ icon, title, body, action, style }: { icon: IconName; title: string; body?: string; action?: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  return (
    <View style={[{ alignItems: 'center', paddingHorizontal: space.xxxl, paddingVertical: 48, gap: space.sm }, style]}>
      <View style={{ width: 56, height: 56, borderRadius: 28, borderWidth: 1, borderColor: c.border, alignItems: 'center', justifyContent: 'center', marginBottom: space.sm }}>
        <Icon name={icon} size={26} color={c.textMuted} />
      </View>
      <T v="heading" style={{ textAlign: 'center' }}>
        {title}
      </T>
      {body ? (
        <T v="small" tone="muted" style={{ textAlign: 'center', maxWidth: 320 }}>
          {body}
        </T>
      ) : null}
      {action ? <View style={{ marginTop: space.md }}>{action}</View> : null}
    </View>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return <EmptyState icon="WifiSlash" title="Couldn’t load this" body={message} action={onRetry ? <Button title="Try again" variant="secondary" size="sm" icon="ArrowClockwise" onPress={onRetry} /> : undefined} />;
}

export function Banner({ tone = 'info', icon, text, action }: { tone?: 'info' | 'warn' | 'danger'; icon?: IconName; text: string; action?: ReactNode }) {
  const { c } = useTheme();
  const color = tone === 'danger' ? c.danger : tone === 'warn' ? c.warning : c.textMuted;
  return (
    <View accessibilityRole="alert" style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.sm, backgroundColor: c.surface2, borderBottomWidth: 1, borderColor: c.border }}>
      <Icon name={icon ?? (tone === 'info' ? 'Info' : 'Warning')} size={18} color={color} />
      <T v="small" tone="muted" style={{ flex: 1 }}>
        {text}
      </T>
      {action}
    </View>
  );
}
