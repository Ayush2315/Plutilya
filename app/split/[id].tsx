import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Switch,
  Alert,
  Platform,
  StyleSheet,
} from 'react-native';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import {
  Plus,
  Minus,
  Check,
  Users,
  Scale,
  AlertTriangle,
} from 'lucide-react-native';
import { getExpenseById } from '../../src/db/itemsRepo';
import { useAuth } from '../../src/context/AuthContext';
import {
  getApprovedFriendNames,
  getAllGroupsWithMembers,
  type GroupWithMembers,
} from '../../src/db/groupsRepo';
import {
  ensureExpenseItems,
  getExistingSplitBootstrap,
  saveExpenseSplits,
  type SplitInput,
} from '../../src/db/splitsRepo';
import {
  calculateItemizedSplitDetailed,
  allocateShareToItems,
  allocateReceiptPayments,
  type SplitItem,
  type SplitParticipant,
  type SplitAssignments,
} from '../../src/services/splitEngine';
import { recordAppCheckinAndEvaluate } from '../../src/services/achievementsEngine';
import { useViceFeedback } from '../../src/context/ViceFeedbackContext';
import { showNotice } from '../../src/utils/dialogs';
import type { Expense, Friend } from '../../src/types/models';
import { useTheme, useThemedStyles } from '../../src/context/ThemeContext';
import { TABULAR_NUMS, formatINR, type AppTheme } from '../../src/theme/theme';
import { AvatarBadge } from '../../src/components/ui/AvatarBadge';
import { ViceCardArt, ViceGlassCard, ViceScreen } from '../../src/components/ui/ViceArt';
import {
  AnimatedBar,
  FadeSlideIn,
  ShimmerSweep,
  SpringButton,
} from '../../src/components/ui/Motion';

export default function SplitExpenseScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const ownLabel = user?.display_name || user?.username || 'You';
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { celebrateSecrets } = useViceFeedback();
  const expenseId = Number(id);

  const [expense, setExpense] = useState<Expense | null>(null);
  const [items, setItems] = useState<(SplitItem & { is_summary: number })[]>([]);
  const [friends, setFriends] = useState<Pick<Friend, 'id' | 'name'>[]>([]);
  const [groups, setGroups] = useState<GroupWithMembers[]>([]);

  const [includeMe, setIncludeMe] = useState(true);
  const [selectedFriendIds, setSelectedFriendIds] = useState<Set<number>>(
    new Set(),
  );
  const [assignments, setAssignments] = useState<SplitAssignments>({});
  const [itemPayers, setItemPayers] = useState<Partial<Record<number, number | 'ME'>>>({});
  const [payerPicker, setPayerPicker] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const hasCustomizedSingleRef = useRef(false);

  useFocusEffect(
    useCallback(() => {
      (async () => {
        hasCustomizedSingleRef.current = false;
        const [exp, allF, allG, ensured, existing] = await Promise.all([
          getExpenseById(expenseId),
          getApprovedFriendNames(),
          getAllGroupsWithMembers(),
          ensureExpenseItems(expenseId),
          getExistingSplitBootstrap(expenseId),
        ]);
        setExpense(exp);
        setFriends(allF);
        setGroups(allG);
        setItems(ensured.some((item) => !item.is_summary) ? ensured.filter((item) => !item.is_summary) : ensured);

        if (existing.friendIds.length > 0) {
          hasCustomizedSingleRef.current = true;
          setSelectedFriendIds(new Set(existing.friendIds));
          setAssignments(existing.assignments);
        } else if (exp?.paid_by_friend_id) {
          setSelectedFriendIds(new Set([exp.paid_by_friend_id]));
        }
      })();
    }, [expenseId]),
  );

  const participants: SplitParticipant[] = useMemo(() => {
    const list: SplitParticipant[] = [];
    if (includeMe) list.push({ id: 'ME', name: 'Me' });
    for (const fid of selectedFriendIds) {
      const f = friends.find((fr) => fr.id === fid);
      if (f) list.push({ id: f.id, name: f.name });
    }
    return list;
  }, [friends, includeMe, selectedFriendIds]);

  function payerFor(item: number): SplitParticipant {
    const id = itemPayers[item] ?? expense?.paid_by_friend_id ?? 'ME';
    return { id, name: id === 'ME' ? ownLabel : friends.find((friend) => friend.id === id)?.name ?? 'Friend' };
  }

  // For single-item non-itemized bills, keep equal 1:1 weights synced across newly selected
  // participants until the user manually customizes steppers.
  useEffect(() => {
    if (items.length === 1 && participants.length > 0 && !hasCustomizedSingleRef.current) {
      const single = items[0];
      const equalMap: Record<string, number> = {};
      for (const p of participants) equalMap[String(p.id)] = 1;
      setAssignments((prev) => {
        const cur = prev[single.id] ?? {};
        const curKeys = Object.keys(cur);
        const eqKeys = Object.keys(equalMap);
        if (
          curKeys.length === eqKeys.length &&
          eqKeys.every((k) => cur[k] === 1)
        ) {
          return prev;
        }
        return { ...prev, [single.id]: equalMap };
      });
    }
  }, [items, participants]);

  const splitSummary = useMemo(() => {
    if (!expense || items.length === 0 || participants.length === 0) {
      return null;
    }
    return calculateItemizedSplitDetailed({
      expenseTotal: expense.amount,
      items,
      participants,
      assignments,
    });
  }, [assignments, expense, items, participants]);

  function toggleFriend(fid: number) {
    setSelectedFriendIds((prev) => {
      const next = new Set(prev);
      if (next.has(fid)) next.delete(fid);
      else next.add(fid);
      return next;
    });
  }

  function selectGroup(g: GroupWithMembers) {
    setSelectedFriendIds((prev) => {
      const next = new Set(prev);
      for (const m of g.members) if (friends.some((friend) => friend.id === m.id)) next.add(m.id);
      return next;
    });
  }

  function setAssign(itemId: number, pKey: string, qty: number) {
    hasCustomizedSingleRef.current = true;
    setAssignments((prev) => ({
      ...prev,
      [itemId]: { ...(prev[itemId] ?? {}), [pKey]: Math.max(0, qty) },
    }));
  }

  function getAssign(itemId: number, pKey: string): number {
    return assignments[itemId]?.[pKey] ?? 0;
  }

  function splitItemEqually(itemId: number) {
    if (participants.length === 0) return;
    const newAssign: Record<string, number> = {};
    for (const p of participants) newAssign[String(p.id)] = 1;
    setAssignments((prev) => ({ ...prev, [itemId]: newAssign }));
  }

  function autoSplitRemaining() {
    if (participants.length === 0) return;
    const next: SplitAssignments = { ...assignments };
    for (const item of items) {
      const current = next[item.id] ?? {};
      const sumW = Object.values(current).reduce((s, v) => s + v, 0);
      if (sumW <= 0) {
        const eq: Record<string, number> = {};
        for (const p of participants) eq[String(p.id)] = 1;
        next[item.id] = eq;
      }
    }
    setAssignments(next);
  }

  async function handleSave() {
    if (!expense || !splitSummary || splitSummary.results.length === 0) {
      showNotice('Nothing to Save', 'Select at least one participant.');
      return;
    }
    if (!splitSummary.isBalanced) {
      showNotice(
        'Unassigned Items',
        `₹${splitSummary.unassignedItemsTotal.toFixed(2)} of items are unassigned. Assign all items or tap "Auto-Split Remaining" so totals match strictly.`,
      );
      return;
    }

    setSaving(true);
    try {
      const splitInputs: SplitInput[] = [];
      const paidByFriendId = expense.paid_by_friend_id ?? null;
      const me = splitSummary.results.find((result) => result.participantId === 'ME');
      const itemPayments = items.some((item) => !item.is_summary) ? allocateReceiptPayments(items,
        splitSummary.results.map((person) => person.participantId === 'ME' ? { ...person, name: ownLabel } : person),
        payerFor, false) : undefined;
      for (const result of itemPayments ? [] : splitSummary.results) {
        const target = paidByFriendId
          ? (result.participantId === 'ME' ? paidByFriendId : null)
          : (typeof result.participantId === 'number' ? result.participantId : null);
        if (target === null || result.finalTotal <= 0) continue;
        for (const line of allocateShareToItems(result, items[0].id)) {
          splitInputs.push({
            expense_item_id: line.itemId,
            friend_id: target,
            share_quantity: line.shareQty,
            share_amount: line.amount,
            direction: paidByFriendId ? 'i_owe' : 'owed_to_me',
          });
        }
      }
      await saveExpenseSplits(expenseId, splitInputs, me?.finalTotal ?? 0, itemPayments);
      const unlocked = await recordAppCheckinAndEvaluate();
      if (unlocked.length > 0) celebrateSecrets(unlocked);

      if (Platform.OS === 'web') {
        showNotice('Split Saved', 'Exact shares recorded to Plutilya.');
        router.back();
      } else {
        Alert.alert('✅ Split Saved!', '', [
          { text: 'OK', onPress: () => router.back() },
        ]);
      }
    } catch (e: unknown) {
      showNotice('Error', e instanceof Error ? e.message : 'Unknown error');
    } finally {
      setSaving(false);
    }
  }

  if (!expense) {
    return (
      <ViceScreen>
        <View style={styles.center}>
          <Text style={styles.muted}>Loading…</Text>
        </View>
      </ViceScreen>
    );
  }

  const results = splitSummary?.results ?? [];
  const hasFriends = selectedFriendIds.size > 0;
  const hasBalanced = splitSummary?.isBalanced ?? false;
  const payerLabel = expense.paid_by_friend_id
    ? friends.find((f) => f.id === expense.paid_by_friend_id)?.name ?? 'Friend'
    : 'You';

  return (
    <ViceScreen>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
      {/* ── Stepped Progress Header ─────────────── */}
      <View style={styles.stepBar}>
        <StepPill num="1" label="People" active done={hasFriends} />
        <View style={styles.stepArrow} />
        <StepPill
          num="2"
          label="Items"
          active={participants.length > 0}
          done={hasBalanced}
        />
        <View style={styles.stepArrow} />
        <StepPill
          num="3"
          label="Review"
          active={results.length > 0 && hasBalanced}
          done={false}
        />
      </View>

      {/* ── Expense Hero ────────────────────────── */}
      <FadeSlideIn delay={0}>
        <LinearGradient
          colors={THEME.heroGradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.heroCard}
        >
          <ViceCardArt />
          <ShimmerSweep />
          <Text style={styles.title} numberOfLines={1}>
            {expense.merchant}
          </Text>
          <Text style={styles.subtitle}>{formatINR(expense.amount)}</Text>
          <Text style={styles.payerHint}>Paid by {payerLabel}</Text>
        </LinearGradient>
      </FadeSlideIn>

      {/* ── Step 1: Participants ────────────────── */}
      <Text style={styles.sectionTitle}>1. Select Participants</Text>

      <View style={styles.meCard}>
        <View style={styles.meLeft}>
          <AvatarBadge name="Me" size={32} />
          <Text style={styles.meLabel}>Include Me in split</Text>
        </View>
        <Switch
          value={includeMe}
          onValueChange={setIncludeMe}
          trackColor={{ false: '#2A2A35', true: 'rgba(244,114,182,0.45)' }}
          thumbColor={includeMe ? THEME.primaryGlow : '#888'}
        />
      </View>

      {groups.length > 0 && (
        <>
          <Text style={styles.miniLabel}>QUICK-PICK GROUP</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ marginBottom: 10 }}
          >
            {groups.map((g) => (
              <TouchableOpacity
                key={g.id}
                style={styles.groupChip}
                onPress={() => selectGroup(g)}
              >
                <Users size={13} color={THEME.primaryGlow} />
                <Text style={styles.groupChipText}>
                  {g.name} ({g.member_count})
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </>
      )}

      <Text style={styles.miniLabel}>FRIENDS</Text>
      <View style={styles.friendsGrid}>
        {friends.map((f) => {
          const sel = selectedFriendIds.has(f.id);
          return (
            <TouchableOpacity
              key={f.id}
              style={[styles.friendChip, sel && styles.friendChipActive]}
              onPress={() => toggleFriend(f.id)}
              activeOpacity={0.78}
            >
              <AvatarBadge name={f.name} size={24} />
              <Text
                style={[styles.friendChipText, sel && styles.friendChipTextActive]}
              >
                {f.name}
              </Text>
              {sel && <Check size={13} color={THEME.primaryGlow} strokeWidth={3} />}
            </TouchableOpacity>
          );
        })}
        {friends.length === 0 && (
          <Text style={styles.muted}>Add friends in the Groups tab first.</Text>
        )}
      </View>

      {/* ── Step 2: Assign Items ────────────────── */}
      {participants.length > 0 && (
        <>
          <View style={styles.assignHeaderRow}>
            <Text style={styles.sectionTitle}>2. Assign Items</Text>
            {splitSummary && splitSummary.unassignedItemsTotal > 0.005 && (
              <TouchableOpacity
                style={styles.autoRemBtn}
                onPress={autoSplitRemaining}
              >
                <Scale size={12} color={THEME.warning} />
                <Text style={styles.autoRemText}>Auto-Split Remaining</Text>
              </TouchableOpacity>
            )}
          </View>

          {splitSummary && splitSummary.unassignedItemsTotal > 0.005 && (
            <View style={styles.unassignedBanner}>
              <AlertTriangle size={14} color={THEME.warning} />
              <Text style={styles.unassignedText}>
                {formatINR(splitSummary.unassignedItemsTotal)} unassigned — assign
                all items so total equals {formatINR(expense.amount)}.
              </Text>
            </View>
          )}

          {items.map((item) => (
            <View key={item.id} style={styles.itemCard}>
              <View style={styles.itemHeader}>
                <Text style={styles.itemName} numberOfLines={1}>
                  {item.item_name}
                </Text>
                <Text style={styles.itemTotal}>
                  {formatINR(item.unit_price * item.quantity, false)}
                </Text>
              </View>
              {!item.is_summary && (
                <>
                  <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Choose who paid for ${item.item_name}`}
                    style={styles.eqBtn} onPress={() => setPayerPicker((current) => current === item.id ? null : item.id)}>
                    <Text style={styles.itemName}>Paid by {payerFor(item.id).id === 'ME' ? 'You' : payerFor(item.id).name}</Text>
                  </TouchableOpacity>
                  {payerPicker === item.id && (
                    <View style={styles.friendsGrid}>
                      {[{ id: 'ME' as const, name: 'You' }, ...friends].map(({ id: personId, name }) => (
                        <TouchableOpacity key={personId} accessibilityRole="button" style={styles.friendChip} onPress={() => {
                          setItemPayers((current) => ({ ...current, [item.id]: personId }));
                          setPayerPicker(null);
                        }}>
                          <Text style={styles.friendChipText}>{name}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  )}
                </>
              )}

              <TouchableOpacity
                style={styles.eqBtn}
                onPress={() => splitItemEqually(item.id)}
              >
                <Scale size={12} color={THEME.primaryGlow} />
                <Text style={styles.eqBtnText}>Split Equally</Text>
              </TouchableOpacity>

              {participants.map((p) => {
                const pKey = String(p.id);
                const qty = getAssign(item.id, pKey);
                return (
                  <View key={pKey} style={styles.assignRow}>
                    <View style={styles.assignLeft}>
                      <AvatarBadge name={p.name} size={26} />
                      <Text style={styles.assignName}>{p.name}</Text>
                    </View>
                    <View style={styles.stepper}>
                      <TouchableOpacity
                        style={styles.stepBtn}
                        onPress={() => setAssign(item.id, pKey, qty - 1)}
                      >
                        <Minus size={13} color={THEME.textPrimary} />
                      </TouchableOpacity>
                      <Text style={styles.stepQty}>{qty}</Text>
                      <TouchableOpacity
                        style={styles.stepBtn}
                        onPress={() => setAssign(item.id, pKey, qty + 1)}
                      >
                        <Plus size={13} color={THEME.textPrimary} />
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })}
            </View>
          ))}
        </>
      )}

      {/* ── Step 3: Summary ─────────────────────── */}
      {results.length > 0 && (
        <>
          <Text style={styles.sectionTitle}>3. Split Review</Text>
          {results.map((r) => {
            const sharePct =
              expense.amount > 0
                ? Math.min(100, Math.round((r.finalTotal / expense.amount) * 100))
                : 0;
            return (
              <ViceGlassCard key={String(r.participantId)} style={styles.summaryRow}>
                <AvatarBadge name={r.name} size={36} />
                <View style={styles.summaryLeft}>
                  <View style={styles.summaryTitleRow}>
                    <Text style={styles.summaryName}>{r.name}</Text>
                    <Text style={styles.summaryTotal}>{formatINR(r.finalTotal)}</Text>
                  </View>
                  <Text style={styles.summaryDetail}>
                    Items {formatINR(r.itemSubtotal)}
                    {Math.abs(r.extraFeeShare) >= 0.01
                      ? ` ${r.extraFeeShare > 0 ? '+' : '−'}${formatINR(Math.abs(r.extraFeeShare))} fees`
                      : ''}
                  </Text>
                  <View style={{ marginTop: 6 }}>
                    <AnimatedBar percent={sharePct} color={THEME.primaryGlow} height={4} />
                  </View>
                </View>
              </ViceGlassCard>
            );
          })}

          <SpringButton
            onPress={handleSave}
            disabled={saving || !hasBalanced}
            style={{ marginTop: 18 }}
          >
            <LinearGradient
              colors={THEME.accentGradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.saveBtn}
            >
              <ShimmerSweep />
              <Check size={17} color={THEME.yellowInk} strokeWidth={2.8} />
              <Text style={styles.saveBtnText}>
                {saving ? 'Saving…' : 'Save Split'}
              </Text>
            </LinearGradient>
          </SpringButton>
        </>
      )}
      </ScrollView>
    </ViceScreen>
  );
}

function StepPill({
  num,
  label,
  active,
  done,
}: {
  num: string;
  label: string;
  active: boolean;
  done: boolean;
}) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={[styles.stepPill, active && styles.stepPillActive]}>
      <View
        style={[
          styles.stepNumCircle,
          done
            ? { backgroundColor: THEME.success }
            : active
              ? { backgroundColor: THEME.primary }
              : { backgroundColor: THEME.surfaceHighlight },
        ]}
      >
        <Text
          style={[
            styles.stepNumText,
            (done || active) && { color: THEME.yellowInk },
          ]}
        >
          {done ? '✓' : num}
        </Text>
      </View>
      <Text style={[styles.stepLabel, active && { color: THEME.textPrimary }]}>
        {label}
      </Text>
    </View>
  );
}

const createStyles = (THEME: AppTheme) =>
  StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  content: {
    padding: 18,
    paddingBottom: 48,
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
  muted: { color: THEME.textMuted, fontSize: 13 },

  stepBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  stepPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  stepPillActive: {
    borderColor: THEME.borderStrong,
    backgroundColor: THEME.surfaceElevated,
  },
  stepNumCircle: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepNumText: { color: THEME.textSecondary, fontSize: 10, fontWeight: '800' },
  stepLabel: { color: THEME.textMuted, fontSize: 12, fontWeight: '700' },
  stepArrow: {
    flex: 1,
    height: 1,
    backgroundColor: THEME.borderStrong,
    marginHorizontal: 6,
  },

  heroCard: {
    borderRadius: 22,
    padding: 20,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderTopColor: THEME.borderSpecular,
    alignItems: 'center',
    overflow: 'hidden',
  },
  title: { color: THEME.textSecondary, fontSize: 14, fontWeight: '600' },
  subtitle: {
    ...TABULAR_NUMS,
    color: THEME.textPrimary,
    fontSize: 30,
    fontWeight: '800',
    marginTop: 4,
  },
  payerHint: {
    color: THEME.primaryGlow,
    fontSize: 11,
    fontWeight: '700',
    marginTop: 4,
  },

  sectionTitle: {
    color: THEME.textPrimary,
    fontSize: 15,
    fontWeight: '700',
    marginTop: 22,
    marginBottom: 10,
  },
  miniLabel: {
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.9,
    marginTop: 10,
    marginBottom: 6,
  },

  meCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: THEME.surface,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  meLeft: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  meLabel: { color: THEME.textPrimary, fontSize: 14, fontWeight: '600' },

  groupChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    marginRight: 8,
  },
  groupChipText: { color: THEME.textPrimary, fontSize: 12, fontWeight: '600' },

  friendsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  friendChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 20,
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  friendChipActive: {
    borderColor: THEME.primary,
    backgroundColor: THEME.primaryTint,
  },
  friendChipText: { color: THEME.textSecondary, fontSize: 13, fontWeight: '600' },
  friendChipTextActive: { color: THEME.textPrimary, fontWeight: '700' },

  assignHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 14,
  },
  autoRemBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: THEME.warningBg,
    borderWidth: 1,
    borderColor: 'rgba(251,191,36,0.35)',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginTop: 12,
  },
  autoRemText: { color: THEME.warning, fontSize: 11, fontWeight: '700' },
  unassignedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: THEME.warningBg,
    borderRadius: 12,
    padding: 10,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: 'rgba(251,191,36,0.3)',
  },
  unassignedText: {
    flex: 1,
    color: THEME.warning,
    fontSize: 12,
    fontWeight: '600',
  },

  itemCard: {
    backgroundColor: THEME.surface,
    borderRadius: 16,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  itemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  itemName: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
    marginRight: 8,
  },
  itemTotal: {
    ...TABULAR_NUMS,
    color: THEME.success,
    fontSize: 14,
    fontWeight: '800',
  },
  eqBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    backgroundColor: THEME.primaryTint,
    borderWidth: 1,
    borderColor: 'rgba(244,114,182,0.4)',
    marginBottom: 8,
  },
  eqBtnText: { color: THEME.primaryGlow, fontSize: 11, fontWeight: '700' },

  assignRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
  },
  assignLeft: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  assignName: { color: THEME.textSecondary, fontSize: 13, fontWeight: '600' },
  stepper: { flexDirection: 'row', alignItems: 'center' },
  stepBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepQty: {
    ...TABULAR_NUMS,
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '700',
    marginHorizontal: 10,
  },

  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    padding: 13,
    marginBottom: 8,
    gap: 12,
  },
  summaryLeft: { flex: 1 },
  summaryTitleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  summaryName: { color: THEME.textPrimary, fontSize: 14, fontWeight: '800' },
  summaryDetail: {
    ...TABULAR_NUMS,
    color: THEME.textMuted,
    fontSize: 11,
    marginTop: 2,
  },
  summaryTotal: {
    ...TABULAR_NUMS,
    color: THEME.success,
    fontSize: 16,
    fontWeight: '800',
  },

  saveBtnWrap: { marginTop: 18, borderRadius: 16, overflow: 'hidden' },
  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 16,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: THEME.ctaBorder,
    overflow: 'hidden',
  },
  saveBtnText: { color: THEME.yellowInk, fontSize: 16, fontWeight: '900' },
  });
