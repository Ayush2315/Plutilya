import { useState, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  FlatList,
  StyleSheet,
} from 'react-native';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { Trash2, Receipt } from 'lucide-react-native';
import { CATEGORY_MAP } from '../../src/constants/categories';
import {
  getExpensesByCategory,
  getAppBreakdown,
  deleteExpense,
  type AppBreakdownRow,
} from '../../src/db/expensesRepo';
import { confirmAction } from '../../src/utils/dialogs';
import { formatShortDate } from '../../src/utils/dateUtils';
import type { SpendingExpense } from '../../src/db/spendingRepo';
import { useTheme, useThemedStyles } from '../../src/context/ThemeContext';
import {
  TABULAR_NUMS,
  formatINR,
  type AppTheme,
} from '../../src/theme/theme';
import { CategoryIcon } from '../../src/components/ui/CategoryIcon';
import { EmptyState } from '../../src/components/ui/EmptyState';
import { ViceScreen } from '../../src/components/ui/ViceArt';

export default function CategoryDetailScreen() {
  const { name } = useLocalSearchParams<{ name: string }>();
  const router = useRouter();
  const { theme: THEME, getCatTheme } = useTheme();
  const styles = useThemedStyles(createStyles);
  const catKey = name ?? 'miscellaneous';
  const cat = CATEGORY_MAP[catKey];
  const catTheme = getCatTheme(catKey);

  const [expenses, setExpenses] = useState<SpendingExpense[]>([]);
  const [appBreakdown, setAppBreakdown] = useState<AppBreakdownRow[]>([]);

  const load = useCallback(async () => {
    if (!name) return;
    const [exps, apps] = await Promise.all([
      getExpensesByCategory(name),
      getAppBreakdown(name),
    ]);
    setExpenses(exps);
    setAppBreakdown(apps);
  }, [name]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  function confirmDelete(id: number) {
    confirmAction('Delete expense?', 'This cannot be undone.', async () => {
      await deleteExpense(id);
      load();
    });
  }

  const total = expenses.reduce((paise, expense) => paise + expense.share_paise, 0) / 100;

  return (
    <ViceScreen>
      <FlatList
        style={styles.container}
        contentContainerStyle={styles.content}
        data={expenses}
        keyExtractor={(item) => String(item.id)}
        ListHeaderComponent={
          <>
            <LinearGradient
              colors={THEME.heroGradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.headerCard}
            >
              <CategoryIcon category={catKey} size="lg" />
              <Text style={[styles.headerLabel, { color: catTheme.color }]}>
                {cat?.label ?? name}
              </Text>
              <Text style={styles.headerTotal}>{formatINR(total)}</Text>
              <Text style={styles.headerCount}>
                {expenses.length} transaction{expenses.length !== 1 ? 's' : ''}
              </Text>
            </LinearGradient>

            {appBreakdown.length > 0 && (
              <>
                <Text style={styles.sectionTitle}>Spent by App</Text>
                {appBreakdown.map((a, i) => (
                  <View key={`app-${i}`} style={styles.appRow}>
                    <Text style={styles.appName}>
                      {a.app_name ?? 'No app tagged'}
                    </Text>
                    <Text style={styles.appTotal}>{formatINR(a.total)}</Text>
                  </View>
                ))}
              </>
            )}

            <Text style={styles.sectionTitle}>All Expenses</Text>
            {expenses.length === 0 && (
              <EmptyState
                icon={<Receipt size={22} color={catTheme.color} />}
                title={`No ${cat?.label ?? 'category'} spends yet`}
                subtitle="Expenses added under this category will appear here."
              />
            )}
          </>
        }
        renderItem={({ item }) => (
          <TouchableOpacity
            style={styles.row}
            activeOpacity={0.75}
            onPress={() =>
              router.push(`/expense/${item.id}` as `/expense/${string}`)
            }
          >
            <View style={styles.rowLeft}>
              <Text style={styles.rowMerchant} numberOfLines={1}>
                {item.merchant}
              </Text>
              <View style={styles.rowMeta}>
                {item.app_name ? (
                  <View style={styles.rowAppPill}>
                    <Text style={styles.rowApp}>{item.app_name}</Text>
                  </View>
                ) : null}
                <Text style={styles.rowDate}>
                  {formatShortDate(item.timestamp)}
                </Text>
              </View>
            </View>
            <Text style={styles.rowAmount}>{formatINR(item.share_paise / 100)}</Text>
            {!item.remote_creator_id && <TouchableOpacity
              style={styles.deleteBtn}
              onPress={() => confirmDelete(item.id)}
            >
              <Trash2 size={16} color={THEME.danger} />
            </TouchableOpacity>}
          </TouchableOpacity>
        )}
      />
    </ViceScreen>
  );
}

const createStyles = (THEME: AppTheme) =>
  StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  content: {
    padding: 18,
    paddingBottom: 36,
    maxWidth: 780,
    width: '100%',
    alignSelf: 'center',
  },

  headerCard: {
    alignItems: 'center',
    paddingVertical: 24,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderTopColor: THEME.borderSpecular,
    overflow: 'hidden',
  },
  headerLabel: { fontSize: 16, fontWeight: '800', marginTop: 10 },
  headerTotal: {
    ...TABULAR_NUMS,
    color: THEME.textPrimary,
    fontSize: 34,
    fontWeight: '800',
    marginTop: 4,
  },
  headerCount: { color: THEME.textMuted, fontSize: 12, marginTop: 3 },

  sectionTitle: {
    color: THEME.textPrimary,
    fontSize: 15,
    fontWeight: '700',
    marginTop: 22,
    marginBottom: 10,
  },

  appRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: THEME.surface,
    borderRadius: 12,
    padding: 13,
    marginBottom: 6,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  appName: { color: THEME.textSecondary, fontSize: 13, fontWeight: '600' },
  appTotal: { ...TABULAR_NUMS, color: THEME.textPrimary, fontSize: 14, fontWeight: '700' },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.surface,
    borderRadius: 14,
    padding: 13,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: THEME.border,
    gap: 10,
  },
  rowLeft: { flex: 1 },
  rowMerchant: { color: THEME.textPrimary, fontSize: 14, fontWeight: '700' },
  rowMeta: { flexDirection: 'row', alignItems: 'center', marginTop: 4, gap: 8 },
  rowAppPill: {
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  rowApp: { color: THEME.textSecondary, fontSize: 10, fontWeight: '700' },
  rowDate: { color: THEME.textMuted, fontSize: 11 },
  rowAmount: { ...TABULAR_NUMS, color: THEME.textPrimary, fontSize: 15, fontWeight: '800' },
  deleteBtn: {
    padding: 8,
    borderRadius: 10,
    backgroundColor: THEME.dangerBg,
  },
  });
