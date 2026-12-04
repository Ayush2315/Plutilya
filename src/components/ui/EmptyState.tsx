import type { ReactNode } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useThemedStyles } from '../../context/ThemeContext';
import type { AppTheme } from '../../theme/theme';

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  subtitle: string;
  ctaLabel?: string;
  onCtaPress?: () => void;
}

export function EmptyState({
  icon,
  title,
  subtitle,
  ctaLabel,
  onCtaPress,
}: EmptyStateProps) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.container}>
      <View style={styles.iconRing}>{icon}</View>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.subtitle}>{subtitle}</Text>
      {ctaLabel && onCtaPress ? (
        <TouchableOpacity style={styles.cta} onPress={onCtaPress} activeOpacity={0.8}>
          <Text style={styles.ctaText}>{ctaLabel}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const createStyles = (THEME: AppTheme) =>
  StyleSheet.create({
    container: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 28,
      paddingHorizontal: 20,
      backgroundColor: THEME.surface,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: THEME.border,
    },
    iconRing: {
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: THEME.surfaceElevated,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 12,
    },
    title: {
      color: THEME.textPrimary,
      fontSize: 15,
      fontWeight: '700',
      textAlign: 'center',
    },
    subtitle: {
      color: THEME.textMuted,
      fontSize: 13,
      textAlign: 'center',
      marginTop: 4,
      lineHeight: 18,
    },
    cta: {
      marginTop: 14,
      backgroundColor: THEME.primaryTint,
      borderColor: THEME.primary,
      borderWidth: 1,
      borderRadius: 12,
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    ctaText: {
      color: THEME.primaryGlow,
      fontSize: 13,
      fontWeight: '700',
    },
  });
