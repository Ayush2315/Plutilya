import { useState, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  FlatList,
  Modal,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import {
  ChevronRight,
  Receipt,
  Sparkles,
  Trophy,
  Flame,
  Lock,
  CheckCircle2,
  X,
  Wallet,
  ArrowUpRight,
  Plus,
  Radio,
} from 'lucide-react-native';
import { CATEGORIES, CATEGORY_MAP } from '../../src/constants/categories';
import {
  getCategorySummary,
  getCategorySummaryForRange,
  getCategorySummarySince,
  getRecentExpenses,
  type CategorySummaryRow,
} from '../../src/db/expensesRepo';
import { getGlobalLedgerSummary, type GlobalLedgerSummary } from '../../src/db/splitsRepo';
import {
  getGoalsSnapshot,
  recordAppCheckinAndEvaluate,
  type GoalsSnapshot,
} from '../../src/services/achievementsEngine';
import { GTA6_QUOTES, evaluateUserPersona } from '../../src/services/vicePersona';
import { useViceFeedback } from '../../src/context/ViceFeedbackContext';
import {
  formatShortDate,
  getLocalMonthUtcRange,
  getLocalWeekStartUtc,
} from '../../src/utils/dateUtils';
import type { Expense } from '../../src/types/models';
import {
  GLASS_BLUR,
  THEME,
  TABULAR_NUMS,
  formatINR,
  getCategoryTheme,
} from '../../src/theme/theme';
import { CategoryIcon } from '../../src/components/ui/CategoryIcon';
import { SpendDonutChart } from '../../src/components/ui/SpendDonutChart';
import { EmptyState } from '../../src/components/ui/EmptyState';
import {
  AnimatedBar,
  AnimatedCounter,
  AnimatedSwap,
  FadeSlideIn,
  PulseBeacon,
  ShimmerSweep,
  SpringButton,
} from '../../src/components/ui/Motion';
import { ViceCardArt, ViceGlassCard, ViceScreen } from '../../src/components/ui/ViceArt';

type TimeFilter = 'week' | 'month' | 'all';

const FILTERS: { key: TimeFilter; label: string }[] = [
  { key: 'week', label: 'Week' },
  { key: 'month', label: 'Month' },
  { key: 'all', label: 'All' },
];

const SOURCE_LABELS: Record<string, string> = {
  manual: 'Manual',
  sms: 'SMS',
  notification: 'Auto',
  ocr: 'OCR',
};

export default function DashboardScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const isWide = width >= 860;
  const { unlockVersion, celebrateSecrets, triggerViceTap } = useViceFeedback();

  const [filter, setFilter] = useState<TimeFilter>('month');
  const [summaries, setSummaries] = useState<CategorySummaryRow[]>([]);
  const [recent, setRecent] = useState<Expense[]>([]);
  const [ledger, setLedger] = useState<GlobalLedgerSummary>({
    owedToMeTotal: 0,
    iOweTotal: 0,
    netBalance: 0,
    unsettledFriendCount: 0,
    settledCount: 0,
    friendLedgers: [],
  });
  const [goals, setGoals] = useState<GoalsSnapshot | null>(null);
  const [quoteIdx, setQuoteIdx] = useState(0);
  const [showTrophies, setShowTrophies] = useState(false);

  const loadData = useCallback(async () => {
    const summaryPromise = (() => {
      if (filter === 'month') {
        const { startUtc, endUtc } = getLocalMonthUtcRange();
        return getCategorySummaryForRange(startUtc, endUtc);
      }
      if (filter === 'week') {
        return getCategorySummarySince(getLocalWeekStartUtc());
      }
      return getCategorySummary();
    })();

    const [cats, rec, globalLedger] = await Promise.all([
      summaryPromise,
      getRecentExpenses(6),
      getGlobalLedgerSummary(),
    ]);
    setSummaries(cats);
    setRecent(rec);
    setLedger(globalLedger);

    const unlocked = await recordAppCheckinAndEvaluate({
      justCheckedDuesIOwe: globalLedger.iOweTotal,
    });
    if (unlocked.length > 0) celebrateSecrets(unlocked);
    const snap = await getGoalsSnapshot();
    setGoals(snap);
  }, [celebrateSecrets, filter]);

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData, unlockVersion]),
  );

  const grandTotal = summaries.reduce((s, r) => s + r.total, 0);
  const totalTxns = summaries.reduce((s, r) => s + r.count, 0);
  const persona = evaluateUserPersona({
    owedToMeTotal: ledger.owedToMeTotal,
    iOweTotal: ledger.iOweTotal,
    settledCount: ledger.settledCount,
  });
  const currentQuote = GTA6_QUOTES[quoteIdx % GTA6_QUOTES.length];

  const catData = CATEGORIES.map((c) => {
    const row = summaries.find((s) => s.category === c.key);
    const theme = getCategoryTheme(c.key);
    return {
      key: c.key,
      label: c.label,
      color: theme.color,
      bg: theme.bg,
      total: row?.total ?? 0,
      count: row?.count ?? 0,
    };
  });

  const donutItems = catData.map((c) => ({
    key: c.key,
    label: c.label,
    color: c.color,
    amount: c.total,
  }));

  const personaAccent =
    persona.tone === 'danger'
      ? THEME.danger
      : persona.tone === 'gold'
        ? THEME.gold
        : persona.tone === 'teal'
          ? THEME.teal
          : THEME.primaryGlow;

  const rankPct = goals
    ? Math.min(100, Math.round((goals.respectXp / Math.max(1, goals.nextRankXp)) * 100))
    : 0;

  return (
    <ViceScreen>
      <View style={styles.container}>
        <FlatList
          style={styles.container}
          contentContainerStyle={styles.content}
          data={recent}
          keyExtractor={(item) => String(item.id)}
          ListHeaderComponent={
            <>
              {/* ═══ Top Bento Row: Hero Platinum + Respect Goals ═══ */}
              <View style={[styles.bentoRow, isWide && styles.bentoRowWide]}>
                <FadeSlideIn delay={0} style={isWide ? styles.bentoLeft : undefined}>
                  <LinearGradient
                    colors={THEME.heroGradient}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={styles.heroCard}
                  >
                    <ViceCardArt />
                    <ShimmerSweep />

                    <View style={styles.heroTopRow}>
                      <SpringButton onPress={() => void triggerViceTap()}>
                        <View style={styles.viceTag}>
                          <PulseBeacon color={THEME.primary} size={6} />
                          <Sparkles size={11} color={THEME.primaryGlow} />
                          <Text style={styles.viceTagText}>LEONIDA EDITION</Text>
                        </View>
                      </SpringButton>

                      <View style={styles.filterBar}>
                        {FILTERS.map((f) => {
                          const active = filter === f.key;
                          return (
                            <SpringButton
                              key={f.key}
                              onPress={() => setFilter(f.key)}
                              scaleTo={0.94}
                            >
                              <View
                                style={[
                                  styles.filterPill,
                                  active && styles.filterPillActive,
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.filterPillText,
                                    active && styles.filterPillTextActive,
                                  ]}
                                >
                                  {f.label}
                                </Text>
                              </View>
                            </SpringButton>
                          );
                        })}
                      </View>
                    </View>

                    <View style={styles.heroMiddle}>
                      <Text style={styles.heroOverline}>TOTAL SPEND</Text>
                      <AnimatedCounter
                        value={grandTotal}
                        formatter={(v) => formatINR(v)}
                        style={styles.heroAmount}
                      />

                      <View style={styles.statPillsRow}>
                        <View style={styles.statPill}>
                          <Receipt size={13} color={THEME.violet} />
                          <Text style={styles.statPillText}>
                            {totalTxns} {totalTxns === 1 ? 'Txn' : 'Txns'}
                          </Text>
                        </View>

                        <SpringButton
                          onPress={() => router.navigate('/(tabs)/groups')}
                        >
                          <View
                            style={[
                              styles.statPill,
                              {
                                borderColor: `${personaAccent}55`,
                                backgroundColor: 'rgba(255,255,255,0.06)',
                              },
                            ]}
                          >
                            <Wallet size={13} color={personaAccent} />
                            <Text style={[styles.statPillText, { color: personaAccent }]}>
                              {persona.badge}
                            </Text>
                            <ArrowUpRight size={12} color={personaAccent} />
                          </View>
                        </SpringButton>
                      </View>
                    </View>

                    {/* Interactive Animated GTA 6 Quote Bar */}
                    <SpringButton
                      onPress={() => setQuoteIdx((i) => i + 1)}
                      scaleTo={0.985}
                    >
                      <View style={styles.quoteBox}>
                        <AnimatedSwap swapKey={quoteIdx}>
                          <View style={styles.quoteTop}>
                            <View style={styles.quoteLive}>
                              <Radio size={11} color={THEME.gold} />
                              <Text style={styles.quoteTag}>{currentQuote.tag}</Text>
                            </View>
                            <Text style={styles.quoteSpeaker}>
                              {currentQuote.speaker} · Tap next
                            </Text>
                          </View>
                          <Text style={styles.quoteText}>{currentQuote.quote}</Text>
                        </AnimatedSwap>
                      </View>
                    </SpringButton>
                  </LinearGradient>
                </FadeSlideIn>

                {/* ── Leonida Respect & Daily Goals Card ── */}
                {goals && (
                  <FadeSlideIn delay={70} style={isWide ? styles.bentoRight : undefined}>
                    <SpringButton
                      onPress={() => setShowTrophies(true)}
                      scaleTo={0.98}
                      containerStyle={{ flex: 1 }}
                      style={{ flex: 1 }}
                    >
                      <ViceGlassCard style={styles.goalsCard}>
                        <View style={styles.goalsTopRow}>
                          <View style={styles.rankGroup}>
                            <View style={styles.trophyCircle}>
                              <Trophy size={18} color={THEME.gold} />
                            </View>
                            <View>
                              <Text style={styles.goalsOverline}>VICE RANK</Text>
                              <Text style={styles.rankTitle}>{goals.rankTitle}</Text>
                            </View>
                          </View>

                          <View style={styles.streakBadge}>
                            <PulseBeacon color={THEME.gold} size={5} />
                            <Flame size={13} color={THEME.gold} />
                            <Text style={styles.streakText}>{goals.streakDays}d</Text>
                          </View>
                        </View>

                        <View style={styles.xpWrap}>
                          <View style={styles.xpHeaderRow}>
                            <Text style={styles.xpVal}>
                              {goals.respectXp}{' '}
                              <Text style={styles.xpDenom}>/ {goals.nextRankXp} Respect</Text>
                            </Text>
                            <Text style={styles.xpPct}>{rankPct}%</Text>
                          </View>
                          <AnimatedBar
                            percent={rankPct}
                            color={THEME.primary}
                            height={7}
                          />
                        </View>

                        <View style={styles.goalMiniRow}>
                          {goals.visibleGoals.map((g) => (
                            <View
                              key={g.id}
                              style={[
                                styles.goalChip,
                                g.completed && styles.goalChipDone,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.goalChipText,
                                  g.completed && { color: THEME.teal },
                                ]}
                                numberOfLines={1}
                              >
                                {g.completed ? '✓ ' : '○ '}
                                {g.title}
                              </Text>
                            </View>
                          ))}
                        </View>

                        <View style={styles.goalsFooter}>
                          <Text style={styles.goalsFooterText}>
                            {goals.unlockedSecrets.length}/{goals.totalSecretCount} Secret
                            Trophies Found
                          </Text>
                          <ChevronRight size={15} color={THEME.primaryGlow} />
                        </View>
                      </ViceGlassCard>
                    </SpringButton>
                  </FadeSlideIn>
                )}
              </View>

              {/* ═══ Middle Bento Row: Donut Analytics + Category Matrix ═══ */}
              <View style={[styles.bentoRow, isWide && styles.bentoRowWide, { marginTop: 16 }]}>
                <FadeSlideIn delay={130} style={isWide ? styles.donutCol : undefined}>
                  <ViceGlassCard style={styles.breakdownCard}>
                    <View style={styles.cardHeaderRow}>
                      <View>
                        <Text style={styles.cardTitle}>Spend Breakdown</Text>
                        <Text style={styles.cardSubHint}>Tap any slice to focus</Text>
                      </View>
                      <View style={styles.periodPill}>
                        <Text style={styles.cardCaption}>
                          {filter === 'week'
                            ? 'Last 7 days'
                            : filter === 'month'
                              ? 'This month'
                              : 'Lifetime'}
                        </Text>
                      </View>
                    </View>
                    <SpendDonutChart items={donutItems} total={grandTotal} />
                  </ViceGlassCard>
                </FadeSlideIn>

                <FadeSlideIn delay={170} style={isWide ? styles.catsCol : undefined}>
                  <View style={styles.sectionHeaderInline}>
                    <Text style={styles.sectionTitle}>Categories</Text>
                    <Text style={styles.sectionHint}>Tap to inspect apps</Text>
                  </View>
                  <View style={styles.catGrid}>
                    {catData.map((c) => {
                      const pct =
                        grandTotal > 0 ? Math.round((c.total / grandTotal) * 100) : 0;
                      return (
                        <View key={c.key} style={styles.catCellWrap}>
                          <SpringButton
                            onPress={() =>
                              router.push(`/category/${c.key}` as `/category/${string}`)
                            }
                          >
                            <ViceGlassCard style={styles.catCard}>
                              <View style={styles.catTopRow}>
                                <CategoryIcon category={c.key} size="sm" />
                                <View
                                  style={[
                                    styles.catPctPill,
                                    { backgroundColor: c.bg },
                                  ]}
                                >
                                  <Text style={[styles.catPct, { color: c.color }]}>
                                    {pct}%
                                  </Text>
                                </View>
                              </View>

                              <Text style={styles.catLabel}>{c.label}</Text>
                              <Text style={styles.catAmount}>{formatINR(c.total)}</Text>

                              <View style={styles.catBottomMeta}>
                                <Text style={styles.catCount}>
                                  {c.count} txn{c.count !== 1 ? 's' : ''}
                                </Text>
                                <ChevronRight size={14} color={THEME.textMuted} />
                              </View>

                              <AnimatedBar percent={pct} color={c.color} height={5} />
                            </ViceGlassCard>
                          </SpringButton>
                        </View>
                      );
                    })}
                  </View>
                </FadeSlideIn>
              </View>

              {/* ═══ Recent Drops Header ═══ */}
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Recent Activity</Text>
                <SpringButton onPress={() => router.navigate('/(tabs)/add-expense')}>
                  <View style={styles.quickAddBtn}>
                    <Plus size={13} color={THEME.primaryGlow} strokeWidth={2.6} />
                    <Text style={styles.quickAddText}>New Drop</Text>
                  </View>
                </SpringButton>
              </View>
              {recent.length === 0 && (
                <EmptyState
                  icon={<Receipt size={24} color={THEME.primaryGlow} />}
                  title="No expenses recorded yet"
                  subtitle="Track manual spends, scan bills, or capture UPI alerts."
                  ctaLabel="Add Expense"
                  onCtaPress={() => router.navigate('/(tabs)/add-expense')}
                />
              )}
            </>
          }
          renderItem={({ item, index }) => (
            <FadeSlideIn delay={Math.min(260, 180 + index * 35)} distance={10}>
              <RecentRow
                expense={item}
                onPress={() =>
                  router.push(`/expense/${item.id}` as `/expense/${string}`)
                }
              />
            </FadeSlideIn>
          )}
        />

        {/* ═══ Daily Goals & Unlocked Secrets Modal ═══ */}
        <Modal
          visible={showTrophies}
          transparent
          animationType="fade"
          onRequestClose={() => setShowTrophies(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.modalSheet}>
              <View style={styles.modalHeader}>
                <View>
                  <Text style={styles.modalTitle}>Missions & Trophies</Text>
                  <Text style={styles.modalSub}>
                    {goals?.rankTitle ?? 'Street Rookie'} · {goals?.respectXp ?? 0}{' '}
                    Respect XP
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => setShowTrophies(false)}
                  style={styles.modalClose}
                >
                  <X size={18} color={THEME.textSecondary} />
                </TouchableOpacity>
              </View>

              <ScrollView
                style={{ maxHeight: 470 }}
                contentContainerStyle={{ paddingRight: 10 }}
              >
                <Text style={styles.modalSection}>DAILY & SQUAD GOALS</Text>
                {goals?.visibleGoals.map((g) => {
                  const pct = Math.min(100, Math.round((g.current / g.target) * 100));
                  return (
                    <View key={g.id} style={styles.goalRow}>
                      <View style={styles.goalRowTop}>
                        <View style={styles.goalTitleWrap}>
                          <CheckCircle2
                            size={15}
                            color={g.completed ? THEME.teal : THEME.textMuted}
                          />
                          <Text style={styles.goalTitle}>{g.title}</Text>
                        </View>
                        <Text style={styles.goalXp}>+{g.xp} XP</Text>
                      </View>
                      <Text style={styles.goalDesc}>{g.description}</Text>
                      <View style={styles.goalProgressRow}>
                        <View style={{ flex: 1 }}>
                          <AnimatedBar
                            percent={pct}
                            color={g.completed ? THEME.teal : THEME.primaryGlow}
                            height={6}
                          />
                        </View>
                        <Text style={styles.goalCount}>
                          {g.current}/{g.target}
                        </Text>
                      </View>
                    </View>
                  );
                })}

                <View style={styles.secretHeaderRow}>
                  <Text style={styles.modalSection}>SECRET TROPHIES</Text>
                  <Text style={styles.secretCount}>
                    {goals?.unlockedSecrets.length ?? 0} /{' '}
                    {goals?.totalSecretCount ?? 0} Discovered
                  </Text>
                </View>

                {goals && goals.unlockedSecrets.length > 0 ? (
                  goals.unlockedSecrets.map((s) => (
                    <View key={s.id} style={styles.secretCard}>
                      <View style={styles.secretTop}>
                        <Trophy size={15} color={THEME.gold} />
                        <Text style={styles.secretTitle}>{s.title}</Text>
                        <Text style={styles.secretXp}>+{s.xp} XP</Text>
                      </View>
                      <Text style={styles.secretSub}>{s.subtitle}</Text>
                      <Text style={styles.secretQuote}>{s.quote}</Text>
                    </View>
                  ))
                ) : (
                  <View style={styles.secretMysteryBox}>
                    <Lock size={18} color={THEME.textMuted} />
                    <Text style={styles.secretMysteryText}>
                      Secret trophies are hidden across Leonida. Split cleanly,
                      settle fast (or late), and explore to unlock them.
                    </Text>
                  </View>
                )}
              </ScrollView>
            </View>
          </View>
        </Modal>
      </View>
    </ViceScreen>
  );
}

function RecentRow({
  expense,
  onPress,
}: {
  expense: Expense;
  onPress: () => void;
}) {
  const cat = CATEGORY_MAP[expense.category];
  const catTheme = getCategoryTheme(expense.category);
  const badgeText =
    expense.app_name || SOURCE_LABELS[expense.source] || expense.source;

  return (
    <SpringButton onPress={onPress} scaleTo={0.985}>
      <ViceGlassCard style={styles.row}>
        <CategoryIcon category={expense.category} size="md" />
        <View style={styles.rowMid}>
          <Text style={styles.rowMerchant} numberOfLines={1}>
            {expense.merchant}
          </Text>
          <View style={styles.rowMeta}>
            {badgeText ? (
              <View style={styles.rowBadge}>
                <Text style={styles.rowBadgeText}>{badgeText}</Text>
              </View>
            ) : null}
            <Text style={[styles.rowCat, { color: catTheme.color }]}>
              {cat?.label ?? expense.category}
            </Text>
            <Text style={styles.rowDate}>{formatShortDate(expense.timestamp)}</Text>
          </View>
        </View>
        <View style={styles.rowRight}>
          <Text style={styles.rowAmount}>{formatINR(expense.amount)}</Text>
          <ChevronRight size={14} color={THEME.textMuted} />
        </View>
      </ViceGlassCard>
    </SpringButton>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  content: { padding: 18, paddingBottom: 42 },

  /* Responsive Bento Grid */
  bentoRow: {
    flexDirection: 'column',
    gap: 14,
  },
  bentoRowWide: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  bentoLeft: { flex: 1.25 },
  bentoRight: { flex: 0.95 },
  donutCol: { flex: 0.92 },
  catsCol: { flex: 1.18 },

  /* Hero Platinum Card */
  heroCard: {
    flex: 1,
    borderRadius: 24,
    padding: 20,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderTopColor: THEME.borderSpecular,
    overflow: 'hidden',
    justifyContent: 'space-between',
  },
  heroTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  viceTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255, 95, 162, 0.16)',
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: 'rgba(255, 148, 196, 0.35)',
  },
  viceTagText: {
    color: THEME.primaryGlow,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1.1,
  },
  filterBar: {
    flexDirection: 'row',
    backgroundColor: 'rgba(14, 10, 29, 0.56)',
    borderRadius: 12,
    padding: 3,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    gap: 2,
  },
  filterPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 9,
  },
  filterPillActive: {
    backgroundColor: THEME.primary,
  },
  filterPillText: { color: THEME.textMuted, fontSize: 11, fontWeight: '700' },
  filterPillTextActive: { color: '#FFFFFF', fontWeight: '800' },

  heroMiddle: {
    marginTop: 18,
  },
  heroOverline: {
    color: THEME.textSecondary,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.6,
    opacity: 0.85,
  },
  heroAmount: {
    ...TABULAR_NUMS,
    color: THEME.textPrimary,
    fontSize: 42,
    fontWeight: '900',
    marginTop: 4,
    letterSpacing: -1.4,
  },
  statPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 12,
  },
  statPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 16,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  statPillText: {
    ...TABULAR_NUMS,
    color: THEME.textPrimary,
    fontSize: 12,
    fontWeight: '700',
  },

  quoteBox: {
    marginTop: 16,
    backgroundColor: 'rgba(14, 10, 29, 0.56)',
    borderRadius: 16,
    padding: 13,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  quoteTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 5,
  },
  quoteLive: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  quoteTag: {
    color: THEME.gold,
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 1,
  },
  quoteSpeaker: { color: THEME.textMuted, fontSize: 10, fontWeight: '600' },
  quoteText: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 18,
    fontStyle: 'italic',
  },

  /* Goals Card */
  goalsCard: {
    flex: 1,
    padding: 18,
    justifyContent: 'space-between',
  },
  goalsTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  rankGroup: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  trophyCircle: {
    width: 40,
    height: 40,
    borderRadius: 14,
    backgroundColor: THEME.goldTint,
    borderWidth: 1,
    borderColor: 'rgba(255, 209, 102, 0.34)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  goalsOverline: {
    color: THEME.textMuted,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1.2,
  },
  rankTitle: {
    color: THEME.textPrimary,
    fontSize: 16,
    fontWeight: '900',
    marginTop: 1,
  },
  streakBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: THEME.goldTint,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: 'rgba(255, 209, 102, 0.3)',
  },
  streakText: {
    ...TABULAR_NUMS,
    color: THEME.gold,
    fontSize: 12,
    fontWeight: '900',
  },
  xpWrap: {
    marginTop: 14,
    gap: 6,
  },
  xpHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  xpVal: {
    ...TABULAR_NUMS,
    color: THEME.textPrimary,
    fontSize: 12,
    fontWeight: '800',
  },
  xpDenom: {
    color: THEME.textMuted,
    fontWeight: '600',
  },
  xpPct: {
    ...TABULAR_NUMS,
    color: THEME.primaryGlow,
    fontSize: 11,
    fontWeight: '800',
  },
  goalMiniRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
    marginTop: 14,
  },
  goalChip: {
    backgroundColor: THEME.surfaceHighlight,
    borderRadius: 10,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  goalChipDone: {
    backgroundColor: THEME.tealTint,
    borderColor: 'rgba(46, 230, 197, 0.34)',
  },
  goalChipText: { color: THEME.textSecondary, fontSize: 11, fontWeight: '700' },
  goalsFooter: {
    marginTop: 14,
    paddingTop: 11,
    borderTopWidth: 1,
    borderTopColor: THEME.border,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  goalsFooterText: {
    color: THEME.textSecondary,
    fontSize: 11,
    fontWeight: '700',
  },

  /* Donut Card */
  breakdownCard: {
    flex: 1,
    padding: 18,
    justifyContent: 'space-between',
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  cardTitle: { color: THEME.textPrimary, fontSize: 16, fontWeight: '800' },
  cardSubHint: { color: THEME.textMuted, fontSize: 11, marginTop: 2 },
  periodPill: {
    backgroundColor: THEME.surfaceHighlight,
    borderRadius: 10,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  cardCaption: { color: THEME.textSecondary, fontSize: 11, fontWeight: '700' },

  /* Category Matrix */
  sectionHeaderInline: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginBottom: 10,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 22,
    marginBottom: 11,
  },
  sectionTitle: {
    color: THEME.textPrimary,
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  sectionHint: { color: THEME.textMuted, fontSize: 11, fontWeight: '600' },
  quickAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: THEME.primaryTint,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: 'rgba(255, 148, 196, 0.35)',
  },
  quickAddText: {
    color: THEME.primaryGlow,
    fontSize: 11,
    fontWeight: '800',
  },
  catGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  catCellWrap: {
    width: '48.4%',
    flexGrow: 1,
  },
  catCard: {
    borderRadius: 20,
    padding: 15,
  },
  catTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  catPctPill: {
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  catLabel: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '700',
    marginTop: 12,
  },
  catAmount: {
    ...TABULAR_NUMS,
    color: THEME.textPrimary,
    fontSize: 21,
    fontWeight: '900',
    marginTop: 2,
    letterSpacing: -0.4,
  },
  catBottomMeta: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 8,
    marginBottom: 8,
  },
  catCount: { color: THEME.textMuted, fontSize: 11, fontWeight: '600' },
  catPct: { ...TABULAR_NUMS, fontSize: 11, fontWeight: '900' },

  /* Recent Activity */
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 18,
    padding: 13,
    marginBottom: 9,
    gap: 12,
  },
  rowMid: { flex: 1 },
  rowMerchant: { color: THEME.textPrimary, fontSize: 14, fontWeight: '700' },
  rowMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginTop: 4,
  },
  rowBadge: {
    backgroundColor: THEME.surfaceHighlight,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  rowBadgeText: {
    color: THEME.textSecondary,
    fontSize: 10,
    fontWeight: '700',
  },
  rowCat: { fontSize: 11, fontWeight: '700' },
  rowDate: { color: THEME.textMuted, fontSize: 11 },
  rowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rowAmount: {
    ...TABULAR_NUMS,
    color: THEME.textPrimary,
    fontSize: 15,
    fontWeight: '900',
  },

  /* Trophies Modal */
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(6, 4, 14, 0.82)',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  modalSheet: {
    backgroundColor: THEME.surface,
    borderRadius: 24,
    padding: 20,
    maxWidth: 560,
    width: '100%',
    alignSelf: 'center',
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderTopColor: THEME.borderSpecular,
    ...(GLASS_BLUR ?? {}),
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  modalTitle: { color: THEME.textPrimary, fontSize: 19, fontWeight: '900' },
  modalSub: { color: THEME.primaryGlow, fontSize: 12, fontWeight: '700', marginTop: 2 },
  modalClose: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: THEME.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalSection: {
    color: THEME.textMuted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.2,
    marginTop: 6,
    marginBottom: 8,
  },
  goalRow: {
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 16,
    padding: 13,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  goalRowTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  goalTitleWrap: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  goalTitle: { color: THEME.textPrimary, fontSize: 14, fontWeight: '800' },
  goalXp: { ...TABULAR_NUMS, color: THEME.gold, fontSize: 12, fontWeight: '800' },
  goalDesc: { color: THEME.textMuted, fontSize: 12, marginTop: 4 },
  goalProgressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 9,
  },
  goalCount: {
    ...TABULAR_NUMS,
    color: THEME.textSecondary,
    fontSize: 11,
    fontWeight: '700',
  },
  secretHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
  },
  secretCount: {
    ...TABULAR_NUMS,
    color: THEME.gold,
    fontSize: 11,
    fontWeight: '800',
  },
  secretCard: {
    backgroundColor: THEME.goldTint,
    borderRadius: 16,
    padding: 13,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: 'rgba(255, 209, 102, 0.34)',
  },
  secretTop: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  secretTitle: { flex: 1, color: THEME.gold, fontSize: 14, fontWeight: '900' },
  secretXp: { ...TABULAR_NUMS, color: THEME.gold, fontSize: 12, fontWeight: '800' },
  secretSub: { color: THEME.textPrimary, fontSize: 12, fontWeight: '700', marginTop: 4 },
  secretQuote: {
    color: THEME.textSecondary,
    fontSize: 11,
    fontStyle: 'italic',
    marginTop: 4,
  },
  secretMysteryBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  secretMysteryText: {
    flex: 1,
    color: THEME.textMuted,
    fontSize: 12,
    lineHeight: 18,
  },
});
