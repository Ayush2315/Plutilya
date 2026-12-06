import { useCallback, useEffect, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import {
  Bell,
  Check,
  Receipt,
  UserPlus,
  Users,
  X,
} from 'lucide-react-native';
import {
  getUrgentNotifications,
  markUrgentNotificationsRead,
  onActivityChanged,
  type ActivityEventRow,
} from '../../db/activityRepo';
import {
  respondToFriendRequestInCloud,
  respondToGroupInviteInCloud,
  respondToIncomingSplitInCloud,
  syncWithSupabase,
} from '../../services/supabaseSync';
import { useAuth } from '../../context/AuthContext';
import { useTheme, useThemedStyles } from '../../context/ThemeContext';
import { formatRelativeTime } from '../../utils/dateUtils';
import { showNotice } from '../../utils/dialogs';
import type { AppTheme } from '../../theme/theme';

export function NotificationBellPanel({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const { user } = useAuth();
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [items, setItems] = useState<ActivityEventRow[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const list = await getUrgentNotifications(20);
    setItems(list);
  }, []);

  useEffect(() => {
    void load();
    const unsub = onActivityChanged(() => {
      void load();
    });
    return unsub;
  }, [load]);

  useEffect(() => {
    if (visible) {
      void markUrgentNotificationsRead();
      if (user) {
        void syncWithSupabase(user).catch(() => {});
      }
      void load();
    }
  }, [load, user, visible]);

  async function handleFriendDecision(ev: ActivityEventRow, accept: boolean) {
    if (!ev.related_id) return;
    const raw = ev.related_id;
    const [reqId, localFidStr] = raw.split('|');
    if (!reqId) return;
    setBusyId(String(ev.id));
    try {
      await respondToFriendRequestInCloud(
        reqId,
        localFidStr ? Number(localFidStr) : null,
        accept,
      );
      await load();
    } catch (e) {
      showNotice('Action Failed', e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleSplitDecision(ev: ActivityEventRow, approve: boolean) {
    const raw = ev.related_id ?? '';
    const [expIdStr, remoteSplitId] = raw.split('|');
    const expId = Number(expIdStr);
    if (!expId) return;
    setBusyId(String(ev.id));
    try {
      await respondToIncomingSplitInCloud(expId, remoteSplitId || null, approve);
      await load();
    } catch (e) {
      showNotice('Action Failed', e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleGroupDecision(ev: ActivityEventRow, accept: boolean) {
    const raw = ev.related_id ?? '';
    const [inviteId, groupSyncId, groupName, inviterId] = raw.split('|');
    if (!inviteId || !groupSyncId) return;
    setBusyId(String(ev.id));
    try {
      await respondToGroupInviteInCloud(
        inviteId,
        groupSyncId,
        groupName || 'Group',
        inviterId || '',
        accept,
      );
      await load();
    } catch (e) {
      showNotice('Action Failed', e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setBusyId(null);
    }
  }

  function renderIcon(type: ActivityEventRow['event_type']) {
    if (type === 'friend_request') return <UserPlus size={15} color={THEME.mint} />;
    if (type === 'group_invite') return <Users size={15} color={THEME.yellow} />;
    return <Receipt size={15} color={THEME.primaryGlow} />;
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable
          style={styles.panel}
          onPress={(e) => {
            if (Platform.OS === 'web') e.stopPropagation();
          }}
        >
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              <Bell size={15} color={THEME.yellow} />
              <Text style={styles.headerTitle}>Recent Alerts</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <X size={15} color={THEME.textSecondary} />
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.list} showsVerticalScrollIndicator={false}>
            {items.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>All caught up</Text>
                <Text style={styles.emptySub}>
                  Friend requests, shared expenses toward you, and group invites appear here.
                </Text>
              </View>
            ) : (
              items.map((ev) => {
                const isPending = ev.action_state === 'pending';
                const busy = busyId === String(ev.id);
                const expId =
                  ev.event_type === 'expense_toward_you'
                    ? Number((ev.related_id ?? '').split('|')[0])
                    : 0;
                return (
                  <View
                    key={ev.id}
                    style={[styles.itemCard, isPending && styles.itemCardPending]}
                  >
                    <View style={styles.itemTop}>
                      <View style={styles.iconCircle}>{renderIcon(ev.event_type)}</View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.itemTitle} numberOfLines={2}>
                          {ev.title}
                        </Text>
                        {ev.body ? (
                          <Text style={styles.itemBody} numberOfLines={2}>
                            {ev.body}
                          </Text>
                        ) : null}
                        <Text style={styles.itemTime}>
                          {formatRelativeTime(ev.created_at)}
                        </Text>
                      </View>
                    </View>

                    {isPending ? (
                      <View style={styles.actionRow}>
                        <TouchableOpacity
                          style={styles.approveBtn}
                          disabled={busy}
                          onPress={() => {
                            if (ev.event_type === 'friend_request') {
                              void handleFriendDecision(ev, true);
                            } else if (ev.event_type === 'group_invite') {
                              void handleGroupDecision(ev, true);
                            } else {
                              void handleSplitDecision(ev, true);
                            }
                          }}
                        >
                          <Check size={12} color={THEME.mintInk} strokeWidth={3} />
                          <Text style={styles.approveText}>
                            {ev.event_type === 'group_invite' ? 'Join' : 'Approve'}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.declineBtn}
                          disabled={busy}
                          onPress={() => {
                            if (ev.event_type === 'friend_request') {
                              void handleFriendDecision(ev, false);
                            } else if (ev.event_type === 'group_invite') {
                              void handleGroupDecision(ev, false);
                            } else {
                              void handleSplitDecision(ev, false);
                            }
                          }}
                        >
                          <X size={12} color={THEME.danger} strokeWidth={3} />
                          <Text style={styles.declineText}>Decline</Text>
                        </TouchableOpacity>
                        {expId > 0 ? (
                          <TouchableOpacity
                            style={styles.viewBtn}
                            onPress={() => {
                              onClose();
                              router.push(`/expense/${expId}` as `/expense/${string}`);
                            }}
                          >
                            <Text style={styles.viewBtnText}>Inspect</Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    ) : (
                      <View style={styles.resolvedRow}>
                        <Text
                          style={[
                            styles.resolvedPill,
                            ev.action_state === 'accepted'
                              ? { color: THEME.mint }
                              : { color: THEME.textMuted },
                          ]}
                        >
                          {ev.action_state === 'accepted' ? 'Approved' : 'Declined'}
                        </Text>
                        {expId > 0 ? (
                          <TouchableOpacity
                            onPress={() => {
                              onClose();
                              router.push(`/expense/${expId}` as `/expense/${string}`);
                            }}
                          >
                            <Text style={styles.viewBtnText}>Open Spend →</Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    )}
                  </View>
                );
              })
            )}
          </ScrollView>

          <TouchableOpacity
            style={styles.footerBtn}
            onPress={() => {
              onClose();
              router.navigate('/(tabs)/settings?tab=activity' as never);
            }}
          >
            <Text style={styles.footerText}>See Full Activity in Settings →</Text>
          </TouchableOpacity>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const createStyles = (THEME: AppTheme) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.35)',
      alignItems: 'flex-end',
      paddingTop: Platform.OS === 'web' ? 66 : 56,
      paddingHorizontal: 14,
    },
    panel: {
      width: '100%',
      maxWidth: 370,
      maxHeight: '55%',
      backgroundColor: THEME.surface,
      borderRadius: 18,
      borderWidth: 1.5,
      borderColor: THEME.borderStrong,
      overflow: 'hidden',
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 14,
      paddingVertical: 11,
      borderBottomWidth: 1,
      borderBottomColor: THEME.border,
      backgroundColor: THEME.sidebar,
    },
    headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    headerTitle: { color: THEME.textPrimary, fontSize: 13, fontWeight: '900' },
    closeBtn: { padding: 4 },
    list: { paddingHorizontal: 12, paddingVertical: 10 },
    emptyBox: { paddingVertical: 22, paddingHorizontal: 10, alignItems: 'center' },
    emptyTitle: { color: THEME.textPrimary, fontSize: 13, fontWeight: '800' },
    emptySub: {
      color: THEME.textMuted,
      fontSize: 11,
      textAlign: 'center',
      marginTop: 4,
      lineHeight: 16,
    },
    itemCard: {
      padding: 10,
      borderRadius: 12,
      backgroundColor: THEME.surfaceElevated,
      borderWidth: 1,
      borderColor: THEME.border,
      marginBottom: 8,
      gap: 8,
    },
    itemCardPending: {
      borderColor: THEME.primary,
    },
    itemTop: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
    iconCircle: {
      width: 30,
      height: 30,
      borderRadius: 15,
      backgroundColor: THEME.surface,
      borderWidth: 1,
      borderColor: THEME.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    itemTitle: { color: THEME.textPrimary, fontSize: 12, fontWeight: '800' },
    itemBody: { color: THEME.textSecondary, fontSize: 11, marginTop: 2 },
    itemTime: { color: THEME.textMuted, fontSize: 10, marginTop: 3 },
    actionRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
    approveBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: THEME.mint,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    approveText: { color: THEME.mintInk, fontSize: 11, fontWeight: '900' },
    declineBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: THEME.dangerBg,
      borderWidth: 1,
      borderColor: THEME.danger,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    declineText: { color: THEME.danger, fontSize: 11, fontWeight: '800' },
    viewBtn: {
      marginLeft: 'auto',
      paddingHorizontal: 8,
      paddingVertical: 6,
    },
    viewBtnText: { color: THEME.primaryGlow, fontSize: 11, fontWeight: '800' },
    resolvedRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    resolvedPill: { fontSize: 11, fontWeight: '800' },
    footerBtn: {
      paddingVertical: 11,
      alignItems: 'center',
      borderTopWidth: 1,
      borderTopColor: THEME.border,
      backgroundColor: THEME.sidebar,
    },
    footerText: { color: THEME.yellow, fontSize: 11, fontWeight: '900' },
  });
