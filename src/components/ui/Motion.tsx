import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useIsFocused } from 'expo-router';

const NATIVE_DRIVER = Platform.OS !== 'web';

interface FadeSlideInProps {
  children: ReactNode;
  delay?: number;
  distance?: number;
  style?: StyleProp<ViewStyle>;
}

/** Snappy staggered entrance animation (Android + Web safe). */
export function FadeSlideIn({
  children,
  delay = 0,
  distance = 12,
  style,
}: FadeSlideInProps) {
  const [opacity] = useState(() => new Animated.Value(0));
  const [translateY] = useState(() => new Animated.Value(distance));

  useEffect(() => {
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 240,
        delay,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: NATIVE_DRIVER,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: 260,
        delay,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: NATIVE_DRIVER,
      }),
    ]).start();
  }, [delay, opacity, translateY]);

  return (
    <Animated.View style={[style, { opacity, transform: [{ translateY }] }]}>
      {children}
    </Animated.View>
  );
}

interface SpringButtonProps {
  children: ReactNode;
  onPress?: () => void;
  disabled?: boolean;
  scaleTo?: number;
  style?: StyleProp<ViewStyle>;
  containerStyle?: StyleProp<ViewStyle>;
}

/**
 * Fluid spring-eased interaction (Aimg/Amicro weightless hover lift + tactile press).
 */
export function SpringButton({
  children,
  onPress,
  disabled = false,
  scaleTo = 0.97,
  style,
  containerStyle,
}: SpringButtonProps) {
  const [liftY] = useState(() => new Animated.Value(0));
  const [scale] = useState(() => new Animated.Value(1));
  const [hovered, setHovered] = useState(false);

  const animateTo = (targetY: number, targetScale: number) => {
    Animated.parallel([
      Animated.spring(liftY, {
        toValue: targetY,
        speed: 30,
        bounciness: 6,
        useNativeDriver: NATIVE_DRIVER,
      }),
      Animated.spring(scale, {
        toValue: targetScale,
        speed: 30,
        bounciness: 6,
        useNativeDriver: NATIVE_DRIVER,
      }),
    ]).start();
  };

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      onPressIn={() => {
        if (!disabled) animateTo(1.5, scaleTo);
      }}
      onPressOut={() => {
        const restY = hovered && Platform.OS === 'web' && !disabled ? -2 : 0;
        animateTo(restY, 1);
      }}
      onHoverIn={() => {
        if (Platform.OS === 'web' && !disabled) {
          setHovered(true);
          animateTo(-2, 1.006);
        }
      }}
      onHoverOut={() => {
        if (Platform.OS === 'web') {
          setHovered(false);
          animateTo(0, 1);
        }
      }}
      style={[
        Platform.OS === 'web'
          ? ({ cursor: disabled ? 'default' : 'pointer' } as unknown as ViewStyle)
          : undefined,
        containerStyle,
      ]}
    >
      <Animated.View
        style={[
          style,
          {
            transform: [
              { translateY: liftY },
              { scale },
            ],
            opacity: disabled ? 0.56 : 1,
          },
        ]}
      >
        {children}
      </Animated.View>
    </Pressable>
  );
}

interface AnimatedCounterProps {
  value: number;
  formatter: (v: number) => string;
  style?: StyleProp<TextStyle>;
}

/** Smooth currency count-up animation using requestAnimationFrame. */
export function AnimatedCounter({
  value,
  formatter,
  style,
}: AnimatedCounterProps) {
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);
  const isFocused = useIsFocused();

  useEffect(() => {
    const startVal = prevRef.current;
    const diff = value - startVal;
    if (!isFocused || Math.abs(diff) < 0.01) {
      setDisplay(value);
      prevRef.current = value;
      return;
    }

    const duration = 280;
    const startTime = Date.now();
    let timer: ReturnType<typeof setTimeout>;

    const tick = () => {
      const elapsed = Date.now() - startTime;
      const t = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const current = startVal + diff * eased;
      prevRef.current = t >= 1 ? value : current;
      setDisplay(prevRef.current);
      if (t < 1) {
        timer = setTimeout(tick, 42);
      }
    };

    timer = setTimeout(tick, 42);
    return () => clearTimeout(timer);
  }, [isFocused, value]);

  return <Text style={style}>{formatter(display)}</Text>;
}

interface AnimatedBarProps {
  percent: number;
  color: string;
  height?: number;
  trackColor?: string;
}

/** Crisp animated horizontal progress bar. */
export function AnimatedBar({
  percent,
  color,
  height = 6,
  trackColor = 'rgba(220, 216, 207, 0.12)',
}: AnimatedBarProps) {
  const clamped = Math.max(0, Math.min(100, percent));
  const [anim] = useState(() => new Animated.Value(0));

  useEffect(() => {
    Animated.timing(anim, {
      toValue: clamped,
      duration: 480,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [anim, clamped]);

  const widthInterpolated = anim.interpolate({
    inputRange: [0, 100],
    outputRange: ['0%', '100%'],
  });

  return (
    <View
      style={{
        height,
        borderRadius: 4,
        backgroundColor: trackColor,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: 'rgba(220, 216, 207, 0.14)',
      }}
    >
      <Animated.View
        style={{
          height: '100%',
          width: widthInterpolated,
          backgroundColor: color,
        }}
      />
    </View>
  );
}

/** Compact status indicator. */
export function PulseBeacon({
  color,
  size = 7,
}: {
  color: string;
  size?: number;
}) {
  return (
    <View
      style={{
        width: size * 2,
        height: size * 2,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <View
        style={{
          position: 'absolute',
          width: size * 1.75,
          height: size * 1.75,
          borderRadius: size,
          backgroundColor: color,
          opacity: 0.22,
        }}
      />
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: color,
        }}
      />
    </View>
  );
}

/** Subtle diagonal sheen sweep for primary CTAs & hero highlights. */
export function ShimmerSweep() {
  const [slide] = useState(() => new Animated.Value(-240));
  const isFocused = useIsFocused();

  useEffect(() => {
    if (!isFocused) return;
    slide.setValue(-240);
    const sweep = Animated.timing(slide, {
      toValue: 640,
      delay: 500,
      duration: 550,
      easing: Easing.inOut(Easing.quad),
      useNativeDriver: NATIVE_DRIVER,
      isInteraction: false,
    });
    sweep.start();
    return () => sweep.stop();
  }, [isFocused, slide]);

  if (!isFocused) return null;

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.shimmerBand,
        { transform: [{ translateX: slide }, { rotate: '18deg' }] },
      ]}
    >
      <LinearGradient
        colors={[
          'rgba(255,255,255,0)',
          'rgba(220,216,207,0.08)',
          'rgba(221,193,92,0.10)',
          'rgba(255,255,255,0)',
        ]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={styles.shimmerFill}
      />
    </Animated.View>
  );
}

/** Smooth transition wrapper whenever an interactive quote/status swaps text. */
export function AnimatedSwap({
  swapKey,
  children,
}: {
  swapKey: string | number;
  children: ReactNode;
}) {
  const [opacity] = useState(() => new Animated.Value(0.25));
  const [translateY] = useState(() => new Animated.Value(5));

  useEffect(() => {
    opacity.setValue(0.25);
    translateY.setValue(5);
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 200,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: NATIVE_DRIVER,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: 200,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: NATIVE_DRIVER,
      }),
    ]).start();
  }, [opacity, swapKey, translateY]);

  return (
    <Animated.View style={{ opacity, transform: [{ translateY }] }}>
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  shimmerBand: {
    position: 'absolute',
    top: -60,
    bottom: -60,
    left: 0,
    width: 130,
    zIndex: 0,
  },
  shimmerFill: {
    flex: 1,
  },
});
