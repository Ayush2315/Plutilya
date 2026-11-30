import { useEffect, useState, type ReactNode } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View, Text, StyleSheet, ActivityIndicator, Platform } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import * as SQLite from 'expo-sqlite';
import { initDatabase } from '../src/db/schema';
import { initAutoCapture } from '../src/services/autoCapture';
import { ViceFeedbackProvider } from '../src/context/ViceFeedbackContext';
import { ViceBackdrop } from '../src/components/ui/ViceArt';
import { THEME } from '../src/theme/theme';

function DesktopFrame({ children }: { children: ReactNode }) {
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
      colors={THEME.webOuterGradient}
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

export default function RootLayout() {
  const [db, setDb] = useState<SQLite.SQLiteDatabase | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    async function bootstrap() {
      try {
        const database = await initDatabase();
        if (!mounted) return;
        setDb(database);
        try {
          initAutoCapture();
        } catch (autoErr) {
          console.warn('Auto-capture initialization skipped:', autoErr);
        }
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

  if (error) {
    return (
      <DesktopFrame>
        <View style={styles.center}>
          <Text style={styles.errorText}>DB Error: {error}</Text>
          <StatusBar style="light" />
        </View>
      </DesktopFrame>
    );
  }

  if (!db) {
    return (
      <DesktopFrame>
        <View style={styles.center}>
          <ActivityIndicator size="large" color={THEME.primaryGlow} />
          <StatusBar style="light" />
        </View>
      </DesktopFrame>
    );
  }

  return (
    <DesktopFrame>
      <ViceFeedbackProvider>
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: THEME.canvas },
            headerTintColor: THEME.textPrimary,
            headerShadowVisible: false,
            contentStyle: { backgroundColor: THEME.canvas },
          }}
        >
          <Stack.Screen name="index" options={{ headerShown: false }} />
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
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
        </Stack>
        <StatusBar style="light" />
      </ViceFeedbackProvider>
    </DesktopFrame>
  );
}

const styles = StyleSheet.create({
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
    maxWidth: 1080,
    alignSelf: 'center',
    backgroundColor: THEME.canvas,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: THEME.border,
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
});
