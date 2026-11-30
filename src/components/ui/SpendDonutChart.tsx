import { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import Svg, { Circle, G } from 'react-native-svg';
import { THEME, TABULAR_NUMS, formatINR } from '../../theme/theme';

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

export function SpendDonutChart({
  items,
  total,
  size = 152,
  strokeWidth = 15,
}: SpendDonutChartProps) {
  const [drawProgress, setDrawProgress] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  useEffect(() => {
    let frame = 0;
    const duration = 640;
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
            {/* Track ring */}
            <Circle
              cx={center}
              cy={center}
              r={radius}
              stroke="rgba(255,255,255,0.07)"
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
                    strokeOpacity={dimmed ? 0.28 : 1}
                    strokeWidth={isSelected ? strokeWidth + 3 : strokeWidth}
                    strokeDasharray={`${drawLen} ${circumference}`}
                    strokeDashoffset={strokeDashoffset}
                    strokeLinecap="round"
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
              {Math.round((focusedSlice.amount / total) * 100)}% of total
            </Text>
          ) : null}
        </View>
      </View>

      {/* Interactive Category Legend Pills */}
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
                  backgroundColor: 'rgba(255,255,255,0.09)',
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
}

const styles = StyleSheet.create({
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
    color: THEME.textMuted,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1.2,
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
    color: THEME.textSecondary,
    fontSize: 10,
    fontWeight: '700',
    marginTop: 1,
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
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.06)',
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  legendLabel: {
    color: THEME.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  legendPct: {
    ...TABULAR_NUMS,
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '800',
  },
});
