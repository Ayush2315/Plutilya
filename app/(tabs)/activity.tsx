import { useCallback, useState } from 'react';
import { FlatList, Platform, Pressable, RefreshControl, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { ArrowUpRight, Bell, Receipt, UserPlus, Users } from 'lucide-react-native';
import { LedgerAction, WorkspaceIcon, WorkspaceTitle, WORKSPACE_BREAKPOINT } from '../../src/components/ui/LedgerUI';
import { usePullRefresh } from '../../src/components/ui/usePullRefresh';
import { useAuth } from '../../src/context/AuthContext';
import { useTheme, useThemedStyles } from '../../src/context/ThemeContext';
import { getAllActivityEvents, getUrgentNotifications, markUrgentNotificationsRead, onActivityChanged, type ActivityEventRow } from '../../src/db/activityRepo';
import { getPendingConfirmations, resolveFriendSplitClaim, type PendingConfirmationRow } from '../../src/db/splitsRepo';
import { changeItemPayment, getJoinedGroupId, onSyncChanged, refreshCloudIfStale, refreshSocialData, respondToFriendRequestInCloud, respondToGroupInviteInCloud, respondToIncomingSplitInCloud, syncWithSupabase } from '../../src/services/supabaseSync';
import { formatINR, type AppTheme } from '../../src/theme/theme';
import { formatRelativeTime } from '../../src/utils/dateUtils';
import { showNotice } from '../../src/utils/dialogs';

type ActivityItem = { event: ActivityEventRow; key: string } | { payment: PendingConfirmationRow; key: string };

export default function ActivityScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const desktop = Platform.OS === 'web' && width >= WORKSPACE_BREAKPOINT;
  const { user } = useAuth();
  const { theme } = useTheme();
  const styles = useThemedStyles(createStyles);
  const userId = user?.id ?? null;
  const cloudEnabled = Boolean(user?.cloud_user_id);
  const [rows, setRows] = useState<ActivityItem[]>();
  const [busy, setBusy] = useState<string>();
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    const [events, notifications, payments] = await Promise.all([
      getAllActivityEvents(), getUrgentNotifications(80), getPendingConfirmations(userId),
    ]);
    const pending = notifications.filter((event) => event.action_state === 'pending');
    const pendingIds = new Set(pending.map((event) => event.id));
    setRows([
      ...payments.map((payment) => ({ payment, key: payment.item_payment_id
        ? `item-payment-${payment.item_payment_id}` : `payment-${payment.expense_id}-${payment.friend_id}` })),
      ...pending.map((event) => ({ event, key: String(event.id) })),
      ...events.filter((event) => !pendingIds.has(event.id)).map((event) => ({ event, key: String(event.id) })),
    ]);
    setFailed(false);
  }, [userId]);
  const sync = useCallback(async () => {
    await refreshSocialData(true);
    await syncWithSupabase();
  }, []);
  const { refresh, refreshing, webTouch } = usePullRefresh(load, cloudEnabled ? sync : undefined);

  useFocusEffect(useCallback(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reload = () => { void load().catch(() => setFailed(true)); };
    const syncVisible = () => {
      void refreshSocialData().catch(() => {});
      if (user?.cloud_user_id) void refreshCloudIfStale(user).catch(() => {});
    };
    reload();
    void markUrgentNotificationsRead().catch(() => {});
    if (cloudEnabled) syncVisible();
    const poll = cloudEnabled ? setInterval(syncVisible, 12000) : undefined;
    const scheduleReload = () => {
      clearTimeout(timer);
      timer = setTimeout(reload, 100);
    };
    const off = onActivityChanged(scheduleReload);
    const offSync = onSyncChanged(scheduleReload);
    return () => { clearTimeout(timer); clearInterval(poll); off(); offSync(); };
  }, [cloudEnabled, load, user]));

  async function decide(item: ActivityItem, accept: boolean) {
    if (busy) return;
    setBusy(item.key);
    try {
      if ('payment' in item) {
        if (item.payment.item_payment_id) await changeItemPayment(item.payment.item_payment_id, accept ? 'confirm' : 'decline');
        else await resolveFriendSplitClaim(item.payment.expense_id, item.payment.friend_id, accept, userId);
      } else {
        const [id, reference] = item.event.related_id?.split('|') ?? [];
        if (!id) throw new Error('This request is incomplete. Pull to refresh and try again.');
        if (item.event.event_type === 'friend_request') {
          await respondToFriendRequestInCloud(id, Number(reference) || null, accept);
        } else if (item.event.event_type === 'group_invite') {
          await respondToGroupInviteInCloud(id, accept);
          if (accept) {
            const groupId = await getJoinedGroupId(reference);
            if (groupId) router.push(`/group/${groupId}`);
            else router.navigate('/(tabs)/groups');
          }
        } else if (item.event.event_type === 'expense_toward_you') {
          await respondToIncomingSplitInCloud(Number(id), reference || null, accept);
        }
      }
      await load();
    } catch (error) {
      showNotice('Could not update request', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setBusy(undefined);
    }
  }

  async function openGroup(event: ActivityEventRow) {
    const groupId = await getJoinedGroupId(event.related_id?.split('|')[1]);
    if (groupId) router.push(`/group/${groupId}`);
    else router.navigate('/(tabs)/groups');
  }

  function renderRow(item: ActivityItem, index: number) {
    const payment = 'payment' in item ? item.payment : undefined;
    const event = 'event' in item ? item.event : undefined;
    const isPending = Boolean(payment) || event?.action_state === 'pending';
    const previous = rows?.[index - 1];
    const previousPending = previous && ('payment' in previous || previous.event.action_state === 'pending');
    const type = event?.event_type;
    const Icon = type === 'friend_request' || type === 'friend_approved' ? UserPlus : type === 'group_invite' ? Users : Receipt;
    const expenseRelated = type === 'expense_toward_you' || type === 'expense_logged' || type === 'split_sent' || type === 'settlement';
    const expenseId = payment?.expense_id ?? (expenseRelated ? Number(event?.related_id?.split('|')[0]) || 0 : 0);
    const title = payment ? `${payment.friend_name} marked ${payment.item_name ?? payment.merchant} as paid` : event?.title;
    const time = payment?.claimed_paid_at ?? event?.created_at;
    const acceptedLabel = type === 'group_invite' ? 'Joined' : 'Accepted';
    const itemizedRequest = type === 'expense_toward_you' && event?.remote_id?.startsWith('items_');

    return (
      <>
        {(index === 0 || (previousPending && !isPending)) && <Text accessibilityRole="header" style={styles.section}>{isPending ? 'Needs your reply' : 'Recent activity'}</Text>}
        <View style={styles.card}>
          <View style={styles.cardMain}>
            <WorkspaceIcon color={isPending ? 'violet' : 'mint'}><Icon size={18} color={isPending ? theme.info : theme.success} /></WorkspaceIcon>
            <View style={styles.detail}>
              <Text style={styles.rowTitle}>{title}</Text>
              {payment ? <Text style={styles.body}>Payment of {formatINR(payment.total_owed)} awaiting confirmation</Text> : event?.body ? <Text style={styles.body}>{event.body}</Text> : null}
              {time && <Text style={styles.time}>{formatRelativeTime(time)}</Text>}
            </View>
            {isPending || !expenseId ? null : (
              <Pressable accessibilityRole="button" accessibilityLabel={`Open ${title ?? 'expense'}`} style={styles.link}
                onPress={() => router.push(`/expense/${expenseId}`)}>
                <ArrowUpRight size={17} color={theme.textSecondary} />
              </Pressable>
            )}
          </View>
          {isPending && itemizedRequest ? (
            <View style={styles.actions}>
              <LedgerAction secondary onPress={() => router.push(`/expense/${expenseId}`)}>Review bill</LedgerAction>
            </View>
          ) : isPending ? (
            <View style={styles.actions}>
              <LedgerAction disabled={Boolean(busy)} onPress={() => void decide(item, true)}>
                {busy === item.key ? 'Saving…' : payment ? 'Confirm payment' : type === 'group_invite' ? 'Join group' : 'Accept'}
              </LedgerAction>
              <LedgerAction secondary disabled={Boolean(busy)} onPress={() => void decide(item, false)}>Decline</LedgerAction>
              {expenseId > 0 && <Pressable accessibilityRole="button" style={styles.link} onPress={() => router.push(`/expense/${expenseId}`)}><Text style={styles.rowTitle}>View bill</Text></Pressable>}
            </View>
          ) : event?.action_state === 'accepted' || event?.action_state === 'declined' ? (
            <View style={styles.status}>
              <Text style={styles.body}>{event.action_state === 'accepted' ? acceptedLabel : 'Declined'}</Text>
              {type === 'group_invite' && event.action_state === 'accepted' && (
                <Pressable accessibilityRole="button" style={styles.link} onPress={() => { void openGroup(event).catch(() => showNotice('Could not open group', 'Pull to refresh and try again.')); }}><Text style={styles.rowTitle}>Open group</Text></Pressable>
              )}
            </View>
          ) : null}
        </View>
      </>
    );
  }

  return (
    <FlatList style={styles.screen} contentContainerStyle={styles.page} data={rows ?? []} keyExtractor={(item) => item.key}
      {...webTouch} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
      ListHeaderComponent={Platform.OS === 'web' ? (
        <View style={[styles.heading, desktop && styles.desktopHeading]}>
          {desktop && <WorkspaceTitle title="Activity" />}
          <Pressable accessibilityRole="button" disabled={refreshing} style={styles.link} onPress={() => void refresh()}>
            <Text style={styles.body}>{refreshing ? 'Refreshing…' : 'Refresh activity'}</Text>
          </Pressable>
        </View>
      ) : undefined}
      renderItem={({ item, index }) => renderRow(item, index)}
      ListEmptyComponent={(
        <View style={styles.card}>
          <WorkspaceIcon color="mint"><Bell size={20} color={theme.success} /></WorkspaceIcon>
          <Text style={styles.rowTitle}>{failed ? 'Could not load activity' : rows ? 'All caught up' : 'Loading activity…'}</Text>
          {rows && !failed && <Text style={styles.body}>Friend requests, shared bills, and group invitations will appear here.</Text>}
        </View>
      )}
    />
  );
}

const createStyles = (theme: AppTheme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.canvas },
  page: { paddingHorizontal: 18, paddingBottom: 24, width: '100%', maxWidth: 740, alignSelf: 'center' },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  desktopHeading: { paddingTop: 21, paddingBottom: 9 },
  section: { color: theme.textPrimary, fontSize: 21, fontWeight: '800', marginTop: 16, marginBottom: 10, letterSpacing: -0.4 },
  card: { backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, borderRadius: 15, padding: 14, marginBottom: 8, gap: 10 },
  cardMain: { flexDirection: 'row', alignItems: 'flex-start', gap: 11 },
  detail: { flex: 1, gap: 3 },
  rowTitle: { fontSize: 15, fontWeight: '700', color: theme.textPrimary },
  body: { color: theme.textSecondary, fontSize: 13 },
  time: { color: theme.textMuted, fontSize: 12 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, alignItems: 'center' },
  status: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  link: { minHeight: 44, minWidth: 44, justifyContent: 'center', paddingHorizontal: 5, alignSelf: 'flex-start' },
});
