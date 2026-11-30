import { useEffect, useRef, type ReactNode } from 'react';
import {
  Animated,
  Easing,
  Platform,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Svg, {
  Circle,
  Defs,
  LinearGradient as SvgGradient,
  Path,
  Rect,
  Stop,
} from 'react-native-svg';
import { GLASS_BLUR, THEME } from '../../theme/theme';

const NATIVE_DRIVER = Platform.OS !== 'web';

/**
 * Soothing ambient Vice City horizon glow rendered gently behind screens
 * with subtle breathing sunset warmth + ocean-teal horizon shimmer.
 */
export function ViceBackdrop() {
  const breathe = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(breathe, {
          toValue: 1,
          duration: 4600,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: NATIVE_DRIVER,
        }),
        Animated.timing(breathe, {
          toValue: 0,
          duration: 4600,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: NATIVE_DRIVER,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [breathe]);

  const orbScale = breathe.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.07],
  });
  const orbOpacity = breathe.interpolate({
    inputRange: [0, 1],
    outputRange: [0.85, 1],
  });

  return (
    <View style={styles.backdrop} pointerEvents="none">
      <Animated.View
        style={[
          styles.backdropInner,
          { opacity: orbOpacity, transform: [{ scale: orbScale }] },
        ]}
      >
        <Svg width="100%" height="100%" preserveAspectRatio="none" viewBox="0 0 400 800">
          <Defs>
            <SvgGradient id="skyGlow" x1="0" y1="0" x2="0.85" y2="1">
              <Stop offset="0%" stopColor="#FF5FA2" stopOpacity="0.22" />
              <Stop offset="28%" stopColor="#9333EA" stopOpacity="0.16" />
              <Stop offset="65%" stopColor="#0E0A1D" stopOpacity="0" />
              <Stop offset="100%" stopColor="#2EE6C5" stopOpacity="0.12" />
            </SvgGradient>
            <SvgGradient id="sunOrb" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0%" stopColor="#FFD166" stopOpacity="0.26" />
              <Stop offset="55%" stopColor="#FF5FA2" stopOpacity="0.18" />
              <Stop offset="100%" stopColor="#8B5CF6" stopOpacity="0.01" />
            </SvgGradient>
            <SvgGradient id="tealOrb" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0%" stopColor="#2EE6C5" stopOpacity="0.14" />
              <Stop offset="100%" stopColor="#0E0A1D" stopOpacity="0" />
            </SvgGradient>
          </Defs>
          <Rect x="0" y="0" width="400" height="800" fill="url(#skyGlow)" />
          <Circle cx="335" cy="75" r="126" fill="url(#sunOrb)" />
          <Circle cx="45" cy="720" r="145" fill="url(#tealOrb)" />
        </Svg>
      </Animated.View>
    </View>
  );
}

/**
 * Opaque Miami Twilight screen shell that blocks React Navigation white/inactive
 * scene bleed-through while draping the breathing Vice City dusk backdrop underneath.
 */
export function ViceScreen({ children }: { children: ReactNode }) {
  return (
    <View style={styles.screenRoot}>
      <ViceBackdrop />
      {children}
    </View>
  );
}

/** Frosted twilight glass card with subtle specular top edge highlight. */
export function ViceGlassCard({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return <View style={[styles.glassCard, style]}>{children}</View>;
}

/**
 * Layered Vice City sunset disc + horizon waves + twin palm silhouettes for Hero cards.
 */
export function ViceCardArt() {
  return (
    <View style={styles.cardArt} pointerEvents="none">
      <Svg width="210" height="150" viewBox="0 0 210 150">
        <Defs>
          <SvgGradient id="miniSun" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor="#FFD166" stopOpacity="0.42" />
            <Stop offset="52%" stopColor="#FF5FA2" stopOpacity="0.32" />
            <Stop offset="100%" stopColor="#8B5CF6" stopOpacity="0.06" />
          </SvgGradient>
          <SvgGradient id="sunHalo" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor="#FF9A52" stopOpacity="0.16" />
            <Stop offset="100%" stopColor="#FF5FA2" stopOpacity="0" />
          </SvgGradient>
        </Defs>
        {/* Outer sunset halo */}
        <Circle cx="146" cy="54" r="68" fill="url(#sunHalo)" />
        {/* Retro Vice sunset disc with crisp sunset scanlines */}
        <Circle cx="146" cy="54" r="48" fill="url(#miniSun)" />
        <Rect x="90" y="62" width="114" height="3" fill="#2E134D" fillOpacity="0.6" />
        <Rect x="90" y="71" width="114" height="4" fill="#2E134D" fillOpacity="0.7" />
        <Rect x="90" y="81" width="114" height="5" fill="#2E134D" fillOpacity="0.82" />
        <Rect x="90" y="93" width="114" height="6" fill="#22103E" fillOpacity="0.9" />
        {/* Distant twilight Miami skyline */}
        <Path
          d="M65 148 L65 124 L76 124 L76 112 L88 112 L88 128 L98 128 L98 106 L112 106 L112 122 L126 122 L126 116 L138 116 L138 148 Z"
          fill="#150B2E"
          fillOpacity="0.48"
        />
        {/* Primary swaying palm */}
        <Path
          d="M158 148 C156 114 162 86 172 62"
          stroke="#150929"
          strokeOpacity="0.65"
          strokeWidth="4"
          fill="none"
        />
        <Path
          d="M172 62 C154 48 134 50 120 62 C138 58 156 62 172 62 Z"
          fill="#150929"
          fillOpacity="0.62"
        />
        <Path
          d="M172 62 C180 42 196 38 206 46 C194 52 183 56 172 62 Z"
          fill="#150929"
          fillOpacity="0.62"
        />
        <Path
          d="M172 62 C150 66 136 78 132 88 C146 78 160 70 172 62 Z"
          fill="#150929"
          fillOpacity="0.56"
        />
        <Path
          d="M172 62 C186 64 198 74 202 84 C192 74 182 68 172 62 Z"
          fill="#150929"
          fillOpacity="0.52"
        />
        {/* Secondary foreground palm */}
        <Path
          d="M188 148 C190 124 194 104 200 88"
          stroke="#150929"
          strokeOpacity="0.55"
          strokeWidth="3"
          fill="none"
        />
        <Path
          d="M200 88 C186 80 172 82 162 90 C176 88 188 88 200 88 Z"
          fill="#150929"
          fillOpacity="0.5"
        />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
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
    overflow: 'hidden',
  },
  backdropInner: {
    flex: 1,
  },
  glassCard: {
    backgroundColor: THEME.surfaceGlass,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: THEME.border,
    borderTopColor: THEME.borderSpecular,
    ...GLASS_BLUR,
  },
  cardArt: {
    position: 'absolute',
    top: 0,
    right: 0,
    opacity: 0.96,
  },
});
