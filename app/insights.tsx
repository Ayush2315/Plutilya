import { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { ChevronRight, Download, Trophy } from 'lucide-react-native';
import { CategoryIcon } from '../src/components/ui/CategoryIcon';
import { LedgerAction, LedgerTabs, WorkspaceTitle } from '../src/components/ui/LedgerUI';
import { SpendDonutChart } from '../src/components/ui/SpendDonutChart';
import { SpendHeatmap } from '../src/components/ui/SpendHeatmap';
import { usePullRefresh } from '../src/components/ui/usePullRefresh';
import { CATEGORY_MAP } from '../src/constants/categories';
import { useAuth } from '../src/context/AuthContext';
import { useTheme, useThemedStyles } from '../src/context/ThemeContext';
import { useViceFeedback } from '../src/context/ViceFeedbackContext';
import { getCategorySummary, getCategorySummaryForRange, getCategorySummarySince, getDailySpendHeatmap, type CategorySummaryRow, type DailySpendRow } from '../src/db/expensesRepo';
import { getGoalsSnapshot, type GoalsSnapshot } from '../src/services/achievementsEngine';
import { exportExpensesToCsv } from '../src/services/csvExport';
import { syncWithSupabase } from '../src/services/supabaseSync';
import { formatINR, type AppTheme } from '../src/theme/theme';
import { getLocalMonthUtcRange, getLocalWeekStartUtc } from '../src/utils/dateUtils';
import { showNotice } from '../src/utils/dialogs';

const periods = [{ value: 'week', label: '7 days' }, { value: 'month', label: 'This month' }, { value: 'all', label: 'All time' }] as const;

export default function InsightsScreen() {
  const router = useRouter();
  const { theme, getCatTheme } = useTheme();
  const { user } = useAuth();
  const styles = useThemedStyles(createStyles);
  const { unlockVersion } = useViceFeedback();
  const [period, setPeriod] = useState<(typeof periods)[number]['value']>('month');
  const [categories, setCategories] = useState<CategorySummaryRow[]>();
  const [heatmap, setHeatmap] = useState<DailySpendRow[]>([]);
  const [goals, setGoals] = useState<GoalsSnapshot>();
  const [showGoals, setShowGoals] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    const { startUtc, endUtc } = getLocalMonthUtcRange();
    const [rows, days] = await Promise.all([
      period === 'week' ? getCategorySummarySince(getLocalWeekStartUtc()) : period === 'month' ? getCategorySummaryForRange(startUtc, endUtc) : getCategorySummary(),
      getDailySpendHeatmap(84),
    ]);
    setCategories(rows);
    setHeatmap(days);
    setFailed(false);
  }, [period]);
  useFocusEffect(useCallback(() => { void load().catch(() => setFailed(true)); }, [load]));
  useEffect(() => {
    if (showGoals) void getGoalsSnapshot().then(setGoals).catch(() => showNotice('Could not load achievements', 'Try opening achievements again.'));
  }, [showGoals, unlockVersion]);
  const { refresh, refreshing, webTouch } = usePullRefresh(load, user?.cloud_user_id ? syncWithSupabase : undefined);
  const items = useMemo(() => (categories ?? []).filter((row) => row.total > 0).map((row) => ({
    key: row.category, label: CATEGORY_MAP[row.category]?.label ?? row.category, amount: row.total, color: getCatTheme(row.category).color,
  })), [categories, getCatTheme]);
  const total = items.reduce((sum, item) => sum + item.amount, 0);

  async function exportCsv() {
    setExporting(true);
    try {
      const result = await exportExpensesToCsv();
      if (!result.exported || Platform.OS === 'web') showNotice('Expense export', result.message);
    } catch {
      showNotice('Could not export expenses', 'Please try again.');
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <Stack.Screen options={{ title: 'Insights' }} />
      <ScrollView style={styles.screen} contentContainerStyle={styles.page}
        {...webTouch} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}>
        <WorkspaceTitle title="Spending breakdown" />
        <LedgerTabs options={periods} selected={period} onSelect={setPeriod} />
        <View style={styles.card}>
          {items.length > 0 ? (
            <>
              <SpendDonutChart items={items} total={total} />
              {items.map((item) => (
                <Pressable accessibilityRole="button" key={item.key} style={styles.row} onPress={() => router.push(`/category/${item.key}`)}>
                  <CategoryIcon category={item.key} size="sm" />
                  <Text style={[styles.name, styles.flex]}>{item.label}</Text><Text style={styles.name}>{formatINR(item.amount)}</Text>
                  <ChevronRight size={15} color={theme.textMuted} />
                </Pressable>
              ))}
            </>
          ) : <Text style={styles.body}>{failed ? 'Could not load spending. Pull to refresh.' : categories ? 'No spending in this period.' : 'Loading spending…'}</Text>}
        </View>
        <Text accessibilityRole="header" style={styles.heading}>Spending calendar</Text>
        <View style={styles.card}><SpendHeatmap data={heatmap} /></View>
        <LedgerAction secondary disabled={exporting} onPress={() => void exportCsv()} icon={<Download size={18} color={theme.textPrimary} />}>{exporting ? 'Exporting…' : 'Export expenses'}</LedgerAction>
        <LedgerAction secondary onPress={() => setShowGoals((current) => !current)} icon={<Trophy size={18} color={theme.textPrimary} />}>{showGoals ? 'Hide achievements' : 'Achievements'}</LedgerAction>
        {showGoals && (
          <View style={styles.card}>
            {goals ? (
              <>
                <Text accessibilityRole="header" style={styles.heading}>{goals.rankTitle}</Text>
                <Text style={styles.body}>{goals.respectXp} / {goals.nextRankXp} XP · {goals.streakDays} day streak</Text>
                {goals.visibleGoals.map((goal) => (
                  <View key={goal.id} style={styles.row}>
                    <View style={styles.flex}><Text style={styles.name}>{goal.title}</Text><Text style={styles.body}>{goal.description}</Text></View>
                    <Text style={styles.body}>{goal.completed ? 'Done' : `${goal.current} / ${goal.target}`}</Text>
                  </View>
                ))}
                <Text style={styles.name}>Trophies {goals.unlockedSecrets.length} / {goals.totalSecretCount}</Text>
                {goals.unlockedSecrets.map((secret) => <View key={secret.id}><Text style={styles.name}>{secret.title}</Text><Text style={styles.body}>{secret.subtitle}</Text></View>)}
              </>
            ) : <Text style={styles.body}>Loading achievements…</Text>}
          </View>
        )}
        {Platform.OS === 'web' && <Pressable accessibilityRole="button" style={styles.row} disabled={refreshing} onPress={() => void refresh()}><Text style={styles.body}>{refreshing ? 'Refreshing…' : 'Refresh insights'}</Text></Pressable>}
      </ScrollView>
    </>
  );
}

const createStyles = (theme: AppTheme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.canvas },
  page: { width: '100%', maxWidth: 740, alignSelf: 'center', gap: 12, padding: 18 },
  card: { backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, borderRadius: 14, padding: 14, gap: 8 },
  heading: { color: theme.textPrimary, fontSize: 21, fontWeight: '800', letterSpacing: -0.4 },
  row: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  name: { color: theme.textPrimary, fontSize: 15, fontWeight: '700' },
  body: { color: theme.textSecondary, fontSize: 13 },
  flex: { flex: 1 },
});
