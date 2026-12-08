import { useCallback, useContext, useRef, useState } from 'react';
import { FlatList, Platform, Pressable, RefreshControl, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { ArrowDownLeft, ArrowUpRight, Bell, Calculator, CalendarDays, ChartNoAxesColumnIncreasing, ChevronRight, Plus, ReceiptText, RefreshCw, UserRoundPlus } from 'lucide-react-native';
import { CATEGORY_MAP } from '../../src/constants/categories';
import { getUrgentNotifications, onActivityChanged } from '../../src/db/activityRepo';
import { onLedgerChanged } from '../../src/db/dbClient';
import { getOutstandingBalances, getSpendingPage, getSpendingTotal, type SpendingExpense } from '../../src/db/spendingRepo';
import { getPendingConfirmations } from '../../src/db/splitsRepo';
import { CategoryIcon } from '../../src/components/ui/CategoryIcon';
import { LedgerAction, WorkspaceIcon, WorkspaceTitle, WORKSPACE_BREAKPOINT, WORKSPACE_WIDTH, type WorkspaceTone } from '../../src/components/ui/LedgerUI';
import { usePullRefresh } from '../../src/components/ui/usePullRefresh';
import { useAuth } from '../../src/context/AuthContext';
import { ExpenseAmountContext } from '../../src/context/ExpenseAmountContext';
import { useTheme, useThemedStyles } from '../../src/context/ThemeContext';
import { useViceFeedback } from '../../src/context/ViceFeedbackContext';
import { recordAppCheckinAndEvaluate } from '../../src/services/achievementsEngine';
import { onSyncChanged, syncWithSupabase } from '../../src/services/supabaseSync';
import { formatINR, type AppTheme } from '../../src/theme/theme';
import { formatShortDate, getLocalDateKey, getLocalMonthUtcRange } from '../../src/utils/dateUtils';

export default function DashboardScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const desktop = Platform.OS === 'web' && width >= WORKSPACE_BREAKPOINT;
  const { user } = useAuth();
  const { theme } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { openCalculator } = useContext(ExpenseAmountContext);
  const { celebrateSecrets } = useViceFeedback();
  const checkedDay = useRef('');
  const revision = useRef(0);
  const [snapshot, setOverview] = useState<{
    userId: number | null; spending: number; balances: Awaited<ReturnType<typeof getOutstandingBalances>>;
    pending: number; recent: SpendingExpense[];
  }>();
  const [loadFailed, setLoadFailed] = useState(false);
  const userId = user?.id ?? null;
  const overview = snapshot?.userId === userId ? snapshot : undefined;

  const load = useCallback(async () => {
    const generation = ++revision.current;
    const [spending, balances, recent, requests, payments] = await Promise.all([
      getSpendingTotal(getLocalMonthUtcRange()), getOutstandingBalances(), getSpendingPage({ limit: 6 }),
      getUrgentNotifications(), getPendingConfirmations(userId),
    ]);
    if (generation !== revision.current) return;
    setOverview({
      userId,
      spending,
      balances,
      pending: requests.filter((request) => request.action_state === 'pending').length + payments.length,
      recent,
    });
    setLoadFailed(false);
  }, [userId]);

  useFocusEffect(useCallback(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reload = () => { void load().catch(() => setLoadFailed(true)); };
    const onChange = () => {
      clearTimeout(timer);
      timer = setTimeout(reload, 100);
    };
    reload();
    const checkin = setTimeout(() => {
      const day = `${userId ?? 'guest'}:${getLocalDateKey()}`;
      if (checkedDay.current === day) return;
      checkedDay.current = day;
      void recordAppCheckinAndEvaluate().then((unlocked) => {
        if (unlocked.length) celebrateSecrets(unlocked);
      }).catch(() => { checkedDay.current = ''; });
    }, 350);
    const unsubscribeLedger = onLedgerChanged(onChange);
    const unsubscribeActivity = onActivityChanged(onChange);
    const unsubscribeSync = onSyncChanged(onChange);
    return () => {
      revision.current++;
      clearTimeout(timer);
      clearTimeout(checkin);
      unsubscribeLedger();
      unsubscribeActivity();
      unsubscribeSync();
    };
  }, [celebrateSecrets, load, userId]));

  const { refresh, refreshing, webTouch } = usePullRefresh(load, user?.cloud_user_id ? syncWithSupabase : undefined);
  const money = (value?: number) => value === undefined ? '—' : formatINR(value);
  const balances = overview?.balances;
  const youOwe = balances ? formatINR(balances.owePaise / 100) : '—';
  const owedToYou = balances ? formatINR(balances.owedPaise / 100) : '—';
  const pendingOwe = balances?.pendingOwePaise ? `${formatINR(balances.pendingOwePaise / 100)} pending approval` : undefined;
  const pendingOwed = balances?.pendingOwedPaise ? `${formatINR(balances.pendingOwedPaise / 100)} pending approval` : undefined;
  const who = (direction: 'owe_paise' | 'owed_paise') => {
    const people = balances?.rows.filter((friend) => friend[direction] > 0) ?? [];
    if (!people.length) return undefined;
    return people.length === 1 ? people[0].friend_name : `${people[0].friend_name} +${people.length - 1} more`;
  };
  const owePeople = who('owe_paise');
  const owedPeople = who('owed_paise');
  const month = new Date().toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const add = () => router.navigate('/(tabs)/add-expense');
  const quickActions = [
    { title: 'Calculator', caption: 'Work out a bill or item price', Icon: Calculator, tone: 'accent' as WorkspaceTone, color: theme.primaryGlow, run: () => openCalculator() },
    { title: 'Spending insights', caption: 'See categories and trends', Icon: ChartNoAxesColumnIncreasing, tone: 'violet' as WorkspaceTone, color: theme.info, run: () => router.push('/insights') },
    { title: 'Find friends', caption: 'Search by phone or username', Icon: UserRoundPlus, tone: 'mint' as WorkspaceTone, color: theme.success, run: () => router.navigate({ pathname: '/(tabs)/groups', params: { view: 'friends' } }) },
  ];

  return (
    <FlatList
      style={styles.screen}
      contentContainerStyle={[styles.page, desktop && styles.widePage]}
      data={overview?.recent ?? []}
      keyExtractor={(expense) => String(expense.id)}
      {...webTouch}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
      ListHeaderComponent={(
        <View style={styles.header}>
          <WorkspaceTitle title="Overview">
            <View style={styles.headingControls}>
              <View style={styles.month}>
                <CalendarDays size={15} color={theme.textSecondary} />
                <Text style={styles.monthLabel}>{month}</Text>
              </View>
              {desktop && (
                <Pressable accessibilityRole="button" accessibilityLabel={refreshing ? 'Refreshing Home' : 'Refresh Home'}
                  disabled={refreshing} onPress={() => void refresh()} style={({ pressed }) => [styles.refreshButton, (pressed || refreshing) && styles.pressed]}>
                  <RefreshCw size={16} color={theme.textSecondary} />
                </Pressable>
              )}
            </View>
          </WorkspaceTitle>
          <View style={[styles.summary, desktop && styles.wideSummary]}>
            <Pressable
              accessibilityRole="button" accessibilityLabel="View your spending"
              accessibilityHint={`${money(overview?.spending)} this month`}
              onPress={() => router.push({ pathname: '/spending', params: { range: 'month' } })}
              style={({ pressed }) => [styles.spending, desktop && styles.wideSpending, pressed && styles.pressed]}
            >
              <LinearGradient colors={theme.mode === 'dark' ? ['#253023', '#171F19'] : ['#F0F2E1', '#E0E9D1']}
                start={{ x: 0.96, y: 0.1 }} end={{ x: 0.06, y: 0.92 }} style={StyleSheet.absoluteFill} />
              <View style={[styles.paperAccent, desktop && styles.widePaperAccent]} pointerEvents="none" accessible={false} aria-hidden>
                <View style={styles.paperBehind} />
                <View style={styles.paperFront}>
                  <ReceiptText size={desktop ? 25 : 19} color={theme.success} strokeWidth={1.7} />
                  <View style={styles.paperLine} />
                  <View style={styles.paperLineShort} />
                </View>
              </View>
              <Text style={styles.spendingLabel}>Spent this month</Text>
              <Text adjustsFontSizeToFit numberOfLines={1} style={[styles.spendingAmount, desktop && styles.wideAmount]}>{money(overview?.spending)}</Text>
              <Text style={styles.spendingCaption}>Your share of expenses</Text>
              <View style={styles.spendingLink}>
                <Text style={styles.headingLink}>View spending</Text>
                <ArrowUpRight size={16} color={theme.textPrimary} />
              </View>
            </Pressable>

            <View style={[styles.balanceCard, desktop && styles.wideBalanceCard]}>
              <Text accessibilityRole="header" style={styles.balanceTitle}>Open balances</Text>
              <View style={[styles.balances, desktop && styles.wideBalances]}>
                <Pressable accessibilityRole="button" accessibilityLabel="View what you owe" accessibilityHint={[youOwe, owePeople, pendingOwe].filter(Boolean).join(', ')}
                  style={({ pressed }) => [styles.balance, desktop && styles.wideBalance, pressed && styles.pressed]}
                  onPress={() => router.push({ pathname: '/spending', params: { view: 'owe' } })}>
                  <WorkspaceIcon color="coral"><ArrowUpRight size={18} color={theme.danger} /></WorkspaceIcon>
                  <View style={[styles.balanceText, desktop && styles.wideBalanceText]}>
                    <Text style={styles.balanceLabel}>You owe</Text>
                    <Text adjustsFontSizeToFit numberOfLines={1} style={styles.balanceAmount}>{youOwe}</Text>
                    {owePeople && <Text numberOfLines={1} style={styles.balanceLabel}>{owePeople}</Text>}
                    {pendingOwe && <Text style={styles.pendingBalance}>{pendingOwe}</Text>}
                  </View>
                  {desktop && <ChevronRight size={15} color={theme.textSecondary} />}
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel="View money owed to you" accessibilityHint={[owedToYou, owedPeople, pendingOwed].filter(Boolean).join(', ')}
                  style={({ pressed }) => [styles.balance, desktop && styles.wideBalance, pressed && styles.pressed]}
                  onPress={() => router.push({ pathname: '/spending', params: { view: 'owed' } })}>
                  <WorkspaceIcon color="mint"><ArrowDownLeft size={18} color={theme.success} /></WorkspaceIcon>
                  <View style={[styles.balanceText, desktop && styles.wideBalanceText]}>
                    <Text style={styles.balanceLabel}>Owed to you</Text>
                    <Text adjustsFontSizeToFit numberOfLines={1} style={styles.balanceAmount}>{owedToYou}</Text>
                    {owedPeople && <Text numberOfLines={1} style={styles.balanceLabel}>{owedPeople}</Text>}
                    {pendingOwed && <Text style={styles.pendingBalance}>{pendingOwed}</Text>}
                  </View>
                  {desktop && <ChevronRight size={15} color={theme.textSecondary} />}
                </Pressable>
              </View>
            </View>
          </View>

          {!desktop && <LedgerAction onPress={add} icon={<Plus size={19} color={theme.yellowInk} />}>Add expense</LedgerAction>}

          {overview && overview.pending > 0 && (
            <Pressable accessibilityRole="button" onPress={() => router.navigate('/(tabs)/activity')} style={styles.attention}>
              <Bell size={17} color={theme.warning} />
              <Text style={styles.attentionLabel}>{overview.pending} {overview.pending === 1 ? 'request needs' : 'requests need'} your reply</Text>
              <ChevronRight size={17} color={theme.warning} />
            </Pressable>
          )}

          <View style={styles.toolsSection}>
            <View style={styles.sectionHeading}>
              <Text accessibilityRole="header" style={styles.sectionTitle}>Quick actions</Text>
              <View style={styles.rule} />
            </View>
            <View style={styles.tools}>
              {quickActions.map(({ title, caption, Icon, tone, color, run }) => (
                <Pressable key={title} accessibilityRole="button" accessibilityLabel={title} accessibilityHint={caption}
                  style={({ pressed }) => [styles.tool, desktop && styles.wideTool, pressed && styles.pressed]} onPress={run}>
                  <WorkspaceIcon color={tone}><Icon size={19} color={color} /></WorkspaceIcon>
                  <View style={desktop ? styles.toolText : undefined}>
                    <Text style={styles.rowTitle}>{title}</Text>
                    {desktop && <Text style={styles.body}>{caption}</Text>}
                  </View>
                  {desktop && <ArrowUpRight size={15} color={theme.textSecondary} />}
                </Pressable>
              ))}
            </View>
          </View>

          <View style={styles.recentHeading}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>Recent receipts</Text>
            <Pressable accessibilityRole="button" onPress={() => router.push('/spending')} style={styles.link}>
              <Text style={styles.headingLink}>View all</Text>
            </Pressable>
          </View>
        </View>
      )}
      ListEmptyComponent={(
        <View style={styles.empty}>
          <WorkspaceIcon color="violet"><ReceiptText size={20} color={theme.info} /></WorkspaceIcon>
          <Text style={styles.rowTitle}>{loadFailed ? 'Could not load your ledger' : overview ? 'No expenses yet' : 'Loading receipts…'}</Text>
          <Text style={styles.body}>{loadFailed ? 'Pull down to try again.' : overview ? 'Your expenses will appear here after you add them.' : ''}</Text>
        </View>
      )}
      ListFooterComponent={Platform.OS === 'web' && !desktop ? (
        <Pressable accessibilityRole="button" style={styles.refresh} disabled={refreshing} onPress={() => void refresh()}>
          <Text style={styles.body}>{refreshing ? 'Refreshing…' : 'Refresh Home'}</Text>
        </Pressable>
      ) : undefined}
      renderItem={({ item, index }) => (
        <Pressable accessibilityRole="button" onPress={() => router.push(`/expense/${item.id}`)}
          style={({ pressed }) => [styles.receipt, index === 0 && styles.receiptFirst, index === (overview?.recent.length ?? 0) - 1 && styles.receiptLast, pressed && styles.pressed]}>
          <CategoryIcon category={item.category} size="md" />
          <View style={styles.receiptInfo}>
            <Text style={styles.rowTitle} numberOfLines={1}>{item.merchant}</Text>
            <Text style={styles.body}>{CATEGORY_MAP[item.category]?.label ?? 'Expense'} · {formatShortDate(item.timestamp)}</Text>
          </View>
          <Text style={styles.receiptAmount}>{formatINR(item.share_paise / 100)}</Text>
          <ChevronRight size={15} color={theme.textMuted} />
        </Pressable>
      )}
    />
  );
}

const createStyles = (theme: AppTheme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.canvas },
  page: { width: '100%', maxWidth: 740, alignSelf: 'center', paddingHorizontal: 16, paddingTop: 13, paddingBottom: 22 },
  widePage: { maxWidth: WORKSPACE_WIDTH, paddingHorizontal: 27, paddingTop: 28 },
  header: { gap: 14 },
  headingControls: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  month: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: theme.surface, borderColor: theme.border, borderWidth: 1, borderRadius: 8, paddingHorizontal: 9, paddingVertical: 7 },
  monthLabel: { color: theme.textSecondary, fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
  headingLink: { color: theme.textPrimary, fontSize: 13, fontWeight: '700' },
  summary: { gap: 11 },
  wideSummary: { flexDirection: 'row', gap: 14 },
  spending: { borderRadius: 16, padding: 16, minHeight: 158, borderWidth: 1, borderColor: theme.border, overflow: 'hidden', alignItems: 'flex-start' },
  wideSpending: { paddingHorizontal: 26, paddingVertical: 20, minHeight: 214, flex: 3, justifyContent: 'center' },
  spendingLabel: { color: theme.textPrimary, fontSize: 15, fontWeight: '700' },
  spendingAmount: { width: '100%', color: theme.textPrimary, fontSize: 40, fontWeight: '900', letterSpacing: -1.45, fontVariant: ['tabular-nums'], marginVertical: 2 },
  wideAmount: { fontSize: 54, letterSpacing: -1.9 },
  spendingCaption: { color: theme.textSecondary, fontSize: 13 },
  spendingLink: { minHeight: 34, marginTop: 9, flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 8, paddingHorizontal: 9, backgroundColor: theme.surface, borderColor: theme.border, borderWidth: 1 },
  paperAccent: { position: 'absolute', right: 23, bottom: 15, width: 73, height: 58 },
  widePaperAccent: { right: 29, bottom: 21, transform: [{ scale: 1.43 }], transformOrigin: 'bottom right' },
  paperBehind: { position: 'absolute', top: 3, right: 0, width: 42, height: 53, borderRadius: 8, backgroundColor: theme.primaryTint, borderWidth: 1, borderColor: theme.borderSpecular, transform: [{ rotate: '15deg' }] },
  paperFront: { position: 'absolute', top: 1, left: 10, width: 43, height: 55, padding: 7, gap: 4, borderRadius: 8, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.borderSpecular, transform: [{ rotate: '-12deg' }] },
  paperLine: { height: 2, width: '92%', backgroundColor: theme.borderSpecular, borderRadius: 1 },
  paperLineShort: { height: 2, width: '62%', backgroundColor: theme.borderSpecular, borderRadius: 1 },
  balanceCard: { borderRadius: 16, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface, padding: 10, gap: 6 },
  wideBalanceCard: { flex: 2, justifyContent: 'center', padding: 14, paddingHorizontal: 16, gap: 8 },
  balanceTitle: { color: theme.textPrimary, fontSize: 16, fontWeight: '800', marginHorizontal: 3, marginTop: 3 },
  balances: { flexDirection: 'row', gap: 7 },
  wideBalances: { flexDirection: 'column' },
  balance: { flex: 1, backgroundColor: theme.field, borderColor: theme.border, borderWidth: 1, borderRadius: 10, padding: 8, gap: 6, minWidth: 0 },
  wideBalance: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10 },
  balanceText: { flexShrink: 1, minWidth: 0, gap: 2 },
  wideBalanceText: { flex: 1 },
  balanceLabel: { color: theme.textSecondary, fontSize: 12, fontWeight: '700' },
  pendingBalance: { color: theme.warning, fontSize: 12, fontWeight: '700' },
  balanceAmount: { color: theme.textPrimary, fontSize: 22, fontWeight: '800', fontVariant: ['tabular-nums'], letterSpacing: -0.5 },
  attention: { minHeight: 46, padding: 11, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: theme.warningBg, borderRadius: 10 },
  attentionLabel: { flex: 1, color: theme.warning, fontSize: 14, fontWeight: '700' },
  toolsSection: { gap: 9 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 2 },
  rule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: theme.border },
  tools: { flexDirection: 'row', gap: 6 },
  tool: { minWidth: 0, flex: 1, borderRadius: 10, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface, padding: 8, gap: 6, minHeight: 95 },
  wideTool: { flexDirection: 'row', alignItems: 'center', gap: 9, padding: 11, minHeight: 70 },
  toolText: { flex: 1, minWidth: 0, gap: 2 },
  recentHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 },
  sectionTitle: { color: theme.textPrimary, fontSize: 19, fontWeight: '800', letterSpacing: -0.35 },
  link: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 7 },
  receipt: { flexDirection: 'row', alignItems: 'center', minHeight: 63, paddingHorizontal: 11, paddingVertical: 8, gap: 9, backgroundColor: theme.surface, borderBottomWidth: 1, borderLeftWidth: 1, borderRightWidth: 1, borderColor: theme.border },
  receiptFirst: { borderTopWidth: 1, borderTopLeftRadius: 12, borderTopRightRadius: 12 },
  receiptLast: { borderBottomLeftRadius: 12, borderBottomRightRadius: 12 },
  receiptInfo: { flex: 1, minWidth: 0, gap: 2 },
  rowTitle: { color: theme.textPrimary, fontSize: 15, fontWeight: '700' },
  receiptAmount: { color: theme.textPrimary, fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  body: { color: theme.textSecondary, fontSize: 13 },
  empty: { backgroundColor: theme.surface, borderColor: theme.border, borderWidth: 1, borderRadius: 12, padding: 14, gap: 6 },
  refresh: { minHeight: 44, justifyContent: 'center', alignItems: 'center', marginTop: 6 },
  refreshButton: { width: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 9, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border },
  pressed: { opacity: 0.75 },
});
