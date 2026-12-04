import type { ReactNode } from 'react';
import {
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Svg, { Circle, Defs, Pattern, Rect } from 'react-native-svg';
import { useTheme, useThemedStyles } from '../../context/ThemeContext';
import { hardShadow, type AppTheme } from '../../theme/theme';

/**
 * Architectural micro-dot matrix backdrop that adapts to Dark / Light mode.
 */
export function ViceBackdrop() {
  const { theme, isDark } = useTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.backdrop} pointerEvents="none">
      <Svg width="100%" height="100%">
        <Defs>
          <Pattern
            id={isDark ? 'dotMatrixDark' : 'dotMatrixLight'}
            width="24"
            height="24"
            patternUnits="userSpaceOnUse"
          >
            <Circle
              cx="2"
              cy="2"
              r="1"
              fill={theme.dotFill}
              fillOpacity={isDark ? '0.065' : '0.08'}
            />
          </Pattern>
        </Defs>
        <Rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          fill={`url(#${isDark ? 'dotMatrixDark' : 'dotMatrixLight'})`}
        />
      </Svg>
    </View>
  );
}

/**
 * Opaque themed screen shell preventing any route bleed-through.
 */
export function ViceScreen({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.screenRoot}>
      <ViceBackdrop />
      {children}
    </View>
  );
}

/**
 * Pretty-Brutalist surface card with hairline or bold offset shadow.
 */
export function ViceGlassCard({
  children,
  style,
  shadow = false,
  crisp = false,
  shadowColor,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  shadow?: boolean;
  crisp?: boolean;
  shadowColor?: string;
}) {
  const { theme } = useTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <View
      style={[
        styles.card,
        crisp && styles.cardCrisp,
        shadow && hardShadow('md', shadowColor ?? theme.defaultShadow),
        style,
      ]}
    >
      {children}
    </View>
  );
}

/**
 * Subtle dot-grid accent texture for focal cards.
 */
export function ViceCardArt({ dark = false }: { dark?: boolean }) {
  const { theme, isDark } = useTheme();
  const styles = useThemedStyles(createStyles);
  const fill = dark ? '#0D0D0F' : theme.dotFill;
  const opacity = dark ? '0.09' : isDark ? '0.04' : '0.055';
  const id = dark ? 'cardDotsDark' : isDark ? 'cardDotsLight' : 'cardDotsDay';
  return (
    <View style={styles.cardArt} pointerEvents="none">
      <Svg width="100%" height="100%">
        <Defs>
          <Pattern
            id={id}
            width="14"
            height="14"
            patternUnits="userSpaceOnUse"
          >
            <Circle cx="2" cy="2" r="1.2" fill={fill} fillOpacity={opacity} />
          </Pattern>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

const createStyles = (THEME: AppTheme) =>
  StyleSheet.create({
    screenRoot: {
      flex: 1,
      backgroundColor: THEME.canvas,
    },
    backdrop: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      zIndex: 0,
    },
    card: {
      backgroundColor: THEME.surface,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: THEME.border,
    },
    cardCrisp: {
      borderRadius: 14,
      borderWidth: 2,
      borderColor: THEME.borderCrisp,
    },
    cardArt: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      zIndex: 0,
    },
  });
