import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AccessibilityInfo, useColorScheme, type TextStyle } from 'react-native';
import type { UserSettings } from '@omni/shared';
import { localPrefs } from '@/lib/storage';
import { useStore } from '@/lib/store';
import { ACCENTS, PALETTES, accentById, fonts, resolveAccent, typeScale, type Palette, type SchemeName, type TextVariant } from './tokens';

export interface ThemeColors extends Palette {
  accent: string;
  onAccent: string;
  /** Accent as text or a thin line on the current background. */
  accentInk: string;
  /** Quiet accent wash for selected rows and mention highlights. */
  accentSoft: string;
  link: string;
}

export interface Theme {
  c: ThemeColors;
  /** Text style for a variant, with the person's size and spacing preferences applied. */
  t: (v: TextVariant) => TextStyle;
  fontScale: number;
  reduceMotion: boolean;
  highContrast: boolean;
  compact: boolean;
  use24h: boolean;
  underlineLinks: boolean;
  autoplayGifs: boolean;
  showLinkPreviews: boolean;
}

type Appearance = Pick<
  UserSettings,
  'theme' | 'accent' | 'fontScale' | 'messageDensity' | 'use24HourClock' | 'reduceMotion' | 'highContrast' | 'underlineLinks' | 'dyslexiaFriendlySpacing' | 'autoplayGifs' | 'showLinkPreviews'
>;

const DEFAULT_APPEARANCE: Appearance = {
  theme: 'system',
  accent: 'marigold',
  fontScale: 1,
  messageDensity: 'comfortable',
  use24HourClock: false,
  reduceMotion: 'system',
  highContrast: false,
  underlineLinks: false,
  dyslexiaFriendlySpacing: false,
  autoplayGifs: true,
  showLinkPreviews: true,
};

export function withAlpha(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const a = Math.round(Math.max(0, Math.min(1, alpha)) * 255)
    .toString(16)
    .padStart(2, '0');
  return `#${h.slice(0, 6)}${a}`;
}

function buildTheme(a: Appearance, system: 'light' | 'dark', systemReduceMotion: boolean): Theme {
  const scheme: SchemeName = a.theme === 'system' ? system : a.theme;
  let base = PALETTES[scheme];
  if (a.highContrast) {
    base = {
      ...base,
      textMuted: base.isDark ? '#D2D0C8' : '#3A3935',
      textFaint: base.isDark ? '#B3B1A8' : '#4D4B45',
      border: base.borderStrong,
      borderStrong: base.isDark ? '#6A6860' : '#8D8A80',
    };
  }
  const acc = resolveAccent(accentById(a.accent), base.isDark);
  const c: ThemeColors = {
    ...base,
    accent: acc.fill,
    onAccent: acc.onFill,
    accentInk: acc.ink,
    accentSoft: withAlpha(acc.fill, base.isDark ? 0.16 : 0.14),
    link: acc.ink,
  };
  const scale = Math.max(0.85, Math.min(1.4, a.fontScale || 1));
  const spacing = a.dyslexiaFriendlySpacing;
  const cache = new Map<TextVariant, TextStyle>();
  const t = (v: TextVariant): TextStyle => {
    let style = cache.get(v);
    if (!style) {
      const ts = typeScale[v];
      style = {
        fontFamily: fonts[ts.font],
        fontSize: Math.round(ts.size * scale * 2) / 2,
        lineHeight: Math.round(ts.line * scale * (spacing ? 1.18 : 1)),
        letterSpacing: (ts.tracking ?? 0) + (spacing ? 0.5 : 0),
        color: v === 'label' ? c.textMuted : c.text,
      };
      cache.set(v, style);
    }
    return style;
  };
  return {
    c,
    t,
    fontScale: scale,
    reduceMotion: a.reduceMotion === 'on' || (a.reduceMotion === 'system' && systemReduceMotion),
    highContrast: a.highContrast,
    compact: a.messageDensity === 'compact',
    use24h: a.use24HourClock,
    underlineLinks: a.underlineLinks,
    autoplayGifs: a.autoplayGifs,
    showLinkPreviews: a.showLinkPreviews,
  };
}

const ThemeContext = createContext<Theme>(buildTheme(DEFAULT_APPEARANCE, 'dark', false));

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme() === 'light' ? 'light' : 'dark';
  const settings = useStore((s) => s.settings);
  const [cached, setCached] = useState<Appearance | null>(null);
  const [systemReduceMotion, setSystemReduceMotion] = useState(false);

  useEffect(() => {
    void localPrefs.get('appearance').then((raw) => {
      if (raw) {
        try {
          setCached({ ...DEFAULT_APPEARANCE, ...(JSON.parse(raw) as Partial<Appearance>) });
        } catch {
          /* ignore a corrupt cache */
        }
      }
    });
    void AccessibilityInfo.isReduceMotionEnabled().then(setSystemReduceMotion);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setSystemReduceMotion);
    return () => sub.remove();
  }, []);

  const appearance: Appearance = useMemo(() => {
    if (!settings) return cached ?? DEFAULT_APPEARANCE;
    const { theme, accent, fontScale, messageDensity, use24HourClock, reduceMotion, highContrast, underlineLinks, dyslexiaFriendlySpacing, autoplayGifs, showLinkPreviews } = settings;
    return { theme, accent, fontScale, messageDensity, use24HourClock, reduceMotion, highContrast, underlineLinks, dyslexiaFriendlySpacing, autoplayGifs, showLinkPreviews };
  }, [settings, cached]);

  // Remember the look on this device so the next launch (and sign-in screens) match.
  useEffect(() => {
    if (settings) void localPrefs.set('appearance', JSON.stringify(appearance));
  }, [appearance, settings]);

  const theme = useMemo(() => buildTheme(appearance, system, systemReduceMotion), [appearance, system, systemReduceMotion]);
  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Theme {
  return useContext(ThemeContext);
}

export { ACCENTS };
