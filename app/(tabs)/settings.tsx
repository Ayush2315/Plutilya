import { useState, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Switch,
  Platform,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import {
  Activity,
  AtSign,
  Bell,
  Clock,
  Cloud,
  Download,
  ScanLine,
  FlaskConical,
  LogOut,
  RefreshCw,
  Search,
  Save,
  Smartphone,
  Sun,
  Moon,
  User,
} from 'lucide-react-native';
import {
  parseTransactionMessage,
  type ParsedTransaction,
} from '../../src/services/smsParser';
import { SAMPLE_MESSAGES } from '../../src/services/smsParser.samples';
import { CATEGORY_MAP } from '../../src/constants/categories';
import { addExpense } from '../../src/db/expensesRepo';
import { getSetting, setSetting } from '../../src/db/settingsRepo';
import {
  configureDueReminder,
  getSavedDueReminderCadence,
  sendTestDueNotification,
  type ReminderCadence,
} from '../../src/services/reminderService';
import { exportExpensesToCsv } from '../../src/services/csvExport';
import {
  getAllActivityEvents,
  onActivityChanged,
  type ActivityEventRow,
} from '../../src/db/activityRepo';
import { PLUTILYA_APK_URL } from '../../src/constants/appLinks';
import { formatRelativeTime } from '../../src/utils/dateUtils';
import * as Linking from 'expo-linking';
import {
  getSupabaseConfig,
  saveSupabaseConfig,
  signInCloudAccount,
  signOutCloudAccount,
  syncWithSupabase,
  testSupabaseConnection,
  type SupabaseConfigState,
} from '../../src/services/supabaseSync';
import { showNotice } from '../../src/utils/dialogs';
import { useViceFeedback } from '../../src/context/ViceFeedbackContext';
import * as NotificationListener from '../../modules/notification-listener';
import { useAuth } from '../../src/context/AuthContext';
import { useTheme, useThemedStyles } from '../../src/context/ThemeContext';
import { TABULAR_NUMS, formatINR, type AppTheme } from '../../src/theme/theme';
import { ViceScreen } from '../../src/components/ui/ViceArt';

const GEMINI_KEY_SETTING = 'gemini_api_key';

const CADENCE_OPTIONS: { key: ReminderCadence; label: string }[] = [
  { key: 'off', label: 'Off' },
  { key: 'daily', label: 'Daily' },
  { key: 'weekly', label: 'Weekly' },
  { key: 'biweekly', label: 'Bi-weekly' },
];

export default function SettingsScreen() {
  const router = useRouter();
  const { tab: paramTab } = useLocalSearchParams<{ tab?: string }>();
  const {
    user,
    googleClientId,
    updateProfile,
    saveGoogleClientId,
    signOut,
  } = useAuth();
  const { theme: THEME, isDark, setThemeMode, getCatTheme } = useTheme();
  const styles = useThemedStyles(createStyles);
  const pillStyles = useThemedStyles(createPillStyles);
  const rowStyles = useThemedStyles(createRowStyles);
  const { triggerViceTap } = useViceFeedback();
  const [notifAvailable] = useState(NotificationListener.isAvailable);
  const [notifPermission, setNotifPermission] = useState(false);
  const [autoCaptureOn, setAutoCaptureOn] = useState(true);

  const [cadence, setCadence] = useState<ReminderCadence>('off');
  const [updatingCadence, setUpdatingCadence] = useState(false);
  const [testingNotif, setTestingNotif] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);

  const [apiKeyInput, setApiKeyInput] = useState('');
  const [hasSavedKey, setHasSavedKey] = useState(false);

  const [usernameDraft, setUsernameDraft] = useState(user?.username ?? '');
  const [displayNameDraft, setDisplayNameDraft] = useState(user?.display_name ?? '');
  const [googleIdDraft, setGoogleIdDraft] = useState(googleClientId ?? '');
  const [savingProfile, setSavingProfile] = useState(false);

  // ── Cloud Sync (Supabase) state ──────────────
  const [cloudCfg, setCloudCfg] = useState<SupabaseConfigState | null>(null);
  const [sbUrlDraft, setSbUrlDraft] = useState('');
  const [sbKeyDraft, setSbKeyDraft] = useState('');
  const [sbEmailDraft, setSbEmailDraft] = useState(user?.email ?? '');
  const [sbPassDraft, setSbPassDraft] = useState('');
  const [syncingCloud, setSyncingCloud] = useState(false);

  useEffect(() => {
    setUsernameDraft(user?.username ?? '');
    setDisplayNameDraft(user?.display_name ?? '');
  }, [user]);

  useEffect(() => {
    setGoogleIdDraft(googleClientId ?? '');
  }, [googleClientId]);

  const [inputText, setInputText] = useState('');
  const [result, setResult] = useState<ParsedTransaction | null | undefined>(
    undefined,
  );
  const [saved, setSaved] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'prefs' | 'activity'>(
    paramTab === 'activity' ? 'activity' : 'prefs',
  );
  const [activityItems, setActivityItems] = useState<ActivityEventRow[]>([]);

  useEffect(() => {
    if (paramTab === 'activity') setSettingsTab('activity');
  }, [paramTab]);

  useEffect(() => {
    const loadAct = () => {
      void getAllActivityEvents(80).then(setActivityItems).catch(() => {});
    };
    loadAct();
    return onActivityChanged(loadAct);
  }, []);

  useFocusEffect(
    useCallback(() => {
      setNotifPermission(NotificationListener.isPermissionGranted());
      getSetting('auto_capture_enabled').then((val) => {
        setAutoCaptureOn(val !== 'false');
      });
      getSavedDueReminderCadence().then(setCadence);
      getSetting(GEMINI_KEY_SETTING).then((existing) => {
        setHasSavedKey(Boolean(existing));
        if (existing) setApiKeyInput(existing);
      });
      getSupabaseConfig().then((cfg) => {
        setCloudCfg(cfg);
        if (cfg.url) setSbUrlDraft(cfg.url);
        if (cfg.anonKey) setSbKeyDraft(cfg.anonKey);
      });
    }, []),
  );

  async function handleSelectCadence(next: ReminderCadence) {
    setUpdatingCadence(true);
    try {
      await configureDueReminder(next);
      setCadence(next);
      showNotice(
        next === 'off' ? 'Reminders Off' : 'Reminder Scheduled',
        next === 'off'
          ? 'Scheduled due reminders cancelled.'
          : `Due reminders set to ${next} (7:00 PM local time).`,
      );
    } catch (e: unknown) {
      const msg =
        e instanceof Error ? e.message : 'Failed to configure reminder.';
      showNotice('Reminder Error', msg);
    } finally {
      setUpdatingCadence(false);
    }
  }

  async function handleTestReminderNotification() {
    setTestingNotif(true);
    try {
      const summary = await sendTestDueNotification();
      showNotice(
        'Notification Sent',
        summary.friendCount === 0
          ? 'Sent live summary: All settled!'
          : `Sent live summary: ${summary.friendCount} friend(s) owe ${formatINR(summary.totalOwed)}.`,
      );
    } catch (e: unknown) {
      const msg =
        e instanceof Error ? e.message : 'Could not send test notification.';
      showNotice('Notification Error', msg);
    } finally {
      setTestingNotif(false);
    }
  }

  async function handleExportCsv() {
    setExportingCsv(true);
    try {
      const res = await exportExpensesToCsv();
      if (!res.exported || Platform.OS === 'web') {
        showNotice('Export Expenses', res.message);
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to export CSV.';
      showNotice('Export Error', msg);
    } finally {
      setExportingCsv(false);
    }
  }

  async function handleToggleAutoCapture(value: boolean) {
    setAutoCaptureOn(value);
    await setSetting('auto_capture_enabled', value ? 'true' : 'false');
  }

  async function handleSaveApiKey() {
    const trimmed = apiKeyInput.trim();
    try {
      await setSetting(GEMINI_KEY_SETTING, trimmed);
      setHasSavedKey(trimmed.length > 0);
      showNotice(
        trimmed ? 'Key Saved' : 'Key Cleared',
        trimmed
          ? 'Your Google AI Studio API key is saved locally.'
          : 'Gemini API key removed.',
      );
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      showNotice('Error', msg);
    }
  }

  function handleParse() {
    const trimmed = inputText.trim();
    if (!trimmed) {
      showNotice('Empty Input', 'Paste or pick a sample message first.');
      return;
    }
    const parsed = parseTransactionMessage(trimmed);
    setResult(parsed);
    setSaved(false);
  }

  async function handleSave() {
    if (!result) return;
    try {
      await addExpense({
        amount: result.amount,
        merchant: result.merchant,
        category: result.category,
        app_name: result.app_name,
        notes: `[parser-lab] ${result.raw_text.slice(0, 80)}…`,
        source: 'sms',
      });
      setSaved(true);
      showNotice(
        'Saved',
        `${formatINR(result.amount)} from "${result.merchant}" added.`,
      );
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      showNotice('Error', msg);
    }
  }

  function fillSample(text: string) {
    setInputText(text);
    setResult(undefined);
    setSaved(false);
  }

  const isWeb = Platform.OS === 'web';
  const cat = result ? CATEGORY_MAP[result.category] : null;
  const catTheme = result ? getCatTheme(result.category) : null;

  async function handleSaveProfile() {
    if (!user) return;
    setSavingProfile(true);
    try {
      const updated = await updateProfile({
        username: usernameDraft,
        displayName: displayNameDraft,
      });
      showNotice('Profile Updated', `Saved as @${updated.username}.`);
    } catch (e: unknown) {
      showNotice(
        'Profile Error',
        e instanceof Error ? e.message : 'Could not update profile.',
      );
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleSaveGoogleClientId() {
    await saveGoogleClientId(googleIdDraft);
    showNotice(
      googleIdDraft.trim() ? 'Google Client ID Saved' : 'Google Client ID Cleared',
      googleIdDraft.trim()
        ? 'Live Google OAuth is now enabled on the Sign-In screen.'
        : 'Cleared Google Web Client ID.',
    );
  }

  async function handleSaveAndTestSupabase() {
    setSyncingCloud(true);
    try {
      await saveSupabaseConfig(sbUrlDraft, sbKeyDraft);
      const res = await testSupabaseConnection();
      const updated = await getSupabaseConfig();
      setCloudCfg(updated);
      showNotice(res.ok ? 'Supabase Connected' : 'Connection Check', res.message);
    } catch (e: unknown) {
      showNotice('Supabase Error', e instanceof Error ? e.message : 'Could not save config.');
    } finally {
      setSyncingCloud(false);
    }
  }

  async function handleCloudAuth(isSignUp: boolean) {
    if (!sbEmailDraft.trim() || !sbPassDraft) {
      showNotice('Missing Credentials', 'Enter your email and password for Cloud Sync.');
      return;
    }
    setSyncingCloud(true);
    try {
      await signInCloudAccount({
        email: sbEmailDraft,
        password: sbPassDraft,
        isSignUp,
        localUser: user,
      });
      setSbPassDraft('');
      setCloudCfg(await getSupabaseConfig());
      showNotice('Cloud Session Active', 'Signed in to Supabase. Tap Sync Now to sync your ledger.');
    } catch (e: unknown) {
      showNotice('Cloud Auth Error', e instanceof Error ? e.message : 'Cloud sign-in failed.');
    } finally {
      setSyncingCloud(false);
    }
  }

  async function handleSyncNow() {
    setSyncingCloud(true);
    try {
      const res = await syncWithSupabase(user);
      setCloudCfg(await getSupabaseConfig());
      showNotice(
        'Sync Complete',
        `Pushed ${res.pushed} expense(s) and pulled ${res.pulled} new expense(s).`,
      );
    } catch (e: unknown) {
      showNotice('Sync Error', e instanceof Error ? e.message : 'Sync failed.');
    } finally {
      setSyncingCloud(false);
    }
  }

  return (
    <ViceScreen>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.tabSwitchRow}>
          <TouchableOpacity
            style={[styles.tabPill, settingsTab === 'prefs' && styles.tabPillActive]}
            onPress={() => setSettingsTab('prefs')}
          >
            <Text style={[styles.tabPillText, settingsTab === 'prefs' && styles.tabPillTextActive]}>
              Preferences
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.tabPill, settingsTab === 'activity' && styles.tabPillActive]}
            onPress={() => setSettingsTab('activity')}
          >
            <Activity size={13} color={settingsTab === 'activity' ? THEME.yellowInk : THEME.textSecondary} />
            <Text style={[styles.tabPillText, settingsTab === 'activity' && styles.tabPillTextActive]}>
              Activity ({activityItems.length})
            </Text>
          </TouchableOpacity>
        </View>

        {settingsTab === 'activity' ? (
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <View style={styles.titleGroup}>
                <Activity size={17} color={THEME.primaryGlow} />
                <Text style={styles.cardTitle}>Full Activity Log</Text>
              </View>
              <StatusPill label={`${activityItems.length} Events`} tone="info" />
            </View>
            <Text style={styles.hint}>
              Every expense, split update, settlement, friend approval, and group action.
            </Text>
            {activityItems.length === 0 ? (
              <Text style={styles.hint}>No activity recorded yet.</Text>
            ) : (
              activityItems.map((ev) => (
                <View key={ev.id} style={styles.actRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.actTitle}>{ev.title}</Text>
                    {ev.body ? <Text style={styles.actBody}>{ev.body}</Text> : null}
                    <Text style={styles.actTime}>
                      {formatRelativeTime(ev.created_at)}
                      {ev.actor_label ? ` · ${ev.actor_label}` : ''}
                    </Text>
                  </View>
                  {ev.action_state !== 'none' ? (
                    <StatusPill
                      label={ev.action_state.toUpperCase()}
                      tone={
                        ev.action_state === 'accepted'
                          ? 'success'
                          : ev.action_state === 'declined'
                            ? 'warning'
                            : 'info'
                      }
                    />
                  ) : null}
                </View>
              ))
            )}
          </View>
        ) : null}

        {settingsTab === 'prefs' ? (
        <>
        {/* ── Account & Username ───────────────────── */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View style={styles.titleGroup}>
              <User size={17} color={THEME.primaryGlow} />
              <Text style={styles.cardTitle}>Account & Username</Text>
            </View>
            <StatusPill
              label={
                user
                  ? user.auth_provider === 'google'
                    ? 'GOOGLE'
                    : 'EMAIL'
                  : 'GUEST'
              }
              tone={user ? 'success' : 'muted'}
            />
          </View>

          {user ? (
            <>
              <Text style={styles.accountSubText}>
                Signed in as{' '}
                <Text style={{ color: THEME.textPrimary, fontWeight: '700' }}>
                  @{user.username}
                </Text>{' '}
                ({user.email})
              </Text>

              <View style={styles.profileFieldGroup}>
                <Text style={styles.fieldMiniLabel}>USERNAME</Text>
                <View style={styles.handleInputWrap}>
                  <AtSign size={14} color={THEME.textMuted} />
                  <TextInput
                    style={styles.handleInput}
                    value={usernameDraft}
                    onChangeText={setUsernameDraft}
                    placeholder="username"
                    placeholderTextColor={THEME.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                </View>

                <Text style={styles.fieldMiniLabel}>DISPLAY NAME</Text>
                <TextInput
                  style={styles.keyInput}
                  value={displayNameDraft}
                  onChangeText={setDisplayNameDraft}
                  placeholder="Display Name"
                  placeholderTextColor={THEME.textMuted}
                />
              </View>

              <View style={styles.accountActionsRow}>
                <TouchableOpacity
                  style={[styles.saveKeyBtn, { flex: 1, alignItems: 'center' }]}
                  onPress={handleSaveProfile}
                  disabled={savingProfile}
                >
                  <Text style={styles.saveKeyBtnText}>
                    {savingProfile ? 'Saving...' : 'Save Profile'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.switchAccBtn}
                  onPress={() => router.push('/profile/me' as `/profile/${string}`)}
                >
                  <Text style={styles.switchAccText}>My QR & Trust Report</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.switchAccBtn}
                  onPress={() => router.push('/auth')}
                >
                  <Text style={styles.switchAccText}>Switch Account</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.signOutBtn}
                  onPress={() => void signOut()}
                >
                  <LogOut size={14} color={THEME.danger} />
                  <Text style={styles.signOutText}>Sign Out</Text>
                </TouchableOpacity>
              </View>
            </>
          ) : (
            <>
              <Text style={styles.accountSubText}>
                You are browsing in Guest mode. Sign in with Google or Email to claim a @username and switch accounts.
              </Text>
              <TouchableOpacity
                style={styles.exportBtn}
                onPress={() => router.push('/auth')}
              >
                <User size={15} color={THEME.mintInk} />
                <Text style={styles.exportBtnText}>Sign In / Create Account</Text>
              </TouchableOpacity>
            </>
          )}
        </View>

        {/* ── Cross-Device Cloud Sync ─────────────── */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View style={styles.titleGroup}>
              <Cloud size={17} color={THEME.primaryGlow} />
              <Text style={styles.cardTitle}>Cloud Sync</Text>
            </View>
            <StatusPill
              label={cloudCfg?.hasCloudSession ? 'SYNCED' : 'LOCAL ONLY'}
              tone={cloudCfg?.hasCloudSession ? 'success' : 'muted'}
            />
          </View>

          {cloudCfg?.hasCloudSession ? (
            <View style={{ marginTop: 6, gap: 10 }}>
              <Text style={styles.hint}>
                {cloudCfg.lastSyncedAt
                  ? `Auto-sync active · Last synced ${new Date(cloudCfg.lastSyncedAt).toLocaleString()}`
                  : 'Auto-sync active for your signed-in account.'}
              </Text>
              <View style={styles.accountActionsRow}>
                <TouchableOpacity
                  style={[styles.exportBtn, { flex: 1 }]}
                  onPress={handleSyncNow}
                  disabled={syncingCloud}
                >
                  <RefreshCw size={14} color={THEME.mintInk} />
                  <Text style={styles.exportBtnText}>
                    {syncingCloud ? 'Syncing...' : 'Sync Now'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <View style={{ marginTop: 6, gap: 10 }}>
              <Text style={styles.accountSubText}>
                Sign in with Google or Email to back up expenses and sync shared splits with friends.
              </Text>
              <TouchableOpacity
                style={styles.exportBtn}
                onPress={() => router.push('/auth')}
              >
                <Cloud size={15} color={THEME.mintInk} />
                <Text style={styles.exportBtnText}>Sign In to Enable Sync</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        {/* ── Appearance / Theme Mode ──────────────── */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View style={styles.titleGroup}>
              {isDark ? (
                <Moon size={17} color={THEME.primaryGlow} />
              ) : (
                <Sun size={17} color={THEME.primaryGlow} />
              )}
              <Text style={styles.cardTitle}>Appearance</Text>
            </View>
            <StatusPill
              label={isDark ? 'Void-Ink Dark' : 'Warm Paper Light'}
              tone="info"
            />
          </View>
          <Text style={styles.hint}>
            Switch between Void-Ink × Acid-Lime (Dark) and Warm Alabaster × Terracotta (Light).
          </Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TouchableOpacity
              style={[
                styles.chip,
                { flex: 1, alignItems: 'center' },
                isDark && styles.chipActive,
              ]}
              onPress={() => setThemeMode('dark')}
            >
              <Text style={[styles.chipLabel, isDark && styles.chipLabelActive]}>
                Dark Mode
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.chip,
                { flex: 1, alignItems: 'center' },
                !isDark && styles.chipActive,
              ]}
              onPress={() => setThemeMode('light')}
            >
              <Text style={[styles.chipLabel, !isDark && styles.chipLabelActive]}>
                Light Mode
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {isWeb ? (
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <View style={styles.titleGroup}>
                <Smartphone size={17} color={THEME.info} />
                <Text style={styles.cardTitle}>Android Automation</Text>
              </View>
              <StatusPill label="Web Mode" tone="info" />
            </View>
            <Text style={styles.hint}>
              Scheduled reminders & auto-capture are available on the Android APK.
            </Text>
          </View>
        ) : (
          <>
            {/* ── Auto-Capture ──────────────────────── */}
            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <View style={styles.titleGroup}>
                  <Bell size={17} color={THEME.primaryGlow} />
                  <Text style={styles.cardTitle}>Auto-Capture</Text>
                </View>
                <StatusPill
                  label={
                    !notifAvailable
                      ? 'Requires APK'
                      : notifPermission
                        ? 'Active'
                        : 'Permission Required'
                  }
                  tone={
                    !notifAvailable
                      ? 'muted'
                      : notifPermission
                        ? 'success'
                        : 'warning'
                  }
                />
              </View>
              <Text style={styles.hint}>
                {notifAvailable
                  ? 'Automatically captures incoming bank and UPI notifications.'
                  : 'Unavailable in Expo Go. Build the Android APK to enable notification capture.'}
              </Text>

              {notifAvailable && !notifPermission && (
                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={() => {
                    NotificationListener.openNotificationAccessSettings();
                  }}
                >
                  <Text style={styles.primaryBtnText}>
                    Grant Notification Access
                  </Text>
                </TouchableOpacity>
              )}

              {notifAvailable && (
                <View style={styles.acToggleRow}>
                  <Text style={styles.acToggleLabel}>
                    {autoCaptureOn ? 'Auto-capture enabled' : 'Auto-capture paused'}
                  </Text>
                  <Switch
                    value={autoCaptureOn}
                    onValueChange={handleToggleAutoCapture}
                    trackColor={{
                      false: '#2A2A35',
                      true: 'rgba(124,92,252,0.45)',
                    }}
                    thumbColor={autoCaptureOn ? THEME.primaryGlow : '#888'}
                  />
                </View>
              )}
            </View>

            {/* ── Scheduled Due Reminders ───────────── */}
            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <View style={styles.titleGroup}>
                  <Clock size={17} color={THEME.primaryGlow} />
                  <Text style={styles.cardTitle}>Scheduled Due Reminders</Text>
                </View>
                <StatusPill
                  label={cadence === 'off' ? 'Off' : `Active · ${cadence}`}
                  tone={cadence !== 'off' ? 'success' : 'muted'}
                />
              </View>
              <Text style={styles.hint}>
                Receive local nudges to settle pending friend balances.
              </Text>
              <View style={styles.cadenceRow}>
                {CADENCE_OPTIONS.map((opt) => {
                  const active = cadence === opt.key;
                  return (
                    <TouchableOpacity
                      key={opt.key}
                      style={[
                        styles.cadencePill,
                        active && styles.cadencePillActive,
                      ]}
                      onPress={() => handleSelectCadence(opt.key)}
                      disabled={updatingCadence}
                    >
                      <Text
                        style={[
                          styles.cadenceText,
                          active && styles.cadenceTextActive,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <TouchableOpacity
                style={[styles.secondaryBtn, testingNotif && { opacity: 0.6 }]}
                onPress={handleTestReminderNotification}
                disabled={testingNotif}
              >
                <Bell size={14} color={THEME.primaryGlow} />
                <Text style={styles.secondaryBtnText}>
                  {testingNotif ? 'Sending…' : 'Test Reminder Notification'}
                </Text>
              </TouchableOpacity>
            </View>
          </>
        )}

        {/* ── Backup & Export ──────────────────────── */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View style={styles.titleGroup}>
              <Download size={17} color={THEME.success} />
              <Text style={styles.cardTitle}>Backup & Export</Text>
            </View>
            <StatusPill label="RFC-4180 CSV" tone="muted" />
          </View>
          <Text style={styles.hint}>
            Download or share your full transaction ledger as a CSV file.
          </Text>
          <TouchableOpacity
            style={[styles.exportBtn, exportingCsv && { opacity: 0.6 }]}
            onPress={handleExportCsv}
            disabled={exportingCsv}
          >
            {exportingCsv ? (
              <ActivityIndicator size="small" color={THEME.mintInk} />
            ) : (
              <>
                <Download size={15} color={THEME.mintInk} strokeWidth={2.5} />
                <Text style={styles.exportBtnText}>Export Expenses (CSV)</Text>
              </>
            )}
          </TouchableOpacity>
        </View>

        {/* ── Bill Scanner (OCR) Setup ─────────────── */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View style={styles.titleGroup}>
              <ScanLine size={17} color={THEME.primaryGlow} />
              <Text style={styles.cardTitle}>Bill Scanner (OCR) Setup</Text>
            </View>
            <StatusPill
              label={hasSavedKey ? 'Saved' : 'No Key Set'}
              tone={hasSavedKey ? 'success' : 'warning'}
            />
          </View>
          <Text style={styles.hint}>
            Store your Google AI Studio Gemini API key locally for bill scanning.
          </Text>
          <View style={styles.keyRow}>
            <TextInput
              style={styles.keyInput}
              placeholder="AIza..."
              placeholderTextColor={THEME.textMuted}
              value={apiKeyInput}
              onChangeText={setApiKeyInput}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
            />
            <TouchableOpacity style={styles.saveKeyBtn} onPress={handleSaveApiKey}>
              <Text style={styles.saveKeyBtnText}>Save Key</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* ── Parser Lab ───────────────────────────── */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View style={styles.titleGroup}>
              <FlaskConical size={17} color={THEME.primaryGlow} />
              <Text style={styles.cardTitle}>SMS Parser Lab</Text>
            </View>
            <StatusPill label="Offline Engine" tone="muted" />
          </View>
          <Text style={styles.hint}>
            Test Indian bank and UPI alerts against the local regex parser.
          </Text>

          <Text style={styles.subLabel}>QUICK-FILL SAMPLES</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.chipScroll}
          >
            {SAMPLE_MESSAGES.map((s, i) => {
              const active = inputText === s.text;
              return (
                <TouchableOpacity
                  key={i}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() => fillSample(s.text)}
                >
                  <Text
                    style={[styles.chipLabel, active && styles.chipLabelActive]}
                  >
                    {s.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          <Text style={styles.subLabel}>PASTE SMS / NOTIFICATION</Text>
          <TextInput
            style={styles.textArea}
            placeholder="Paste a bank SMS or notification here…"
            placeholderTextColor={THEME.textMuted}
            value={inputText}
            onChangeText={(t) => {
              setInputText(t);
              setResult(undefined);
              setSaved(false);
            }}
            multiline
            textAlignVertical="top"
          />

          <TouchableOpacity style={styles.primaryBtn} onPress={handleParse}>
            <Search size={15} color={THEME.yellowInk} />
            <Text style={styles.primaryBtnText}>Parse Message</Text>
          </TouchableOpacity>

          {result === null && (
            <View style={styles.ignoredCard}>
              <Text style={styles.ignoredText}>
                Ignored — Not a debit transaction
              </Text>
              <Text style={styles.ignoredHint}>
                OTP, credit, refund, or promo detected
              </Text>
            </View>
          )}

          {result && (
            <View style={styles.resultCard}>
              <Text style={styles.resultTitle}>Parsed Transaction</Text>
              <Row
                label="Amount"
                value={formatINR(result.amount)}
                accent={THEME.success}
              />
              <Row label="Merchant" value={result.merchant} />
              <Row
                label="Detected App"
                value={result.app_name ?? '—'}
                accent={result.app_name ? THEME.warning : THEME.textMuted}
              />
              <Row
                label="Auto-Category"
                value={cat?.label ?? result.category}
                accent={catTheme?.color}
              />

              <TouchableOpacity
                style={[styles.saveParsedBtn, saved && styles.saveParsedBtnDone]}
                onPress={handleSave}
                disabled={saved}
              >
                <Save size={15} color={THEME.mintInk} />
                <Text style={styles.saveParsedBtnText}>
                  {saved ? 'Saved to Plutilya' : 'Save to Plutilya'}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {inputText.length > 0 && (
            <TouchableOpacity
              style={styles.clearBtn}
              onPress={() => {
                setInputText('');
                setResult(undefined);
                setSaved(false);
              }}
            >
              <Text style={styles.clearBtnText}>Clear Input</Text>
            </TouchableOpacity>
          )}
          {isWeb ? (
            <TouchableOpacity
              style={[styles.secondaryBtn, { marginTop: 10 }]}
              onPress={() => void Linking.openURL(PLUTILYA_APK_URL)}
            >
              <Smartphone size={14} color={THEME.yellow} />
              <Text style={styles.secondaryBtnText}>Download Android App (.apk)</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <TouchableOpacity
          style={styles.versionFooter}
          onPress={() => void triggerViceTap()}
          activeOpacity={0.7}
        >
          <Text style={styles.versionText}>Plutilya · Leonida Edition v1.1</Text>
        </TouchableOpacity>
        </>
        ) : null}
      </ScrollView>
    </ViceScreen>
  );
}

function StatusPill({
  label,
  tone,
}: {
  label: string;
  tone: 'success' | 'warning' | 'info' | 'muted';
}) {
  const { theme: THEME } = useTheme();
  const pillStyles = useThemedStyles(createPillStyles);
  const palette =
    tone === 'success'
      ? { color: THEME.success, bg: THEME.successBg, border: THEME.success }
      : tone === 'warning'
        ? { color: THEME.warning, bg: THEME.warningBg, border: THEME.warning }
        : tone === 'info'
          ? { color: THEME.info, bg: THEME.infoBg, border: THEME.info }
          : { color: THEME.textSecondary, bg: THEME.surfaceElevated, border: THEME.border };

  return (
    <View
      style={[
        pillStyles.pill,
        { backgroundColor: palette.bg, borderColor: palette.border },
      ]}
    >
      <Text style={[pillStyles.text, { color: palette.color }]}>{label}</Text>
    </View>
  );
}

const createPillStyles = (_THEME: AppTheme) =>
  StyleSheet.create({
    pill: {
      borderRadius: 12,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderWidth: 1,
    },
    text: { fontSize: 11, fontWeight: '700' },
  });

function Row({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: string;
}) {
  const rowStyles = useThemedStyles(createRowStyles);
  return (
    <View style={rowStyles.row}>
      <Text style={rowStyles.label}>{label}</Text>
      <Text style={[rowStyles.value, accent ? { color: accent } : undefined]}>
        {value}
      </Text>
    </View>
  );
}

const createRowStyles = (THEME: AppTheme) =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: THEME.border,
    },
    label: { color: THEME.textMuted, fontSize: 13 },
    value: {
      ...TABULAR_NUMS,
      color: THEME.textPrimary,
      fontSize: 13,
      fontWeight: '700',
      maxWidth: '60%',
      textAlign: 'right',
    },
  });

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

  card: {
    backgroundColor: THEME.surfaceGlass,
    borderRadius: 20,
    padding: 18,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: THEME.border,
    borderTopColor: THEME.borderSpecular,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  titleGroup: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  cardTitle: { color: THEME.textPrimary, fontSize: 15, fontWeight: '700' },
  hint: { color: THEME.textMuted, fontSize: 12, lineHeight: 18, marginBottom: 12 },

  subLabel: {
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.9,
    marginTop: 10,
    marginBottom: 8,
  },

  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: THEME.primary,
    borderRadius: 10,
    paddingVertical: 12,
    marginTop: 8,
    borderWidth: 1.5,
    borderColor: THEME.ctaBorder,
  },
  primaryBtnText: { color: THEME.yellowInk, fontSize: 14, fontWeight: '900' },

  acToggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 6,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: THEME.border,
  },
  acToggleLabel: { color: THEME.textSecondary, fontSize: 13, fontWeight: '600' },

  cadenceRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginBottom: 12 },
  cadencePill: {
    flex: 1,
    minWidth: 68,
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: THEME.border,
    backgroundColor: THEME.surfaceElevated,
    alignItems: 'center',
  },
  cadencePillActive: {
    borderColor: THEME.primary,
    backgroundColor: THEME.primaryTint,
  },
  cadenceText: { color: THEME.textSecondary, fontSize: 12, fontWeight: '600' },
  cadenceTextActive: { color: THEME.primaryGlow, fontWeight: '700' },

  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: THEME.primaryTint,
    borderRadius: 12,
    paddingVertical: 11,
    borderWidth: 1,
    borderColor: 'rgba(124,92,252,0.4)',
  },
  secondaryBtnText: { color: THEME.primaryGlow, fontSize: 13, fontWeight: '700' },

  exportBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: THEME.success,
    borderRadius: 12,
    paddingVertical: 12,
  },
  exportBtnText: { color: THEME.mintInk, fontSize: 14, fontWeight: '800' },

  keyRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  accountSubText: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 12,
  },
  profileFieldGroup: { gap: 8, marginBottom: 12 },
  fieldMiniLabel: {
    color: THEME.textMuted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  handleInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 12,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  handleInput: {
    flex: 1,
    color: THEME.textPrimary,
    paddingVertical: 10,
    fontSize: 13,
  },
  accountActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
  },
  switchAccBtn: {
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  switchAccText: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  signOutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: THEME.dangerBg,
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  signOutText: {
    color: THEME.danger,
    fontSize: 13,
    fontWeight: '700',
  },
  keyInput: {
    flex: 1,
    backgroundColor: THEME.surfaceElevated,
    color: THEME.textPrimary,
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  saveKeyBtn: {
    backgroundColor: THEME.primary,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderWidth: 1.5,
    borderColor: THEME.ctaBorder,
  },
  saveKeyBtnText: { color: THEME.yellowInk, fontSize: 13, fontWeight: '900' },

  chipScroll: { marginBottom: 6 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: THEME.border,
    backgroundColor: THEME.surfaceElevated,
    marginRight: 8,
  },
  chipActive: { borderColor: THEME.primary, backgroundColor: THEME.primaryTint },
  chipLabel: { color: THEME.textSecondary, fontSize: 12 },
  chipLabelActive: { color: THEME.primaryGlow, fontWeight: '700' },

  textArea: {
    backgroundColor: THEME.surfaceElevated,
    color: THEME.textPrimary,
    borderRadius: 12,
    padding: 12,
    fontSize: 13,
    minHeight: 92,
    borderWidth: 1,
    borderColor: THEME.border,
    lineHeight: 20,
    marginBottom: 6,
  },

  ignoredCard: {
    backgroundColor: THEME.dangerBg,
    borderRadius: 14,
    padding: 16,
    alignItems: 'center',
    marginTop: 14,
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.3)',
  },
  ignoredText: { color: THEME.danger, fontSize: 14, fontWeight: '700' },
  ignoredHint: { color: THEME.textMuted, fontSize: 12, marginTop: 4 },

  resultCard: {
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 14,
    padding: 14,
    marginTop: 14,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
  },
  resultTitle: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 6,
  },
  saveParsedBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: THEME.success,
    borderRadius: 12,
    paddingVertical: 12,
    marginTop: 14,
  },
  saveParsedBtnDone: { opacity: 0.5 },
  saveParsedBtnText: { color: THEME.mintInk, fontSize: 14, fontWeight: '800' },

  clearBtn: { alignItems: 'center', marginTop: 12, paddingVertical: 6 },
  clearBtnText: {
    color: THEME.textMuted,
    fontSize: 12,
    textDecorationLine: 'underline',
  },
  versionFooter: {
    alignItems: 'center',
    marginTop: 6,
    paddingVertical: 10,
  },
  versionText: {
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  tabSwitchRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
    backgroundColor: THEME.surface,
    padding: 5,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  tabPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 10,
  },
  tabPillActive: {
    backgroundColor: THEME.yellow,
  },
  tabPillText: {
    color: THEME.textSecondary,
    fontSize: 13,
    fontWeight: '800',
  },
  tabPillTextActive: {
    color: THEME.yellowInk,
    fontWeight: '900',
  },
  actRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: THEME.border,
  },
  actTitle: { color: THEME.textPrimary, fontSize: 13, fontWeight: '700' },
  actBody: { color: THEME.textSecondary, fontSize: 12, marginTop: 2 },
  actTime: { color: THEME.textMuted, fontSize: 10, marginTop: 3 },
  });
