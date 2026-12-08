import { useEffect, useState, type ReactNode } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View, Text, StyleSheet, ActivityIndicator, Platform, AppState } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import * as SQLite from 'expo-sqlite';
import { initDatabase } from '../src/db/schema';
import { isSecondaryTabDb, onLedgerChanged } from '../src/db/dbClient';
import { initAutoCapture } from '../src/services/autoCapture';
import { refreshCloudIfStale, scheduleBackgroundSync } from '../src/services/supabaseSync';
import { ThemeProvider, useTheme, useThemedStyles } from '../src/context/ThemeContext';
import { AuthProvider, useAuth } from '../src/context/AuthContext';
import { ViceFeedbackProvider } from '../src/context/ViceFeedbackContext';
import { AuthGateView } from '../src/components/auth/AuthGateView';
import { ViceBackdrop } from '../src/components/ui/ViceArt';
import type { AppTheme } from '../src/theme/theme';

function DesktopFrame({ children }: { children: ReactNode }) {
  const { theme } = useTheme();
  const styles = useThemedStyles(createStyles);
  if (Platform.OS !== 'web') {
    return (
      <View style={styles.nativeRoot}>
        <ViceBackdrop />
        {children}
      </View>
    );
  }
  return (
    <LinearGradient
      colors={theme.webOuterGradient}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={styles.webOuter}
    >
      <View style={styles.webInner}>
        <ViceBackdrop />
        {children}
      </View>
    </LinearGradient>
  );
}

function RootShell() {
  const { theme, isDark } = useTheme();
  const { ready: authReady, needsAuthGate, user } = useAuth();
  const styles = useThemedStyles(createStyles);
  const [db, setDb] = useState<SQLite.SQLiteDatabase | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    async function bootstrap() {
      try {
        const database = await initDatabase();
        if (!mounted) return;
        setDb(database);
      } catch (e: unknown) {
        if (!mounted) return;
        setError(e instanceof Error ? e.message : 'Database initialization failed.');
      }
    }
    void bootstrap();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!db || !authReady || needsAuthGate) return;
    return initAutoCapture();
  }, [authReady, db, needsAuthGate, user?.id]);

  useEffect(() => {
    if (!db || !authReady || !user) return;
    scheduleBackgroundSync(user, 1600);
    const unsubLedger = onLedgerChanged(() => {
      scheduleBackgroundSync(user, 1400);
    });
    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refreshCloudIfStale(user).catch(() => {});
      }
    });
    const poll = setInterval(() => {
      if (AppState.currentState !== 'active' || isSecondaryTabDb()) return;
      void refreshCloudIfStale(user).catch(() => {});
    }, 60_000);
    return () => {
      unsubLedger();
      appSub.remove();
      clearInterval(poll);
    };
  }, [authReady, db, user]);

  if (error) {
    return (
      <DesktopFrame>
        <View style={styles.center}>
          <Text style={styles.errorText}>DB Error: {error}</Text>
          <StatusBar style={isDark ? 'light' : 'dark'} />
        </View>
      </DesktopFrame>
    );
  }

  if (!db || !authReady) {
    return (
      <DesktopFrame>
        <View style={styles.center}>
          <ActivityIndicator size="large" color={theme.primaryGlow} />
          <StatusBar style={isDark ? 'light' : 'dark'} />
        </View>
      </DesktopFrame>
    );
  }

  if (needsAuthGate) {
    return (
      <DesktopFrame>
        <AuthGateView />
        <StatusBar style={isDark ? 'light' : 'dark'} />
      </DesktopFrame>
    );
  }

  return (
    <DesktopFrame>
      <ViceFeedbackProvider key={user ? `account-${user.id}` : 'guest'}>
        {isSecondaryTabDb() ? (
          <View style={styles.secondaryTabBanner}>
            <Text style={styles.secondaryTabBannerText}>
              Synced tab mode — sharing live database with your open Plutilya tab
            </Text>
          </View>
        ) : null}
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: theme.sidebar },
            headerTintColor: theme.textPrimary,
            headerShadowVisible: false,
            contentStyle: { backgroundColor: theme.canvas },
          }}
        >
          <Stack.Screen name="index" options={{ headerShown: false }} />
          <Stack.Screen name="auth" options={{ headerShown: false }} />
          <Stack.Screen name="auth-callback" options={{ headerShown: false }} />
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="settings" options={{ title: 'Settings' }} />
          <Stack.Screen
            name="category/[name]"
            options={({ route }) => ({
              title:
                (route.params as { name?: string })?.name
                  ?.replace(/^\w/, (c: string) => c.toUpperCase()) ?? 'Category',
              headerShown: true,
            })}
          />
          <Stack.Screen
            name="group/[id]"
            options={{ title: 'Group', headerShown: true }}
          />
          <Stack.Screen
            name="expense/[id]"
            options={{ title: 'Expense Details', headerShown: true }}
          />
          <Stack.Screen
            name="split/[id]"
            options={{ title: 'Split Expense', headerShown: true }}
          />
          <Stack.Screen
            name="profile/[id]"
            options={{ title: 'Profile', headerShown: true }}
          />
        </Stack>
        <StatusBar style={isDark ? 'light' : 'dark'} />
      </ViceFeedbackProvider>
    </DesktopFrame>
  );
}

export default function RootLayout() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <RootShell />
      </AuthProvider>
    </ThemeProvider>
  );
}

const createStyles = (THEME: AppTheme) =>
  StyleSheet.create({
    nativeRoot: {
      flex: 1,
      backgroundColor: THEME.canvas,
    },
    webOuter: {
      flex: 1,
    },
    webInner: {
      flex: 1,
      width: '100%',
      backgroundColor: THEME.canvas,
      overflow: 'hidden',
    },
    center: {
      flex: 1,
      backgroundColor: 'transparent',
      alignItems: 'center',
      justifyContent: 'center',
    },
    errorText: {
      color: THEME.danger,
      fontSize: 16,
      paddingHorizontal: 24,
      textAlign: 'center',
    },
    secondaryTabBanner: {
      backgroundColor: THEME.warningBg,
      paddingVertical: 6,
      paddingHorizontal: 14,
      borderBottomWidth: 1,
      borderBottomColor: THEME.border,
      alignItems: 'center',
    },
    secondaryTabBannerText: {
      color: THEME.warning,
      fontSize: 11,
      fontWeight: '700',
      textAlign: 'center',
    },
  });
