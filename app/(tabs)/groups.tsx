import { useState, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  Modal,
  ScrollView,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import {
  Users,
  UserPlus,
  Share2,
  Trash2,
  Check,
  ChevronRight,
  Search,
  Wallet,
  X,
} from 'lucide-react-native';
import {
  getAllFriends,
  addFriend,
  deleteFriend,
  getAllGroupsWithMembers,
  createGroup,
  incrementFriendReminderCount,
  type GroupWithMembers,
} from '../../src/db/groupsRepo';
import {
  getAllPendingDues,
  getGlobalLedgerSummary,
  type FriendLedgerStats,
  type GlobalLedgerSummary,
  type PendingDueRow,
} from '../../src/db/splitsRepo';
import { formatAllDuesReminderMessage } from '../../src/services/splitEngine';
import {
  evaluateFriendPersona,
  evaluateUserPersona,
  type PersonaTone,
} from '../../src/services/vicePersona';
import { recordAppCheckinAndEvaluate } from '../../src/services/achievementsEngine';
import { useViceFeedback } from '../../src/context/ViceFeedbackContext';
import { confirmAction, showNotice } from '../../src/utils/dialogs';
import { sanitizePhoneNumber, sanitizeText } from '../../src/utils/authValidation';
import { shareText } from '../../src/utils/shareText';
import {
  fetchRemoteProfileByUsername,
  searchRemoteProfiles,
  type RemoteProfileRecord,
} from '../../src/services/supabaseSync';
import type { Friend } from '../../src/types/models';
import { useTheme, useThemedStyles } from '../../src/context/ThemeContext';
import { GLASS_BLUR, hardShadow, MONO_FONT, TABULAR_NUMS, formatINR, type AppTheme } from '../../src/theme/theme';
import { AvatarBadge } from '../../src/components/ui/AvatarBadge';
import { EmptyState } from '../../src/components/ui/EmptyState';
import {
  AnimatedCounter,
  FadeSlideIn,
  PulseBeacon,
  ShimmerSweep,
  SpringButton,
} from '../../src/components/ui/Motion';
import { ViceCardArt, ViceGlassCard, ViceScreen } from '../../src/components/ui/ViceArt';

type Tab = 'groups' | 'friends';

function toneColors(tone: PersonaTone, THEME: AppTheme) {
  if (tone === 'danger') {
    return { color: THEME.danger, bg: THEME.dangerBg, border: THEME.danger };
  }
  if (tone === 'warning' || tone === 'gold') {
    return { color: THEME.gold, bg: THEME.goldTint, border: THEME.gold };
  }
  if (tone === 'teal') {
    return { color: THEME.teal, bg: THEME.tealTint, border: THEME.teal };
  }
  if (tone === 'primary') {
    return { color: THEME.primaryGlow, bg: THEME.primaryTint, border: THEME.primary };
  }
  return { color: THEME.textSecondary, bg: THEME.surfaceElevated, border: THEME.border };
}

export default function GroupsScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const isWide = width >= 860;
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { celebrateSecrets } = useViceFeedback();
  const [tab, setTab] = useState<Tab>('groups');

  const [friends, setFriends] = useState<Friend[]>([]);
  const [groups, setGroups] = useState<GroupWithMembers[]>([]);
  const [pendingDues, setPendingDues] = useState<PendingDueRow[]>([]);
  const [ledger, setLedger] = useState<GlobalLedgerSummary>({
    owedToMeTotal: 0,
    iOweTotal: 0,
    netBalance: 0,
    unsettledFriendCount: 0,
    settledCount: 0,
    friendLedgers: [],
  });
  const [inspectedFriend, setInspectedFriend] =
    useState<FriendLedgerStats | null>(null);

  const [showFriendModal, setShowFriendModal] = useState(false);
  const [friendName, setFriendName] = useState('');
  const [friendPhone, setFriendPhone] = useState('');
  const [friendHandleQuery, setFriendHandleQuery] = useState('');
  const [cloudResults, setCloudResults] = useState<RemoteProfileRecord[]>([]);
  const [searchingCloud, setSearchingCloud] = useState(false);
  const [pickedCloudProfile, setPickedCloudProfile] = useState<RemoteProfileRecord | null>(null);

  const [showGroupModal, setShowGroupModal] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [selectedFriendIds, setSelectedFriendIds] = useState<Set<number>>(
    new Set(),
  );

  const loadData = useCallback(async () => {
    const [f, g, dues, globalLedger] = await Promise.all([
      getAllFriends(),
      getAllGroupsWithMembers(),
      getAllPendingDues(),
      getGlobalLedgerSummary(),
    ]);
    setFriends(f);
    setGroups(g);
    setPendingDues(dues);
    setLedger(globalLedger);

    const unlocked = await recordAppCheckinAndEvaluate({
      justCheckedDuesIOwe: globalLedger.iOweTotal,
    });
    if (unlocked.length > 0) celebrateSecrets(unlocked);
  }, [celebrateSecrets]);

  async function handleShareAllDues() {
    if (pendingDues.length === 0) return;
    await shareText(
      formatAllDuesReminderMessage(pendingDues),
      'Plutilya Pending Dues',
    );
  }

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData]),
  );

  async function handleSearchCloudFriend() {
    const q = friendHandleQuery.trim().replace(/^@+/, '');
    if (!q) {
      setCloudResults([]);
      return;
    }
    setSearchingCloud(true);
    try {
      const exact = await fetchRemoteProfileByUsername(q);
      const list = await searchRemoteProfiles(q);
      const merged = exact
        ? [exact, ...list.filter((r) => r.id !== exact.id)]
        : list;
      setCloudResults(merged);
      if (merged.length === 0) {
        showNotice('No Account Found', `No Plutilya user matched "@${q}". You can still add them locally.`);
      }
    } catch {
      showNotice('Lookup Unavailable', 'Could not reach Supabase right now.');
    } finally {
      setSearchingCloud(false);
    }
  }

  async function handleAddFriend() {
    let cleanName = sanitizeText(friendName, 40);
    if (!cleanName && pickedCloudProfile) {
      cleanName = pickedCloudProfile.display_name || `@${pickedCloudProfile.username}`;
    }
    if (!cleanName) {
      showNotice('Required', 'Enter a friend name or pick a @username.');
      return;
    }
    const cleanPhone = sanitizePhoneNumber(friendPhone || pickedCloudProfile?.phone_number || '');
    await addFriend(
      cleanName,
      cleanPhone || undefined,
      pickedCloudProfile
        ? {
            username: pickedCloudProfile.username,
            cloud_user_id: pickedCloudProfile.id,
            payment_qr_uri: pickedCloudProfile.payment_qr_uri,
            avatar_url: pickedCloudProfile.avatar_url,
            bio: pickedCloudProfile.bio,
            is_public: pickedCloudProfile.is_public,
          }
        : undefined,
    );
    setFriendName('');
    setFriendPhone('');
    setFriendHandleQuery('');
    setCloudResults([]);
    setPickedCloudProfile(null);
    setShowFriendModal(false);
    loadData();
  }

  function confirmDeleteFriend(f: Friend) {
    confirmAction(
      'Delete friend?',
      `Remove "${f.name}"? They'll be removed from all groups.`,
      async () => {
        await deleteFriend(f.id);
        loadData();
      },
    );
  }

  function openGroupModal() {
    setGroupName('');
    setSelectedFriendIds(new Set());
    setShowGroupModal(true);
  }

  function toggleFriendSelection(id: number) {
    setSelectedFriendIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleCreateGroup() {
    if (!groupName.trim()) {
      showNotice('Required', 'Enter a group name.');
      return;
    }
    if (selectedFriendIds.size === 0) {
      showNotice('No Members', 'Select at least one friend.');
      return;
    }
    await createGroup(groupName.trim(), Array.from(selectedFriendIds));
    setShowGroupModal(false);
    loadData();
  }

  const userPersona = evaluateUserPersona({
    owedToMeTotal: ledger.owedToMeTotal,
    iOweTotal: ledger.iOweTotal,
    settledCount: ledger.settledCount,
  });
  const userTone = toneColors(userPersona.tone, THEME);
  const ledgerByFriendId = new Map(
    ledger.friendLedgers.map((fl) => [fl.friend_id, fl]),
  );

  return (
    <ViceScreen>
      <View style={[styles.container, isWide && styles.containerWide]}>
        {/* ═══ Left Column (Desktop) / Top Banner (Mobile): Squad Ledger ═══ */}
        <View style={isWide ? styles.leftCol : undefined}>
          <FadeSlideIn delay={0}>
            <LinearGradient
              colors={THEME.duesGradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={[
                styles.duesBanner,
                isWide && styles.duesBannerWide,
                hardShadow('md', THEME.violet),
              ]}
            >
              <ViceCardArt />
              <ShimmerSweep />

              <View style={styles.bannerTop}>
                <View style={styles.duesLabelRow}>
                  <Wallet size={13} color={THEME.primaryGlow} />
                  <Text style={styles.duesLabel}>SQUAD LEDGER</Text>
                </View>
                <View
                  style={[
                    styles.personaBadge,
                    { backgroundColor: userTone.bg, borderColor: userTone.border },
                  ]}
                >
                  <PulseBeacon color={userTone.color} size={5} />
                  <Text style={[styles.personaBadgeText, { color: userTone.color }]}>
                    {userPersona.badge}
                  </Text>
                </View>
              </View>

              <View style={[styles.balanceRow, isWide && styles.balanceRowWide]}>
                <View style={styles.balanceCol}>
                  <Text style={styles.balanceCaption}>OWED TO YOU</Text>
                  <AnimatedCounter
                    value={ledger.owedToMeTotal}
                    formatter={(v) => formatINR(v)}
                    style={[styles.duesAmount, { color: THEME.teal }]}
                  />
                </View>

                {!isWide && <View style={styles.balanceSep} />}

                <View style={styles.balanceCol}>
                  <Text style={styles.balanceCaption}>YOU OWE</Text>
                  <AnimatedCounter
                    value={ledger.iOweTotal}
                    formatter={(v) => formatINR(v)}
                    style={[
                      styles.duesAmount,
                      { color: ledger.iOweTotal > 0 ? THEME.danger : THEME.textSecondary },
                    ]}
                  />
                </View>
              </View>

              <View style={styles.roastWrap}>
                <Text style={styles.personaRoast}>{userPersona.message}</Text>
              </View>

              {pendingDues.length > 0 && (
                <SpringButton onPress={handleShareAllDues} style={{ marginTop: 12 }}>
                  <View style={styles.shareAllBtn}>
                    <Share2 size={14} color={THEME.mintInk} />
                    <Text style={styles.shareAllBtnText}>Remind All Pending</Text>
                  </View>
                </SpringButton>
              )}
            </LinearGradient>
          </FadeSlideIn>
        </View>

        {/* ═══ Right Column (Desktop) / Main Body (Mobile): Squad List ═══ */}
        <View style={styles.rightCol}>
          {/* Segmented Switcher */}
          <View style={[styles.segRow, isWide && { marginTop: 0 }]}>
            {(['groups', 'friends'] as Tab[]).map((t) => {
              const active = tab === t;
              return (
                <SpringButton
                  key={t}
                  onPress={() => setTab(t)}
                  scaleTo={0.97}
                  containerStyle={{ flex: 1 }}
                  style={{ flex: 1 }}
                >
                  <View style={[styles.segBtn, active && styles.segBtnActive]}>
                    <Text style={[styles.segText, active && styles.segTextActive]}>
                      {t === 'groups'
                        ? `Groups (${groups.length})`
                        : `Friends (${friends.length})`}
                    </Text>
                  </View>
                </SpringButton>
              );
            })}
          </View>

          {tab === 'groups' && (
            <>
              <FlatList
                data={groups}
                keyExtractor={(item) => String(item.id)}
                contentContainerStyle={styles.listContent}
                ListEmptyComponent={
                  <EmptyState
                    icon={<Users size={24} color={THEME.primaryGlow} />}
                    title="No groups yet"
                    subtitle="Group flatmates or trip buddies to track shared Vice City runs."
                    ctaLabel="Create Group"
                    onCtaPress={openGroupModal}
                  />
                }
                renderItem={({ item, index }) => (
                  <FadeSlideIn delay={Math.min(200, index * 40)} distance={10}>
                    <SpringButton
                      onPress={() =>
                        router.push(`/group/${item.id}` as `/group/${string}`)
                      }
                      scaleTo={0.985}
                    >
                      <ViceGlassCard style={styles.card}>
                        <AvatarBadge name={item.name} size={44} />
                        <View style={styles.cardBody}>
                          <Text style={styles.cardTitle} numberOfLines={1}>
                            {item.name}
                          </Text>
                          <Text style={styles.cardSub} numberOfLines={1}>
                            {item.members.length > 0
                              ? item.members.map((m) => m.name).join(', ')
                              : 'No members'}
                          </Text>
                        </View>
                        <View style={styles.countPill}>
                          <Text style={styles.countPillText}>{item.member_count}</Text>
                        </View>
                        <ChevronRight size={16} color={THEME.textMuted} />
                      </ViceGlassCard>
                    </SpringButton>
                  </FadeSlideIn>
                )}
              />

              <View style={styles.fabContainer}>
                <SpringButton onPress={openGroupModal}>
                  <LinearGradient
                    colors={THEME.accentGradient}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.fab}
                  >
                    <Users size={16} color={THEME.yellowInk} />
                    <Text style={styles.fabText}>New Group</Text>
                  </LinearGradient>
                </SpringButton>
              </View>
            </>
          )}

          {tab === 'friends' && (
            <>
              <FlatList
                data={friends}
                keyExtractor={(item) => String(item.id)}
                contentContainerStyle={styles.listContent}
                ListEmptyComponent={
                  <EmptyState
                    icon={<UserPlus size={24} color={THEME.primaryGlow} />}
                    title="No friends added yet"
                    subtitle="Add the squad once to split Zepto drops, dinners, or trips."
                    ctaLabel="Add Friend"
                    onCtaPress={() => {
                      setFriendName('');
                      setFriendPhone('');
                      setFriendHandleQuery('');
                      setCloudResults([]);
                      setPickedCloudProfile(null);
                      setShowFriendModal(true);
                    }}
                  />
                }
                renderItem={({ item, index }) => {
                  const stats: FriendLedgerStats = ledgerByFriendId.get(item.id) ?? {
                    friend_id: item.id,
                    friend_name: item.name,
                    phone_number: item.phone_number,
                    owed_to_me: 0,
                    i_owe: 0,
                    net_balance: 0,
                    settled_count: 0,
                    settled_volume: 0,
                  };
                  const fp = evaluateFriendPersona(stats);
                  const fpColors = toneColors(fp.tone, THEME);

                  return (
                    <FadeSlideIn delay={Math.min(200, index * 40)} distance={10}>
                      <SpringButton
                        onPress={() => setInspectedFriend(stats)}
                        scaleTo={0.985}
                      >
                        <ViceGlassCard style={styles.card}>
                          <AvatarBadge name={item.name} size={42} />
                          <View style={styles.cardBody}>
                            <Text style={styles.cardTitle}>
                              {item.name}
                              {item.username ? ` · @${item.username}` : ''}
                            </Text>
                            <Text style={styles.cardSub}>
                              {(() => {
                                const immNet =
                                  (stats.immutable_owed_to_me ?? 0) -
                                  (stats.immutable_i_owe ?? 0);
                                if (stats.net_balance > 0.005) {
                                  return `Owes you ${formatINR(stats.net_balance)}${immNet !== 0 ? ` + immutable` : ''}`;
                                }
                                if (stats.net_balance < -0.005) {
                                  return `You owe ${formatINR(Math.abs(stats.net_balance))}${immNet !== 0 ? ` + immutable` : ''}`;
                                }
                                if ((stats.immutable_owed_to_me ?? 0) > 0.005) {
                                  return `Owes you ${formatINR(stats.immutable_owed_to_me ?? 0)} (Immutable)`;
                                }
                                if ((stats.immutable_i_owe ?? 0) > 0.005) {
                                  return `You owe ${formatINR(stats.immutable_i_owe ?? 0)} (Immutable)`;
                                }
                                return item.phone_number || 'Tap for status';
                              })()}
                            </Text>
                          </View>
                          <View
                            style={[
                              styles.statusPill,
                              {
                                backgroundColor: fpColors.bg,
                                borderColor: fpColors.border,
                              },
                            ]}
                          >
                            <Text style={[styles.statusPillText, { color: fpColors.color }]}>
                              {fp.badge}
                            </Text>
                          </View>
                          <TouchableOpacity
                            style={styles.profileChipBtn}
                            onPress={() =>
                              router.push(`/profile/${item.id}` as `/profile/${string}`)
                            }
                          >
                            <Text style={styles.profileChipText}>Profile</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={styles.deleteBtn}
                            onPress={() => confirmDeleteFriend(item)}
                          >
                            <Trash2 size={16} color={THEME.danger} />
                          </TouchableOpacity>
                        </ViceGlassCard>
                      </SpringButton>
                    </FadeSlideIn>
                  );
                }}
              />

              <View style={styles.fabContainer}>
                <SpringButton
                  onPress={() => {
                    setFriendName('');
                    setFriendPhone('');
                    setFriendHandleQuery('');
                    setCloudResults([]);
                    setPickedCloudProfile(null);
                    setShowFriendModal(true);
                  }}
                >
                  <LinearGradient
                    colors={THEME.accentGradient}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.fab}
                  >
                    <UserPlus size={16} color={THEME.yellowInk} />
                    <Text style={styles.fabText}>Add Friend</Text>
                  </LinearGradient>
                </SpringButton>
              </View>
            </>
          )}
        </View>

        {/* ═══ Friend Persona / Check Status Sheet ═══ */}
        <Modal
          visible={inspectedFriend !== null}
          transparent
          animationType="fade"
          onRequestClose={() => setInspectedFriend(null)}
        >
          <View style={styles.centerOverlay}>
            {inspectedFriend && (() => {
              const fp = evaluateFriendPersona(inspectedFriend);
              const fpColors = toneColors(fp.tone, THEME);
              return (
                <View style={styles.inspectCard}>
                  <TouchableOpacity
                    style={styles.inspectClose}
                    onPress={() => setInspectedFriend(null)}
                  >
                    <X size={16} color={THEME.textSecondary} />
                  </TouchableOpacity>
                  <AvatarBadge name={inspectedFriend.friend_name} size={60} />
                  <Text style={styles.inspectName}>
                    {inspectedFriend.friend_name}
                  </Text>
                  <View
                    style={[
                      styles.statusPill,
                      {
                        marginTop: 7,
                        backgroundColor: fpColors.bg,
                        borderColor: fpColors.border,
                      },
                    ]}
                  >
                    <Text style={[styles.statusPillText, { color: fpColors.color }]}>
                      {fp.badge}
                    </Text>
                  </View>

                  <Text style={styles.inspectRoast}>{fp.roast}</Text>

                  <View style={styles.inspectStats}>
                    <View style={styles.inspectStatBox}>
                      <Text style={styles.inspectStatLabel}>Owes You</Text>
                      <Text style={[styles.inspectStatVal, { color: THEME.teal }]}>
                        {formatINR(inspectedFriend.owed_to_me)}
                      </Text>
                    </View>
                    <View style={styles.inspectStatBox}>
                      <Text style={styles.inspectStatLabel}>You Owe</Text>
                      <Text style={[styles.inspectStatVal, { color: THEME.danger }]}>
                        {formatINR(inspectedFriend.i_owe)}
                      </Text>
                    </View>
                    <View style={styles.inspectStatBox}>
                      <Text style={styles.inspectStatLabel}>Settled</Text>
                      <Text style={styles.inspectStatVal}>
                        {inspectedFriend.settled_count}x
                      </Text>
                    </View>
                  </View>

                  {inspectedFriend.net_balance > 0.005 && (
                    <SpringButton
                      onPress={async () => {
                        await incrementFriendReminderCount(inspectedFriend.friend_id);
                        const msg = `Yo ${inspectedFriend.friend_name} 💀 quick reminder — net due is ${formatINR(inspectedFriend.net_balance)} on Plutilya. Send that check! 🌴`;
                        setInspectedFriend(null);
                        await shareText(msg, `Remind ${inspectedFriend.friend_name}`);
                      }}
                      containerStyle={{ width: '100%', marginTop: 14 }}
                      style={{ width: '100%' }}
                    >
                      <View style={styles.inspectShareBtn}>
                        <Share2 size={15} color={THEME.mintInk} />
                        <Text style={styles.inspectShareText}>Send Nudge</Text>
                      </View>
                    </SpringButton>
                  )}

                  <SpringButton
                    onPress={() => {
                      const fid = inspectedFriend.friend_id;
                      setInspectedFriend(null);
                      router.push(`/profile/${fid}` as `/profile/${string}`);
                    }}
                    containerStyle={{ width: '100%', marginTop: 10 }}
                    style={{ width: '100%' }}
                  >
                    <View
                      style={[
                        styles.inspectShareBtn,
                        { backgroundColor: THEME.surfaceElevated, borderWidth: 1, borderColor: THEME.border },
                      ]}
                    >
                      <Text style={[styles.inspectShareText, { color: THEME.textPrimary }]}>
                        View Profile, QR & Trust Report
                      </Text>
                    </View>
                  </SpringButton>
                </View>
              );
            })()}
          </View>
        </Modal>

        {/* ═══ Add Friend Modal ═══════════════════════ */}
        <Modal
          visible={showFriendModal}
          transparent
          animationType="fade"
          onRequestClose={() => setShowFriendModal(false)}
        >
          <KeyboardAvoidingView
            style={styles.modalOverlay}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            <View style={styles.modalSheet}>
              <Text style={styles.modalTitle}>Add Friend</Text>

              <Text style={styles.inputLabel}>FIND PLUTILYA @USERNAME (FOR CLOUD SYNC)</Text>
              <View style={styles.cloudSearchRow}>
                <TextInput
                  style={[styles.input, { flex: 1 }]}
                  placeholder="e.g. @rahul_dev"
                  placeholderTextColor={THEME.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={friendHandleQuery}
                  onChangeText={(txt) => {
                    setFriendHandleQuery(txt);
                    if (pickedCloudProfile) setPickedCloudProfile(null);
                  }}
                />
                <TouchableOpacity
                  style={styles.findCloudBtn}
                  onPress={() => void handleSearchCloudFriend()}
                  disabled={searchingCloud}
                >
                  <Search size={14} color={THEME.yellowInk} />
                  <Text style={styles.findCloudBtnText}>
                    {searchingCloud ? '...' : 'Find'}
                  </Text>
                </TouchableOpacity>
              </View>

              {cloudResults.length > 0 ? (
                <ScrollView style={styles.cloudResultsBox}>
                  {cloudResults.map((p) => {
                    const picked = pickedCloudProfile?.id === p.id;
                    return (
                      <TouchableOpacity
                        key={p.id}
                        style={[
                          styles.cloudResultRow,
                          picked && styles.cloudResultRowActive,
                        ]}
                        onPress={() => {
                          setPickedCloudProfile(p);
                          setFriendName(p.display_name || `@${p.username}`);
                          if (p.phone_number) setFriendPhone(p.phone_number);
                        }}
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={styles.cloudResultName}>
                            {p.display_name || `@${p.username}`}
                          </Text>
                          <Text style={styles.cloudResultHandle}>
                            @{p.username} · Trust {p.trust_score ?? 0}/100
                          </Text>
                        </View>
                        {picked ? (
                          <Check size={16} color={THEME.mint} />
                        ) : (
                          <Text style={styles.linkText}>Link</Text>
                        )}
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              ) : null}

              <Text style={styles.inputLabel}>NAME *</Text>
              <TextInput
                style={styles.input}
                placeholder="Friend's name"
                placeholderTextColor={THEME.textMuted}
                value={friendName}
                onChangeText={setFriendName}
              />

              <Text style={styles.inputLabel}>PHONE (OPTIONAL)</Text>
              <TextInput
                style={styles.input}
                placeholder="e.g. 9876543210"
                placeholderTextColor={THEME.textMuted}
                keyboardType="phone-pad"
                value={friendPhone}
                onChangeText={setFriendPhone}
              />

              <View style={styles.modalBtns}>
                <TouchableOpacity
                  style={styles.cancelBtn}
                  onPress={() => setShowFriendModal(false)}
                >
                  <Text style={styles.cancelBtnText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.saveBtn} onPress={handleAddFriend}>
                  <Text style={styles.saveBtnText}>Save</Text>
                </TouchableOpacity>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>

        {/* ═══ Create Group Modal ═════════════════════ */}
        <Modal
          visible={showGroupModal}
          transparent
          animationType="fade"
          onRequestClose={() => setShowGroupModal(false)}
        >
          <KeyboardAvoidingView
            style={styles.modalOverlay}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            <View style={styles.modalSheet}>
              <Text style={styles.modalTitle}>New Group</Text>

              <Text style={styles.inputLabel}>GROUP NAME *</Text>
              <TextInput
                style={styles.input}
                placeholder="e.g. Vice City Trip, Flatmates"
                placeholderTextColor={THEME.textMuted}
                value={groupName}
                onChangeText={setGroupName}
              />

              <Text style={styles.inputLabel}>SELECT MEMBERS *</Text>
              {friends.length === 0 ? (
                <Text style={styles.hint}>
                  Add friends first in the Friends tab.
                </Text>
              ) : (
                <ScrollView style={styles.memberPicker}>
                  {friends.map((f) => {
                    const selected = selectedFriendIds.has(f.id);
                    return (
                      <TouchableOpacity
                        key={f.id}
                        style={[
                          styles.memberRow,
                          selected && styles.memberRowActive,
                        ]}
                        onPress={() => toggleFriendSelection(f.id)}
                      >
                        <AvatarBadge name={f.name} size={32} />
                        <Text style={styles.memberName}>{f.name}</Text>
                        <View
                          style={[
                            styles.checkCircle,
                            selected && styles.checkCircleActive,
                          ]}
                        >
                          {selected && (
                            <Check size={13} color="#FFFFFF" strokeWidth={3} />
                          )}
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              )}

              <View style={styles.modalBtns}>
                <TouchableOpacity
                  style={styles.cancelBtn}
                  onPress={() => setShowGroupModal(false)}
                >
                  <Text style={styles.cancelBtnText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.saveBtn}
                  onPress={handleCreateGroup}
                >
                  <Text style={styles.saveBtnText}>Create</Text>
                </TouchableOpacity>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>
      </View>
    </ViceScreen>
  );
}

const createStyles = (THEME: AppTheme) =>
  StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  containerWide: {
    flexDirection: 'row',
    padding: 20,
    gap: 18,
    maxWidth: 1180,
    width: '100%',
    alignSelf: 'center',
  },
  leftCol: {
    width: '38%',
    minWidth: 310,
  },
  rightCol: {
    flex: 1,
  },

  duesBanner: {
    marginHorizontal: 16,
    marginTop: 14,
    padding: 18,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: THEME.borderCrisp,
    overflow: 'hidden',
  },
  duesBannerWide: {
    marginHorizontal: 0,
    marginTop: 0,
  },
  bannerTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  duesLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  duesLabel: {
    color: THEME.textSecondary,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.4,
  },
  personaBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 12,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderWidth: 1,
  },
  personaBadgeText: { fontSize: 11, fontWeight: '900' },

  balanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 16,
    gap: 12,
  },
  balanceRowWide: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 14,
  },
  balanceCol: { flex: 1 },
  balanceSep: {
    width: 1,
    height: 36,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  balanceCaption: {
    color: THEME.textMuted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
  },
  duesAmount: {
    ...TABULAR_NUMS,
    fontSize: 26,
    fontWeight: '900',
    marginTop: 3,
    letterSpacing: -0.6,
  },
  roastWrap: {
    marginTop: 14,
    backgroundColor: THEME.field,
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  personaRoast: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 18,
    fontStyle: 'italic',
  },
  shareAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: THEME.whatsapp,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1.5,
    borderColor: THEME.ctaBorder,
  },
  shareAllBtnText: { color: THEME.mintInk, fontSize: 12, fontWeight: '900' },

  segRow: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginTop: 12,
    backgroundColor: THEME.surfaceGlass,
    borderRadius: 16,
    padding: 4,
    borderWidth: 1,
    borderColor: THEME.border,
    gap: 4,
    ...(GLASS_BLUR ?? {}),
  },
  segBtn: {
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: 'center',
  },
  segBtnActive: { backgroundColor: THEME.yellow, borderWidth: 1.5, borderColor: THEME.ctaBorder },
  segText: { color: THEME.textMuted, fontSize: 13, fontWeight: '700' },
  segTextActive: { color: THEME.yellowInk, fontWeight: '900' },

  listContent: { padding: 16, paddingBottom: 100 },

  card: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 18,
    padding: 14,
    marginBottom: 10,
    gap: 12,
  },
  cardBody: { flex: 1 },
  cardTitle: { color: THEME.textPrimary, fontSize: 15, fontWeight: '800' },
  cardSub: { color: THEME.textMuted, fontSize: 12, marginTop: 2 },
  countPill: {
    backgroundColor: THEME.primaryTint,
    borderRadius: 11,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  countPillText: {
    ...TABULAR_NUMS,
    color: THEME.primaryGlow,
    fontSize: 12,
    fontWeight: '800',
  },
  statusPill: {
    borderRadius: 11,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderWidth: 1,
  },
  statusPillText: { fontSize: 11, fontWeight: '800' },
  profileChipBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
    backgroundColor: THEME.field,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  profileChipText: { color: THEME.textPrimary, fontSize: 11, fontWeight: '700' },
  deleteBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: THEME.dangerBg,
    alignItems: 'center',
    justifyContent: 'center',
  },

  fabContainer: {
    position: 'absolute',
    right: 18,
    bottom: 20,
  },
  fab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 20,
    paddingVertical: 13,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: THEME.ctaBorder,
    elevation: 6,
  },
  fabText: { color: THEME.yellowInk, fontSize: 14, fontWeight: '900' },

  /* Friend Inspect Sheet */
  centerOverlay: {
    flex: 1,
    backgroundColor: THEME.overlayBg,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  inspectCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: THEME.surface,
    borderRadius: 24,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderTopColor: THEME.borderSpecular,
  },
  inspectClose: {
    position: 'absolute',
    top: 14,
    right: 14,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: THEME.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inspectName: {
    color: THEME.textPrimary,
    fontSize: 21,
    fontWeight: '900',
    marginTop: 12,
  },
  inspectRoast: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
    marginTop: 12,
    fontStyle: 'italic',
  },
  inspectStats: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 18,
    width: '100%',
  },
  inspectStatBox: {
    flex: 1,
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 14,
    padding: 11,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: THEME.border,
  },
  inspectStatLabel: { color: THEME.textMuted, fontSize: 10, fontWeight: '700' },
  inspectStatVal: {
    ...TABULAR_NUMS,
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '900',
    marginTop: 4,
  },
  inspectShareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: THEME.whatsapp,
    borderRadius: 10,
    paddingHorizontal: 18,
    paddingVertical: 13,
    borderWidth: 1.5,
    borderColor: THEME.ctaBorder,
  },
  inspectShareText: { color: THEME.mintInk, fontSize: 13, fontWeight: '900' },

  /* Modals */
  modalOverlay: {
    flex: 1,
    backgroundColor: THEME.overlayBg,
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  modalSheet: {
    backgroundColor: THEME.surface,
    borderRadius: 24,
    padding: 20,
    maxWidth: 480,
    width: '100%',
    alignSelf: 'center',
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderTopColor: THEME.borderSpecular,
  },
  modalTitle: {
    color: THEME.textPrimary,
    fontSize: 19,
    fontWeight: '900',
    marginBottom: 8,
  },
  inputLabel: {
    color: THEME.textMuted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
    marginTop: 12,
    marginBottom: 6,
  },
  input: {
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: THEME.textPrimary,
    fontSize: 14,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  hint: { color: THEME.textMuted, fontSize: 13, paddingVertical: 10 },
  memberPicker: { maxHeight: 200 },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 12,
    gap: 10,
  },
  memberRowActive: { backgroundColor: THEME.primaryTint },
  memberName: {
    flex: 1,
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  checkCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: THEME.textMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkCircleActive: {
    backgroundColor: THEME.primary,
    borderColor: THEME.primary,
  },
  modalBtns: { flexDirection: 'row', gap: 10, marginTop: 18 },
  cancelBtn: {
    flex: 1,
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  cancelBtnText: { color: THEME.textSecondary, fontSize: 14, fontWeight: '700' },
  saveBtn: {
    flex: 1,
    backgroundColor: THEME.yellow,
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: THEME.ctaBorder,
  },
  saveBtnText: { color: THEME.yellowInk, fontSize: 14, fontWeight: '900' },
  cloudSearchRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  findCloudBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: THEME.yellow,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1.5,
    borderColor: THEME.ctaBorder,
  },
  findCloudBtnText: { color: THEME.yellowInk, fontSize: 13, fontWeight: '900' },
  cloudResultsBox: {
    maxHeight: 140,
    marginTop: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: THEME.border,
    backgroundColor: THEME.surfaceElevated,
  },
  cloudResultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: THEME.border,
  },
  cloudResultRowActive: { backgroundColor: THEME.primaryTint },
  cloudResultName: { color: THEME.textPrimary, fontSize: 13, fontWeight: '700' },
  cloudResultHandle: { color: THEME.textMuted, fontSize: 11, marginTop: 2 },
  linkText: { color: THEME.primaryGlow, fontSize: 12, fontWeight: '800' },
  });
