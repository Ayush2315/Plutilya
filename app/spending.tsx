import { useCallback, useRef, useState } from 'react';
import { FlatList, Platform, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronDown, ChevronRight } from 'lucide-react-native';
import { AvatarBadge } from '../src/components/ui/AvatarBadge';
import { CategoryIcon } from '../src/components/ui/CategoryIcon';
import { LedgerTabs, WorkspaceTitle } from '../src/components/ui/LedgerUI';
import { usePullRefresh } from '../src/components/ui/usePullRefresh';
import { useAuth } from '../src/context/AuthContext';
import { useTheme, useThemedStyles } from '../src/context/ThemeContext';
import { onLedgerChanged } from '../src/db/dbClient';
import { getSpendingPage, getOutstandingBalances, getOutstandingBills, type OutstandingBill, type OutstandingFriend, type SpendingExpense } from '../src/db/spendingRepo';
import { formatAllDuesReminderMessage } from '../src/services/splitEngine';
import { onSyncChanged, syncWithSupabase } from '../src/services/supabaseSync';
import { formatINR, type AppTheme } from '../src/theme/theme';
import { formatShortDate, getLocalMonthUtcRange } from '../src/utils/dateUtils';
import { showNotice } from '../src/utils/dialogs';
import { shareText } from '../src/utils/shareText';

const views = [{ value: 'spending', label: 'Spending' }, { value: 'owe', label: 'You owe' }, { value: 'owed', label: 'Owed to you' }] as const;
type LedgerRow = { expense: SpendingExpense; key: string } | { friend: OutstandingFriend; key: string };
const PAGE_SIZE = 40;

export default function SpendingScreen() {
  const router = useRouter();
  const { view, range } = useLocalSearchParams<{ view?: string; range?: string }>();
  const mode = view === 'owe' || view === 'owed' ? view : 'spending';
  const month = range === 'month';
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const { theme } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [data, setData] = useState<{ rows: SpendingExpense[]; month: boolean; more: boolean }>();
  const [ledgerSnapshot, setLedger] = useState<{ userId: number | null; balances: Awaited<ReturnType<typeof getOutstandingBalances>> }>();
  const ledger = ledgerSnapshot?.userId === userId ? ledgerSnapshot.balances : undefined;
  const [loadingMore, setLoadingMore] = useState(false);
  const revision = useRef(0);
  const [openFriend, setOpenFriend] = useState<number>();
  const [bills, setBills] = useState<{ id: number; userId: number | null; rows: OutstandingBill[] }>();
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    const generation = ++revision.current;
    if (mode === 'spending') {
      const rows = await getSpendingPage({ limit: PAGE_SIZE + 1, range: month ? getLocalMonthUtcRange() : undefined });
      if (generation === revision.current) setData({ rows: rows.slice(0, PAGE_SIZE), month, more: rows.length > PAGE_SIZE });
    } else {
      const [balances, bills] = await Promise.all([
        getOutstandingBalances(), openFriend === undefined ? undefined : getOutstandingBills(openFriend),
      ]);
      if (generation !== revision.current) return;
      setLedger({ userId, balances });
      if (openFriend !== undefined && bills) setBills({ id: openFriend, userId, rows: bills });
    }
    if (generation === revision.current) setFailed(false);
  }, [mode, month, openFriend, userId]);
  useFocusEffect(useCallback(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reload = () => { void load().catch(() => setFailed(true)); };
    const onChange = () => {
      clearTimeout(timer);
      timer = setTimeout(reload, 100);
    };
    reload();
    const offLedger = onLedgerChanged(onChange);
    const offSync = onSyncChanged(onChange);
    return () => {
      revision.current++;
      clearTimeout(timer);
      offLedger();
      offSync();
    };
  }, [load]));
  const { refresh, refreshing, webTouch } = usePullRefresh(load, user?.cloud_user_id ? syncWithSupabase : undefined);
  const isLoading = mode === 'spending' ? data?.month !== month : !ledger;
  const expenses = data?.month === month ? data.rows : [];
  const title = mode === 'spending' ? month ? 'Spent this month' : 'Your spending' : mode === 'owe' ? 'You owe' : 'Owed to you';
  const balanceOf = (friend: OutstandingFriend) => mode === 'owe' ? friend.owe_paise : friend.owed_paise;
  const pendingOf = (friend: OutstandingFriend) => mode === 'owe' ? friend.pending_owe_paise : friend.pending_owed_paise;
  const balance = ledger && (mode === 'owe' ? ledger.owePaise : ledger.owedPaise);
  const pending = ledger && (mode === 'owe' ? ledger.pendingOwePaise : ledger.pendingOwedPaise);
  const rows: LedgerRow[] = mode === 'spending' ? expenses.map((expense) => ({ expense, key: `expense-${expense.id}` })) :
    (ledger?.rows ?? []).filter((friend) => balanceOf(friend) > 0 || pendingOf(friend) > 0).map((friend) => ({ friend, key: `friend-${friend.friend_id}` }));

  async function loadOlder() {
    const last = expenses.at(-1);
    if (loadingMore || refreshing || !last) return;
    setLoadingMore(true);
    const generation = revision.current;
    try {
      const page = await getSpendingPage({ limit: PAGE_SIZE + 1, before: last, range: month ? getLocalMonthUtcRange() : undefined });
      if (generation === revision.current) setData((current) => current?.rows === expenses ? {
        month, rows: [...current.rows, ...page.slice(0, PAGE_SIZE)], more: page.length > PAGE_SIZE,
      } : current);
    } catch {
      showNotice('Could not load older expenses', 'Please try again.');
    } finally {
      setLoadingMore(false);
    }
  }

  async function shareBalances() {
    const dues = (ledger?.rows ?? []).filter((friend) => friend.owed_paise > 0)
      .map((friend) => ({ friend_name: friend.friend_name, total_owed: friend.owed_paise / 100 }));
    try {
      await shareText(formatAllDuesReminderMessage(dues), 'Plutilya balance summary');
    } catch {
      showNotice('Could not share balances', 'Please try again.');
    }
  }

  return (
    <>
      <Stack.Screen options={{ title: 'Ledger' }} />
      <FlatList style={styles.screen} contentContainerStyle={styles.page} data={rows} keyExtractor={(row) => row.key}
        {...webTouch} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
        ListHeaderComponent={(
          <View style={styles.header}>
            <LedgerTabs options={views} selected={mode} onSelect={(next) => { setOpenFriend(undefined); router.setParams({ view: next }); }} />
            <WorkspaceTitle title={title}>
              {mode === 'spending' && <Pressable accessibilityRole="button" style={styles.link} onPress={() => router.setParams({ range: month ? 'all' : 'month' })}>
                <Text style={styles.name}>{month ? 'All time' : 'This month'}</Text>
              </Pressable>}
            </WorkspaceTitle>
            {mode === 'spending' ? <Text style={styles.body}>Your share is shown for each expense. Tap a receipt to see the full bill.</Text> : (
              <View style={styles.balance}>
                <Text style={styles.amount}>{balance === undefined ? '—' : formatINR(balance / 100)}</Text>
                <Text style={styles.body}>Confirmed balance across all receipts</Text>
                {!!pending && <Text style={styles.pending}>{formatINR(pending / 100)} pending approval</Text>}
              </View>
            )}
            {mode === 'owed' && Boolean(balance) && <Pressable accessibilityRole="button" style={styles.link} onPress={() => void shareBalances()}><Text style={styles.name}>Share balance summary</Text></Pressable>}
          </View>
        )}
        ListEmptyComponent={<Text style={styles.empty}>{failed ? 'Could not load your ledger. Pull down to retry.' : isLoading ? 'Loading…' : mode === 'spending' ? 'No expenses for this period.' : 'No open balances.'}</Text>}
        ListFooterComponent={(
          <>
            {mode === 'spending' && data?.month === month && data.more && <Pressable accessibilityRole="button" style={styles.link} disabled={loadingMore || refreshing} onPress={() => void loadOlder()}><Text style={styles.name}>{loadingMore ? 'Loading…' : 'Load older expenses'}</Text></Pressable>}
            {Platform.OS === 'web' && <Pressable accessibilityRole="button" style={styles.link} disabled={refreshing} onPress={() => void refresh()}><Text style={styles.body}>{refreshing ? 'Refreshing…' : 'Refresh ledger'}</Text></Pressable>}
          </>
        )}
        renderItem={({ item }) => {
          if ('expense' in item) {
            const expense = item.expense;
            return (
              <Pressable accessibilityRole="button" style={styles.row} onPress={() => router.push(`/expense/${expense.id}`)}>
                <CategoryIcon category={expense.category} /><View style={styles.detail}><Text style={styles.name} numberOfLines={1}>{expense.merchant}</Text><Text style={styles.body}>{formatShortDate(expense.timestamp)}</Text></View>
                <Text style={styles.name}>{formatINR(expense.share_paise / 100)}</Text><ChevronRight size={16} color={theme.textMuted} />
              </Pressable>
            );
          }
          const { friend } = item;
          const open = openFriend === friend.friend_id;
          const friendBills = bills?.id === friend.friend_id && bills.userId === userId ? bills.rows : undefined;
          const approved = balanceOf(friend);
          const pending = pendingOf(friend);
          return (
            <View>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} style={styles.row} onPress={() => setOpenFriend(open ? undefined : friend.friend_id)}>
                <AvatarBadge name={friend.friend_name} size={40} />
                <View style={styles.detail}>
                  <Text style={styles.name}>{friend.friend_name}</Text>
                  {pending > 0 && <Text style={styles.pending}>{formatINR(pending / 100)} pending approval</Text>}
                </View>
                {approved > 0 && <Text style={styles.name}>{formatINR(approved / 100)}</Text>}
                {open ? <ChevronDown size={16} color={theme.textSecondary} /> : <ChevronRight size={16} color={theme.textSecondary} />}
              </Pressable>
              {open && <View style={styles.bills}>
                {friendBills === undefined ? <Text style={styles.body}>{failed ? 'Could not load these bills.' : 'Loading shared bills…'}</Text> : friendBills.map((bill) => (
                  <Pressable key={`${bill.expense_id}-${bill.direction}-${bill.approval_status}-${bill.settlement_status}`} accessibilityRole="button" style={styles.bill} onPress={() => router.push(`/expense/${bill.expense_id}`)}>
                    <View style={styles.detail}>
                      <Text style={styles.name}>{bill.merchant}</Text>
                      <Text style={styles.body}>{bill.direction === 'i_owe' ? 'You owe' : 'Owes you'}{bill.approval_status === 'pending' ? ' · Pending approval' : bill.settlement_status === 'pending_confirmation' ? ' · Payment awaiting confirmation' : ''}</Text>
                    </View>
                    <Text style={styles.name}>{formatINR(bill.share_paise / 100)}</Text><ChevronRight size={14} color={theme.textMuted} />
                  </Pressable>
                ))}
                <Pressable accessibilityRole="button" style={styles.link} onPress={() => router.push(`/profile/${friend.friend_id}`)}><Text style={styles.body}>View {friend.friend_name}’s profile</Text></Pressable>
              </View>}
            </View>
          );
        }}
      />
    </>
  );
}

const createStyles = (theme: AppTheme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.canvas },
  page: { paddingHorizontal: 18, paddingTop: 10, paddingBottom: 22, maxWidth: 740, width: '100%', alignSelf: 'center' },
  header: { gap: 10, marginBottom: 12 },
  balance: { padding: 13, backgroundColor: theme.surface, borderRadius: 12, borderWidth: 1, borderColor: theme.border },
  amount: { color: theme.textPrimary, fontSize: 27, fontWeight: '800', fontVariant: ['tabular-nums'] },
  body: { color: theme.textSecondary, fontSize: 13 },
  pending: { color: theme.warning, fontSize: 13, fontWeight: '700' },
  row: { flexDirection: 'row', gap: 9, alignItems: 'center', paddingVertical: 9, paddingHorizontal: 10, marginBottom: 5, minHeight: 59, backgroundColor: theme.surface, borderColor: theme.border, borderWidth: 1, borderRadius: 9 },
  detail: { flex: 1, gap: 3 },
  name: { color: theme.textPrimary, fontSize: 15, fontWeight: '700' },
  link: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  bills: { backgroundColor: theme.surface, borderRadius: 12, paddingHorizontal: 12, paddingTop: 4, marginBottom: 5 },
  bill: { flexDirection: 'row', gap: 8, alignItems: 'center', minHeight: 49, paddingVertical: 6, borderBottomColor: theme.border, borderBottomWidth: StyleSheet.hairlineWidth },
  empty: { color: theme.textSecondary, paddingVertical: 12 },
});
