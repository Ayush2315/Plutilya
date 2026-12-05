import { memo, useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useTheme, useThemedStyles } from '../../context/ThemeContext';
import type { DailySpendRow } from '../../db/expensesRepo';
import {
  formatINR,
  MONO_FONT,
  TABULAR_NUMS,
  type AppTheme,
} from '../../theme/theme';
import { PulseBeacon } from './Motion';

type InkTone = 'primary' | 'mint' | 'violet';

interface DayCell {
  day: string;
  label: string;
  total: number;
  count: number;
}

export const SpendHeatmap = memo(function SpendHeatmap({ data }: { data: DailySpendRow[] }) {
  const { theme, isDark } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [tone, setTone] = useState<InkTone>('primary');
  const [inspected, setInspected] = useState<DayCell | null>(null);

  const ramps = useMemo(() => {
    const emptyCell = isDark
      ? 'rgba(243, 241, 234, 0.06)'
      : 'rgba(28, 27, 24, 0.08)';

    if (isDark) {
      return {
        primary: {
          label: 'Lime',
          base: theme.yellow,
          ink: theme.yellowInk,
          levels: [
            emptyCell,
            'rgba(200, 241, 53, 0.28)',
            'rgba(200, 241, 53, 0.52)',
            'rgba(200, 241, 53, 0.78)',
            '#C8F135',
          ],
        },
        mint: {
          label: 'Mint',
          base: theme.mint,
          ink: theme.mintInk,
          levels: [
            emptyCell,
            'rgba(62, 230, 181, 0.28)',
            'rgba(62, 230, 181, 0.52)',
            'rgba(62, 230, 181, 0.78)',
            '#3EE6B5',
          ],
        },
        violet: {
          label: 'Indigo',
          base: theme.violet,
          ink: '#0D0D0F',
          levels: [
            emptyCell,
            'rgba(139, 157, 255, 0.28)',
            'rgba(139, 157, 255, 0.52)',
            'rgba(139, 157, 255, 0.78)',
            '#8B9DFF',
          ],
        },
      };
    }

    return {
      primary: {
        label: 'Terra',
        base: theme.yellow,
        ink: theme.yellowInk,
        levels: [
          emptyCell,
          'rgba(232, 93, 63, 0.28)',
          'rgba(232, 93, 63, 0.52)',
          'rgba(232, 93, 63, 0.78)',
          '#E85D3F',
        ],
      },
      mint: {
        label: 'Sage',
        base: theme.mint,
        ink: theme.mintInk,
        levels: [
          emptyCell,
          'rgba(31, 138, 101, 0.28)',
          'rgba(31, 138, 101, 0.52)',
          'rgba(31, 138, 101, 0.78)',
          '#1F8A65',
        ],
      },
      violet: {
        label: 'Cobalt',
        base: theme.violet,
        ink: '#FAF7F0',
        levels: [
          emptyCell,
          'rgba(59, 91, 219, 0.28)',
          'rgba(59, 91, 219, 0.52)',
          'rgba(59, 91, 219, 0.78)',
          '#3B5BDB',
        ],
      },
    };
  }, [isDark, theme.mint, theme.mintInk, theme.violet, theme.yellow, theme.yellowInk]);

  const { weeks, total84, activeDays, maxSpend } = useMemo(() => {
    const map = new Map(data.map((d) => [d.day, d]));
    const today = new Date();
    const cells: DayCell[] = [];
    let sum = 0;
    let active = 0;
    let peak = 0;

    for (let i = 83; i >= 0; i--) {
      const dt = new Date(
        Date.UTC(
          today.getUTCFullYear(),
          today.getUTCMonth(),
          today.getUTCDate() - i,
        ),
      );
      const iso = dt.toISOString().slice(0, 10);
      const row = map.get(iso);
      const total = row?.total ?? 0;
      const count = row?.count ?? 0;
      if (total > 0) {
        sum += total;
        active += 1;
        if (total > peak) peak = total;
      }
      const label = dt.toLocaleDateString('en-IN', {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      });
      cells.push({ day: iso, label, total, count });
    }

    const cols: DayCell[][] = [];
    for (let w = 0; w < 12; w++) {
      cols.push(cells.slice(w * 7, w * 7 + 7));
    }
    return { weeks: cols, total84: sum, activeDays: active, maxSpend: peak };
  }, [data]);

  const ramp = ramps[tone];

  function colorFor(total: number): string {
    if (total <= 0 || maxSpend <= 0) return ramp.levels[0];
    const ratio = total / maxSpend;
    if (ratio < 0.25) return ramp.levels[1];
    if (ratio < 0.5) return ramp.levels[2];
    if (ratio < 0.8) return ramp.levels[3];
    return ramp.levels[4];
  }

  return (
    <View style={styles.card}>
      <View style={styles.topRow}>
        <View style={styles.metricRow}>
          <Text style={styles.metricVal}>{formatINR(total84, false)}</Text>
          <View style={styles.streakPill}>
            <PulseBeacon color={ramp.base} size={4} />
            <Text style={styles.streakText}>{activeDays}d active</Text>
          </View>
        </View>

        <View style={styles.toneSwitch}>
          {(['primary', 'mint', 'violet'] as InkTone[]).map((k) => {
            const active = tone === k;
            return (
              <TouchableOpacity
                key={k}
                style={[
                  styles.toneBtn,
                  active && { backgroundColor: ramps[k].base },
                ]}
                onPress={() => setTone(k)}
              >
                <Text
                  style={[
                    styles.toneBtnText,
                    active && { color: ramps[k].ink, fontWeight: '900' },
                  ]}
                >
                  {ramps[k].label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      <View style={styles.grid}>
        {weeks.map((col, wIdx) => (
          <View key={wIdx} style={styles.weekCol}>
            {col.map((cell) => {
              const selected = inspected?.day === cell.day;
              return (
                <Pressable
                  key={cell.day}
                  onPress={() => setInspected(cell)}
                  onHoverIn={
                    Platform.OS === 'web' ? () => setInspected(cell) : undefined
                  }
                  style={[
                    styles.cell,
                    { backgroundColor: colorFor(cell.total) },
                    selected && styles.cellSelected,
                  ]}
                />
              );
            })}
          </View>
        ))}
      </View>

      <View style={styles.footer}>
        <Text style={styles.titleText}>84-Day Spend Pulse</Text>
        <Text style={[styles.inspectText, inspected && { color: ramp.base }]}>
          {inspected
            ? `${inspected.label} · ${formatINR(inspected.total, false)} (${inspected.count})`
            : 'Tap or hover cells'}
        </Text>
      </View>
    </View>
  );
});

const createStyles = (THEME: AppTheme) =>
  StyleSheet.create({
    card: {
      backgroundColor: THEME.surface,
      borderRadius: 16,
      padding: 16,
      borderWidth: 1,
      borderColor: THEME.border,
    },
    topRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 8,
      marginBottom: 14,
    },
    metricRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    metricVal: {
      ...TABULAR_NUMS,
      color: THEME.textPrimary,
      fontSize: 20,
      fontWeight: '900',
      letterSpacing: -0.5,
    },
    streakPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: THEME.field,
      borderRadius: 99,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderWidth: 1,
      borderColor: THEME.border,
    },
    streakText: {
      fontFamily: MONO_FONT,
      color: THEME.textSecondary,
      fontSize: 10,
      fontWeight: '800',
    },
    toneSwitch: {
      flexDirection: 'row',
      backgroundColor: THEME.field,
      borderRadius: 8,
      padding: 2,
      borderWidth: 1,
      borderColor: THEME.border,
      gap: 2,
    },
    toneBtn: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 6,
    },
    toneBtnText: {
      color: THEME.textMuted,
      fontSize: 10,
      fontWeight: '700',
    },
    grid: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      gap: 5,
      maxWidth: 360,
    },
    weekCol: {
      flex: 1,
      gap: 5,
    },
    cell: {
      aspectRatio: 1,
      borderRadius: 4,
      borderWidth: 1,
      borderColor: 'rgba(128,128,128,0.08)',
    },
    cellSelected: {
      borderColor: THEME.borderCrisp,
      borderWidth: 1.5,
    },
    footer: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginTop: 12,
      paddingTop: 10,
      borderTopWidth: 1,
      borderTopColor: THEME.border,
    },
    titleText: {
      color: THEME.textSecondary,
      fontSize: 11,
      fontWeight: '700',
    },
    inspectText: {
      ...TABULAR_NUMS,
      fontFamily: MONO_FONT,
      color: THEME.textMuted,
      fontSize: 10,
      fontWeight: '800',
    },
  });
