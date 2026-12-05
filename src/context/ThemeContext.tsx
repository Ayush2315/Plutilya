import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { getSetting, setSetting } from '../db/settingsRepo';
import {
  DARK_THEME,
  getCategoryTheme,
  getThemePalette,
  type AppTheme,
  type CategoryTheme,
  type ThemeMode,
} from '../theme/theme';

const THEME_SETTING_KEY = 'ui_theme_mode';

interface ThemeContextValue {
  mode: ThemeMode;
  isDark: boolean;
  theme: AppTheme;
  toggleTheme: () => void;
  setThemeMode: (next: ThemeMode) => void;
  getCatTheme: (categoryKey: string) => CategoryTheme;
}

const ThemeContext = createContext<ThemeContextValue>({
  mode: 'dark',
  isDark: true,
  theme: DARK_THEME,
  toggleTheme: () => {},
  setThemeMode: () => {},
  getCatTheme: (key: string) => getCategoryTheme(key, 'dark'),
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<ThemeMode>('dark');

  useEffect(() => {
    let mounted = true;
    getSetting(THEME_SETTING_KEY)
      .then((saved) => {
        if (!mounted) return;
        if (saved === 'light' || saved === 'dark') {
          setMode(saved);
        }
      })
      .catch(() => {
        // Ignore if DB not initialized yet
      });
    return () => {
      mounted = false;
    };
  }, []);

  const setThemeMode = useCallback((next: ThemeMode) => {
    setMode(next);
    void setSetting(THEME_SETTING_KEY, next).catch(() => {});
  }, []);

  const toggleTheme = useCallback(() => {
    setMode((prev) => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark';
      void setSetting(THEME_SETTING_KEY, next).catch(() => {});
      return next;
    });
  }, []);

  const theme = useMemo(() => getThemePalette(mode), [mode]);

  const getCatTheme = useCallback(
    (categoryKey: string) => getCategoryTheme(categoryKey, mode),
    [mode],
  );

  const value = useMemo<ThemeContextValue>(
    () => ({
      mode,
      isDark: mode === 'dark',
      theme,
      toggleTheme,
      setThemeMode,
      getCatTheme,
    }),
    [getCatTheme, mode, setThemeMode, theme, toggleTheme],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}

/** Global cache so each StyleSheet factory executes at most once per theme mode. */
const styleCache = new WeakMap<
  (theme: AppTheme) => unknown,
  Partial<Record<ThemeMode, unknown>>
>();

/** Memoize theme-driven StyleSheet factories with cross-instance caching. */
export function useThemedStyles<T>(factory: (theme: AppTheme) => T): T {
  const { mode, theme } = useTheme();
  let bucket = styleCache.get(factory);
  if (!bucket) {
    bucket = {};
    styleCache.set(factory, bucket);
  }
  if (!bucket[mode]) {
    bucket[mode] = factory(theme);
  }
  return bucket[mode] as T;
}
