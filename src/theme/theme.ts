import type { TextStyle, ViewStyle } from 'react-native';

const IS_WEB = typeof document !== 'undefined';

export type ThemeMode = 'dark' | 'light';

export const MONO_FONT = IS_WEB
  ? 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace'
  : 'monospace';

export interface AppTheme {
  mode: ThemeMode;
  canvas: string;
  canvasMid: string;
  sidebar: string;
  surface: string;
  surfaceGlass: string;
  surfaceElevated: string;
  surfaceHighlight: string;
  field: string;
  tabBar: string;

  border: string;
  borderStrong: string;
  borderCrisp: string;
  borderSpecular: string;
  ctaBorder: string;
  shadowColor: string;
  defaultShadow: string;
  dotFill: string;
  overlayBg: string;

  yellow: string;
  yellowInk: string;
  mint: string;
  mintInk: string;
  primary: string;
  primaryGlow: string;
  primaryTint: string;
  sunsetOrange: string;
  sunsetTint: string;
  violet: string;
  violetTint: string;
  teal: string;
  tealTint: string;
  gold: string;
  goldTint: string;
  coral: string;
  cyan: string;
  pink: string;
  acid: string;
  lavender: string;

  heroGradient: readonly [string, string, string];
  accentGradient: readonly [string, string];
  sunsetBannerGradient: readonly [string, string];
  duesGradient: readonly [string, string, string];
  missionGradient: readonly [string, string, string];
  webOuterGradient: readonly [string, string, string];

  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  textSubtle: string;

  success: string;
  successBg: string;
  danger: string;
  dangerBg: string;
  warning: string;
  warningBg: string;
  info: string;
  infoBg: string;
  whatsapp: string;
}

export const DARK_THEME: AppTheme = {
  mode: 'dark',
  canvas: '#0D0D0F',
  canvasMid: '#111114',
  sidebar: '#141417',
  surface: '#1A1A1E',
  surfaceGlass: '#1A1A1E',
  surfaceElevated: '#232329',
  surfaceHighlight: 'rgba(243, 241, 234, 0.06)',
  field: '#121215',
  tabBar: '#141417',

  border: 'rgba(243, 241, 234, 0.12)',
  borderStrong: '#F3F1EA',
  borderCrisp: '#F3F1EA',
  borderSpecular: 'rgba(243, 241, 234, 0.24)',
  ctaBorder: '#0D0D0F',
  shadowColor: '#C8F135',
  defaultShadow: '#32323A',
  dotFill: '#F3F1EA',
  overlayBg: 'rgba(10, 10, 12, 0.82)',

  yellow: '#C8F135',
  yellowInk: '#0D0D0F',
  mint: '#3EE6B5',
  mintInk: '#0D0D0F',
  primary: '#C8F135',
  primaryGlow: '#C8F135',
  primaryTint: 'rgba(200, 241, 53, 0.14)',
  sunsetOrange: '#FF6B35',
  sunsetTint: 'rgba(255, 107, 53, 0.16)',
  violet: '#8B9DFF',
  violetTint: 'rgba(139, 157, 255, 0.16)',
  teal: '#3EE6B5',
  tealTint: 'rgba(62, 230, 181, 0.14)',
  gold: '#C8F135',
  goldTint: 'rgba(200, 241, 53, 0.14)',
  coral: '#FF6B35',
  cyan: '#38BDF8',
  pink: '#F472B6',
  acid: '#C8F135',
  lavender: '#A78BFA',

  heroGradient: ['#1E1E24', '#16161A', '#111114'] as const,
  accentGradient: ['#C8F135', '#DDF86C'] as const,
  sunsetBannerGradient: ['#C8F135', '#3EE6B5'] as const,
  duesGradient: ['#1D1E26', '#16171E', '#121216'] as const,
  missionGradient: ['#1E1F24', '#17171B', '#121215'] as const,
  webOuterGradient: ['#0D0D0F', '#121215', '#0D0D0F'] as const,

  textPrimary: '#F3F1EA',
  textSecondary: '#B8B5AC',
  textMuted: '#7D7A72',
  textSubtle: '#57544E',

  success: '#3EE6B5',
  successBg: 'rgba(62, 230, 181, 0.15)',
  danger: '#FF6363',
  dangerBg: 'rgba(255, 99, 99, 0.16)',
  warning: '#FFB020',
  warningBg: 'rgba(255, 176, 32, 0.16)',
  info: '#8B9DFF',
  infoBg: 'rgba(139, 157, 255, 0.16)',
  whatsapp: '#3EE6B5',
};

/**
 * Warm Oatmeal Alabaster × Terracotta × Botanical Sage × Editorial Cobalt
 * Designed specifically for soft-glare light mode (never stark #FFFFFF).
 */
export const LIGHT_THEME: AppTheme = {
  mode: 'light',
  canvas: '#F2EEE5',
  canvasMid: '#ECE7DC',
  sidebar: '#E8E2D5',
  surface: '#FAF7F0',
  surfaceGlass: '#FAF7F0',
  surfaceElevated: '#EFEAE0',
  surfaceHighlight: 'rgba(28, 27, 24, 0.05)',
  field: '#EAE5DA',
  tabBar: '#EAE4D8',

  border: 'rgba(28, 27, 24, 0.14)',
  borderStrong: '#1C1B18',
  borderCrisp: '#1C1B18',
  borderSpecular: 'rgba(28, 27, 24, 0.22)',
  ctaBorder: '#1C1B18',
  shadowColor: '#E85D3F',
  defaultShadow: '#CFC8B8',
  dotFill: '#1C1B18',
  overlayBg: 'rgba(28, 27, 24, 0.52)',

  yellow: '#E85D3F', // Vibrant Terracotta primary punch
  yellowInk: '#1C1B18',
  mint: '#1F8A65', // Deep Botanical Sage
  mintInk: '#FAF7F0', // Soft ivory ink on Sage
  primary: '#E85D3F',
  primaryGlow: '#E85D3F',
  primaryTint: 'rgba(232, 93, 63, 0.13)',
  sunsetOrange: '#D9532F',
  sunsetTint: 'rgba(217, 83, 47, 0.13)',
  violet: '#3B5BDB', // Editorial Cobalt
  violetTint: 'rgba(59, 91, 219, 0.12)',
  teal: '#1F8A65',
  tealTint: 'rgba(31, 138, 101, 0.13)',
  gold: '#D97706',
  goldTint: 'rgba(217, 119, 6, 0.13)',
  coral: '#E85D3F',
  cyan: '#0E8A9E',
  pink: '#C94A8C',
  acid: '#E85D3F',
  lavender: '#5C4CE0',

  heroGradient: ['#FAF7F0', '#F4EFE4', '#EFE9DC'] as const,
  accentGradient: ['#E85D3F', '#F07154'] as const,
  sunsetBannerGradient: ['#E85D3F', '#1F8A65'] as const,
  duesGradient: ['#FAF7F0', '#F2EDE2', '#ECE6D9'] as const,
  missionGradient: ['#FAF7F0', '#F4EFE4', '#ECE6D9'] as const,
  webOuterGradient: ['#EFEAE0', '#F2EEE5', '#E8E2D5'] as const,

  textPrimary: '#1C1B18',
  textSecondary: '#4E4B44',
  textMuted: '#7A756A',
  textSubtle: '#A09A8E',

  success: '#177856',
  successBg: 'rgba(31, 138, 101, 0.14)',
  danger: '#D63939',
  dangerBg: 'rgba(214, 57, 57, 0.13)',
  warning: '#C26A0A',
  warningBg: 'rgba(194, 106, 10, 0.13)',
  info: '#3B5BDB',
  infoBg: 'rgba(59, 91, 219, 0.12)',
  whatsapp: '#1F8A65',
};

export const THEME = DARK_THEME;

export function getThemePalette(mode: ThemeMode): AppTheme {
  return mode === 'light' ? LIGHT_THEME : DARK_THEME;
}

/** Hard offset brutalist shadow with customizable accent color. */
export function hardShadow(
  size: 'sm' | 'md' | 'lg' = 'md',
  color: string = '#32323A',
): ViewStyle {
  const px = size === 'sm' ? 2 : size === 'lg' ? 5 : 4;
  if (IS_WEB) {
    return {
      boxShadow: `${px}px ${px}px 0px ${color}`,
    } as unknown as ViewStyle;
  }
  return {
    shadowColor: color,
    shadowOffset: { width: px, height: px },
    shadowOpacity: 0.85,
    shadowRadius: 0,
    elevation: px + 1,
  };
}

export const GLASS_BLUR: ViewStyle | undefined = undefined;

export interface CategoryTheme {
  color: string;
  bg: string;
  label: string;
  iconInk: string;
}

export const CATEGORY_THEMES: Record<string, CategoryTheme> = {
  food: {
    color: '#C8F135',
    bg: 'rgba(200, 241, 53, 0.15)',
    label: 'Food',
    iconInk: '#0D0D0F',
  },
  shopping: {
    color: '#F472B6',
    bg: 'rgba(244, 114, 182, 0.15)',
    label: 'Shopping',
    iconInk: '#0D0D0F',
  },
  travel: {
    color: '#38BDF8',
    bg: 'rgba(56, 189, 248, 0.15)',
    label: 'Travel',
    iconInk: '#0D0D0F',
  },
  miscellaneous: {
    color: '#8B9DFF',
    bg: 'rgba(139, 157, 255, 0.15)',
    label: 'Miscellaneous',
    iconInk: '#0D0D0F',
  },
};

export const LIGHT_CATEGORY_THEMES: Record<string, CategoryTheme> = {
  food: {
    color: '#E85D3F',
    bg: 'rgba(232, 93, 63, 0.13)',
    label: 'Food',
    iconInk: '#FAF7F0',
  },
  shopping: {
    color: '#C94A8C',
    bg: 'rgba(201, 74, 140, 0.13)',
    label: 'Shopping',
    iconInk: '#FAF7F0',
  },
  travel: {
    color: '#0E8A9E',
    bg: 'rgba(14, 138, 158, 0.13)',
    label: 'Travel',
    iconInk: '#FAF7F0',
  },
  miscellaneous: {
    color: '#3B5BDB',
    bg: 'rgba(59, 91, 219, 0.13)',
    label: 'Miscellaneous',
    iconInk: '#FAF7F0',
  },
};

export function getCategoryTheme(
  key: string,
  mode: ThemeMode = 'dark',
): CategoryTheme {
  const map = mode === 'light' ? LIGHT_CATEGORY_THEMES : CATEGORY_THEMES;
  return map[key.toLowerCase()] ?? map.miscellaneous;
}

export const TABULAR_NUMS: TextStyle = {
  fontVariant: ['tabular-nums'],
};

const inrWithDecimals = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const inrWholeRupees = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

/** Format an INR figure cleanly with Indian grouping. */
export function formatINR(amount: number, showDecimals = true): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `₹${(showDecimals ? inrWithDecimals : inrWholeRupees).format(safe)}`;
}
