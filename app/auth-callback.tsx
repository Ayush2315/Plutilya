import { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '../src/context/AuthContext';
import { useTheme, useThemedStyles } from '../src/context/ThemeContext';
import type { AppTheme } from '../src/theme/theme';

export default function AuthCallbackScreen() {
  const router = useRouter();
  const { ready, user, isGuest } = useAuth();
  const { theme } = useTheme();
  const styles = useThemedStyles(createStyles);

  useEffect(() => {
    if (!ready) return;
    if (user || isGuest) {
      router.replace('/(tabs)/dashboard');
      return;
    }
    const timer = setTimeout(() => {
      router.replace('/auth');
    }, 1500);
    return () => clearTimeout(timer);
  }, [isGuest, ready, router, user]);

  return (
    <View style={styles.container}>
      <ActivityIndicator size="large" color={theme.primaryGlow} />
      <Text style={styles.label}>Completing sign-in…</Text>
    </View>
  );
}

const createStyles = (THEME: AppTheme) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: THEME.canvas,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 14,
    },
    label: {
      color: THEME.textSecondary,
      fontSize: 14,
      fontWeight: '700',
    },
  });
