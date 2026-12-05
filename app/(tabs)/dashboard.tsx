import { useState, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  FlatList,
  Modal,
  ScrollView,
  StyleSheet,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  Download,
  Flame,
  Lock,
  Plus,
  Radio,
  Receipt,
  ScanLine,
  Sparkles,
  Trophy,
  Users,
  Wallet,
  X,
} from 'lucide-react-native';
import { CATEGORIES, CATEGORY_MAP } from '../../src/constants/categories';
import {
  getCategorySummary,
  getCategorySummaryForRange,
  getCategorySummarySince,
  getDailySpendHeatmap,
  getRecentExpenses,
  type CategorySummaryRow,
  type DailySpendRow,
} from '../../src/db/expensesRepo';
import {
  getGlobalLedgerSummary,
  getPendingConfirmations,
  resolveFriendSplitClaim,
  type GlobalLedgerSummary,
  type PendingConfirmationRow,
} from '../../src/db/splitsRepo';
import {
  getGoalsSnapshot,
  recordAppCheckinAndEvaluate,
  type GoalsSnapshot,
} from '../../src/services/achievementsEngine';
import { exportExpensesToCsv } from '../../src/services/csvExport';
import { GTA6_QUOTES, evaluateUserPersona } from '../../src/services/vicePersona';
import { useViceFeedback } from '../../src/context/ViceFeedbackContext';
import { showNotice } from '../../src/utils/dialogs';
import {
  formatShortDate,
  getLocalMonthUtcRange,
  getLocalWeekStartUtc,
} from '../../src/utils/dateUtils';
import type { Expense } from '../../src/types/models';
import { useAuth } from '../../src/context/AuthContext';
import { useTheme, useThemedStyles } from '../../src/context/ThemeContext';
import {
  hardShadow,
  MONO_FONT,
  TABULAR_NUMS,
  formatINR,
  type AppTheme,
} from '../../src/theme/theme';
import { CategoryIcon } from '../../src/components/ui/CategoryIcon';
import { SpendDonutChart } from '../../src/components/ui/SpendDonutChart';
import { SpendHeatmap } from '../../src/components/ui/SpendHeatmap';
import { EmptyState } from '../../src/components/ui/EmptyState';
import {
  AnimatedBar,
  AnimatedCounter,
  AnimatedSwap,
  FadeSlideIn,
  PulseBeacon,
  SpringButton,
} from '../../src/components/ui/Motion';
import { ViceCardArt, ViceGlassCard, ViceScreen } from '../../src/components/ui/ViceArt';

type TimeFilter = 'week' | 'month' | 'all';

const FILTERS: { key: TimeFilter; label: string }[] = [
  { key: 'week', label: '7D' },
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
  const isWide = width >= 900;
  const isUltraWide = width >= 1120;
  const { user } = useAuth();
  const { theme: THEME, getCatTheme } = useTheme();
  const styles = useThemedStyles(createStyles);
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
  const [heatmap, setHeatmap] = useState<DailySpendRow[]>([]);
  const [pendingClaims, setPendingClaims] = useState<PendingConfirmationRow[]>([]);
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

    const [cats, rec, globalLedger, dailyRows, claims] = await Promise.all([
      summaryPromise,
      getRecentExpenses(6),
      getGlobalLedgerSummary(),
      getDailySpendHeatmap(84),
      getPendingConfirmations(),
    ]);
    setSummaries(cats);
    setRecent(rec);
    setLedger(globalLedger);
    setHeatmap(dailyRows);
    setPendingClaims(claims);

    const unlocked = await recordAppCheckinAndEvaluate({
      justCheckedDuesIOwe: globalLedger.iOweTotal,
    });
    if (unlocked.length > 0) celebrateSecrets(unlocked);
    const snap = await getGoalsSnapshot();
    setGoals(snap);
  }, [celebrateSecrets, filter]);

  const handleResolveClaim = useCallback(
    async (claim: PendingConfirmationRow, approve: boolean) => {
      const { createdAt } = await resolveFriendSplitClaim(
        claim.expense_id,
        claim.friend_id,
        approve,
        user?.id ?? null,
      );
      if (approve) {
        const unlocked = await recordAppCheckinAndEvaluate({
          justSettledCreatedAt: createdAt,
        });
        if (unlocked.length > 0) celebrateSecrets(unlocked);
      }
      void loadData();
    },
    [celebrateSecrets, loadData],
  );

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
    const catTheme = getCatTheme(c.key);
    return {
      key: c.key,
      label: c.label,
      color: catTheme.color,
      bg: catTheme.bg,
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
        ? THEME.yellow
        : persona.tone === 'teal'
          ? THEME.mint
          : THEME.violet;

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
          initialNumToRender={8}
          maxToRenderPerBatch={8}
          windowSize={5}
          removeClippedSubviews={Platform.OS !== 'web'}
          ListHeaderComponent={
            <>
              {/* ═══ ZONE 1: Asymmetric Pretty-Brutalist Hero Grid ═══ */}
              <View style={[styles.bentoRow, isWide && styles.bentoRowWide]}>
                {/* Left: Brutalist Hero Ledger Statement Card */}
                <FadeSlideIn delay={0} style={isWide ? styles.heroLeft : undefined}>
                  <View
                    style={[
                      styles.heroStatementCard,
                      hardShadow('lg', THEME.yellow),
                    ]}
                  >
                    <ViceCardArt />

                    <View style={styles.statusRow}>
                      <TouchableOpacity
                        style={styles.statusLeft}
                        onPress={() => router.push(user ? '/(tabs)/settings' : '/auth')}
                      >
                        <PulseBeacon color={THEME.mint} size={5} />
                        <Text style={styles.statusMono}>
                          {user
                            ? `@${user.username.toUpperCase()} · ${user.auth_provider.toUpperCase()}`
                            : 'GUEST LEDGER · TAP TO SIGN IN'}
                        </Text>
                      </TouchableOpacity>
                      <SpringButton onPress={() => void triggerViceTap()}>
                        <View style={[styles.viceTag, hardShadow('sm', THEME.ctaBorder)]}>
                          <Sparkles size={11} color={THEME.yellowInk} />
                          <Text style={styles.viceTagText}>LEONIDA EDITION</Text>
                        </View>
                      </SpringButton>
                    </View>

                    <Text style={[styles.heroHeadline, isWide && styles.heroHeadlineWide]}>
                      Spend sharp.{'\n'}
                      <Text style={styles.heroHeadlineMuted}>Split without drama.</Text>
                    </Text>

                    {/* Spend Readout + Inline Timeframe Toggle */}
                    <View style={styles.spendBox}>
                      <View style={styles.spendTopRow}>
                        <Text style={styles.spendOverline}>
                          TOTAL SPEND · {totalTxns} {totalTxns === 1 ? 'TXN' : 'TXNS'}
                        </Text>
                        <View style={styles.filterBar}>
                          {FILTERS.map((f) => {
                            const active = filter === f.key;
                            return (
                              <SpringButton
                                key={f.key}
                                onPress={() => setFilter(f.key)}
                                scaleTo={0.95}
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

                      <AnimatedCounter
                        value={grandTotal}
                        formatter={(v) => formatINR(v)}
                        style={styles.heroAmount}
                      />
                    </View>

                    {/* Bottom Action Strip */}
                    <View style={styles.heroActionsRow}>
                      <SpringButton onPress={() => router.navigate('/(tabs)/add-expense')}>
                        <View style={[styles.ctaLime, hardShadow('sm', THEME.textPrimary)]}>
                          <Plus size={15} color={THEME.yellowInk} strokeWidth={2.8} />
                          <Text style={styles.ctaLimeText}>Log Expense</Text>
                        </View>
                      </SpringButton>

                      <SpringButton onPress={() => router.navigate('/(tabs)/groups')}>
                        <View style={[styles.ctaDark, hardShadow('sm', '#32323A')]}>
                          <Users size={15} color={THEME.textPrimary} />
                          <Text style={styles.ctaDarkText}>Squad & Dues</Text>
                        </View>
                      </SpringButton>

                      <SpringButton onPress={() => router.navigate('/(tabs)/settings')}>
                        <View style={styles.ctaGhost}>
                          <ScanLine size={14} color={THEME.mint} />
                          <Text style={styles.ctaGhostText}>SMS Lab</Text>
                        </View>
                      </SpringButton>
                    </View>
                  </View>
                </FadeSlideIn>

                {/* Right: Squad Pulse Card + Vice Rank Goals Card */}
                <View style={isWide ? styles.heroRight : undefined}>
                  <FadeSlideIn delay={50}>
                    <View
                      style={[
                        styles.squadCard,
                        hardShadow('md', THEME.violet),
                      ]}
                    >
                      <View style={styles.squadTopRow}>
                        <Text style={styles.squadOverline}>SQUAD PULSE</Text>
                        <SpringButton onPress={() => router.navigate('/(tabs)/groups')}>
                          <View
                            style={[
                              styles.personaPill,
                              { borderColor: personaAccent },
                            ]}
                          >
                            <Wallet size={12} color={personaAccent} />
                            <Text style={[styles.personaText, { color: personaAccent }]}>
                              {persona.badge}
                            </Text>
                            <ArrowRight size={11} color={personaAccent} />
                          </View>
                        </SpringButton>
                      </View>

                      <View style={styles.ledgerPair}>
                        <View style={styles.ledgerCol}>
                          <Text style={styles.ledgerCap}>OWED TO YOU</Text>
                          <AnimatedCounter
                            value={ledger.owedToMeTotal}
                            formatter={(v) => formatINR(v)}
                            style={[styles.ledgerAmt, { color: THEME.mint }]}
                          />
                        </View>
                        <View style={styles.ledgerDivider} />
                        <View style={styles.ledgerCol}>
                          <Text style={styles.ledgerCap}>YOU OWE</Text>
                          <AnimatedCounter
                            value={ledger.iOweTotal}
                            formatter={(v) => formatINR(v)}
                            style={[
                              styles.ledgerAmt,
                              {
                                color:
                                  ledger.iOweTotal > 0
                                    ? THEME.sunsetOrange
                                    : THEME.textSecondary,
                              },
                            ]}
                          />
                        </View>
                      </View>

                      {/* GTA 6 Radio Ticker */}
                      <SpringButton
                        onPress={() => setQuoteIdx((i) => i + 1)}
                        scaleTo={0.985}
                        style={{ marginTop: 12 }}
                      >
                        <View style={styles.quoteBox}>
                          <AnimatedSwap swapKey={quoteIdx}>
                            <View style={styles.quoteTop}>
                              <View style={styles.quoteLive}>
                                <Radio size={11} color={THEME.yellow} />
                                <Text style={styles.quoteTag}>{currentQuote.tag}</Text>
                              </View>
                              <Text style={styles.quoteSpeaker}>
                                {currentQuote.speaker} · Tap
                              </Text>
                            </View>
                            <Text style={styles.quoteText}>{currentQuote.quote}</Text>
                          </AnimatedSwap>
                        </View>
                      </SpringButton>
                    </View>
                  </FadeSlideIn>

                  {goals && (
                    <FadeSlideIn delay={90} style={{ marginTop: 14 }}>
                      <SpringButton onPress={() => setShowTrophies(true)} scaleTo={0.985}>
                        <ViceGlassCard style={styles.goalsCard}>
                          <View style={styles.goalsTopRow}>
                            <View style={styles.rankGroup}>
                              <View style={styles.trophyBox}>
                                <Trophy size={16} color={THEME.yellowInk} strokeWidth={2.5} />
                              </View>
                              <View>
                                <Text style={styles.goalsOverline}>VICE RANK</Text>
                                <Text style={styles.rankTitle}>{goals.rankTitle}</Text>
                              </View>
                            </View>

                            <View style={styles.streakBadge}>
                              <Flame size={13} color={THEME.sunsetOrange} />
                              <Text style={styles.streakText}>{goals.streakDays}d</Text>
                            </View>
                          </View>

                          <View style={styles.xpWrap}>
                            <View style={styles.xpHeaderRow}>
                              <Text style={styles.xpVal}>
                                {goals.respectXp}{' '}
                                <Text style={styles.xpDenom}>
                                  / {goals.nextRankXp} Respect
                                </Text>
                              </Text>
                              <Text style={styles.xpPct}>{rankPct}%</Text>
                            </View>
                            <AnimatedBar
                              percent={rankPct}
                              color={THEME.yellow}
                              height={6}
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
                                    g.completed && { color: THEME.mint },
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
                            <ChevronRight size={15} color={THEME.yellow} />
                          </View>
                        </ViceGlassCard>
                      </SpringButton>
                    </FadeSlideIn>
                  )}
                </View>
              </View>

              {/* ═══ ZONE 2: Analytics Trio (Donut + Categories + Spend Pulse Heatmap) ═══ */}
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>ANALYTICS & PULSE</Text>
                <Text style={styles.sectionHint}>Tap categories or heatmap cells</Text>
              </View>

              <View
                style={[
                  styles.analyticsRow,
                  isWide && styles.analyticsRowWide,
                ]}
              >
                <FadeSlideIn
                  delay={120}
                  style={isUltraWide ? styles.donutColWide : isWide ? styles.donutCol : undefined}
                >
                  <ViceGlassCard style={styles.breakdownCard}>
                    <View style={styles.cardHeaderRow}>
                      <View>
                        <Text style={styles.cardTitle}>Spend Breakdown</Text>
                        <Text style={styles.cardSubHint}>Tap any slice to focus</Text>
                      </View>
                      <View style={styles.periodPill}>
                        <Text style={styles.cardCaption}>
                          {filter === 'week'
                            ? 'LAST 7D'
                            : filter === 'month'
                              ? 'THIS MONTH'
                              : 'LIFETIME'}
                        </Text>
                      </View>
                    </View>
                    <SpendDonutChart items={donutItems} total={grandTotal} />
                  </ViceGlassCard>
                </FadeSlideIn>

                <FadeSlideIn
                  delay={150}
                  style={isUltraWide ? styles.catsColWide : isWide ? styles.catsCol : undefined}
                >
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
                              <View
                                style={[
                                  styles.catTopAccent,
                                  { backgroundColor: c.color },
                                ]}
                              />
                              <View style={styles.catTopRow}>
                                <CategoryIcon category={c.key} size="sm" />
                                <ArrowRight size={14} color={THEME.textMuted} />
                              </View>

                              <Text style={styles.catLabel}>{c.label}</Text>
                              <Text style={styles.catAmount}>{formatINR(c.total)}</Text>

                              <View style={styles.catBottomMeta}>
                                <Text style={styles.catCount}>
                                  {c.count} txn{c.count !== 1 ? 's' : ''}
                                </Text>
                                <Text style={[styles.catPct, { color: c.color }]}>
                                  {pct}%
                                </Text>
                              </View>

                              <AnimatedBar percent={pct} color={c.color} height={5} />
                            </ViceGlassCard>
                          </SpringButton>
                        </View>
                      );
                    })}
                  </View>
                </FadeSlideIn>

                <FadeSlideIn
                  delay={180}
                  style={isUltraWide ? styles.heatmapColWide : undefined}
                >
                  <SpendHeatmap data={heatmap} />
                </FadeSlideIn>
              </View>

              {pendingClaims.length > 0 ? (
                <View style={styles.claimsCard}>
                  <View style={styles.sectionHeader}>
                    <Text style={styles.sectionTitle}>PAYMENT CONFIRMATIONS</Text>
                    <Text style={styles.sectionHint}>
                      {pendingClaims.length} awaiting creator approval
                    </Text>
                  </View>
                  {pendingClaims.map((c) => (
                    <View
                      key={`${c.expense_id}-${c.friend_id}`}
                      style={styles.claimRow}
                    >
                      <TouchableOpacity
                        style={{ flex: 1 }}
                        onPress={() =>
                          router.push(`/expense/${c.expense_id}` as `/expense/${string}`)
                        }
                      >
                        <Text style={styles.claimTitle} numberOfLines={1}>
                          {c.friend_name} marked {formatINR(c.total_owed)} paid
                        </Text>
                        <Text style={styles.claimSub} numberOfLines={1}>
                          {c.merchant}
                          {c.claimed_by_label ? ` · ${c.claimed_by_label}` : ''}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.claimConfirmBtn}
                        onPress={() => void handleResolveClaim(c, true)}
                      >
                        <Check size={13} color={THEME.mintInk} />
                        <Text style={styles.claimConfirmText}>Confirm</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.claimDeclineBtn}
                        onPress={() => void handleResolveClaim(c, false)}
                      >
                        <X size={13} color={THEME.danger} />
                      </TouchableOpacity>
                    </View>
                  ))}
                </View>
              ) : null}

              {/* ═══ ZONE 3: Quick Utilities (Aimg-inspired Open > cards) ═══ */}
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>QUICK UTILITIES</Text>
                <Text style={styles.sectionHint}>1-tap local tools</Text>
              </View>
              <View style={styles.toolsGrid}>
                <View style={styles.toolCell}>
                  <SpringButton onPress={() => router.navigate('/(tabs)/add-expense')}>
                    <ViceGlassCard style={styles.toolCard}>
                      <View>
                        <Text style={styles.toolTitle}>Itemize & Scan</Text>
                        <Text style={styles.toolSub}>
                          OCR receipt extraction or line-by-line split.
                        </Text>
                      </View>
                      <View style={styles.toolBottom}>
                        <View style={[styles.toolIcon, { backgroundColor: THEME.yellow }]}>
                          <Plus size={15} color={THEME.yellowInk} strokeWidth={2.6} />
                        </View>
                        <View style={styles.openPill}>
                          <Text style={styles.openPillText}>Open</Text>
                          <ChevronRight size={12} color={THEME.textSecondary} />
                        </View>
                      </View>
                    </ViceGlassCard>
                  </SpringButton>
                </View>

                <View style={styles.toolCell}>
                  <SpringButton onPress={() => router.navigate('/(tabs)/groups')}>
                    <ViceGlassCard style={styles.toolCard}>
                      <View>
                        <Text style={styles.toolTitle}>Squad Ledger</Text>
                        <Text style={styles.toolSub}>
                          Group balances, net dues & Gen-Z roasts.
                        </Text>
                      </View>
                      <View style={styles.toolBottom}>
                        <View style={[styles.toolIcon, { backgroundColor: THEME.violet }]}>
                          <Users size={15} color="#FAF7F0" strokeWidth={2.4} />
                        </View>
                        <View style={styles.openPill}>
                          <Text style={styles.openPillText}>Open</Text>
                          <ChevronRight size={12} color={THEME.textSecondary} />
                        </View>
                      </View>
                    </ViceGlassCard>
                  </SpringButton>
                </View>

                <View style={styles.toolCell}>
                  <SpringButton
                    onPress={() => {
                      void exportExpensesToCsv().then((res) => {
                        if (res.exported && Platform.OS === 'web') {
                          showNotice('CSV Exported', res.message);
                        } else if (!res.exported) {
                          showNotice('Export Notice', res.message);
                        }
                      });
                    }}
                  >
                    <ViceGlassCard style={styles.toolCard}>
                      <View>
                        <Text style={styles.toolTitle}>Export CSV</Text>
                        <Text style={styles.toolSub}>
                          Download full local SQLite ledger as CSV.
                        </Text>
                      </View>
                      <View style={styles.toolBottom}>
                        <View style={[styles.toolIcon, { backgroundColor: THEME.mint }]}>
                          <Download size={15} color={THEME.mintInk} strokeWidth={2.4} />
                        </View>
                        <View style={styles.openPill}>
                          <Text style={styles.openPillText}>Open</Text>
                          <ChevronRight size={12} color={THEME.textSecondary} />
                        </View>
                      </View>
                    </ViceGlassCard>
                  </SpringButton>
                </View>

                <View style={styles.toolCell}>
                  <SpringButton onPress={() => setShowTrophies(true)}>
                    <ViceGlassCard style={styles.toolCard}>
                      <View>
                        <Text style={styles.toolTitle}>Secret Trophies</Text>
                        <Text style={styles.toolSub}>
                          Daily missions, Respect XP & hidden unlocks.
                        </Text>
                      </View>
                      <View style={styles.toolBottom}>
                        <View style={[styles.toolIcon, { backgroundColor: THEME.sunsetOrange }]}>
                          <Trophy size={15} color="#FAF7F0" strokeWidth={2.4} />
                        </View>
                        <View style={styles.openPill}>
                          <Text style={styles.openPillText}>Open</Text>
                          <ChevronRight size={12} color={THEME.textSecondary} />
                        </View>
                      </View>
                    </ViceGlassCard>
                  </SpringButton>
                </View>
              </View>

              {/* ═══ Recent Activity Header ═══ */}
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>RECENT ACTIVITY</Text>
                <SpringButton onPress={() => router.navigate('/(tabs)/add-expense')}>
                  <View style={[styles.quickAddBtn, hardShadow('sm', THEME.ctaBorder)]}>
                    <Plus size={12} color={THEME.yellowInk} strokeWidth={2.8} />
                    <Text style={styles.quickAddText}>New Drop</Text>
                  </View>
                </SpringButton>
              </View>
              {recent.length === 0 && (
                <EmptyState
                  icon={<Receipt size={24} color={THEME.yellow} />}
                  title="No expenses recorded yet"
                  subtitle="Track manual spends, scan bills, or capture UPI alerts."
                  ctaLabel="Add Expense"
                  onCtaPress={() => router.navigate('/(tabs)/add-expense')}
                />
              )}
            </>
          }
          renderItem={({ item, index }) => (
            <FadeSlideIn delay={Math.min(200, 100 + index * 25)} distance={8}>
              <RecentRow
                expense={item}
                onPress={() =>
                  router.push(`/expense/${item.id}` as `/expense/${string}`)
                }
              />
            </FadeSlideIn>
          )}
        />

        {/* ═══ Missions & Trophies Modal ═══ */}
        <Modal
          visible={showTrophies}
          transparent
          animationType="fade"
          onRequestClose={() => setShowTrophies(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={[styles.modalSheet, hardShadow('lg', THEME.yellow)]}>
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
                  <X size={18} color={THEME.textPrimary} />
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
                            color={g.completed ? THEME.mint : THEME.textMuted}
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
                            color={g.completed ? THEME.mint : THEME.yellow}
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
                        <Trophy size={15} color={THEME.yellowInk} />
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
  const { theme: THEME, getCatTheme } = useTheme();
  const styles = useThemedStyles(createStyles);
  const cat = CATEGORY_MAP[expense.category];
  const catTheme = getCatTheme(expense.category);
  const badgeText =
    expense.app_name || SOURCE_LABELS[expense.source] || expense.source;

  return (
    <SpringButton onPress={onPress} scaleTo={0.99}>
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
          <ChevronRight size={15} color={THEME.textMuted} />
        </View>
      </ViceGlassCard>
    </SpringButton>
  );
}

const createStyles = (THEME: AppTheme) =>
  StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  content: {
    padding: 20,
    paddingBottom: 44,
    maxWidth: 1220,
    width: '100%',
    alignSelf: 'center',
  },

  bentoRow: { flexDirection: 'column', gap: 16 },
  bentoRowWide: { flexDirection: 'row', alignItems: 'stretch' },
  heroLeft: { flex: 1.2 },
  heroRight: { flex: 0.9 },

  /* Hero Statement Brutalist Card */
  heroStatementCard: {
    flex: 1,
    backgroundColor: THEME.surface,
    borderRadius: 16,
    padding: 20,
    borderWidth: 2,
    borderColor: THEME.borderCrisp,
    overflow: 'hidden',
    justifyContent: 'space-between',
  },
  statusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  statusLeft: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusMono: {
    fontFamily: MONO_FONT,
    color: THEME.textMuted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
  },
  viceTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: THEME.yellow,
    borderRadius: 99,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderWidth: 1.5,
    borderColor: THEME.ctaBorder,
  },
  viceTagText: {
    fontFamily: MONO_FONT,
    color: THEME.yellowInk,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  heroHeadline: {
    color: THEME.textPrimary,
    fontSize: 30,
    fontWeight: '900',
    lineHeight: 36,
    letterSpacing: -1.1,
    marginTop: 16,
  },
  heroHeadlineWide: {
    fontSize: 40,
    lineHeight: 46,
    letterSpacing: -1.6,
  },
  heroHeadlineMuted: {
    color: THEME.textMuted,
    fontWeight: '800',
  },
  spendBox: {
    marginTop: 18,
    backgroundColor: THEME.field,
    borderRadius: 12,
    padding: 16,
    borderWidth: 1.5,
    borderColor: THEME.border,
  },
  spendTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  spendOverline: {
    fontFamily: MONO_FONT,
    color: THEME.textSecondary,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1.1,
  },
  filterBar: {
    flexDirection: 'row',
    backgroundColor: THEME.surface,
    borderRadius: 8,
    padding: 2,
    borderWidth: 1,
    borderColor: THEME.border,
    gap: 2,
  },
  filterPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6 },
  filterPillActive: { backgroundColor: THEME.yellow },
  filterPillText: { color: THEME.textMuted, fontSize: 11, fontWeight: '800' },
  filterPillTextActive: { color: THEME.yellowInk, fontWeight: '900' },
  heroAmount: {
    ...TABULAR_NUMS,
    color: THEME.yellow,
    fontSize: 44,
    fontWeight: '900',
    marginTop: 8,
    letterSpacing: -1.5,
  },
  heroActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 18,
  },
  ctaLime: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: THEME.yellow,
    borderRadius: 8,
    paddingHorizontal: 15,
    paddingVertical: 10,
    borderWidth: 1.5,
    borderColor: THEME.ctaBorder,
  },
  ctaLimeText: { color: THEME.yellowInk, fontSize: 13, fontWeight: '900' },
  ctaDark: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: THEME.field,
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1.5,
    borderColor: THEME.borderCrisp,
  },
  ctaDarkText: { color: THEME.textPrimary, fontSize: 13, fontWeight: '800' },
  ctaGhost: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: THEME.field,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  ctaGhostText: { color: THEME.mint, fontSize: 12, fontWeight: '800' },

  /* Squad Pulse Brutalist Card */
  squadCard: {
    backgroundColor: THEME.surface,
    borderRadius: 14,
    padding: 16,
    borderWidth: 2,
    borderColor: THEME.violet,
  },
  squadTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  squadOverline: {
    fontFamily: MONO_FONT,
    color: THEME.violet,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1.1,
  },
  personaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: THEME.field,
    borderRadius: 99,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderWidth: 1.5,
  },
  personaText: { fontSize: 11, fontWeight: '900' },
  ledgerPair: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 14,
    gap: 12,
  },
  ledgerCol: { flex: 1 },
  ledgerDivider: { width: 1, height: 32, backgroundColor: THEME.border },
  ledgerCap: {
    fontFamily: MONO_FONT,
    color: THEME.textMuted,
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 1,
  },
  ledgerAmt: {
    ...TABULAR_NUMS,
    fontSize: 22,
    fontWeight: '900',
    marginTop: 3,
    letterSpacing: -0.5,
  },

  quoteBox: {
    backgroundColor: THEME.field,
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  quoteTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  quoteLive: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  quoteTag: {
    fontFamily: MONO_FONT,
    color: THEME.yellow,
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 1,
  },
  quoteSpeaker: { color: THEME.textMuted, fontSize: 10, fontWeight: '700' },
  quoteText: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 18,
    fontStyle: 'italic',
  },

  /* Goals Card */
  goalsCard: { padding: 16 },
  goalsTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  rankGroup: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  trophyBox: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: THEME.yellow,
    borderWidth: 1.5,
    borderColor: THEME.ctaBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  goalsOverline: {
    fontFamily: MONO_FONT,
    color: THEME.textMuted,
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 1,
  },
  rankTitle: { color: THEME.textPrimary, fontSize: 15, fontWeight: '900' },
  streakBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: THEME.field,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: THEME.sunsetOrange,
  },
  streakText: {
    ...TABULAR_NUMS,
    fontFamily: MONO_FONT,
    color: THEME.sunsetOrange,
    fontSize: 12,
    fontWeight: '900',
  },
  xpWrap: { marginTop: 12, gap: 6 },
  xpHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  xpVal: { ...TABULAR_NUMS, color: THEME.textPrimary, fontSize: 12, fontWeight: '800' },
  xpDenom: { color: THEME.textMuted, fontWeight: '600' },
  xpPct: { ...TABULAR_NUMS, fontFamily: MONO_FONT, color: THEME.yellow, fontSize: 11, fontWeight: '900' },
  goalMiniRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 },
  goalChip: {
    backgroundColor: THEME.field,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  goalChipDone: { borderColor: THEME.mint, backgroundColor: THEME.tealTint },
  goalChipText: { color: THEME.textSecondary, fontSize: 11, fontWeight: '700' },
  goalsFooter: {
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: THEME.border,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  goalsFooterText: { color: THEME.textSecondary, fontSize: 11, fontWeight: '700' },

  /* Analytics Trio */
  analyticsRow: { flexDirection: 'column', gap: 14 },
  analyticsRowWide: { flexDirection: 'row', alignItems: 'stretch', flexWrap: 'wrap' },
  donutCol: { flex: 0.9 },
  catsCol: { flex: 1.1 },
  donutColWide: { flex: 0.92, minWidth: 280 },
  catsColWide: { flex: 1.08, minWidth: 320 },
  heatmapColWide: { flex: 1.0, minWidth: 320 },

  breakdownCard: { padding: 18, justifyContent: 'space-between', flex: 1 },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  cardTitle: { color: THEME.textPrimary, fontSize: 16, fontWeight: '900' },
  cardSubHint: { color: THEME.textMuted, fontSize: 11, marginTop: 2 },
  periodPill: {
    backgroundColor: THEME.field,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  cardCaption: {
    fontFamily: MONO_FONT,
    color: THEME.textSecondary,
    fontSize: 10,
    fontWeight: '900',
  },

  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 24,
    marginBottom: 10,
  },
  sectionTitle: {
    fontFamily: MONO_FONT,
    color: THEME.textPrimary,
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1.2,
  },
  sectionHint: { color: THEME.textMuted, fontSize: 11, fontWeight: '600' },
  claimsCard: {
    backgroundColor: THEME.surface,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    padding: 14,
    marginBottom: 16,
    gap: 10,
  },
  claimRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: THEME.border,
  },
  claimTitle: { color: THEME.textPrimary, fontSize: 13, fontWeight: '800' },
  claimSub: { color: THEME.textMuted, fontSize: 11, marginTop: 2 },
  claimConfirmBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: THEME.success,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
  },
  claimConfirmText: { color: THEME.mintInk, fontSize: 11, fontWeight: '800' },
  claimDeclineBtn: {
    backgroundColor: THEME.dangerBg,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 9,
  },
  quickAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: THEME.yellow,
    borderRadius: 7,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 1.5,
    borderColor: THEME.ctaBorder,
  },
  quickAddText: { color: THEME.yellowInk, fontSize: 11, fontWeight: '900' },

  catGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  catCellWrap: { width: '48.2%', flexGrow: 1 },
  catCard: { padding: 14, overflow: 'hidden' },
  catTopAccent: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 3,
  },
  catTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 2 },
  catLabel: { color: THEME.textSecondary, fontSize: 12, fontWeight: '700', marginTop: 10 },
  catAmount: {
    ...TABULAR_NUMS,
    color: THEME.textPrimary,
    fontSize: 20,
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
  catCount: { color: THEME.textMuted, fontSize: 11, fontWeight: '700' },
  catPct: { ...TABULAR_NUMS, fontFamily: MONO_FONT, fontSize: 11, fontWeight: '900' },

  /* Quick Utilities (Aimg-inspired Open > cards) */
  toolsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  toolCell: { width: '23.8%', minWidth: 220, flexGrow: 1 },
  toolCard: {
    justifyContent: 'space-between',
    padding: 16,
    minHeight: 124,
    gap: 16,
  },
  toolBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  toolIcon: {
    width: 32,
    height: 32,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: THEME.ctaBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  openPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 99,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  openPillText: { color: THEME.textPrimary, fontSize: 11, fontWeight: '700' },
  toolTitle: { color: THEME.textPrimary, fontSize: 14, fontWeight: '800' },
  toolSub: { color: THEME.textMuted, fontSize: 12, lineHeight: 17, marginTop: 4 },

  /* Recent Activity */
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    marginBottom: 9,
    gap: 12,
  },
  rowMid: { flex: 1 },
  rowMerchant: { color: THEME.textPrimary, fontSize: 14, fontWeight: '800' },
  rowMeta: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 4 },
  rowBadge: {
    backgroundColor: THEME.field,
    borderRadius: 5,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  rowBadgeText: { color: THEME.textSecondary, fontSize: 10, fontWeight: '700' },
  rowCat: { fontSize: 11, fontWeight: '800' },
  rowDate: { color: THEME.textMuted, fontSize: 11 },
  rowRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  rowAmount: { ...TABULAR_NUMS, color: THEME.textPrimary, fontSize: 15, fontWeight: '900' },

  /* Trophies Modal */
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(10, 10, 12, 0.82)',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  modalSheet: {
    backgroundColor: THEME.surface,
    borderRadius: 14,
    padding: 20,
    maxWidth: 560,
    width: '100%',
    alignSelf: 'center',
    borderWidth: 2,
    borderColor: THEME.borderCrisp,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  modalTitle: { color: THEME.textPrimary, fontSize: 19, fontWeight: '900' },
  modalSub: { color: THEME.yellow, fontSize: 12, fontWeight: '800', marginTop: 2 },
  modalClose: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalSection: {
    fontFamily: MONO_FONT,
    color: THEME.textMuted,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1.2,
    marginTop: 6,
    marginBottom: 8,
  },
  goalRow: {
    backgroundColor: THEME.field,
    borderRadius: 10,
    padding: 13,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  goalRowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  goalTitleWrap: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  goalTitle: { color: THEME.textPrimary, fontSize: 14, fontWeight: '800' },
  goalXp: { ...TABULAR_NUMS, fontFamily: MONO_FONT, color: THEME.yellow, fontSize: 12, fontWeight: '900' },
  goalDesc: { color: THEME.textMuted, fontSize: 12, marginTop: 4 },
  goalProgressRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 9 },
  goalCount: { ...TABULAR_NUMS, color: THEME.textSecondary, fontSize: 11, fontWeight: '800' },
  secretHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 10 },
  secretCount: { ...TABULAR_NUMS, fontFamily: MONO_FONT, color: THEME.yellow, fontSize: 11, fontWeight: '900' },
  secretCard: {
    backgroundColor: THEME.yellow,
    borderRadius: 10,
    padding: 13,
    marginBottom: 8,
    borderWidth: 1.5,
    borderColor: THEME.ctaBorder,
  },
  secretTop: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  secretTitle: { flex: 1, color: THEME.yellowInk, fontSize: 14, fontWeight: '900' },
  secretXp: { ...TABULAR_NUMS, fontFamily: MONO_FONT, color: THEME.yellowInk, fontSize: 12, fontWeight: '900' },
  secretSub: { color: THEME.yellowInk, opacity: 0.9, fontSize: 12, fontWeight: '700', marginTop: 4 },
  secretQuote: { color: THEME.yellowInk, opacity: 0.78, fontSize: 11, fontStyle: 'italic', marginTop: 4 },
  secretMysteryBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: THEME.field,
    borderRadius: 10,
    padding: 14,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  secretMysteryText: { flex: 1, color: THEME.textMuted, fontSize: 12, lineHeight: 18 },
  });
