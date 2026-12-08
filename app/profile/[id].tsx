import { useCallback, useState } from 'react';
import {
  Image,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import {
  AtSign,
  Bell,
  Camera,
  CheckCircle2,
  EyeOff,
  Globe,
  Lock,
  Phone,
  QrCode,
  Settings,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  Upload,
  Users,
} from 'lucide-react-native';
import { useAuth } from '../../src/context/AuthContext';
import { useTheme, useThemedStyles } from '../../src/context/ThemeContext';
import { findUserByUsername, type UserAccount } from '../../src/db/authRepo';
import { fetchRemoteProfileByUsername } from '../../src/services/supabaseSync';
import {
  getAllFriends,
  incrementFriendReminderCount,
} from '../../src/db/groupsRepo';
import {
  getFriendProfileSummary,
  getMyTrustReport,
  type FriendProfileSummary,
} from '../../src/db/splitsRepo';
import { trustTierFromScore, type TrustReport } from '../../src/services/trustScore';
import type { Friend } from '../../src/types/models';
import { formatINR, MONO_FONT, TABULAR_NUMS, type AppTheme } from '../../src/theme/theme';
import { showNotice } from '../../src/utils/dialogs';
import { AvatarBadge } from '../../src/components/ui/AvatarBadge';
import { ViceScreen } from '../../src/components/ui/ViceArt';
import { LedgerAction } from '../../src/components/ui/LedgerUI';

async function pickCompressedImageUri(aspect: [number, number] = [1, 1]): Promise<string | null> {
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect,
    quality: 0.65,
    base64: true,
  });
  if (res.canceled || !res.assets?.[0]) return null;
  const asset = res.assets[0];
  if (asset.base64) {
    const mime = asset.mimeType || 'image/jpeg';
    return `data:${mime};base64,${asset.base64}`;
  }
  return asset.uri;
}

export default function ProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const isWide = width >= 820;

  const rawId = (id ?? 'me').trim();
  const isMe = rawId === 'me';
  const numericFriendId = !isMe && /^\d+$/.test(rawId) ? Number(rawId) : 0;
  const isHandleLookup = !isMe && numericFriendId === 0;

  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { user, accounts, updateProfile } = useAuth();

  const [myTrust, setMyTrust] = useState<TrustReport | null>(null);
  const [remoteTrust, setRemoteTrust] = useState<TrustReport | null>(null);
  const [friendSummary, setFriendSummary] = useState<FriendProfileSummary | null>(null);
  const [visitedUser, setVisitedUser] = useState<UserAccount | null>(null);
  const [allFriends, setAllFriends] = useState<Friend[]>([]);

  const [phoneDraft, setPhoneDraft] = useState('');
  const [bioDraft, setBioDraft] = useState('');
  const [usernameDraft, setUsernameDraft] = useState('');
  const [savingMeta, setSavingMeta] = useState(false);

  const load = useCallback(async () => {
    if (isMe) {
      const [report, flist] = await Promise.all([
        getMyTrustReport(),
        getAllFriends(),
      ]);
      setMyTrust(report);
      setRemoteTrust(null);
      setAllFriends(flist);
      setFriendSummary(null);
      setVisitedUser(null);
      setPhoneDraft(user?.phone_number ?? '');
      setBioDraft(user?.bio ?? '');
      setUsernameDraft(user?.username ?? '');
    } else if (numericFriendId > 0) {
      const summary = await getFriendProfileSummary(numericFriendId);
      setFriendSummary(summary);
      setRemoteTrust(null);
      setVisitedUser(null);
      setPhoneDraft(summary?.friend.phone_number ?? '');
      setBioDraft(summary?.friend.bio ?? '');
    } else if (isHandleLookup) {
      let found = await findUserByUsername(rawId);
      let loadedRemoteTrust: TrustReport | null = null;
      if (!found) {
        const remote = await fetchRemoteProfileByUsername(rawId);
        if (remote) {
          const tier = trustTierFromScore(remote.trust_score, remote.trust_score > 0);
          loadedRemoteTrust = {
            score: remote.trust_score,
            hasRecord: remote.trust_score > 0,
            ...tier,
            factors: [],
          };
          found = {
            id: -1,
            username: remote.username,
            display_name: remote.display_name,
            email: '',
            phone_number: remote.phone_number,
            payment_qr_uri: remote.payment_qr_uri,
            bio: remote.bio,
            is_public: remote.is_public ? 1 : 0,
            email_verified: 1,
            cloud_user_id: remote.id,
            auth_provider: 'email',
            google_sub: null,
            avatar_url: remote.avatar_url,
            created_at: remote.updated_at,
          };
        }
      }
      setVisitedUser(found);
      setRemoteTrust(loadedRemoteTrust);
      setFriendSummary(null);
      if (found) {
        setPhoneDraft(found.phone_number ?? '');
        setBioDraft(found.bio ?? '');
        setUsernameDraft(found.username);
        if (user && found.id === user.id) {
          const [report, flist] = await Promise.all([
            getMyTrustReport(),
            getAllFriends(),
          ]);
          setMyTrust(report);
          setAllFriends(flist);
        }
      }
    }
  }, [isHandleLookup, isMe, numericFriendId, rawId, user]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  // Determine whether we are viewing our own profile or someone else's
  const isSelfView =
    isMe || (visitedUser !== null && user !== null && visitedUser.id === user.id);
  const canEditProfile = isSelfView && Boolean(user);

  const profilePublic = isMe
    ? (user?.is_public ?? 1) === 1
    : visitedUser
      ? (visitedUser.is_public ?? 1) === 1
      : (friendSummary?.friend.is_public ?? 1) === 1;

  const canSeePublicDetails = isSelfView || profilePublic;

  const displayName = isMe
    ? user?.display_name || (user ? `@${user.username}` : 'Guest Ledger')
    : visitedUser
      ? visitedUser.display_name || `@${visitedUser.username}`
      : friendSummary?.friend.name ?? 'Profile';

  const handleLabel = isMe
    ? user
      ? `@${user.username}`
      : 'guest'
    : visitedUser
      ? `@${visitedUser.username}`
      : `friend #${numericFriendId}`;

  const avatarUri = isMe
    ? user?.avatar_url ?? null
    : visitedUser
      ? visitedUser.avatar_url ?? null
      : friendSummary?.friend.avatar_url ?? null;

  const qrUri = isMe
    ? user?.payment_qr_uri ?? null
    : visitedUser
      ? visitedUser.payment_qr_uri ?? null
      : friendSummary?.friend.payment_qr_uri ?? null;

  const report = isSelfView
    ? myTrust
    : friendSummary?.trustReport ?? remoteTrust ?? null;
  const readBioText = visitedUser?.bio || friendSummary?.friend.bio || 'No bio added.';
  const readPhoneText =
    visitedUser?.phone_number || friendSummary?.friend.phone_number || 'Not shared';

  const toneColor =
    report?.tone === 'mint'
      ? THEME.mint
      : report?.tone === 'yellow'
        ? THEME.yellow
        : report?.tone === 'warning'
          ? THEME.warning
          : report?.tone === 'danger'
            ? THEME.danger
            : THEME.textMuted;

  async function handleUploadAvatar() {
    if (!canEditProfile) return;
    try {
      const uri = await pickCompressedImageUri([1, 1]);
      if (!uri) return;
      await updateProfile({ avatarUrl: uri });
    } catch (e: unknown) {
      showNotice('Upload Failed', e instanceof Error ? e.message : 'Could not pick image.');
    }
  }

  async function handleUploadQr() {
    if (!canEditProfile) return;
    try {
      const uri = await pickCompressedImageUri([1, 1]);
      if (!uri) return;
      await updateProfile({ paymentQrUri: uri });
      showNotice('QR Saved', 'Your payment QR code is now on your profile.');
    } catch (e: unknown) {
      showNotice('Upload Failed', e instanceof Error ? e.message : 'Could not pick QR image.');
    }
  }

  async function handleSaveDetails() {
    if (!canEditProfile) return;
    setSavingMeta(true);
    try {
      await updateProfile({
        username: usernameDraft,
        phoneNumber: phoneDraft,
        bio: bioDraft,
      });
      showNotice('Profile Updated', 'Saved your username, phone, and bio.');
    } catch (e: unknown) {
      showNotice('Save Failed', e instanceof Error ? e.message : 'Could not save details.');
    } finally {
      setSavingMeta(false);
    }
  }

  async function handleTogglePrivacy(nextPublic: boolean) {
    if (!canEditProfile) return;
    await updateProfile({ isPublic: nextPublic });
  }

  async function handleSendNudge() {
    if (numericFriendId <= 0 || !friendSummary) return;
    await incrementFriendReminderCount(numericFriendId);
    await load();
    showNotice(
      'Reminder Logged',
      `Nudge recorded for ${friendSummary.friend.name}. Their Trust Score updates automatically.`,
    );
  }

  if (!isMe && numericFriendId > 0 && !friendSummary) {
    return (
      <ViceScreen>
        <View style={styles.emptyWrap}>
          <Text style={styles.emptyText}>Loading profile...</Text>
        </View>
      </ViceScreen>
    );
  }

  if (isHandleLookup && !visitedUser) {
    return (
      <ViceScreen>
        <View style={styles.emptyWrap}>
          <Text style={styles.emptyText}>No user found for @{rawId}.</Text>
        </View>
      </ViceScreen>
    );
  }

  return (
    <ViceScreen>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[styles.ghGrid, isWide && styles.ghGridWide]}>
          {/* ═══ LEFT COLUMN: GitHub-Style Profile Sidebar ═══ */}
          <View style={[styles.sidebarCol, isWide && styles.sidebarColWide]}>
            <View style={styles.card}>
              <View style={styles.avatarWrap}>
                {avatarUri ? (
                  <Image source={{ uri: avatarUri }} style={styles.avatarImg} />
                ) : (
                  <AvatarBadge name={displayName} size={86} />
                )}
                {canEditProfile ? (
                  <TouchableOpacity
                    style={styles.avatarCamBtn}
                    onPress={handleUploadAvatar}
                    accessibilityLabel="Upload profile picture"
                  >
                    <Camera size={14} color={THEME.yellowInk} />
                  </TouchableOpacity>
                ) : null}
              </View>

              <Text style={styles.nameText}>{displayName}</Text>
              <Text style={styles.handleText}>{handleLabel}</Text>
              {isMe && (
                <View style={{ marginTop: 10 }}>
                  <LedgerAction secondary onPress={() => router.push('/settings')}
                    icon={<Settings size={17} color={THEME.textPrimary} />}>Settings</LedgerAction>
                </View>
              )}

              <View style={styles.privacyBadgeRow}>
                <View
                  style={[
                    styles.privacyPill,
                    {
                      borderColor: profilePublic ? THEME.mint : THEME.warning,
                      backgroundColor: profilePublic
                        ? THEME.successBg
                        : THEME.warningBg,
                    },
                  ]}
                >
                  {profilePublic ? (
                    <Globe size={12} color={THEME.mint} />
                  ) : (
                    <Lock size={12} color={THEME.warning} />
                  )}
                  <Text
                    style={[
                      styles.privacyPillText,
                      { color: profilePublic ? THEME.mint : THEME.warning },
                    ]}
                  >
                    {profilePublic ? 'PUBLIC PROFILE' : 'PRIVATE PROFILE'}
                  </Text>
                </View>
              </View>

              {canEditProfile ? (
                <View style={styles.privacyToggleRow}>
                  <Text style={styles.privacyToggleLabel}>
                    Publicly visible (QR, Phone, Trust)
                  </Text>
                  <Switch
                    value={profilePublic}
                    onValueChange={handleTogglePrivacy}
                    trackColor={{ false: THEME.border, true: THEME.mint }}
                    thumbColor={profilePublic ? THEME.mintInk : THEME.textSecondary}
                  />
                </View>
              ) : null}

              {canSeePublicDetails ? (
                <>
                  {canEditProfile ? (
                    <>
                      <Text style={styles.label}>USERNAME</Text>
                      <View style={styles.inputWrap}>
                        <AtSign size={14} color={THEME.textMuted} />
                        <TextInput
                          style={styles.input}
                          value={usernameDraft}
                          onChangeText={setUsernameDraft}
                          placeholder="username"
                          placeholderTextColor={THEME.textMuted}
                          autoCapitalize="none"
                          autoCorrect={false}
                        />
                      </View>
                    </>
                  ) : null}

                  <Text style={styles.label}>BIO</Text>
                  {canEditProfile ? (
                    <TextInput
                      style={styles.bioInput}
                      value={bioDraft}
                      onChangeText={setBioDraft}
                      placeholder="Add a short bio or UPI note..."
                      placeholderTextColor={THEME.textMuted}
                      multiline
                    />
                  ) : (
                    <Text style={styles.readBio}>{readBioText}</Text>
                  )}

                  <Text style={styles.label}>MOBILE NUMBER (OPTIONAL)</Text>
                  {canEditProfile ? (
                    <View style={styles.inputWrap}>
                      <Phone size={14} color={THEME.textMuted} />
                      <TextInput
                        style={styles.input}
                        value={phoneDraft}
                        onChangeText={setPhoneDraft}
                        placeholder="+91 98765 43210"
                        placeholderTextColor={THEME.textMuted}
                        keyboardType="phone-pad"
                      />
                    </View>
                  ) : (
                    <Text style={styles.readPhone}>{readPhoneText}</Text>
                  )}

                  {canEditProfile ? (
                    <TouchableOpacity
                      style={styles.saveProfileBtn}
                      onPress={handleSaveDetails}
                      disabled={savingMeta}
                    >
                      <Text style={styles.saveProfileBtnText}>
                        {savingMeta ? 'Saving...' : 'Save Profile'}
                      </Text>
                    </TouchableOpacity>
                  ) : isSelfView && !user ? (
                    <TouchableOpacity
                      style={styles.saveProfileBtn}
                      onPress={() => router.push('/auth')}
                    >
                      <Text style={styles.saveProfileBtnText}>
                        Sign In to Customize Profile
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </>
              ) : (
                <View style={styles.privateBox}>
                  <EyeOff size={16} color={THEME.warning} />
                  <Text style={styles.privateText}>
                    This profile is set to Private. Phone number, QR code, and Trust Report are hidden — only direct dues with you are shown.
                  </Text>
                </View>
              )}
            </View>

            {/* ── Payment QR Card ─────────────────────── */}
            {canSeePublicDetails ? (
              <View style={styles.card}>
                <View style={styles.cardHead}>
                  <View style={styles.headTitleRow}>
                    <QrCode size={16} color={THEME.primaryGlow} />
                    <Text style={styles.cardTitle}>Payment QR</Text>
                  </View>
                  {canEditProfile ? (
                    <TouchableOpacity style={styles.uploadBtn} onPress={handleUploadQr}>
                      <Upload size={12} color={THEME.yellowInk} />
                      <Text style={styles.uploadBtnText}>
                        {qrUri ? 'Update' : 'Upload'}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </View>

                {qrUri ? (
                  <View style={styles.qrPreviewWrap}>
                    <Image
                      source={{ uri: qrUri }}
                      style={styles.qrImage}
                      resizeMode="contain"
                    />
                    <Text style={styles.qrCaption}>Scan to pay {displayName}</Text>
                  </View>
                ) : (
                  <Text style={styles.emptyQrText}>
                    No QR code uploaded yet.
                  </Text>
                )}
              </View>
            ) : null}
          </View>

          {/* ═══ RIGHT COLUMN: 1-on-1 Dues, Trust Report & Directory ═══ */}
          <View style={styles.mainCol}>
            {/* Strict 1-on-1 Dues Only (Friend Profile) */}
            {!isMe && friendSummary ? (
              <View style={styles.card}>
                <View style={styles.cardHead}>
                  <View style={styles.headTitleRow}>
                    <CheckCircle2 size={17} color={THEME.primaryGlow} />
                    <Text style={styles.cardTitle}>
                      Dues Between You & {friendSummary.friend.name}
                    </Text>
                  </View>
                  <TouchableOpacity style={styles.nudgeBtn} onPress={handleSendNudge}>
                    <Bell size={13} color={THEME.warning} />
                    <Text style={styles.nudgeBtnText}>Nudge</Text>
                  </TouchableOpacity>
                </View>
                <Text style={styles.privacyScopeNote}>
                  Private 1-on-1 ledger — never shows what {friendSummary.friend.name} owes anyone else.
                </Text>

                <View style={styles.balGrid}>
                  <View style={styles.balBox}>
                    <Text style={styles.balLabel}>NETTABLE BALANCE</Text>
                    <Text
                      style={[
                        styles.balVal,
                        {
                          color:
                            friendSummary.balances.nettableBalance > 0
                              ? THEME.mint
                              : friendSummary.balances.nettableBalance < 0
                                ? THEME.danger
                                : THEME.textPrimary,
                        },
                      ]}
                    >
                      {friendSummary.balances.nettableBalance >= 0 ? '+' : '-'}
                      {formatINR(Math.abs(friendSummary.balances.nettableBalance))}
                    </Text>
                    <Text style={styles.balHint}>
                      {friendSummary.balances.nettableBalance > 0
                        ? `${friendSummary.friend.name} owes you`
                        : friendSummary.balances.nettableBalance < 0
                          ? `You owe ${friendSummary.friend.name}`
                          : 'Nettable settled'}
                    </Text>
                  </View>

                  <View style={styles.balBox}>
                    <Text style={styles.balLabel}>IMMUTABLE (SEPARATE)</Text>
                    <Text style={[styles.balVal, { color: THEME.mint }]}>
                      +{formatINR(friendSummary.balances.immutableOwedToMe)}
                    </Text>
                    <Text style={[styles.balValSm, { color: THEME.danger }]}>
                      -{formatINR(friendSummary.balances.immutableIOwe)}
                    </Text>
                    <Text style={styles.balHint}>Creator-only · Never netted</Text>
                  </View>
                </View>

                {friendSummary.immutableSpends.length > 0 ? (
                  <View style={{ marginTop: 12, gap: 8 }}>
                    <Text style={styles.label}>SEPARATE IMMUTABLE SPENDS</Text>
                    {friendSummary.immutableSpends.map((sp) => (
                      <TouchableOpacity
                        key={`${sp.expense_id}-${sp.direction}-${sp.is_settled}`}
                        style={styles.immRow}
                        onPress={() =>
                          router.push(`/expense/${sp.expense_id}` as `/expense/${string}`)
                        }
                      >
                        <Lock size={13} color={THEME.yellow} />
                        <View style={{ flex: 1 }}>
                          <Text style={styles.immTitle}>{sp.merchant}</Text>
                          <Text style={styles.immSub}>
                            {sp.direction === 'owed_to_me'
                              ? `${friendSummary.friend.name} owes you`
                              : `You owe ${friendSummary.friend.name}`}{' '}
                            · {sp.is_settled === 1 ? 'Paid' : 'Unpaid'}
                          </Text>
                        </View>
                        <Text
                          style={[
                            styles.immAmt,
                            {
                              color:
                                sp.direction === 'owed_to_me'
                                  ? THEME.mint
                                  : THEME.danger,
                            },
                          ]}
                        >
                          {formatINR(sp.share_amount)}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* Plutilya Trust Index (0–100, starts at 0 / No Record) */}
            {report && canSeePublicDetails ? (
              <View style={styles.card}>
                <View style={styles.cardHead}>
                  <View style={styles.headTitleRow}>
                    <ShieldCheck size={17} color={toneColor} />
                    <Text style={styles.cardTitle}>Plutilya Trust Index</Text>
                  </View>
                  <View style={[styles.gradePill, { borderColor: toneColor }]}>
                    <Text style={[styles.gradeText, { color: toneColor }]}>
                      {report.hasRecord ? `TIER ${report.grade}` : 'NO RECORD'}
                    </Text>
                  </View>
                </View>

                <View style={styles.scoreHero}>
                  <View style={{ alignItems: 'center' }}>
                    <Text style={[styles.scoreBig, { color: toneColor }]}>
                      {report.score}
                    </Text>
                    <Text style={styles.scoreOutOf}>/ 100</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.scoreLabel}>{report.label}</Text>
                    <Text style={styles.scoreSummary}>{report.summary}</Text>
                  </View>
                </View>

                <View style={styles.meterTrack}>
                  <View
                    style={[
                      styles.meterFill,
                      {
                        width: `${report.hasRecord ? Math.max(4, Math.min(100, report.score)) : 0}%`,
                        backgroundColor: toneColor,
                      },
                    ]}
                  />
                </View>

                <View style={styles.factorsGrid}>
                  {report.factors.map((f) => (
                    <View key={f.label} style={styles.factorBox}>
                      <Text style={styles.factorLabel}>{f.label}</Text>
                      <View style={styles.factorValRow}>
                        {f.impact === 'positive' ? (
                          <TrendingUp size={12} color={THEME.mint} />
                        ) : f.impact === 'negative' ? (
                          <TrendingDown size={12} color={THEME.danger} />
                        ) : null}
                        <Text
                          style={[
                            styles.factorVal,
                            f.impact === 'positive' && { color: THEME.mint },
                            f.impact === 'negative' && { color: THEME.danger },
                          ]}
                        >
                          {f.value}
                        </Text>
                      </View>
                    </View>
                  ))}
                </View>
              </View>
            ) : null}

            {/* Directory of @Usernames & Friends (when on /profile/me) */}
            {isMe ? (
              <View style={styles.card}>
                <View style={styles.cardHead}>
                  <View style={styles.headTitleRow}>
                    <Users size={16} color={THEME.primaryGlow} />
                    <Text style={styles.cardTitle}>Profiles & @Usernames</Text>
                  </View>
                  <TouchableOpacity
                    style={styles.switchBtn}
                    onPress={() => router.push('/auth')}
                  >
                    <Text style={styles.switchBtnText}>Switch / Add Account</Text>
                  </TouchableOpacity>
                </View>

                {accounts.length > 0 ? (
                  <>
                    <Text style={styles.label}>ACCOUNTS (@USERNAMES)</Text>
                    <View style={styles.dirWrap}>
                      {accounts.map((acc) => (
                        <TouchableOpacity
                          key={acc.id}
                          style={styles.dirChip}
                          onPress={() =>
                            router.push(`/profile/${acc.username}` as `/profile/${string}`)
                          }
                        >
                          <Text style={styles.dirChipTitle}>@{acc.username}</Text>
                          <Text style={styles.dirChipMeta}>
                            {(acc.is_public ?? 1) === 1 ? 'Public' : 'Private'}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </>
                ) : null}

                <Text style={[styles.label, { marginTop: 12 }]}>
                  SQUAD PROFILES (1-ON-1 DUES & QR)
                </Text>
                {allFriends.length === 0 ? (
                  <Text style={styles.emptyQrText}>
                    No friends added yet. Add friends in the Squad tab to view their profiles, QR codes, and Trust Reports.
                  </Text>
                ) : (
                  <View style={styles.dirWrap}>
                    {allFriends.map((f) => (
                      <TouchableOpacity
                        key={f.id}
                        style={styles.dirChip}
                        onPress={() =>
                          router.push(`/profile/${f.id}` as `/profile/${string}`)
                        }
                      >
                        <Text style={styles.dirChipTitle}>{f.name}</Text>
                        <Text style={styles.dirChipMeta}>
                          {f.payment_qr_uri ? 'QR Ready' : 'Profile'}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
              </View>
            ) : null}
          </View>
        </View>
      </ScrollView>
    </ViceScreen>
  );
}

const createStyles = (THEME: AppTheme) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: 'transparent' },
    content: {
      padding: 18,
      paddingBottom: 48,
      maxWidth: 1080,
      width: '100%',
      alignSelf: 'center',
    },
    ghGrid: { gap: 16 },
    ghGridWide: { flexDirection: 'row', alignItems: 'flex-start' },
    sidebarCol: { gap: 14 },
    sidebarColWide: { width: 320 },
    mainCol: { flex: 1, gap: 14 },
    emptyWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
    emptyText: { color: THEME.textMuted, fontSize: 14 },
    card: {
      backgroundColor: THEME.surface,
      borderRadius: 18,
      borderWidth: 1.5,
      borderColor: THEME.border,
      padding: 18,
    },
    avatarWrap: {
      position: 'relative',
      alignSelf: 'flex-start',
      marginBottom: 12,
    },
    avatarImg: {
      width: 86,
      height: 86,
      borderRadius: 43,
      borderWidth: 2,
      borderColor: THEME.yellow,
    },
    avatarCamBtn: {
      position: 'absolute',
      right: 0,
      bottom: 0,
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: THEME.yellow,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 2,
      borderColor: THEME.surface,
    },
    nameText: { color: THEME.textPrimary, fontSize: 22, fontWeight: '900' },
    handleText: {
      fontFamily: MONO_FONT,
      color: THEME.textSecondary,
      fontSize: 13,
      fontWeight: '700',
      marginTop: 2,
    },
    privacyBadgeRow: { flexDirection: 'row', marginTop: 10, marginBottom: 10 },
    privacyPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 99,
      borderWidth: 1,
    },
    privacyPillText: { fontFamily: MONO_FONT, fontSize: 10, fontWeight: '900' },
    privacyToggleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: THEME.field,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderWidth: 1,
      borderColor: THEME.border,
      marginBottom: 12,
      gap: 8,
    },
    privacyToggleLabel: { flex: 1, color: THEME.textSecondary, fontSize: 11, fontWeight: '700' },
    label: {
      fontFamily: MONO_FONT,
      color: THEME.textMuted,
      fontSize: 10,
      fontWeight: '800',
      letterSpacing: 0.9,
      marginBottom: 6,
      marginTop: 8,
    },
    inputWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: THEME.field,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: THEME.border,
      paddingHorizontal: 12,
      height: 42,
    },
    input: { flex: 1, color: THEME.textPrimary, fontSize: 13, fontWeight: '600' },
    bioInput: {
      backgroundColor: THEME.field,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: THEME.border,
      paddingHorizontal: 12,
      paddingVertical: 10,
      color: THEME.textPrimary,
      fontSize: 13,
      minHeight: 62,
      textAlignVertical: 'top',
    },
    readBio: { color: THEME.textSecondary, fontSize: 13, lineHeight: 19 },
    readPhone: { color: THEME.textPrimary, fontSize: 13, fontWeight: '700' },
    saveProfileBtn: {
      backgroundColor: THEME.yellow,
      height: 42,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 14,
    },
    saveProfileBtnText: { color: THEME.yellowInk, fontSize: 13, fontWeight: '900' },
    privateBox: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      backgroundColor: THEME.warningBg,
      borderRadius: 12,
      padding: 12,
      marginTop: 6,
    },
    privateText: { flex: 1, color: THEME.textPrimary, fontSize: 12, lineHeight: 17 },
    cardHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 10,
      gap: 8,
    },
    headTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
    cardTitle: { color: THEME.textPrimary, fontSize: 15, fontWeight: '800' },
    privacyScopeNote: { color: THEME.textMuted, fontSize: 11, marginBottom: 10 },
    gradePill: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 99,
      borderWidth: 1.5,
      backgroundColor: THEME.field,
    },
    gradeText: { fontFamily: MONO_FONT, fontSize: 11, fontWeight: '900' },
    scoreHero: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 16,
      backgroundColor: THEME.field,
      borderRadius: 14,
      padding: 14,
      borderWidth: 1,
      borderColor: THEME.border,
    },
    scoreBig: { ...TABULAR_NUMS, fontSize: 38, fontWeight: '900' },
    scoreOutOf: {
      fontFamily: MONO_FONT,
      color: THEME.textMuted,
      fontSize: 10,
      fontWeight: '800',
      marginTop: -2,
    },
    scoreLabel: { color: THEME.textPrimary, fontSize: 15, fontWeight: '800' },
    scoreSummary: { color: THEME.textSecondary, fontSize: 12, lineHeight: 17, marginTop: 3 },
    meterTrack: {
      height: 6,
      borderRadius: 99,
      backgroundColor: THEME.field,
      overflow: 'hidden',
      marginTop: 12,
    },
    meterFill: { height: 6, borderRadius: 99 },
    factorsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
    factorBox: {
      flexBasis: '48%',
      flexGrow: 1,
      backgroundColor: THEME.field,
      borderRadius: 12,
      padding: 10,
      borderWidth: 1,
      borderColor: THEME.border,
    },
    factorLabel: { color: THEME.textMuted, fontSize: 10, fontWeight: '700' },
    factorValRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4 },
    factorVal: { color: THEME.textPrimary, fontSize: 13, fontWeight: '800' },
    nudgeBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: THEME.warningBg,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 9,
    },
    nudgeBtnText: { color: THEME.warning, fontSize: 11, fontWeight: '800' },
    balGrid: { flexDirection: 'row', gap: 10 },
    balBox: {
      flex: 1,
      backgroundColor: THEME.field,
      borderRadius: 12,
      padding: 12,
      borderWidth: 1,
      borderColor: THEME.border,
    },
    balLabel: {
      fontFamily: MONO_FONT,
      color: THEME.textMuted,
      fontSize: 9,
      fontWeight: '800',
      letterSpacing: 0.7,
    },
    balVal: { ...TABULAR_NUMS, fontSize: 20, fontWeight: '900', marginTop: 4 },
    balValSm: { ...TABULAR_NUMS, fontSize: 14, fontWeight: '800', marginTop: 2 },
    balHint: { color: THEME.textSecondary, fontSize: 11, marginTop: 4 },
    immRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: THEME.field,
      borderRadius: 12,
      padding: 11,
      borderWidth: 1,
      borderColor: THEME.border,
    },
    immTitle: { color: THEME.textPrimary, fontSize: 13, fontWeight: '800' },
    immSub: { color: THEME.textMuted, fontSize: 11, marginTop: 2 },
    immAmt: { ...TABULAR_NUMS, fontSize: 14, fontWeight: '900' },
    uploadBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: THEME.yellow,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 9,
    },
    uploadBtnText: { color: THEME.yellowInk, fontSize: 11, fontWeight: '800' },
    qrPreviewWrap: {
      alignItems: 'center',
      backgroundColor: '#FFFFFF',
      borderRadius: 14,
      padding: 12,
      borderWidth: 1,
      borderColor: THEME.border,
    },
    qrImage: { width: 190, height: 190 },
    qrCaption: { color: '#18181B', fontSize: 11, fontWeight: '700', marginTop: 6 },
    emptyQrText: { color: THEME.textMuted, fontSize: 12, lineHeight: 18 },
    switchBtn: {
      backgroundColor: THEME.field,
      borderRadius: 9,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderWidth: 1,
      borderColor: THEME.border,
    },
    switchBtnText: { color: THEME.textPrimary, fontSize: 11, fontWeight: '700' },
    dirWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    dirChip: {
      backgroundColor: THEME.field,
      borderRadius: 11,
      borderWidth: 1,
      borderColor: THEME.border,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    dirChipTitle: { color: THEME.textPrimary, fontSize: 12, fontWeight: '800' },
    dirChipMeta: { color: THEME.textMuted, fontSize: 10, marginTop: 1 },
  });
