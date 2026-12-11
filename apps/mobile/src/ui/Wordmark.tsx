import { Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { useTheme } from '@/theme/ThemeProvider';
import { fonts } from '@/theme/tokens';

/**
 * The OMNI mark: a thick ring left open at the upper right, like a conversation with room to join.
 * The wordmark is set in Atkinson Hyperlegible, widely tracked.
 */
export function Mark({ size = 40, color }: { size?: number; color?: string }) {
  const { c } = useTheme();
  const stroke = size * 0.2;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  return (
    <Svg width={size} height={size} accessibilityLabel="OMNI">
      <Circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        stroke={color ?? c.accent}
        strokeWidth={stroke}
        fill="none"
        strokeDasharray={`${circ * 0.86} ${circ * 0.14}`}
        strokeDashoffset={-circ * 0.195}
        strokeLinecap="butt"
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
    </Svg>
  );
}

export function Wordmark({ size = 28 }: { size?: number }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: size * 0.4 }} accessibilityRole="header" accessibilityLabel="OMNI">
      <Mark size={size * 1.1} />
      <Text style={{ fontFamily: fonts.bold, fontSize: size, letterSpacing: size * 0.16, color: c.text }} allowFontScaling={false}>
        OMNI
      </Text>
    </View>
  );
}
