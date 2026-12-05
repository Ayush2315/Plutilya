import { memo, useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import Svg, { Circle, G } from 'react-native-svg';
import { useTheme, useThemedStyles } from '../../context/ThemeContext';
import { MONO_FONT, TABULAR_NUMS, formatINR, type AppTheme } from '../../theme/theme';

export interface DonutSlice {
  key: string;
  label: string;
  color: string;
  amount: number;
}

interface SpendDonutChartProps {
  items: DonutSlice[];
  total: number;
  size?: number;
  strokeWidth?: number;
}

export const SpendDonutChart = memo(function SpendDonutChart({
  items,
  total,
  size = 152,
  strokeWidth = 15,
}: SpendDonutChartProps) {
  const { isDark } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [drawProgress, setDrawProgress] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  useEffect(() => {
    let frame = 0;
    const duration = 540;
    const start = Date.now();
    setDrawProgress(0);

    const tick = () => {
      const t = Math.min(1, (Date.now() - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setDrawProgress(eased);
      if (t < 1) {
        frame = requestAnimationFrame(tick);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [total, items.map((i) => i.amount).join(',')]);

  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const center = size / 2;
  const activeSlices = items.filter((item) => item.amount > 0);
  const gapLen = activeSlices.length > 1 ? 6 : 0;

  const focusedSlice = selectedKey
    ? items.find((i) => i.key === selectedKey) ?? null
    : null;

  let cumulativeOffset = 0;

  return (
    <View style={styles.wrapper}>
      <View style={[styles.ringContainer, { width: size, height: size }]}>
        <Svg width={size} height={size}>
          <G rotation={-90} origin={`${center}, ${center}`}>
            <Circle
              cx={center}
              cy={center}
              r={radius}
              stroke={isDark ? 'rgba(243,241,234,0.1)' : 'rgba(28,27,24,0.1)'}
              strokeWidth={strokeWidth}
              fill="transparent"
            />
            {total > 0 &&
              activeSlices.map((slice) => {
                const rawLen = (slice.amount / total) * circumference;
                const drawLen = Math.max(0, rawLen - gapLen) * drawProgress;
                const strokeDashoffset = -cumulativeOffset;
                cumulativeOffset += rawLen;
                const isSelected = selectedKey === slice.key;
                const dimmed = selectedKey !== null && !isSelected;

                return (
                  <Circle
                    key={slice.key}
                    cx={center}
                    cy={center}
                    r={radius}
                    stroke={slice.color}
                    strokeOpacity={dimmed ? 0.25 : 1}
                    strokeWidth={isSelected ? strokeWidth + 3 : strokeWidth}
                    strokeDasharray={`${drawLen} ${circumference}`}
                    strokeDashoffset={strokeDashoffset}
                    strokeLinecap="butt"
                    fill="transparent"
                  />
                );
              })}
          </G>
        </Svg>

        <View style={styles.centerOverlay}>
          <Text
            style={[
              styles.centerCaption,
              focusedSlice && { color: focusedSlice.color },
            ]}
          >
            {focusedSlice ? focusedSlice.label.toUpperCase() : 'TOTAL SPEND'}
          </Text>
          <Text style={styles.centerAmount} numberOfLines={1} adjustsFontSizeToFit>
            {formatINR(focusedSlice ? focusedSlice.amount : total, false)}
          </Text>
          {focusedSlice && total > 0 ? (
            <Text style={styles.centerPct}>
              {Math.round((focusedSlice.amount / total) * 100)}% OF TOTAL
            </Text>
          ) : null}
        </View>
      </View>

      <View style={styles.legend}>
        {items.map((item) => {
          const pct = total > 0 ? Math.round((item.amount / total) * 100) : 0;
          const active = selectedKey === item.key;
          return (
            <TouchableOpacity
              key={item.key}
              activeOpacity={0.75}
              onPress={() =>
                setSelectedKey((prev) => (prev === item.key ? null : item.key))
              }
              style={[
                styles.legendItem,
                active && {
                  backgroundColor: undefined,
                  borderColor: item.color,
                },
              ]}
            >
              <View style={[styles.dot, { backgroundColor: item.color }]} />
              <Text style={styles.legendLabel} numberOfLines={1}>
                {item.label}
              </Text>
              <Text style={[styles.legendPct, active && { color: item.color }]}>
                {pct}%
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
});

const createStyles = (THEME: AppTheme) =>
  StyleSheet.create({
    wrapper: {
      alignItems: 'center',
      gap: 16,
    },
    ringContainer: {
      alignItems: 'center',
      justifyContent: 'center',
    },
    centerOverlay: {
      position: 'absolute',
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 16,
    },
    centerCaption: {
      fontFamily: MONO_FONT,
      color: THEME.textMuted,
      fontSize: 9,
      fontWeight: '900',
      letterSpacing: 1.1,
    },
    centerAmount: {
      ...TABULAR_NUMS,
      color: THEME.textPrimary,
      fontSize: 18,
      fontWeight: '900',
      marginTop: 2,
    },
    centerPct: {
      ...TABULAR_NUMS,
      fontFamily: MONO_FONT,
      color: THEME.textSecondary,
      fontSize: 9,
      fontWeight: '800',
      marginTop: 2,
    },
    legend: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'center',
      gap: 8,
    },
    legendItem: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 8,
      backgroundColor: THEME.field,
      borderWidth: 1.5,
      borderColor: THEME.border,
    },
    dot: {
      width: 8,
      height: 8,
      borderRadius: 2,
    },
    legendLabel: {
      color: THEME.textSecondary,
      fontSize: 11,
      fontWeight: '700',
    },
    legendPct: {
      ...TABULAR_NUMS,
      fontFamily: MONO_FONT,
      color: THEME.textMuted,
      fontSize: 11,
      fontWeight: '900',
    },
  });
