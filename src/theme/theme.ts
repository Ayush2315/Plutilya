import type { TextStyle, ViewStyle } from 'react-native';

export const THEME = {
  // Rich Miami Twilight & Dusk Palette (layered glass, warm twilight, never muddy/flat)
  canvas: '#0E0A1D',
  canvasMid: '#150F2B',
  surface: '#1A1334',
  surfaceGlass: 'rgba(26, 19, 52, 0.82)',
  surfaceElevated: '#241B48',
  surfaceHighlight: 'rgba(255, 255, 255, 0.05)',
  tabBar: 'rgba(17, 12, 36, 0.94)',

  // Specular & Crisp Glass Borders
  border: 'rgba(216, 180, 254, 0.14)',
  borderStrong: 'rgba(255, 133, 186, 0.34)',
  borderSpecular: 'rgba(255, 255, 255, 0.16)',

  // Vice City Sunset Accents & Gradients
  primary: '#FF5FA2', // Vice Flamingo
  primaryGlow: '#FF94C4',
  primaryTint: 'rgba(255, 95, 162, 0.18)',
  sunsetOrange: '#FF9A52',
  sunsetTint: 'rgba(255, 154, 82, 0.16)',
  violet: '#C084FC',
  violetTint: 'rgba(192, 132, 252, 0.18)',
  teal: '#2EE6C5', // Ocean Drive Mint
  tealTint: 'rgba(46, 230, 197, 0.16)',
  gold: '#FFD166', // Golden Hour
  goldTint: 'rgba(255, 209, 102, 0.16)',

  // Warm Sunset Platinum & Horizon Gradients
  heroGradient: ['#581B68', '#331654', '#181337'] as const,
  accentGradient: ['#FF5FA2', '#B84DFF', '#6D5DFB'] as const,
  sunsetBannerGradient: ['#FF7B54', '#FF5FA2', '#8B5CF6'] as const,
  duesGradient: ['#47195E', '#261649', '#141A3B'] as const,
  missionGradient: ['#611D6D', '#37195A', '#1B153D'] as const,
  webOuterGradient: ['#190D33', '#0E0A1D', '#0B182C'] as const,

  // Typography
  textPrimary: '#FCF9FF',
  textSecondary: '#D6CFF0',
  textMuted: '#998FC0',

  // Semantic
  success: '#2EE6C5',
  successBg: 'rgba(46, 230, 197, 0.16)',
  danger: '#FB7185',
  dangerBg: 'rgba(251, 113, 133, 0.18)',
  warning: '#FFD166',
  warningBg: 'rgba(255, 209, 102, 0.18)',
  info: '#38BDF8',
  infoBg: 'rgba(56, 189, 248, 0.16)',
  whatsapp: '#22C55E',
} as const;

export const GLASS_BLUR: ViewStyle | undefined =
  typeof document !== 'undefined'
    ? ({
        backdropFilter: 'blur(18px)',
        WebkitBackdropFilter: 'blur(18px)',
      } as unknown as ViewStyle)
    : undefined;

export interface CategoryTheme {
  color: string;
  bg: string;
  label: string;
}

export const CATEGORY_THEMES: Record<string, CategoryTheme> = {
  food: {
    color: '#FFD166',
    bg: 'rgba(255, 209, 102, 0.18)',
    label: 'Food',
  },
  shopping: {
    color: '#FF7EB6',
    bg: 'rgba(255, 126, 182, 0.18)',
    label: 'Shopping',
  },
  travel: {
    color: '#2EE6C5',
    bg: 'rgba(46, 230, 197, 0.18)',
    label: 'Travel',
  },
  miscellaneous: {
    color: '#C084FC',
    bg: 'rgba(192, 132, 252, 0.18)',
    label: 'Miscellaneous',
  },
};

export function getCategoryTheme(key: string): CategoryTheme {
  return CATEGORY_THEMES[key.toLowerCase()] ?? CATEGORY_THEMES.miscellaneous;
}

export const TABULAR_NUMS: TextStyle = {
  fontVariant: ['tabular-nums'],
};

/** Format an INR figure cleanly with Indian grouping. */
export function formatINR(amount: number, showDecimals = true): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const formatted = safe.toLocaleString('en-IN', {
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  });
  return `₹${formatted}`;
}
