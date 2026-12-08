import { memo, useState, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
} from 'react-native';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import {
  Share2,
  Users,
  Check,
  Clock,
  Receipt,
  Pencil,
  Trash2,
  X,
} from 'lucide-react-native';
import { CATEGORY_MAP } from '../../src/constants/categories';
import { deleteExpense, markExpenseAsPaid } from '../../src/db/expensesRepo';
import { getExpenseById, getItemsByExpenseId } from '../../src/db/itemsRepo';
import { getItemPayments, type ItemPayment } from '../../src/db/itemPaymentsRepo';
import { getApprovedFriendNames } from '../../src/db/groupsRepo';
import {
  claimFriendSplitPaid,
  getDetailedSplitsByExpenseId,
  getSplitsByExpenseId,
  resolveFriendSplitClaim,
  toggleFriendExpenseSettled,
  type FriendSplitSummary,
} from '../../src/db/splitsRepo';
import { onSyncChanged, refreshCloudIfStale, respondToIncomingSplitInCloud, syncWithSupabase } from '../../src/services/supabaseSync';
import { useAuth } from '../../src/context/AuthContext';
import { formatSplitShareMessage } from '../../src/services/splitEngine';
import { recordAppCheckinAndEvaluate } from '../../src/services/achievementsEngine';
import { useViceFeedback } from '../../src/context/ViceFeedbackContext';
import { shareText } from '../../src/utils/shareText';
import { confirmAction, showNotice } from '../../src/utils/dialogs';
import { formatFullDateTime } from '../../src/utils/dateUtils';
import type { Expense, ExpenseItem, Friend } from '../../src/types/models';
import { useTheme, useThemedStyles } from '../../src/context/ThemeContext';
import {
  TABULAR_NUMS,
  formatINR,
  type AppTheme,
} from '../../src/theme/theme';
import { CategoryIcon } from '../../src/components/ui/CategoryIcon';
import { AvatarBadge } from '../../src/components/ui/AvatarBadge';
import { ItemPaymentsPanel } from '../../src/components/ui/ItemPaymentsPanel';
import { LedgerAction } from '../../src/components/ui/LedgerUI';
import { usePullRefresh } from '../../src/components/ui/usePullRefresh';
import { ViceCardArt, ViceGlassCard, ViceScreen } from '../../src/components/ui/ViceArt';
import { FadeSlideIn, ShimmerSweep, SpringButton } from '../../src/components/ui/Motion';

const SOURCE_LABELS: Record<string, string> = {
  manual: 'Manual Entry',
  sms: 'SMS Parser',
  notification: 'Auto-Captured',
  ocr: 'Bill Scan (OCR)',
};

export default function ExpenseDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { theme: THEME, getCatTheme } = useTheme();
  const { user } = useAuth();
  const styles = useThemedStyles(createStyles);
  const { celebrateSecrets } = useViceFeedback();
  const expenseId = Number(id);

  const [expense, setExpense] = useState<Expense | null>(null);
  const [expenseLoaded, setExpenseLoaded] = useState(false);
  const [items, setItems] = useState<ExpenseItem[]>([]);
  const [splits, setSplits] = useState<FriendSplitSummary[]>([]);
  const [itemPayments, setItemPayments] = useState<ItemPayment[]>([]);
  const [friends, setFriends] = useState<Pick<Friend, 'id' | 'name'>[]>([]);
  const [viewAsParticipant, setViewAsParticipant] = useState(false);
  const [respondingToSplit, setRespondingToSplit] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    const [exp, itms, sp, allF, payments] = await Promise.all([
      getExpenseById(expenseId),
      getItemsByExpenseId(expenseId),
      getSplitsByExpenseId(expenseId),
      getApprovedFriendNames(),
      getItemPayments(expenseId),
    ]);
    setExpense(exp);
    setExpenseLoaded(true);
    setItems(itms);
    setSplits(sp);
    setFriends(allF);
    setItemPayments(payments);
  }, [id, expenseId]);
  const { refresh, refreshing, webTouch } = usePullRefresh(load, user?.cloud_user_id ? syncWithSupabase : undefined);

  async function handleSharedExpenseDecision(approve: boolean) {
    if (respondingToSplit) return;
    const split = splits.find((entry) => entry.approval_status === 'pending' && entry.remote_split_id);
    setRespondingToSplit(true);
    try {
      const reference = itemPayments.some((payment) => payment.needs_response) && expense?.sync_id
        ? `items_${expense.sync_id}` : split?.remote_split_id ?? null;
      await respondToIncomingSplitInCloud(expenseId, reference, approve);
      await load();
    } catch (error) {
      showNotice('Response not saved', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setRespondingToSplit(false);
    }
  }

  useFocusEffect(
    useCallback(() => {
      const reload = () => { void load().catch(() => {}); };
      reload();
      if (user?.cloud_user_id) void refreshCloudIfStale(user).catch(() => {});
      return onSyncChanged(reload);
    }, [load, user]),
  );

  const handleToggleSettled = useCallback(
    async (friendId: number, currentSettled: number) => {
      const nextSettled = currentSettled === 0;
      const { createdAt } = await toggleFriendExpenseSettled(
        expenseId,
        friendId,
        nextSettled,
        user?.id ?? null,
      );
      if (nextSettled) {
        const unlocked = await recordAppCheckinAndEvaluate({
          justSettledCreatedAt: createdAt,
        });
        if (unlocked.length > 0) celebrateSecrets(unlocked);
      }
      void load();
    },
    [celebrateSecrets, expenseId, load, user?.id],
  );

  const handleClaimPaid = useCallback(
    async (friendId: number) => {
      const label = user ? `@${user.username}` : 'Participant';
      try {
        await claimFriendSplitPaid(expenseId, friendId, label);
        await load();
      } catch (error) {
        showNotice('Payment claim failed', error instanceof Error ? error.message : 'Please try again.');
      }
    },
    [expenseId, load, user],
  );

  const handleResolveClaim = useCallback(
    async (friendId: number, approve: boolean) => {
      const { createdAt } = await resolveFriendSplitClaim(
        expenseId,
        friendId,
        approve,
        user?.id ?? null,
      );
      if (approve) {
        const unlocked = await recordAppCheckinAndEvaluate({
          justSettledCreatedAt: createdAt,
        });
        if (unlocked.length > 0) celebrateSecrets(unlocked);
      }
      void load();
    },
    [celebrateSecrets, expenseId, load, user?.id],
  );

  const handleMarkExpensePaid = useCallback(async () => {
    await markExpenseAsPaid(expenseId, null, user?.id ?? null);
    void load();
  }, [expenseId, load, user?.id]);

  async function handleShare() {
    if (!expense) return;
    if (itemPayments.length) {
      const listed = items.filter((item) => !item.is_summary).map((item) =>
        `${item.quantity} × ${item.item_name} · ${formatINR(item.quantity * item.unit_price)}${item.payer_label ? ` · Paid by ${item.payer_label}` : ''}`);
      const shares = itemPayments.filter((entry) => entry.your_role !== 'self').map((entry) =>
        `${entry.item_name}: ${entry.debtor_label} → ${entry.payer_label} · ${formatINR(entry.share_amount)}`);
      await shareText([`${expense.merchant} · ${formatINR(expense.amount)}`, ...listed, '', ...shares].join('\n'), 'Itemized bill');
      return;
    }
    const detailed = await getDetailedSplitsByExpenseId(expenseId);
    const paidByFriend = expense.paid_by_friend_id
      ? friends.find((f) => f.id === expense.paid_by_friend_id)?.name ?? 'Friend'
      : null;

    const msg = formatSplitShareMessage(
      {
        merchant: expense.merchant,
        amount: expense.amount,
        paidByName: paidByFriend,
      },
      detailed,
    );
    await shareText(msg, `Bill Split — ${expense.merchant}`);
  }

  if (!expense) {
    return (
      <ViceScreen>
        <View style={styles.center}>
          <Text style={styles.muted}>{expenseLoaded ? 'This expense is no longer available.' : 'Loading…'}</Text>
        </View>
      </ViceScreen>
    );
  }

  const cat = CATEGORY_MAP[expense.category];
  const catTheme = getCatTheme(expense.category);
  const receiptItems = items.filter((item) => !item.is_summary);
  const itemPayers = new Map(itemPayments.map((payment) => [payment.expense_item_id, payment.payer_label]));
  const itemsTotal = receiptItems.reduce((s, i) => s + i.unit_price * i.quantity, 0);
  const diff = expense.amount - itemsTotal;
  const isUnpaidSpend = expense.payment_state === 'unpaid';
  const isImmutableSpend = Boolean(expense.is_immutable);
  const itemized = itemPayments.length > 0;
  const payerName = itemized ? 'See payers on each item' : isUnpaidSpend
    ? 'No One Paid Yet'
    : expense.paid_by_friend_id
      ? friends.find((f) => f.id === expense.paid_by_friend_id)?.name ?? 'Friend'
      : 'Me (You Paid)';
  const isRemoteReceived =
    Boolean(expense.remote_creator_id) &&
    (!user?.cloud_user_id || expense.remote_creator_id !== user.cloud_user_id);
  const isOwner =
    !isRemoteReceived &&
    (expense.created_by_user_id == null ||
      user?.id === expense.created_by_user_id);
  const approvedShares = isRemoteReceived
    ? splits.filter((split) => split.direction === 'i_owe' && split.approval_status === 'accepted')
    : [];
  const personalShare = isOwner || itemized ? expense.personal_share : approvedShares.length > 0
    ? approvedShares.reduce((paise, split) => paise + Math.round(split.total_owed * 100), 0) / 100
    : null;
  const actingAsCreator = isOwner && !viewAsParticipant;
  const needsItemReview = isRemoteReceived && itemPayments.some((payment) => payment.needs_response);

  return (
    <ViceScreen>
      <ScrollView style={styles.container} contentContainerStyle={styles.content}
        {...webTouch} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}>
        {/* ── Hero Header ─────────────────────────── */}
        <FadeSlideIn delay={0}>
          <LinearGradient
            colors={THEME.heroGradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.heroCard}
          >
            <ViceCardArt />
            <ShimmerSweep />
            <CategoryIcon category={expense.category} size="lg" />
            <Text style={styles.headerAmount}>{formatINR(expense.amount)}</Text>
            {personalShare != null && (
              <Text style={{ color: THEME.textPrimary }}>Your share {formatINR(personalShare)}</Text>
            )}
            <Text style={styles.headerMerchant}>{expense.merchant}</Text>
            <View style={styles.pillRow}>
              <View style={styles.sourcePill}>
                <Text style={styles.sourcePillText}>
                  {SOURCE_LABELS[expense.source] ?? expense.source}
                </Text>
              </View>
              {isImmutableSpend ? (
                <View
                  style={[
                    styles.sourcePill,
                    {
                      backgroundColor: THEME.primaryTint,
                      borderColor: THEME.borderStrong,
                    },
                  ]}
                >
                  <Text style={[styles.sourcePillText, { color: THEME.yellow }]}>
                    {itemized ? 'Separate balance' : 'IMMUTABLE · CREATOR-ONLY SETTLE'}
                  </Text>
                </View>
              ) : null}
              {isUnpaidSpend ? (
                <View
                  style={[
                    styles.sourcePill,
                    {
                      backgroundColor: THEME.dangerBg,
                      borderColor: 'rgba(255,71,87,0.4)',
                    },
                  ]}
                >
                  <Text style={[styles.sourcePillText, { color: THEME.danger }]}>
                    No One Paid Yet
                  </Text>
                </View>
              ) : (expense.paid_by_friend_id || itemized) ? (
                <View
                  style={[
                    styles.sourcePill,
                    {
                      backgroundColor: THEME.warningBg,
                      borderColor: 'rgba(255,209,102,0.4)',
                    },
                  ]}
                >
                  <Text style={[styles.sourcePillText, { color: THEME.warning }]}>
                    {itemized ? payerName : `Paid by ${payerName}`}
                  </Text>
                </View>
              ) : null}
            </View>
            {isUnpaidSpend && actingAsCreator ? (
              <TouchableOpacity
                style={styles.markSpendPaidBtn}
                onPress={handleMarkExpensePaid}
              >
                <Check size={14} color={THEME.mintInk} />
                <Text style={styles.markSpendPaidText}>
                  Mark Spend as Paid by Me
                </Text>
              </TouchableOpacity>
            ) : null}

            {isRemoteReceived && splits.some((s) => s.approval_status === 'pending') ? (
              <View style={styles.approvalBanner}>
                <Text style={styles.approvalTitle}>
                  Shared with you — approve to add to your dues
                </Text>
                <View style={styles.approvalBtnRow}>
                  <TouchableOpacity
                    style={styles.approveBtn}
                    disabled={respondingToSplit}
                    onPress={() => void handleSharedExpenseDecision(true)}
                  >
                    <Check size={14} color={THEME.mintInk} />
                    <Text style={styles.approveBtnText}>Approve Split</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.approvalDeclineBtn}
                    disabled={respondingToSplit}
                    onPress={() => void handleSharedExpenseDecision(false)}
                  >
                    <X size={14} color={THEME.danger} />
                    <Text style={styles.approvalDeclineBtnText}>Decline / Dispute</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}
          </LinearGradient>
        </FadeSlideIn>

        {isOwner && (
          <LedgerAction secondary icon={<Pencil size={17} color={THEME.textPrimary} />}
            onPress={() => router.push(`/expense/${expense.id}/edit`)}>Edit expense</LedgerAction>
        )}

        {/* ── Metadata Card ───────────────────────── */}
        <FadeSlideIn delay={60}>
          <ViceGlassCard style={styles.infoCard}>
            <InfoRow
              label="Category"
              value={cat?.label ?? expense.category}
              accent={catTheme.color}
            />
            <InfoRow label="Paid By" value={payerName} />
            {expense.app_name && <InfoRow label="App" value={expense.app_name} />}
            <InfoRow label="Date" value={formatFullDateTime(expense.timestamp)} />
            {expense.notes && <InfoRow label="Notes" value={expense.notes} />}
          </ViceGlassCard>
        </FadeSlideIn>

        {/* ── Receipt-Style Itemized Card ─────────── */}
        {receiptItems.length > 0 && (
          <>
            <View style={styles.sectionHeaderRow}>
              <Receipt size={15} color={THEME.primaryGlow} />
              <Text style={styles.sectionTitle}>Receipt Breakdown</Text>
            </View>
            <View style={styles.receiptCard}>
              {receiptItems.map((item) => {
                const itemPayer = item.payer_label || itemPayers.get(item.id);
                return (
                <View key={item.id} style={styles.itemRow}>
                  <View style={styles.itemNameBox}>
                    <Text style={styles.itemName}>{item.item_name}</Text>
                    {itemPayer && <Text style={styles.muted}>Paid by {itemPayer}</Text>}
                  </View>
                  <Text style={styles.itemCalc}>
                    {item.quantity} × ₹{item.unit_price}
                  </Text>
                  <Text style={styles.itemSub}>
                    {formatINR(item.unit_price * item.quantity, false)}
                  </Text>
                </View>
                );
              })}

              <View style={styles.dashedDivider} />

              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>Items Subtotal</Text>
                <Text style={styles.totalValue}>{formatINR(itemsTotal)}</Text>
              </View>

              {Math.abs(diff) >= 0.01 && (
                <View style={styles.totalRow}>
                  <Text style={styles.diffLabel}>
                    {diff > 0 ? 'Extra Fees / Taxes' : 'Discount Applied'}
                  </Text>
                  <Text
                    style={[
                      styles.diffValue,
                      { color: diff > 0 ? THEME.warning : THEME.success },
                    ]}
                  >
                    {diff > 0 ? '+' : '−'}
                    {formatINR(Math.abs(diff))}
                  </Text>
                </View>
              )}

              <View style={styles.dashedDivider} />

              <View style={styles.totalRow}>
                <Text style={styles.grandLabel}>Grand Total</Text>
                <Text style={styles.grandValue}>{formatINR(expense.amount)}</Text>
              </View>
            </View>
          </>
        )}

        {itemized && (
          <>
            {needsItemReview && (
              <View style={styles.approvalBanner}>
                <Text style={styles.approvalTitle}>Review your item shares</Text>
                <View style={styles.approvalBtnRow}>
                  <TouchableOpacity accessibilityRole="button" style={styles.approveBtn} disabled={respondingToSplit}
                    onPress={() => void handleSharedExpenseDecision(true)}>
                    <Text style={styles.approveBtnText}>Approve items</Text>
                  </TouchableOpacity>
                  <TouchableOpacity accessibilityRole="button" style={styles.approvalDeclineBtn} disabled={respondingToSplit}
                    onPress={() => void handleSharedExpenseDecision(false)}>
                    <Text style={styles.approvalDeclineBtnText}>Decline items</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
            <ItemPaymentsPanel payments={itemPayments} onChange={load} />
            <SpringButton onPress={handleShare} style={{ marginTop: 10 }}>
              <View style={styles.shareBtn}>
                <Share2 size={16} color="#FFFFFF" />
                <Text style={styles.shareBtnText}>Share itemized bill</Text>
              </View>
            </SpringButton>
          </>
        )}

        {/* ── Split Breakdown ─────────────────────── */}
        {splits.length > 0 && (
          <>
            <View style={styles.splitHeaderWrap}>
              <View style={styles.sectionHeaderRow}>
                <Users size={15} color={THEME.primaryGlow} />
                <Text style={styles.sectionTitle}>Split Breakdown</Text>
              </View>
              {isOwner ? (
                <TouchableOpacity
                  style={styles.roleSwitchBtn}
                  onPress={() => setViewAsParticipant((v) => !v)}
                >
                  <Text style={styles.roleSwitchText}>
                    {actingAsCreator ? 'Mode: Creator' : 'Mode: Participant'}
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>

            {splits.map((s) => (
              <MemoSplitRow
                key={s.friend_id}
                split={s}
                actingAsCreator={actingAsCreator}
                isImmutable={isImmutableSpend}
                onToggleSettled={handleToggleSettled}
                onClaimPaid={handleClaimPaid}
                onResolveClaim={handleResolveClaim}
              />
            ))}

            <SpringButton onPress={handleShare} style={{ marginTop: 10 }}>
              <View style={styles.shareBtn}>
                <Share2 size={16} color="#FFFFFF" />
                <Text style={styles.shareBtnText}>Share Bill (WhatsApp / SMS)</Text>
              </View>
            </SpringButton>
          </>
        )}

        {/* ── Split Nav Button ────────────────────── */}
        {isOwner && !itemized && !splits.some((split) => split.remote_split_id) ? <SpringButton
          onPress={() =>
            router.push(`/split/${expense.id}` as `/split/${string}`)
          }
          style={{ marginTop: 14 }}
        >
          <View style={styles.splitNavBtn}>
            <Users size={16} color={THEME.yellowInk} />
            <Text style={styles.splitNavBtnText}>
              {splits.length > 0 ? 'Re-Split with Friends' : 'Split with Friends'}
            </Text>
          </View>
        </SpringButton> : null}

        {isOwner ? (
          <TouchableOpacity
            style={styles.deleteSpendBtn}
            onPress={() => {
              confirmAction(
                'Remove expense?',
                `Remove "${expense.merchant}" and its shares? A shared bill will be withdrawn from other devices after sync.`,
                async () => {
                  await deleteExpense(expense.id);
                  if (router.canGoBack()) router.back();
                  else router.replace('/(tabs)/dashboard');
                },
              );
            }}
          >
            <Trash2 size={14} color={THEME.danger} />
            <Text style={styles.deleteSpendText}>Remove expense</Text>
          </TouchableOpacity>
        ) : null}
        {Platform.OS === 'web' && user?.cloud_user_id &&
          <Pressable accessibilityRole="button" disabled={refreshing} style={styles.refreshButton} onPress={() => void refresh()}>
            <Text style={styles.muted}>{refreshing ? 'Refreshing…' : 'Refresh receipt'}</Text>
          </Pressable>}
      </ScrollView>
    </ViceScreen>
  );
}

const MemoSplitRow = memo(function MemoSplitRow({
  split: s,
  actingAsCreator,
  isImmutable,
  onToggleSettled,
  onClaimPaid,
  onResolveClaim,
}: {
  split: FriendSplitSummary;
  actingAsCreator: boolean;
  isImmutable: boolean;
  onToggleSettled: (friendId: number, currentSettled: number) => void;
  onClaimPaid: (friendId: number) => void;
  onResolveClaim: (friendId: number, approve: boolean) => void;
}) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const settled = s.settlement_status === 'paid' || s.is_settled === 1;
  const pendingConfirm = s.settlement_status === 'pending_confirmation';
  const iOwe = s.direction === 'i_owe';

  return (
    <View style={styles.splitRow}>
      <AvatarBadge name={s.friend_name} size={38} />
      <View style={styles.splitLeft}>
        <Text style={styles.splitName}>
          {iOwe ? `You owe ${s.friend_name}` : `${s.friend_name} owes you`}
        </Text>
        <View style={styles.splitStatusRow}>
          {settled ? (
            <Check size={12} color={THEME.success} />
          ) : (
            <Clock
              size={12}
              color={
                pendingConfirm
                  ? THEME.primaryGlow
                  : iOwe
                    ? THEME.danger
                    : THEME.warning
              }
            />
          )}
          <Text
            style={[
              styles.splitStatus,
              {
                color: settled
                  ? THEME.success
                  : pendingConfirm
                    ? THEME.primaryGlow
                    : iOwe
                      ? THEME.danger
                      : THEME.warning,
              },
            ]}
          >
            {settled
              ? 'Paid'
              : pendingConfirm
                ? 'Awaiting Creator Confirm'
                : iOwe
                  ? 'Pay Up'
                  : 'Unpaid'}
          </Text>
        </View>
      </View>
      <Text style={styles.splitAmount}>{formatINR(s.total_owed)}</Text>
      {actingAsCreator ? (
        pendingConfirm ? (
          <View style={styles.confirmPair}>
            <TouchableOpacity
              style={styles.confirmBtn}
              onPress={() => onResolveClaim(s.friend_id, true)}
            >
              <Check size={13} color={THEME.mintInk} />
              <Text style={styles.confirmBtnText}>Confirm</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.declineBtn}
              onPress={() => onResolveClaim(s.friend_id, false)}
            >
              <X size={13} color={THEME.danger} />
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity
            style={[styles.settleBtn, settled && styles.settleBtnDone]}
            onPress={() => onToggleSettled(s.friend_id, s.is_settled)}
          >
            <Text
              style={[
                styles.settleBtnText,
                settled && { color: THEME.textSecondary },
              ]}
            >
              {settled ? 'Unmark' : 'Mark Paid'}
            </Text>
          </TouchableOpacity>
        )
      ) : settled ? (
        <View style={[styles.settleBtn, styles.settleBtnDone]}>
          <Text style={[styles.settleBtnText, { color: THEME.success }]}>
            Paid
          </Text>
        </View>
      ) : pendingConfirm ? (
        <View style={styles.pendingPill}>
          <Text style={styles.pendingPillText}>Pending Confirm</Text>
        </View>
      ) : s.approval_status !== 'accepted' ? null : isImmutable ? (
        <View style={styles.pendingPill}>
          <Text style={styles.pendingPillText}>Creator Only</Text>
        </View>
      ) : (
        <TouchableOpacity
          style={styles.settleBtn}
          onPress={() => onClaimPaid(s.friend_id)}
        >
          <Text style={styles.settleBtnText}>Mark Myself Paid</Text>
        </TouchableOpacity>
      )}
    </View>
  );
});

function InfoRow({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: string;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text
        style={[styles.infoValue, accent ? { color: accent } : undefined]}
      >
        {value}
      </Text>
    </View>
  );
}

const createStyles = (THEME: AppTheme) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: 'transparent' },
    content: {
      padding: 18,
      paddingBottom: 44,
      maxWidth: 780,
      width: '100%',
      alignSelf: 'center',
    },
    center: {
      flex: 1,
      backgroundColor: 'transparent',
      alignItems: 'center',
      justifyContent: 'center',
    },
    muted: { color: THEME.textMuted, fontSize: 14 },

    heroCard: {
      alignItems: 'center',
      paddingVertical: 24,
      paddingHorizontal: 16,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      overflow: 'hidden',
    },
    headerAmount: {
      ...TABULAR_NUMS,
      color: THEME.textPrimary,
      fontSize: 36,
      fontWeight: '800',
      marginTop: 12,
      letterSpacing: -0.6,
    },
    headerMerchant: {
      color: THEME.textSecondary,
      fontSize: 16,
      fontWeight: '600',
      marginTop: 4,
    },
    pillRow: { flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' },
    sourcePill: {
      backgroundColor: THEME.primaryTint,
      borderRadius: 14,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderWidth: 1,
      borderColor: 'rgba(244,114,182,0.35)',
    },
    sourcePillText: { color: THEME.primaryGlow, fontSize: 11, fontWeight: '700' },

    infoCard: {
      marginTop: 14,
      borderRadius: 18,
      paddingHorizontal: 16,
      paddingVertical: 6,
    },
    infoRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingVertical: 11,
      borderBottomWidth: 1,
      borderBottomColor: THEME.border,
    },
    infoLabel: { color: THEME.textMuted, fontSize: 13 },
    infoValue: {
      color: THEME.textPrimary,
      fontSize: 13,
      fontWeight: '600',
      maxWidth: '62%',
      textAlign: 'right',
    },

    sectionHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 22,
      marginBottom: 10,
    },
    sectionTitle: { color: THEME.textPrimary, fontSize: 15, fontWeight: '700' },

    receiptCard: {
      backgroundColor: THEME.surface,
      borderRadius: 16,
      padding: 16,
      borderWidth: 1,
      borderColor: THEME.border,
    },
    itemRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 8,
    },
    itemName: {
      color: THEME.textPrimary,
      fontSize: 13,
      fontWeight: '600',
    },
    itemNameBox: { flex: 1, minWidth: 0, marginRight: 8, gap: 2 },
    itemCalc: {
      ...TABULAR_NUMS,
      color: THEME.textMuted,
      fontSize: 12,
      marginRight: 10,
    },
    itemSub: {
      ...TABULAR_NUMS,
      color: THEME.textPrimary,
      fontSize: 13,
      fontWeight: '700',
      width: 64,
      textAlign: 'right',
    },
    dashedDivider: {
      borderTopWidth: 1,
      borderStyle: 'dashed',
      borderColor: THEME.borderStrong,
      marginVertical: 10,
    },
    totalRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingVertical: 4,
    },
    totalLabel: { color: THEME.textSecondary, fontSize: 13 },
    totalValue: {
      ...TABULAR_NUMS,
      color: THEME.textPrimary,
      fontSize: 13,
      fontWeight: '700',
    },
    diffLabel: { color: THEME.textMuted, fontSize: 12 },
    diffValue: { ...TABULAR_NUMS, fontSize: 13, fontWeight: '700' },
    grandLabel: { color: THEME.textPrimary, fontSize: 14, fontWeight: '800' },
    grandValue: {
      ...TABULAR_NUMS,
      color: THEME.success,
      fontSize: 16,
      fontWeight: '800',
    },

    splitRow: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: THEME.surface,
      borderRadius: 14,
      padding: 12,
      marginBottom: 8,
      borderWidth: 1,
      borderColor: THEME.border,
      gap: 10,
    },
    splitLeft: { flex: 1 },
    splitName: { color: THEME.textPrimary, fontSize: 14, fontWeight: '700' },
    splitStatusRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      marginTop: 2,
    },
    splitStatus: { fontSize: 11, fontWeight: '600' },
    splitAmount: {
      ...TABULAR_NUMS,
      color: THEME.textPrimary,
      fontSize: 15,
      fontWeight: '800',
    },
    settleBtn: {
      paddingHorizontal: 11,
      paddingVertical: 7,
      borderRadius: 10,
      backgroundColor: THEME.successBg,
      borderWidth: 1,
      borderColor: 'rgba(45,212,191,0.35)',
    },
    settleBtnDone: {
      backgroundColor: THEME.surfaceElevated,
      borderColor: THEME.border,
    },
    settleBtnText: { color: THEME.success, fontSize: 11, fontWeight: '700' },
    markSpendPaidBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginTop: 12,
      backgroundColor: THEME.success,
      paddingHorizontal: 14,
      paddingVertical: 9,
      borderRadius: 10,
    },
    markSpendPaidText: { color: THEME.mintInk, fontSize: 12, fontWeight: '800' },
    splitHeaderWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: 14,
    },
    roleSwitchBtn: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 99,
      backgroundColor: THEME.field,
      borderWidth: 1,
      borderColor: THEME.border,
    },
    roleSwitchText: {
      color: THEME.textSecondary,
      fontSize: 11,
      fontWeight: '700',
    },
    confirmPair: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    confirmBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 10,
      backgroundColor: THEME.success,
    },
    confirmBtnText: { color: THEME.mintInk, fontSize: 11, fontWeight: '800' },
    declineBtn: {
      paddingHorizontal: 8,
      paddingVertical: 7,
      borderRadius: 10,
      backgroundColor: THEME.dangerBg,
    },
    pendingPill: {
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 10,
      backgroundColor: THEME.primaryTint,
    },
    pendingPillText: {
      color: THEME.primaryGlow,
      fontSize: 11,
      fontWeight: '700',
    },

    shareBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      backgroundColor: '#16A34A',
      borderRadius: 14,
      paddingVertical: 14,
    },
    shareBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },

    splitNavBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      paddingVertical: 14,
      borderRadius: 10,
      backgroundColor: THEME.yellow,
      borderWidth: 2,
      borderColor: THEME.ctaBorder,
    },
    splitNavBtnText: { color: THEME.yellowInk, fontSize: 14, fontWeight: '900' },
  refreshButton: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  deleteSpendBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 12,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: THEME.dangerBg,
  },
  deleteSpendText: { color: THEME.danger, fontSize: 13, fontWeight: '800' },
  approvalBanner: {
    marginTop: 12,
    padding: 12,
    borderRadius: 12,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.primary,
    width: '100%',
    alignItems: 'center',
    gap: 8,
  },
  approvalTitle: {
    color: THEME.textPrimary,
    fontSize: 12,
    fontWeight: '800',
    textAlign: 'center',
  },
  approvalBtnRow: { flexDirection: 'row', gap: 10 },
  approveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: THEME.mint,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 9,
  },
  approveBtnText: { color: THEME.mintInk, fontSize: 12, fontWeight: '900' },
  approvalDeclineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: THEME.dangerBg,
    borderWidth: 1,
    borderColor: THEME.danger,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 9,
  },
  approvalDeclineBtnText: { color: THEME.danger, fontSize: 12, fontWeight: '800' },
  });
