import { useState, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  FlatList,
  Platform,
  RefreshControl,
  Modal,
  ScrollView,
  StyleSheet,
} from 'react-native';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import {
  Share2,
  UserPlus,
  X,
  Trash2,
  CheckCircle2,
  Plus,
} from 'lucide-react-native';
import {
  getGroupById,
  deleteGroup,
  removeMemberFromGroup,
  addMemberToGroup,
  getAllFriends,
  type GroupWithMembers,
} from '../../src/db/groupsRepo';
import { getGroupDuesSummary, type GroupDuesRow } from '../../src/db/splitsRepo';
import { confirmAction, showNotice } from '../../src/utils/dialogs';
import { shareText } from '../../src/utils/shareText';
import type { Friend } from '../../src/types/models';
import { useTheme, useThemedStyles } from '../../src/context/ThemeContext';
import { TABULAR_NUMS, formatINR, type AppTheme } from '../../src/theme/theme';
import { AvatarBadge } from '../../src/components/ui/AvatarBadge';
import { EmptyState } from '../../src/components/ui/EmptyState';
import { ViceScreen } from '../../src/components/ui/ViceArt';

import { refreshSocialData, removeSharedGroupInvites } from '../../src/services/supabaseSync';
import { usePullRefresh } from '../../src/components/ui/usePullRefresh';
import { onActivityChanged } from '../../src/db/activityRepo';

export default function GroupDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const groupId = Number(id);

  const [group, setGroup] = useState<GroupWithMembers | null>();
  const [allFriends, setAllFriends] = useState<Friend[]>([]);
  const [showAddModal, setShowAddModal] = useState(false);
  const [dues, setDues] = useState<GroupDuesRow[]>([]);

  const load = useCallback(async () => {
    if (!id) return;
    const [g, friends, d] = await Promise.all([
      getGroupById(groupId),
      getAllFriends(),
      getGroupDuesSummary(groupId),
    ]);
    setGroup(g);
    setAllFriends(friends);
    setDues(d);
  }, [id, groupId]);

  const sync = useCallback(() => refreshSocialData(true), []);
  const { refresh, refreshing, webTouch } = usePullRefresh(load, sync);
  useFocusEffect(useCallback(() => {
    const reload = () => { void load().catch(() => {}); };
    const syncVisible = () => { void refreshSocialData().catch(() => {}); };
    reload();
    syncVisible();
    const unsubscribe = onActivityChanged(reload);
    const poll = setInterval(syncVisible, 12000);
    return () => { clearInterval(poll); unsubscribe(); };
  }, [load]));

  function confirmRemoveMember(friend: Friend) {
    if (!group) return;
    confirmAction(
      'Remove member?',
      `Remove "${friend.name}" from "${group.name}"?`,
      async () => {
        try {
          await removeSharedGroupInvites(group.id, friend.id);
          await removeMemberFromGroup(group.id, friend.id);
          await load();
        } catch (error) {
          showNotice('Could not remove member', error instanceof Error ? error.message : 'Try again.');
        }
      },
      'Remove',
    );
  }

  const nonMembers = allFriends.filter(
    (f) => !group?.members.some((m) => m.id === f.id),
  );

  async function handleAddMember(friendId: number) {
    if (!group) return;
    try {
      await addMemberToGroup(group.id, friendId);
      setShowAddModal(false);
      await load();
      await refreshSocialData(true);
      await load();
    } catch {
      showNotice('Could not send invitation', 'Pull to refresh to retry any saved invitation.');
    }
  }

  function confirmDeleteGroup() {
    if (!group) return;
    confirmAction(
      'Delete group?',
      `Permanently delete "${group.name}"?`,
      async () => {
        try {
          await removeSharedGroupInvites(group.id);
          await deleteGroup(group.id);
          router.back();
        } catch (error) {
          showNotice('Could not delete group', error instanceof Error ? error.message : 'Try again.');
        }
      },
    );
  }

  async function handleReminder(d: GroupDuesRow) {
    const msg = `Hey ${d.friend_name}, your outstanding balance with me is ${formatINR(d.total_unsettled)}. Please check our shared expenses in Plutilya.`;
    await shareText(msg, `Payment reminder for ${d.friend_name}`);
  }

  if (!group) {
    return (
      <ViceScreen>
        <View style={styles.center}>
          <Text style={styles.muted}>{group === null ? 'This group is no longer available.' : 'Loading…'}</Text>
        </View>
      </ViceScreen>
    );
  }

  const activeBalances = dues.filter((d) => Math.abs(d.total_unsettled) > 0.005);
  const duesByMember = new Map(dues.map((d) => [d.friend_id, d.total_unsettled]));

  return (
    <ViceScreen>
      <FlatList
        style={styles.container}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
        {...webTouch}
        data={group.members}
        keyExtractor={(item) => String(item.id)}
        ListHeaderComponent={
          <>
            <LinearGradient
              colors={THEME.heroGradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.headerCard}
            >
              <AvatarBadge name={group.name} size={56} />
              <Text style={styles.headerName}>{group.name}</Text>
              <Text style={styles.headerCount}>
                {group.member_count} other member{group.member_count !== 1 ? 's' : ''}
              </Text>
            </LinearGradient>
            {Platform.OS === 'web' && (
              <TouchableOpacity accessibilityRole="button" onPress={() => void refresh()} disabled={refreshing}>
                <Text style={styles.addMemberBtnText}>{refreshing ? 'Refreshing…' : 'Refresh group'}</Text>
              </TouchableOpacity>
            )}

            {activeBalances.length > 0 && (
              <>
                <Text style={styles.sectionTitle}>Your balances with members</Text>
                {activeBalances.map((d) => {
                  const friendOwesYou = d.total_unsettled > 0;
                  return (
                    <View key={d.friend_id} style={styles.duesRow}>
                      <AvatarBadge name={d.friend_name} size={38} />
                      <View style={styles.duesLeft}>
                        <Text style={styles.duesName}>{d.friend_name}</Text>
                        <Text
                          style={[
                            styles.duesAmount,
                            { color: friendOwesYou ? THEME.warning : THEME.danger },
                          ]}
                        >
                          {friendOwesYou
                            ? `Owes you ${formatINR(d.total_unsettled)}`
                            : `You owe ${formatINR(Math.abs(d.total_unsettled))}`}
                        </Text>
                      </View>
                      {friendOwesYou && (
                        <TouchableOpacity
                          style={styles.reminderBtn}
                          onPress={() => handleReminder(d)}
                        >
                          <Share2 size={13} color={THEME.success} />
                          <Text style={styles.reminderBtnText}>Remind</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  );
                })}
              </>
            )}

            {activeBalances.length === 0 && dues.length > 0 && (
              <View style={styles.allClearCard}>
                <CheckCircle2 size={18} color={THEME.success} />
                <Text style={styles.allClearText}>
                  No outstanding balances with these members.
                </Text>
              </View>
            )}

            <View style={styles.sectionRow}>
              <Text style={styles.sectionTitle}>Members</Text>
              {!group.remote_creator_id && nonMembers.length > 0 && (
                <TouchableOpacity
                  style={styles.addMemberBtn}
                  onPress={() => setShowAddModal(true)}
                >
                  <Plus size={14} color={THEME.primaryGlow} />
                  <Text style={styles.addMemberBtnText}>Add Member</Text>
                </TouchableOpacity>
              )}
            </View>
            {group.members.length === 0 && (
              <EmptyState
                icon={<UserPlus size={22} color={THEME.primaryGlow} />}
                title="No members in this group"
                subtitle="Add friends to start splitting bills together."
              />
            )}
          </>
        }
        renderItem={({ item }) => {
          const bal = duesByMember.get(item.id) ?? 0;
          const label = item.invite_status === 'queued' ? 'Waiting to send'
            : item.invite_status === 'pending' ? 'Invite pending'
            : item.invite_status === 'declined' ? 'Invite declined'
            : bal > 0.005
              ? `Owes ${formatINR(bal, false)}`
              : bal < -0.005
                ? `You owe ${formatINR(Math.abs(bal), false)}`
                : 'Settled';
          const pillColor =
            bal > 0.005
              ? { color: THEME.warning, bg: THEME.warningBg, border: 'rgba(251,191,36,0.3)' }
              : bal < -0.005
                ? { color: THEME.danger, bg: THEME.dangerBg, border: 'rgba(251,113,133,0.3)' }
                : { color: THEME.success, bg: THEME.successBg, border: 'rgba(45,212,191,0.3)' };

          return (
            <View style={styles.memberCard}>
              <AvatarBadge name={item.name} size={38} />
              <View style={styles.memberInfo}>
                <Text style={styles.memberName}>{item.name}</Text>
                <Text style={styles.memberPhone}>
                  {item.username ? `@${item.username}` : label}
                </Text>
              </View>
              <View
                style={[
                  styles.statusPill,
                  { backgroundColor: pillColor.bg, borderColor: pillColor.border },
                ]}
              >
                <Text style={[styles.statusText, { color: pillColor.color }]}>
                  {label}
                </Text>
              </View>
              {!group.remote_creator_id && <TouchableOpacity
                style={styles.removeBtn}
                onPress={() => confirmRemoveMember(item)}
              >
                <X size={15} color={THEME.danger} />
              </TouchableOpacity>}
            </View>
          );
        }}
        ListFooterComponent={
          !group.remote_creator_id ? <TouchableOpacity
            style={styles.deleteGroupBtn}
            onPress={confirmDeleteGroup}
          >
            <Trash2 size={16} color={THEME.danger} />
            <Text style={styles.deleteGroupBtnText}>Delete Group</Text>
          </TouchableOpacity> : undefined
        }
      />
      <Modal
        visible={showAddModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowAddModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>Add Member</Text>
            {nonMembers.length === 0 ? (
              <Text style={styles.muted}>All friends are in this group.</Text>
            ) : (
              <ScrollView style={styles.friendList}>
                {nonMembers.map((f) => (
                  <TouchableOpacity
                    key={f.id}
                    style={styles.friendRow}
                    onPress={() => handleAddMember(f.id)}
                  >
                    <AvatarBadge name={f.name} size={34} />
                    <Text style={styles.friendName}>{f.name}</Text>
                    <Text style={styles.friendAdd}>+ Add</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}
            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={() => setShowAddModal(false)}
            >
              <Text style={styles.cancelBtnText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </ViceScreen>
  );
}

const createStyles = (THEME: AppTheme) =>
  StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  content: {
    padding: 18,
    paddingBottom: 42,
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
  muted: { color: THEME.textMuted, fontSize: 14, textAlign: 'center' },

  headerCard: {
    alignItems: 'center',
    paddingVertical: 24,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderTopColor: THEME.borderSpecular,
    overflow: 'hidden',
  },
  headerName: {
    color: THEME.textPrimary,
    fontSize: 22,
    fontWeight: '800',
    marginTop: 10,
  },
  headerCount: { color: THEME.textSecondary, fontSize: 13, marginTop: 3 },

  sectionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 22,
    marginBottom: 10,
  },
  sectionTitle: {
    color: THEME.textPrimary,
    fontSize: 16,
    fontWeight: '700',
    marginTop: 18,
    marginBottom: 10,
  },
  addMemberBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: THEME.primaryTint,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.primary,
  },
  addMemberBtnText: { color: THEME.primaryGlow, fontSize: 12, fontWeight: '700' },

  duesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.surface,
    borderRadius: 14,
    padding: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: 'rgba(251,191,36,0.28)',
    gap: 12,
  },
  duesLeft: { flex: 1 },
  duesName: { color: THEME.textPrimary, fontSize: 15, fontWeight: '700' },
  duesAmount: { ...TABULAR_NUMS, fontSize: 12, marginTop: 2, fontWeight: '700' },
  reminderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: THEME.successBg,
    borderWidth: 1,
    borderColor: 'rgba(45,212,191,0.35)',
  },
  reminderBtnText: { color: THEME.success, fontSize: 12, fontWeight: '700' },

  allClearCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: THEME.successBg,
    borderRadius: 14,
    padding: 14,
    marginTop: 14,
    borderWidth: 1,
    borderColor: 'rgba(45,212,191,0.3)',
  },
  allClearText: { color: THEME.success, fontSize: 13, fontWeight: '700' },

  memberCard: {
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
  memberInfo: { flex: 1 },
  memberName: { color: THEME.textPrimary, fontSize: 14, fontWeight: '700' },
  memberPhone: { color: THEME.textMuted, fontSize: 12, marginTop: 2 },
  statusPill: {
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: 1,
  },
  statusText: { ...TABULAR_NUMS, fontSize: 11, fontWeight: '700' },
  removeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: THEME.dangerBg,
    alignItems: 'center',
    justifyContent: 'center',
  },

  deleteGroupBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 24,
    paddingVertical: 14,
    borderRadius: 14,
    backgroundColor: THEME.dangerBg,
    borderWidth: 1,
    borderColor: 'rgba(251,113,133,0.3)',
  },
  deleteGroupBtnText: { color: THEME.danger, fontSize: 14, fontWeight: '700' },

  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.68)',
  },
  modalSheet: {
    backgroundColor: THEME.surfaceElevated,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 22,
    paddingBottom: 34,
    borderTopWidth: 1,
    borderColor: THEME.borderStrong,
  },
  modalTitle: {
    color: THEME.textPrimary,
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 14,
  },
  friendList: { maxHeight: 300 },
  friendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 11,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: THEME.border,
  },
  friendName: { flex: 1, color: THEME.textPrimary, fontSize: 15, fontWeight: '600' },
  friendAdd: { color: THEME.primaryGlow, fontSize: 13, fontWeight: '700' },
  cancelBtn: {
    marginTop: 16,
    paddingVertical: 13,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    alignItems: 'center',
  },
  cancelBtnText: { color: THEME.textSecondary, fontSize: 14, fontWeight: '700' },
  });
