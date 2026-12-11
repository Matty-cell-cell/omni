/**
 * OMNI design tokens.
 *
 * Surfaces are warm neutrals (paper and ink rather than blue-grey), with one accent colour
 * the person chooses. Everything else is derived from these values; components never use
 * raw colours.
 */

export type SchemeName = 'light' | 'dark' | 'black';

export interface Palette {
  scheme: SchemeName;
  isDark: boolean;
  /** App background behind everything. */
  bg: string;
  /** Raised areas: sheets, composer, headers. */
  surface: string;
  /** Inputs, pressed rows, quiet fills. */
  surface2: string;
  border: string;
  borderStrong: string;
  text: string;
  textMuted: string;
  textFaint: string;
  danger: string;
  dangerSoft: string;
  success: string;
  warning: string;
  /** Presence colours are paired with distinct shapes, so colour is never the only signal. */
  online: string;
  idle: string;
  dnd: string;
  offline: string;
  overlay: string;
  codeBg: string;
}

const dark: Palette = {
  scheme: 'dark',
  isDark: true,
  bg: '#121211',
  surface: '#1A1A18',
  surface2: '#24231F',
  border: '#2F2E2A',
  borderStrong: '#46443E',
  text: '#EDECE7',
  textMuted: '#A6A49B',
  textFaint: '#8C8A81',
  danger: '#F2705F',
  dangerSoft: '#3A1E1A',
  success: '#5DBB7A',
  warning: '#E8B33A',
  online: '#5DBB7A',
  idle: '#E8B33A',
  dnd: '#F2705F',
  offline: '#8C8A81',
  overlay: 'rgba(0,0,0,0.55)',
  codeBg: '#1F1E1B',
};

const black: Palette = {
  ...dark,
  scheme: 'black',
  bg: '#000000',
  surface: '#0E0E0D',
  surface2: '#1A1A18',
  border: '#262523',
  borderStrong: '#3A3935',
  codeBg: '#141413',
};

const light: Palette = {
  scheme: 'light',
  isDark: false,
  bg: '#FAF9F6',
  surface: '#FFFFFF',
  surface2: '#F0EFEA',
  border: '#E3E1DA',
  borderStrong: '#CBC8BE',
  text: '#1B1B19',
  textMuted: '#5D5B54',
  textFaint: '#6C6A63',
  danger: '#C2382B',
  dangerSoft: '#FBE9E6',
  success: '#257A45',
  warning: '#8F5C00',
  online: '#257A45',
  idle: '#B07800',
  dnd: '#C2382B',
  offline: '#6C6A63',
  overlay: 'rgba(20,20,18,0.4)',
  codeBg: '#F3F2ED',
};

export const PALETTES: Record<SchemeName, Palette> = { light, dark, black };

export interface Accent {
  id: string;
  label: string;
  /** Solid fill for primary buttons, badges and selection. */
  fill: string;
  /** Text and icons placed on the fill. */
  onFill: string;
  /** Accent used as text or line on dark and on light backgrounds (contrast-checked). */
  inkDark: string;
  inkLight: string;
}

/**
 * A small, considered set. Checked with the WCAG formula: text on each fill, and each ink on
 * the light and dark backgrounds, is at least 4.5:1.
 */
export const ACCENTS: Accent[] = [
  { id: 'marigold', label: 'Marigold', fill: '#F2A93B', onFill: '#1D1404', inkDark: '#F5B651', inkLight: '#8F5400' },
  { id: 'persimmon', label: 'Persimmon', fill: '#EE6A3C', onFill: '#1E0A03', inkDark: '#F28A63', inkLight: '#A93C15' },
  { id: 'moss', label: 'Moss', fill: '#86AD55', onFill: '#0F1606', inkDark: '#9DC26C', inkLight: '#46661F' },
  { id: 'lagoon', label: 'Lagoon', fill: '#2FA6A0', onFill: '#031614', inkDark: '#5CC4BE', inkLight: '#126964' },
  { id: 'cobalt', label: 'Cobalt', fill: '#3563D6', onFill: '#FFFFFF', inkDark: '#8AA8F6', inkLight: '#2A52BE' },
  { id: 'iris', label: 'Iris', fill: '#7153D6', onFill: '#FFFFFF', inkDark: '#AE97F6', inkLight: '#5A3DC2' },
  { id: 'rose', label: 'Rose', fill: '#C93B64', onFill: '#FFFFFF', inkDark: '#EE84A1', inkLight: '#A82A50' },
  { id: 'graphite', label: 'Graphite', fill: '#3A3935', onFill: '#FFFFFF', inkDark: '#D6D4CC', inkLight: '#2B2A27' },
];

export function accentById(id: string): Accent {
  return ACCENTS.find((a) => a.id === id) ?? ACCENTS[0]!;
}

/** Graphite inverts on dark backgrounds so it stays visible. */
export function resolveAccent(accent: Accent, isDark: boolean) {
  if (accent.id === 'graphite' && isDark) return { fill: '#D6D4CC', onFill: '#121211', ink: accent.inkDark };
  return { fill: accent.fill, onFill: accent.onFill, ink: isDark ? accent.inkDark : accent.inkLight };
}

export const space = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32 } as const;

export const radius = { sm: 6, md: 10, lg: 14, server: 12, pill: 999 } as const;

export const fonts = {
  regular: 'AtkinsonHyperlegibleNext_400Regular',
  medium: 'AtkinsonHyperlegibleNext_500Medium',
  semibold: 'AtkinsonHyperlegibleNext_600SemiBold',
  bold: 'AtkinsonHyperlegibleNext_700Bold',
  italic: 'AtkinsonHyperlegibleNext_400Regular_Italic',
  boldItalic: 'AtkinsonHyperlegibleNext_700Bold_Italic',
} as const;

export type TextVariant = 'title' | 'heading' | 'body' | 'bodyStrong' | 'small' | 'smallStrong' | 'caption' | 'label';

/** Base sizes at 100% text size; multiplied by the person's text-size setting. */
export const typeScale: Record<TextVariant, { size: number; line: number; font: keyof typeof fonts; tracking?: number }> = {
  title: { size: 22, line: 28, font: 'bold', tracking: -0.2 },
  heading: { size: 17, line: 22, font: 'semibold' },
  body: { size: 16, line: 22, font: 'regular' },
  bodyStrong: { size: 16, line: 22, font: 'semibold' },
  small: { size: 14, line: 19, font: 'regular' },
  smallStrong: { size: 14, line: 19, font: 'semibold' },
  caption: { size: 12.5, line: 16, font: 'medium' },
  /** Section labels: small, tracked, not shouting. */
  label: { size: 12.5, line: 16, font: 'semibold', tracking: 0.6 },
};
