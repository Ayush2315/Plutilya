import { useCallback, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Check, ChevronRight, Plus, Users } from 'lucide-react-native';
import { AvatarBadge } from '../../src/components/ui/AvatarBadge';
import { FriendsList } from '../../src/components/ui/FriendsList';
import { LedgerAction, LedgerTabs, WorkspaceIcon, WorkspaceTitle, WORKSPACE_BREAKPOINT } from '../../src/components/ui/LedgerUI';
import { usePullRefresh } from '../../src/components/ui/usePullRefresh';
import { useTheme, useThemedStyles } from '../../src/context/ThemeContext';
import { getPendingGroupInvites, onActivityChanged, type ActivityEventRow } from '../../src/db/activityRepo';
import { onLedgerChanged } from '../../src/db/dbClient';
import { createGroup, getApprovedFriendNames, getAllGroupsWithMembers, type GroupWithMembers } from '../../src/db/groupsRepo';
import { getJoinedGroupId, refreshSocialData, respondToGroupInviteInCloud } from '../../src/services/supabaseSync';
import type { AppTheme } from '../../src/theme/theme';
import type { Friend } from '../../src/types/models';
import { showNotice } from '../../src/utils/dialogs';

const peopleTabs = [{ value: 'groups', label: 'Groups' }, { value: 'friends', label: 'Friends' }] as const;

export default function PeopleScreen() {
  const { view } = useLocalSearchParams<{ view?: string }>();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const desktop = Platform.OS === 'web' && width >= WORKSPACE_BREAKPOINT;
  const styles = useThemedStyles(createStyles);
  const selected = view === 'friends' ? 'friends' : 'groups';
  return (
    <View style={styles.screen}>
      <View style={[styles.switcher, desktop && styles.desktopSwitcher]}>
        {desktop && <WorkspaceTitle title="People" />}
        <LedgerTabs options={peopleTabs} selected={selected} onSelect={(value) => router.setParams({ view: value })} />
      </View>
      {selected === 'friends' ? <FriendsList /> : <GroupList />}
    </View>
  );
}

function GroupList() {
  const router = useRouter();
  const { theme } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [groups, setGroups] = useState<GroupWithMembers[]>();
  const [invites, setInvites] = useState<ActivityEventRow[]>([]);
  const [joining, setJoining] = useState<number>();
  const [draft, setDraft] = useState(false);
  const [notice, setNotice] = useState('');
  const [friends, setFriends] = useState<Pick<Friend, 'id' | 'name'>[]>([]);
  const [name, setName] = useState('');
  const [members, setMembers] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const [groupRows, inviteRows] = await Promise.all([getAllGroupsWithMembers(), getPendingGroupInvites()]);
    setGroups(groupRows);
    setInvites(inviteRows);
  }, []);
  const sync = useCallback(async () => {
    await refreshSocialData(true);
    setNotice('');
  }, []);
  const { refresh, refreshing, webTouch } = usePullRefresh(load, sync);

  useFocusEffect(useCallback(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reload = () => { void load().catch(() => setNotice('Could not load groups. Pull to refresh.')); };
    const onChange = () => { clearTimeout(timer); timer = setTimeout(reload, 100); };
    const syncVisible = () => { void refreshSocialData().catch(() => {}); };
    reload();
    syncVisible();
    const offActivity = onActivityChanged(onChange);
    const offLedger = onLedgerChanged(onChange);
    const poll = setInterval(syncVisible, 12000);
    return () => { clearTimeout(timer); clearInterval(poll); offActivity(); offLedger(); };
  }, [load]));

  async function openDraft() {
    try {
      setFriends(await getApprovedFriendNames());
      setName('');
      setMembers([]);
      setDraft(true);
    } catch {
      showNotice('Could not load your friends', 'Pull to refresh and try again.');
    }
  }

  async function saveDraft() {
    if (!name.trim() || members.length === 0 || saving) return;
    setSaving(true);
    try {
      await createGroup(name.trim(), members);
      setDraft(false);
      await load();
      void sync().catch(() => setNotice('Group saved. Pull to refresh and send the waiting invites.'));
    } catch {
      showNotice('Could not create group', 'Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function answer(invite: ActivityEventRow, accept: boolean) {
    const [id, groupSyncId] = invite.related_id?.split('|') ?? [];
    if (!id || joining !== undefined) return;
    setJoining(invite.id);
    try {
      await respondToGroupInviteInCloud(id, accept);
      await load();
      const joinedId = accept ? await getJoinedGroupId(groupSyncId) : undefined;
      if (joinedId) router.push(`/group/${joinedId}`);
    } catch (error) {
      showNotice('Could not update invitation', error instanceof Error ? error.message : 'Pull to refresh and try again.');
    } finally {
      setJoining(undefined);
    }
  }

  return (
    <>
      <FlatList style={styles.screen} contentContainerStyle={styles.page} data={groups ?? []} keyExtractor={(group) => String(group.id)}
        {...webTouch} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
        ListHeaderComponent={(
          <>
            {!!notice && <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text>}
            {invites.length > 0 && <Text accessibilityRole="header" style={styles.title}>Group invitations</Text>}
            {invites.map((invite) => (
              <View key={invite.id} style={styles.invite}>
                <Text style={styles.rowTitle}>{invite.title}</Text>
                <View style={styles.actions}>
                  <LedgerAction disabled={joining !== undefined} onPress={() => void answer(invite, true)}>{joining === invite.id ? 'Joining…' : 'Join group'}</LedgerAction>
                  <LedgerAction secondary disabled={joining !== undefined} onPress={() => void answer(invite, false)}>Decline</LedgerAction>
                </View>
              </View>
            ))}
            <View style={styles.listHeading}>
              <Text accessibilityRole="header" style={styles.title}>Your groups</Text>
              <Pressable accessibilityRole="button" onPress={() => void openDraft()} style={styles.link}>
                <Plus size={17} color={theme.textPrimary} /><Text style={styles.rowTitle}>New group</Text>
              </Pressable>
            </View>
          </>
        )}
        ListEmptyComponent={(
          <View style={styles.invite}>
            <WorkspaceIcon color="violet"><Users size={20} color={theme.info} /></WorkspaceIcon>
            <Text style={styles.rowTitle}>{groups ? 'No groups yet' : notice ? 'Groups unavailable' : 'Loading groups…'}</Text>
            {groups && <Text style={styles.body}>Create a group for a trip, household, or any bills you share often.</Text>}
          </View>
        )}
        renderItem={({ item }) => (
          <Pressable accessibilityRole="button" onPress={() => router.push(`/group/${item.id}`)} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
            <AvatarBadge name={item.name} size={42} />
            <View style={styles.detail}>
              <Text style={styles.rowTitle} numberOfLines={1}>{item.name}</Text>
              <Text style={styles.body}>{item.member_count + 1} {item.member_count === 0 ? 'member' : 'members'}{item.pending_count ? ` · ${item.pending_count} pending` : ''}</Text>
            </View>
            <ChevronRight size={16} color={theme.textMuted} />
          </Pressable>
        )}
        ListFooterComponent={Platform.OS === 'web' ? (
          <Pressable accessibilityRole="button" disabled={refreshing} onPress={() => void refresh()} style={styles.link}>
            <Text style={styles.body}>{refreshing ? 'Refreshing…' : 'Refresh groups'}</Text>
          </Pressable>
        ) : undefined}
      />

      <Modal visible={draft} transparent animationType="fade" onRequestClose={() => { if (!saving) setDraft(false); }}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.overlay}>
          <View accessibilityViewIsModal style={styles.dialog}>
            <Text accessibilityRole="header" style={styles.title}>New group</Text>
            <Text style={styles.rowTitle}>Group name</Text>
            <TextInput accessibilityLabel="Group name" value={name} onChangeText={setName} maxLength={80}
              placeholder="e.g. Weekend trip" placeholderTextColor={theme.textMuted} style={styles.input} />
            <Text style={styles.rowTitle}>Invite friends</Text>
            <FlatList style={styles.picker} data={friends} keyExtractor={(friend) => String(friend.id)} keyboardShouldPersistTaps="handled"
              ListEmptyComponent={<Text style={styles.body}>Add a friend first from the Friends tab.</Text>}
              renderItem={({ item }) => {
                const selected = members.includes(item.id);
                return (
                  <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: selected }} style={styles.pickerRow}
                    onPress={() => setMembers((ids) => selected ? ids.filter((id) => id !== item.id) : [...ids, item.id])}>
                    <AvatarBadge name={item.name} size={32} />
                    <Text style={[styles.rowTitle, styles.detail]}>{item.name}</Text>
                    <View style={[styles.checkbox, selected && styles.checkboxSelected]}>{selected && <Check size={15} color={theme.yellowInk} />}</View>
                  </Pressable>
                );
              }} />
            <View style={styles.actions}>
              <LedgerAction secondary disabled={saving} onPress={() => setDraft(false)}>Cancel</LedgerAction>
              <LedgerAction disabled={saving || !name.trim() || members.length === 0} onPress={() => void saveDraft()}>{saving ? 'Creating…' : 'Create group'}</LedgerAction>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

const createStyles = (theme: AppTheme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.canvas },
  page: { width: '100%', maxWidth: 740, alignSelf: 'center', paddingHorizontal: 18, paddingBottom: 24 },
  switcher: { width: '100%', maxWidth: 740, alignSelf: 'center', paddingHorizontal: 18, paddingTop: 8, paddingBottom: 12, gap: 9 },
  desktopSwitcher: { paddingTop: 21 },
  listHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  title: { color: theme.textPrimary, fontSize: 21, fontWeight: '800', letterSpacing: -0.4 },
  link: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', minHeight: 44, gap: 6, paddingHorizontal: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 11, padding: 13, marginBottom: 8, borderRadius: 14, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface },
  detail: { flex: 1, gap: 3 },
  rowTitle: { color: theme.textPrimary, fontSize: 15, fontWeight: '700' },
  body: { color: theme.textSecondary, fontSize: 13 },
  invite: { gap: 9, padding: 14, marginVertical: 7, borderRadius: 14, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface },
  notice: { color: theme.warning, backgroundColor: theme.warningBg, borderRadius: 10, padding: 10, marginVertical: 6 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  overlay: { flex: 1, backgroundColor: theme.overlayBg, alignItems: 'center', justifyContent: 'center', padding: 18 },
  dialog: { width: '100%', maxWidth: 430, maxHeight: '85%', backgroundColor: theme.surface, borderRadius: 18, padding: 18, gap: 12 },
  input: { minHeight: 48, padding: 11, borderRadius: 10, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.field, color: theme.textPrimary, fontSize: 16 },
  picker: { flexGrow: 0, minHeight: 45, maxHeight: 240 },
  pickerRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingVertical: 6 },
  checkbox: { borderWidth: 1, borderColor: theme.borderStrong, width: 22, height: 22, borderRadius: 6, justifyContent: 'center', alignItems: 'center' },
  checkboxSelected: { backgroundColor: theme.primary, borderColor: theme.primary },
  pressed: { opacity: 0.75 },
});
