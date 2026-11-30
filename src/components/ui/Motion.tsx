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

const NATIVE_DRIVER = Platform.OS !== 'web';

interface FadeSlideInProps {
  children: ReactNode;
  delay?: number;
  distance?: number;
  style?: StyleProp<ViewStyle>;
}

/** Smooth spring-assisted staggered entrance animation (Android + Web safe). */
export function FadeSlideIn({
  children,
  delay = 0,
  distance = 16,
  style,
}: FadeSlideInProps) {
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(distance)).current;
  const scale = useRef(new Animated.Value(0.985)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 360,
        delay,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: NATIVE_DRIVER,
      }),
      Animated.spring(translateY, {
        toValue: 0,
        delay,
        speed: 18,
        bounciness: 5,
        useNativeDriver: NATIVE_DRIVER,
      }),
      Animated.spring(scale, {
        toValue: 1,
        delay,
        speed: 18,
        bounciness: 4,
        useNativeDriver: NATIVE_DRIVER,
      }),
    ]).start();
  }, [delay, opacity, scale, translateY]);

  return (
    <Animated.View
      style={[
        style,
        { opacity, transform: [{ translateY }, { scale }] },
      ]}
    >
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

/** Tactile spring-scale button with subtle web hover lift and bounce feedback. */
export function SpringButton({
  children,
  onPress,
  disabled = false,
  scaleTo = 0.965,
  style,
  containerStyle,
}: SpringButtonProps) {
  const scale = useRef(new Animated.Value(1)).current;
  const [hovered, setHovered] = useState(false);

  const springTo = (toValue: number) => {
    Animated.spring(scale, {
      toValue,
      speed: 36,
      bounciness: 8,
      useNativeDriver: NATIVE_DRIVER,
    }).start();
  };

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      onPressIn={() => {
        if (!disabled) springTo(scaleTo);
      }}
      onPressOut={() => {
        springTo(hovered && Platform.OS === 'web' && !disabled ? 1.012 : 1);
      }}
      onHoverIn={() => {
        if (Platform.OS === 'web' && !disabled) {
          setHovered(true);
          springTo(1.012);
        }
      }}
      onHoverOut={() => {
        if (Platform.OS === 'web') {
          setHovered(false);
          springTo(1);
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
          { transform: [{ scale }], opacity: disabled ? 0.58 : 1 },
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

  useEffect(() => {
    const startVal = prevRef.current;
    const diff = value - startVal;
    if (Math.abs(diff) < 0.01) {
      setDisplay(value);
      prevRef.current = value;
      return;
    }

    const duration = 480;
    const startTime = Date.now();
    let frameId = 0;

    const tick = () => {
      const elapsed = Date.now() - startTime;
      const t = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const current = startVal + diff * eased;
      setDisplay(t >= 1 ? value : current);
      if (t < 1) {
        frameId = requestAnimationFrame(tick);
      } else {
        prevRef.current = value;
      }
    };

    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [value]);

  return <Text style={style}>{formatter(display)}</Text>;
}

interface AnimatedBarProps {
  percent: number;
  color: string;
  height?: number;
  trackColor?: string;
}

/** Smoothly animated horizontal progress track & fill bar. */
export function AnimatedBar({
  percent,
  color,
  height = 5,
  trackColor = 'rgba(255,255,255,0.08)',
}: AnimatedBarProps) {
  const clamped = Math.max(0, Math.min(100, percent));
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(anim, {
      toValue: clamped,
      duration: 580,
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
        borderRadius: height / 2,
        backgroundColor: trackColor,
        overflow: 'hidden',
      }}
    >
      <Animated.View
        style={{
          height: '100%',
          width: widthInterpolated,
          backgroundColor: color,
          borderRadius: height / 2,
        }}
      />
    </View>
  );
}

/** Gentle pulsing glow beacon for active streaks, live badges & personas. */
export function PulseBeacon({
  color,
  size = 8,
}: {
  color: string;
  size?: number;
}) {
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 1300,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: NATIVE_DRIVER,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 1300,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: NATIVE_DRIVER,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  const ringScale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.9],
  });
  const ringOpacity = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.65, 0],
  });

  return (
    <View
      style={{
        width: size * 2,
        height: size * 2,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Animated.View
        style={{
          position: 'absolute',
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: color,
          opacity: ringOpacity,
          transform: [{ scale: ringScale }],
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

/** Lazy luxury light-glint sweeping diagonally across Hero Platinum cards. */
export function ShimmerSweep() {
  const slide = useRef(new Animated.Value(-260)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(2200),
        Animated.timing(slide, {
          toValue: 680,
          duration: 1650,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: NATIVE_DRIVER,
        }),
        Animated.timing(slide, {
          toValue: -260,
          duration: 0,
          useNativeDriver: NATIVE_DRIVER,
        }),
        Animated.delay(2800),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [slide]);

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
          'rgba(255,255,255,0.09)',
          'rgba(255,148,196,0.12)',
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
  const opacity = useRef(new Animated.Value(0.2)).current;
  const translateY = useRef(new Animated.Value(6)).current;

  useEffect(() => {
    opacity.setValue(0.2);
    translateY.setValue(6);
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: NATIVE_DRIVER,
      }),
      Animated.spring(translateY, {
        toValue: 0,
        speed: 24,
        bounciness: 4,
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
    width: 150,
    zIndex: 0,
  },
  shimmerFill: {
    flex: 1,
  },
});
