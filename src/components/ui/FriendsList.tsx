import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  RefreshControl,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import {
  Check,
  Clock,
  Phone,
  Search,
  Send,
  Share2,
  Trash2,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react-native';
import {
  addFriend,
  deleteFriend,
  getAllFriends,
  getPendingFriendRequests,
} from '../../db/groupsRepo';
import { getGlobalLedgerSummary, type FriendLedgerStats } from '../../db/splitsRepo';
import { onActivityChanged } from '../../db/activityRepo';
import {
  respondToFriendRequestInCloud,
  searchRemoteProfiles,
  sendFriendRequestToCloud,
  refreshSocialData,
  type RemoteProfileRecord,
} from '../../services/supabaseSync';
import { PLUTILYA_INVITE_URL } from '../../constants/appLinks';
import { useAuth } from '../../context/AuthContext';
import { useTheme, useThemedStyles } from '../../context/ThemeContext';
import { AvatarBadge } from '../../components/ui/AvatarBadge';
import { ViceGlassCard } from '../../components/ui/ViceArt';
import { usePullRefresh } from '../../components/ui/usePullRefresh';
import { confirmAction, showNotice } from '../../utils/dialogs';
import { sanitizePhoneNumber, sanitizeText } from '../../utils/authValidation';
import { shareText } from '../../utils/shareText';
import { formatINR, type AppTheme } from '../../theme/theme';
import type { Friend } from '../../types/models';

export function FriendsList() {
  const router = useRouter();
  const { user } = useAuth();
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchRan, setSearchRan] = useState(false);
  const [results, setResults] = useState<RemoteProfileRecord[]>([]);
  const [busyUid, setBusyUid] = useState<string | null>(null);

  const [pendingReqs, setPendingReqs] = useState<Friend[]>([]);
  const [friends, setFriends] = useState<Friend[]>([]);
  const [ledgerMap, setLedgerMap] = useState<Map<number, FriendLedgerStats>>(new Map());

  const [offlineOpen, setOfflineOpen] = useState(false);
  const [offlineName, setOfflineName] = useState('');
  const [offlinePhone, setOfflinePhone] = useState('');

  const loadData = useCallback(async () => {
    const [approved, pending, summary] = await Promise.all([
      getAllFriends(),
      getPendingFriendRequests(),
      getGlobalLedgerSummary(),
    ]);
    setFriends(approved);
    setPendingReqs(pending);
    setLedgerMap(new Map(summary.friendLedgers.map((l) => [l.friend_id, l])));
  }, []);

  const sync = useCallback(() => refreshSocialData(true), []);
  const { refreshing, refresh, webTouch } = usePullRefresh(loadData, sync);
  useFocusEffect(
    useCallback(() => {
      let active = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const refreshRows = () => {
        if (!active) return;
        clearTimeout(timer);
        timer = setTimeout(() => { void loadData().catch(() => {}); }, 120);
      };
      void loadData().catch(() => {});
      const cloudTimer = user ? setTimeout(() => {
        void refreshSocialData().catch(() => {});
      }, 300) : undefined;
      const poll = user ? setInterval(() => { void refreshSocialData().catch(() => {}); }, 12000) : undefined;
      const unsubscribe = onActivityChanged(refreshRows);
      return () => {
        active = false;
        clearTimeout(timer);
        clearTimeout(cloudTimer);
        clearInterval(poll);
        unsubscribe();
      };
    }, [loadData, user]),
  );

  async function handleSearch() {
    const clean = query.trim();
    if (!clean) {
      setResults([]);
      setSearchRan(false);
      return;
    }
    setSearching(true);
    setSearchRan(true);
    try {
      const list = await searchRemoteProfiles(clean);
      setResults(list.filter((p) => p.id !== user?.cloud_user_id));
    } catch {
      showNotice('Search Failed', 'Check your connection and try again.');
    } finally {
      setSearching(false);
    }
  }

  async function handleSendRequest(profile: RemoteProfileRecord) {
    if (!user) {
      showNotice('Sign In Required', 'Sign in with Google or Email to send friend requests.');
      router.push('/auth');
      return;
    }
    setBusyUid(profile.id);
    try {
      await sendFriendRequestToCloud(profile);
      await loadData();
      showNotice(
        'Request Sent',
        `Friend request sent to @${profile.username}. They must approve before either of you can split expenses.`,
      );
    } catch (e) {
      showNotice('Request Error', e instanceof Error ? e.message : 'Could not send request.');
    } finally {
      setBusyUid(null);
    }
  }

  async function handleRespond(f: Friend, accept: boolean) {
    if (!f.remote_request_id) return;
    setBusyUid(String(f.id));
    try {
      await respondToFriendRequestInCloud(f.remote_request_id, f.id, accept);
      await loadData();
    } catch (e) {
      showNotice('Error', e instanceof Error ? e.message : 'Could not update request.');
    } finally {
      setBusyUid(null);
    }
  }

  async function handleShareInvite(targetLabel?: string) {
    const targetNote = targetLabel ? ` (${targetLabel})` : '';
    const msg = `Join me on Plutilya${targetNote} so we can track shared spends and split bills transparently with mutual approval!\n\nOpen Web App or download the Android APK:\n${PLUTILYA_INVITE_URL}`;
    await shareText(msg, 'Invite to Plutilya');
  }

  async function handleAddOfflineFriend() {
    const cleanName = sanitizeText(offlineName, 40);
    if (!cleanName) {
      showNotice('Required', 'Enter a friend name.');
      return;
    }
    const cleanPhone = sanitizePhoneNumber(offlinePhone);
    await addFriend(cleanName, cleanPhone || undefined);
    setOfflineName('');
    setOfflinePhone('');
    setOfflineOpen(false);
    await loadData();
  }

  const knownByCloudId = new Map<string, Friend>();
  for (const f of [...friends, ...pendingReqs]) {
    if (f.cloud_user_id) knownByCloudId.set(f.cloud_user_id, f);
  }

  const incoming = pendingReqs.filter((f) => f.connection_status === 'pending_received');
  const outgoing = pendingReqs.filter((f) => f.connection_status === 'pending_sent');

  function confirmRemove(friend: Friend) {
    confirmAction('Remove friend?', `Removing ${friend.name} removes their local group memberships and linked balances.`, async () => {
      try {
        await deleteFriend(friend.id);
        await loadData();
      } catch {
        showNotice('Could not remove friend', 'Please try again.');
      }
    }, 'Remove');
  }

  return (
    <View style={styles.container}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
        {...webTouch}
      >
        {Platform.OS === 'web' && (
          <TouchableOpacity onPress={() => void refresh()} disabled={refreshing}>
            <Text style={styles.sectionTitle}>{refreshing ? 'Refreshing…' : 'Refresh friends'}</Text>
          </TouchableOpacity>
        )}
        {/* ── Incoming Friend Requests (Approval Required) ── */}
        {incoming.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>
              Friend requests ({incoming.length})
            </Text>
            {incoming.map((f) => (
              <ViceGlassCard key={f.id} style={styles.card}>
                <AvatarBadge name={f.name} size={40} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardName}>{f.name}</Text>
                  <Text style={styles.cardSub}>
                    {f.username ? `@${f.username} · ` : ''}Wants to connect on Plutilya
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.approveSmallBtn}
                  onPress={() => void handleRespond(f, true)}
                >
                  <Check size={13} color={THEME.mintInk} />
                  <Text style={styles.approveSmallText}>Approve</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.declineSmallBtn}
                  onPress={() => void handleRespond(f, false)}
                >
                  <X size={13} color={THEME.danger} />
                </TouchableOpacity>
              </ViceGlassCard>
            ))}
          </View>
        ) : null}

        {/* ── WhatsApp-Style Phone / @username Search ── */}
        <ViceGlassCard style={styles.searchCard}>

          <Text style={styles.title}>Find a friend</Text>
          <Text style={styles.sub}>
            Search by mobile number or @username.
          </Text>

          <View style={styles.searchRow}>
            <View style={styles.searchInputWrap}>
              <Phone size={15} color={THEME.textMuted} />
              <TextInput
                style={styles.searchInput}
                placeholder="Phone (e.g. 9876543210) or @username"
                placeholderTextColor={THEME.textMuted}
                value={query}
                onChangeText={setQuery}
                onSubmitEditing={() => void handleSearch()}
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>
            <TouchableOpacity
              style={styles.findBtn}
              onPress={() => void handleSearch()}
              disabled={searching}
            >
              {searching ? (
                <ActivityIndicator size="small" color={THEME.yellowInk} />
              ) : (
                <>
                  <Search size={14} color={THEME.yellowInk} />
                  <Text style={styles.findBtnText}>Search</Text>
                </>
              )}
            </TouchableOpacity>
          </View>

          {searchRan && !searching && results.length === 0 ? (
            <View style={styles.notFoundBox}>
              <Text style={styles.notFoundTitle}>
                No Plutilya account matched &quot;{query.trim()}&quot;
              </Text>
              <Text style={styles.notFoundSub}>
                Invite them to open the Web App or download the Android APK directly.
              </Text>
              <View style={styles.notFoundBtns}>
                <TouchableOpacity
                  style={styles.inviteCta}
                  onPress={() => void handleShareInvite(query.trim())}
                >
                  <Share2 size={14} color={THEME.mintInk} />
                  <Text style={styles.inviteCtaText}>Invite via Link</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.offlineToggleBtn}
                  onPress={() => {
                    setOfflineOpen(true);
                    if (!/^[0-9+\-\s]+$/.test(query.trim())) {
                      setOfflineName(query.trim().replace(/^@+/, ''));
                    } else {
                      setOfflinePhone(query.trim());
                    }
                  }}
                >
                  <Text style={styles.offlineToggleText}>Add Offline Contact</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : null}

          {results.map((p) => {
            const existing = knownByCloudId.get(p.id);
            const conn = existing?.connection_status;
            const busy = busyUid === p.id;
            return (
              <View key={p.id} style={styles.resultRow}>
                <AvatarBadge name={p.display_name || p.username} size={38} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.resultName}>
                    {p.display_name || `@${p.username}`}
                  </Text>
                  <Text style={styles.resultMeta}>
                    @{p.username} · Trust {p.trust_score ?? 0}/100
                    {p.phone_number ? ` · ${p.phone_number}` : ''}
                  </Text>
                </View>

                {conn === 'accepted' && existing ? (
                  <TouchableOpacity
                    style={styles.connectedBadge}
                    onPress={() =>
                      router.push(`/profile/${existing.id}` as `/profile/${string}`)
                    }
                  >
                    <UserCheck size={13} color={THEME.mint} />
                    <Text style={styles.connectedBadgeText}>Friends</Text>
                  </TouchableOpacity>
                ) : conn === 'pending_sent' ? (
                  <View style={styles.pendingBadge}>
                    <Clock size={12} color={THEME.warning} />
                    <Text style={styles.pendingBadgeText}>Requested</Text>
                  </View>
                ) : conn === 'pending_received' && existing ? (
                  <TouchableOpacity
                    style={styles.approveSmallBtn}
                    onPress={() => void handleRespond(existing, true)}
                  >
                    <Text style={styles.approveSmallText}>Approve</Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity
                    style={styles.addReqBtn}
                    disabled={busy}
                    onPress={() => void handleSendRequest(p)}
                  >
                    <UserPlus size={13} color={THEME.yellowInk} />
                    <Text style={styles.addReqBtnText}>
                      {busy ? '...' : 'Add Friend'}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            );
          })}

          <View style={styles.quickFooterRow}>
            <TouchableOpacity
              style={styles.inviteMiniBtn}
              onPress={() => void handleShareInvite()}
            >
              <Send size={13} color={THEME.primaryGlow} />
              <Text style={styles.inviteMiniText}>Invite Friend to Plutilya App</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setOfflineOpen((v) => !v)}>
              <Text style={styles.offlineMiniText}>
                {offlineOpen ? 'Close' : '+ Offline Friend'}
              </Text>
            </TouchableOpacity>
          </View>

          {offlineOpen ? (
            <View style={styles.offlineBox}>
              <TextInput
                style={styles.offlineInput}
                placeholder="Friend's Name"
                placeholderTextColor={THEME.textMuted}
                value={offlineName}
                onChangeText={setOfflineName}
              />
              <TextInput
                style={styles.offlineInput}
                placeholder="Mobile Number (optional)"
                placeholderTextColor={THEME.textMuted}
                keyboardType="phone-pad"
                value={offlinePhone}
                onChangeText={setOfflinePhone}
              />
              <TouchableOpacity
                style={styles.saveOfflineBtn}
                onPress={() => void handleAddOfflineFriend()}
              >
                <Text style={styles.saveOfflineText}>Save Offline Friend</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </ViceGlassCard>

        {/* ── Sent Requests ────────────────────────── */}
        {outgoing.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>
              Sent requests ({outgoing.length})
            </Text>
            {outgoing.map((f) => (
              <ViceGlassCard key={f.id} style={styles.card}>
                <AvatarBadge name={f.name} size={38} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardName}>
                    {f.name} {f.username ? `· @${f.username}` : ''}
                  </Text>
                  <Text style={styles.cardSub}>Awaiting acceptance</Text>
                </View>
                <View style={styles.pendingBadge}>
                  <Text style={styles.pendingBadgeText}>Pending</Text>
                </View>
              </ViceGlassCard>
            ))}
          </View>
        ) : null}

        {/* ── Approved Friends ─────────────────────── */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Friends ({friends.length})</Text>
          {friends.length === 0 ? (
            <ViceGlassCard style={styles.emptyCard}>
              <Text style={styles.emptyText}>
                No approved friends yet. Search by phone number or @username above to connect.
              </Text>
            </ViceGlassCard>
          ) : (
            friends.map((f) => {
              const st = ledgerMap.get(f.id);
              const net = st?.net_balance ?? 0;
              const imm = (st?.immutable_owed_to_me ?? 0) - (st?.immutable_i_owe ?? 0);
              const balLine =
                net > 0.005
                  ? `Owes you ${formatINR(net)}`
                  : net < -0.005
                    ? `You owe ${formatINR(Math.abs(net))}`
                    : imm > 0.005
                      ? `Owes you ${formatINR(imm)} (Immutable)`
                      : imm < -0.005
                        ? `You owe ${formatINR(Math.abs(imm))} (Immutable)`
                        : 'Settled';
              return (
                <ViceGlassCard key={f.id} style={styles.card}>
                  <TouchableOpacity accessibilityRole="button" style={styles.profileRow}
                    onPress={() => router.push(`/profile/${f.id}`)}>
                    <AvatarBadge name={f.name} size={42} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.cardName}>
                        {f.name}
                        {f.username ? ` · @${f.username}` : ''}
                      </Text>
                      <Text style={styles.cardSub}>{balLine}</Text>
                    </View>
                  </TouchableOpacity>
                  <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Remove ${f.name}`} style={styles.remove} onPress={() => confirmRemove(f)}>
                    <Trash2 size={16} color={THEME.textMuted} />
                  </TouchableOpacity>
                </ViceGlassCard>
              );
            })
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const createStyles = (THEME: AppTheme) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: 'transparent' },
    content: {
      paddingHorizontal: 18,
      paddingBottom: 40,
      maxWidth: 740,
      width: '100%',
      alignSelf: 'center',
      gap: 16,
    },
    searchCard: { borderRadius: 20, padding: 18 },
    title: { color: THEME.textPrimary, fontSize: 18, fontWeight: '900', marginTop: 4 },
    sub: { color: THEME.textSecondary, fontSize: 12, marginTop: 4, lineHeight: 17 },
    searchRow: { flexDirection: 'row', gap: 8, marginTop: 14 },
    searchInputWrap: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: THEME.surfaceElevated,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: THEME.border,
      paddingHorizontal: 12,
    },
    searchInput: {
      flex: 1,
      color: THEME.textPrimary,
      fontSize: 13,
      paddingVertical: 11,
    },
    findBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: THEME.yellow,
      borderRadius: 12,
      paddingHorizontal: 14,
      borderWidth: 1.5,
      borderColor: THEME.ctaBorder,
    },
    findBtnText: { color: THEME.yellowInk, fontSize: 13, fontWeight: '900' },
    notFoundBox: {
      marginTop: 12,
      padding: 14,
      borderRadius: 14,
      backgroundColor: THEME.surfaceElevated,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      gap: 8,
    },
    notFoundTitle: { color: THEME.textPrimary, fontSize: 13, fontWeight: '800' },
    notFoundSub: { color: THEME.textMuted, fontSize: 12 },
    notFoundBtns: { flexDirection: 'row', gap: 10, flexWrap: 'wrap', marginTop: 4 },
    inviteCta: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: THEME.mint,
      borderRadius: 10,
      paddingHorizontal: 13,
      paddingVertical: 9,
    },
    inviteCtaText: { color: THEME.mintInk, fontSize: 12, fontWeight: '900' },
    offlineToggleBtn: {
      borderRadius: 10,
      borderWidth: 1,
      borderColor: THEME.border,
      paddingHorizontal: 12,
      paddingVertical: 9,
      backgroundColor: THEME.surface,
    },
    offlineToggleText: { color: THEME.textSecondary, fontSize: 12, fontWeight: '700' },
    resultRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      marginTop: 10,
      padding: 12,
      borderRadius: 14,
      backgroundColor: THEME.surfaceElevated,
      borderWidth: 1,
      borderColor: THEME.border,
    },
    resultName: { color: THEME.textPrimary, fontSize: 14, fontWeight: '800' },
    resultMeta: { color: THEME.textMuted, fontSize: 11, marginTop: 2 },
    addReqBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: THEME.yellow,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderWidth: 1.5,
      borderColor: THEME.ctaBorder,
    },
    addReqBtnText: { color: THEME.yellowInk, fontSize: 12, fontWeight: '900' },
    connectedBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 9,
      backgroundColor: THEME.surface,
      borderWidth: 1,
      borderColor: THEME.mint,
    },
    connectedBadgeText: { color: THEME.mint, fontSize: 11, fontWeight: '800' },
    pendingBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 9,
      backgroundColor: THEME.warningBg,
    },
    pendingBadgeText: { color: THEME.warning, fontSize: 11, fontWeight: '800' },
    quickFooterRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginTop: 14,
      paddingTop: 12,
      borderTopWidth: 1,
      borderTopColor: THEME.border,
    },
    inviteMiniBtn: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    inviteMiniText: { color: THEME.primaryGlow, fontSize: 12, fontWeight: '800' },
    offlineMiniText: { color: THEME.textMuted, fontSize: 12, fontWeight: '700' },
    offlineBox: { marginTop: 12, gap: 8 },
    offlineInput: {
      backgroundColor: THEME.surfaceElevated,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: THEME.border,
      paddingHorizontal: 12,
      paddingVertical: 10,
      color: THEME.textPrimary,
      fontSize: 13,
    },
    saveOfflineBtn: {
      backgroundColor: THEME.yellow,
      borderRadius: 10,
      paddingVertical: 10,
      alignItems: 'center',
    },
    saveOfflineText: { color: THEME.yellowInk, fontSize: 13, fontWeight: '900' },
    section: { gap: 8 },
    sectionTitle: {
      color: THEME.textMuted,
      fontSize: 11,
      fontWeight: '900',
      letterSpacing: 1,
    },
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      padding: 14,
      borderRadius: 16,
    },
    cardName: { color: THEME.textPrimary, fontSize: 14, fontWeight: '800' },
    cardSub: { color: THEME.textSecondary, fontSize: 12, marginTop: 2 },
    approveSmallBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: THEME.mint,
      borderRadius: 9,
      paddingHorizontal: 11,
      paddingVertical: 7,
    },
    approveSmallText: { color: THEME.mintInk, fontSize: 12, fontWeight: '900' },
    declineSmallBtn: {
      padding: 7,
      borderRadius: 9,
      backgroundColor: THEME.dangerBg,
      borderWidth: 1,
      borderColor: THEME.danger,
    },
    profileRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
    remove: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    emptyCard: { padding: 18, borderRadius: 16, alignItems: 'center' },
    emptyText: { color: THEME.textMuted, fontSize: 12, textAlign: 'center' },
  });
