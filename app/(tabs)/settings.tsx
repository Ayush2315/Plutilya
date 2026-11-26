import { useState, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Switch,
  Alert,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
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
import * as NotificationListener from '../../modules/notification-listener';

const GEMINI_KEY_SETTING = 'gemini_api_key';

const CADENCE_OPTIONS: { key: ReminderCadence; label: string }[] = [
  { key: 'off', label: 'Off' },
  { key: 'daily', label: 'Daily' },
  { key: 'weekly', label: 'Weekly' },
  { key: 'biweekly', label: 'Bi-weekly' },
];

export default function SettingsScreen() {
  // ── Auto-Capture state ───────────────────────
  const [notifAvailable] = useState(NotificationListener.isAvailable);
  const [notifPermission, setNotifPermission] = useState(false);
  const [autoCaptureOn, setAutoCaptureOn] = useState(true);

  // ── Scheduled Due Reminders & Export state ───
  const [cadence, setCadence] = useState<ReminderCadence>('off');
  const [updatingCadence, setUpdatingCadence] = useState(false);
  const [testingNotif, setTestingNotif] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);

  // ── Bill Scanner (OCR) API Key state ─────────
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [hasSavedKey, setHasSavedKey] = useState(false);

  // ── Parser Lab state ─────────────────────────
  const [inputText, setInputText] = useState('');
  const [result, setResult] = useState<ParsedTransaction | null | undefined>(
    undefined, // undefined = not yet parsed; null = ignored
  );
  const [saved, setSaved] = useState(false);

  useFocusEffect(
    useCallback(() => {
      // Auto-capture
      setNotifPermission(NotificationListener.isPermissionGranted());
      getSetting('auto_capture_enabled').then((val) => {
        setAutoCaptureOn(val !== 'false');
      });
      // Scheduled due reminders
      getSavedDueReminderCadence().then(setCadence);
      // OCR key
      getSetting(GEMINI_KEY_SETTING).then((existing) => {
        setHasSavedKey(Boolean(existing));
        if (existing) setApiKeyInput(existing);
      });
    }, []),
  );

  async function handleSelectCadence(next: ReminderCadence) {
    setUpdatingCadence(true);
    try {
      await configureDueReminder(next);
      setCadence(next);
      Alert.alert(
        next === 'off' ? 'Reminders Off' : '⏰ Reminder Scheduled',
        next === 'off'
          ? 'Scheduled due reminders cancelled.'
          : `Due reminders set to ${next} (7:00 PM local time).`,
      );
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to configure reminder.';
      Alert.alert('Reminder Error', msg);
    } finally {
      setUpdatingCadence(false);
    }
  }

  async function handleTestReminderNotification() {
    setTestingNotif(true);
    try {
      const summary = await sendTestDueNotification();
      Alert.alert(
        '🔔 Notification Sent',
        summary.friendCount === 0
          ? 'Sent live summary: All settled!'
          : `Sent live summary: ${summary.friendCount} friend(s) owe ₹${summary.totalOwed.toFixed(2)}.`,
      );
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Could not send test notification.';
      Alert.alert('Notification Error', msg);
    } finally {
      setTestingNotif(false);
    }
  }

  async function handleExportCsv() {
    setExportingCsv(true);
    try {
      const res = await exportExpensesToCsv();
      if (!res.exported) {
        Alert.alert('Export Expenses', res.message);
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to export CSV.';
      Alert.alert('Export Error', msg);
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
      Alert.alert(
        trimmed ? '✅ Key Saved' : 'Key Cleared',
        trimmed
          ? 'Your Google AI Studio API key is saved locally.'
          : 'Gemini API key removed.',
      );
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      Alert.alert('Error', msg);
    }
  }

  function handleParse() {
    const trimmed = inputText.trim();
    if (!trimmed) {
      Alert.alert('Empty', 'Paste or pick a message first.');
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
      Alert.alert('✅ Saved!', `₹${result.amount.toFixed(2)} from "${result.merchant}" added.`);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      Alert.alert('Error', msg);
    }
  }

  function fillSample(text: string) {
    setInputText(text);
    setResult(undefined);
    setSaved(false);
  }

  const cat = result ? CATEGORY_MAP[result.category] : null;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      {/* ── Auto-Capture (Android Notifications) ── */}
      <View style={styles.ocrCard}>
        <View style={styles.ocrHeader}>
          <Text style={styles.ocrTitle}>🔔 Auto-Capture (Android)</Text>
          <Text
            style={[
              styles.keyStatus,
              !notifAvailable
                ? styles.keyStatusInfo
                : notifPermission
                  ? styles.keyStatusOk
                  : styles.keyStatusWarn,
            ]}
          >
            {!notifAvailable
              ? 'ℹ️ Requires APK Build'
              : notifPermission
                ? '✅ Active'
                : '⚠️ Permission Required'}
          </Text>
        </View>
        <Text style={styles.ocrHint}>
          {notifAvailable
            ? 'Automatically captures bank/UPI notifications as expenses.'
            : 'Unavailable in Expo Go. Build an APK to enable notification auto-capture.'}
        </Text>

        {notifAvailable && !notifPermission && (
          <TouchableOpacity
            style={styles.grantBtn}
            onPress={() => {
              NotificationListener.openNotificationAccessSettings();
            }}
          >
            <Text style={styles.grantBtnText}>Grant Notification Access</Text>
          </TouchableOpacity>
        )}

        {notifAvailable && (
          <View style={styles.acToggleRow}>
            <Text style={styles.acToggleLabel}>
              {autoCaptureOn ? 'Auto-capture ON' : 'Auto-capture paused'}
            </Text>
            <Switch
              value={autoCaptureOn}
              onValueChange={handleToggleAutoCapture}
              trackColor={{ false: '#333', true: '#7C5CFC60' }}
              thumbColor={autoCaptureOn ? '#7C5CFC' : '#888'}
            />
          </View>
        )}
      </View>

      {/* ── Scheduled Due Reminders ──────────────── */}
      <View style={styles.ocrCard}>
        <View style={styles.ocrHeader}>
          <Text style={styles.ocrTitle}>⏰ Scheduled Due Reminders</Text>
          <Text style={[styles.keyStatus, cadence !== 'off' ? styles.keyStatusOk : styles.keyStatusInfo]}>
            {cadence === 'off' ? 'Off' : `Active (${cadence})`}
          </Text>
        </View>
        <Text style={styles.ocrHint}>
          Get a local reminder to check unsettled friend balances and send nudges.
        </Text>
        <View style={styles.cadenceRow}>
          {CADENCE_OPTIONS.map((opt) => {
            const active = cadence === opt.key;
            return (
              <TouchableOpacity
                key={opt.key}
                style={[styles.cadencePill, active && styles.cadencePillActive]}
                onPress={() => handleSelectCadence(opt.key)}
                disabled={updatingCadence}
              >
                <Text style={[styles.cadenceText, active && styles.cadenceTextActive]}>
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
          <Text style={styles.secondaryBtnText}>
            {testingNotif ? 'Sending…' : '🔔  Test Reminder Notification'}
          </Text>
        </TouchableOpacity>
      </View>

      {/* ── Backup & Export ──────────────────────── */}
      <View style={styles.ocrCard}>
        <Text style={styles.ocrTitle}>📤 Backup & Export</Text>
        <Text style={[styles.ocrHint, { marginTop: 6 }]}>
          Export your full expense history to a standard RFC-4180 CSV spreadsheet.
        </Text>
        <TouchableOpacity
          style={[styles.exportBtn, exportingCsv && { opacity: 0.6 }]}
          onPress={handleExportCsv}
          disabled={exportingCsv}
        >
          {exportingCsv ? (
            <ActivityIndicator size="small" color="#FFF" />
          ) : (
            <Text style={styles.exportBtnText}>📄  Export Expenses (CSV)</Text>
          )}
        </TouchableOpacity>
      </View>

      {/* ── Bill Scanner (OCR) Setup ─────────────── */}
      <View style={styles.ocrCard}>
        <View style={styles.ocrHeader}>
          <Text style={styles.ocrTitle}>📷 Bill Scanner (OCR) Setup</Text>
          <Text style={[styles.keyStatus, hasSavedKey ? styles.keyStatusOk : styles.keyStatusWarn]}>
            {hasSavedKey ? '✅ Key saved' : '⚠️ No key set'}
          </Text>
        </View>
        <Text style={styles.ocrHint}>
          Paste your Google AI Studio Gemini API key to scan receipts & app screenshots.
        </Text>
        <View style={styles.keyRow}>
          <TextInput
            style={styles.keyInput}
            placeholder="AIza..."
            placeholderTextColor="#555"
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

      {/* ── Header ───────────────────────────────── */}
      <Text style={styles.title}>🧪 Parser Lab</Text>
      <Text style={styles.subtitle}>
        Test the SMS / Notification parser engine
      </Text>

      {/* ── Quick-fill chips ─────────────────────── */}
      <Text style={styles.label}>Quick-fill samples</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.chipScroll}
      >
        {SAMPLE_MESSAGES.map((s, i) => (
          <TouchableOpacity
            key={i}
            style={[
              styles.chip,
              inputText === s.text && styles.chipActive,
            ]}
            onPress={() => fillSample(s.text)}
          >
            <Text
              style={[
                styles.chipLabel,
                inputText === s.text && styles.chipLabelActive,
              ]}
            >
              {s.label}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {/* ── Input ────────────────────────────────── */}
      <Text style={styles.label}>Paste SMS / Notification</Text>
      <TextInput
        style={styles.textArea}
        placeholder="Paste a bank SMS or notification here…"
        placeholderTextColor="#555"
        value={inputText}
        onChangeText={(t) => {
          setInputText(t);
          setResult(undefined);
          setSaved(false);
        }}
        multiline
        textAlignVertical="top"
      />

      {/* ── Parse button ─────────────────────────── */}
      <TouchableOpacity style={styles.parseBtn} onPress={handleParse}>
        <Text style={styles.parseBtnText}>🔍  Parse Message</Text>
      </TouchableOpacity>

      {/* ── Result ────────────────────────────────── */}
      {result === null && (
        <View style={styles.ignoredCard}>
          <Text style={styles.ignoredEmoji}>🚫</Text>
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

          <Row label="Amount" value={`₹${result.amount.toFixed(2)}`} accent="#4ECDC4" />
          <Row label="Merchant" value={result.merchant} />
          <Row
            label="Detected App"
            value={result.app_name ?? '—'}
            accent={result.app_name ? '#FFD93D' : '#555'}
          />
          <Row
            label="Auto-Category"
            value={`${cat?.icon ?? '📦'} ${cat?.label ?? result.category}`}
            accent={cat?.color}
          />

          {/* ── Save button ──────────────────────── */}
          <TouchableOpacity
            style={[styles.saveBtn, saved && styles.saveBtnDone]}
            onPress={handleSave}
            disabled={saved}
          >
            <Text style={styles.saveBtnText}>
              {saved ? '✅ Saved to Plutilya' : '💾  Save to Plutilya'}
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {/* ── Clear button ─────────────────────────── */}
      {inputText.length > 0 && (
        <TouchableOpacity
          style={styles.clearBtn}
          onPress={() => {
            setInputText('');
            setResult(undefined);
            setSaved(false);
          }}
        >
          <Text style={styles.clearBtnText}>Clear</Text>
        </TouchableOpacity>
      )}
    </ScrollView>
  );
}

// ─── Helper row component ────────────────────────────────────────────
function Row({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: string;
}) {
  return (
    <View style={rowStyles.row}>
      <Text style={rowStyles.label}>{label}</Text>
      <Text style={[rowStyles.value, accent ? { color: accent } : undefined]}>
        {value}
      </Text>
    </View>
  );
}

const rowStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#1E1E1E',
  },
  label: { color: '#888', fontSize: 13 },
  value: { color: '#F5F5F5', fontSize: 14, fontWeight: '600', maxWidth: '60%', textAlign: 'right' },
});

// ─── Styles ──────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0D0D0D' },
  content: { padding: 20, paddingBottom: 48 },

  title: { color: '#F5F5F5', fontSize: 24, fontWeight: '800', marginBottom: 4 },
  subtitle: { color: '#888', fontSize: 13, marginBottom: 16 },

  label: { color: '#AAA', fontSize: 13, fontWeight: '600', marginTop: 16, marginBottom: 8 },

  chipScroll: { marginBottom: 4 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#2A2A2A',
    backgroundColor: '#1A1A1A',
    marginRight: 8,
  },
  chipActive: { borderColor: '#7C5CFC', backgroundColor: '#7C5CFC20' },
  chipLabel: { color: '#AAA', fontSize: 12 },
  chipLabelActive: { color: '#7C5CFC', fontWeight: '600' },

  textArea: {
    backgroundColor: '#1A1A1A',
    color: '#F5F5F5',
    borderRadius: 10,
    padding: 14,
    fontSize: 13,
    minHeight: 100,
    borderWidth: 1,
    borderColor: '#2A2A2A',
    lineHeight: 20,
  },

  parseBtn: {
    backgroundColor: '#7C5CFC',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 16,
  },
  parseBtnText: { color: '#FFF', fontSize: 16, fontWeight: '700' },

  ignoredCard: {
    backgroundColor: '#1A1A1A',
    borderRadius: 14,
    padding: 24,
    alignItems: 'center',
    marginTop: 20,
    borderWidth: 1,
    borderColor: '#FF6B6B30',
  },
  ignoredEmoji: { fontSize: 36, marginBottom: 8 },
  ignoredText: { color: '#FF6B6B', fontSize: 16, fontWeight: '700' },
  ignoredHint: { color: '#666', fontSize: 12, marginTop: 4 },

  resultCard: {
    backgroundColor: '#161616',
    borderRadius: 14,
    padding: 18,
    marginTop: 20,
    borderWidth: 1,
    borderColor: '#2A2A2A',
  },
  resultTitle: { color: '#F5F5F5', fontSize: 16, fontWeight: '700', marginBottom: 8 },

  saveBtn: {
    backgroundColor: '#4ECDC4',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 16,
  },
  saveBtnDone: { backgroundColor: '#333' },
  saveBtnText: { color: '#FFF', fontSize: 15, fontWeight: '700' },

  clearBtn: {
    alignItems: 'center',
    marginTop: 16,
    paddingVertical: 10,
  },
  clearBtnText: { color: '#666', fontSize: 13, textDecorationLine: 'underline' },

  /* OCR Setup card */
  ocrCard: {
    backgroundColor: '#161616',
    borderRadius: 14,
    padding: 16,
    marginBottom: 24,
    borderWidth: 1,
    borderColor: '#2A2A2A',
  },
  ocrHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
    gap: 8,
  },
  ocrTitle: { color: '#F5F5F5', fontSize: 16, fontWeight: '700', flex: 1 },
  keyStatus: { fontSize: 12, fontWeight: '700' },
  keyStatusOk: { color: '#4ECDC4' },
  keyStatusWarn: { color: '#FFD93D' },
  ocrHint: { color: '#888', fontSize: 12, lineHeight: 17, marginBottom: 12 },
  keyRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  keyInput: {
    flex: 1,
    backgroundColor: '#1A1A1A',
    color: '#F5F5F5',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    borderWidth: 1,
    borderColor: '#2A2A2A',
  },
  saveKeyBtn: {
    backgroundColor: '#7C5CFC',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  saveKeyBtnText: { color: '#FFF', fontSize: 13, fontWeight: '700' },

  /* Auto-capture extras */
  keyStatusInfo: { color: '#888' },
  grantBtn: {
    backgroundColor: '#7C5CFC',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
    marginTop: 8,
  },
  grantBtnText: { color: '#FFF', fontSize: 13, fontWeight: '700' },
  acToggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#222',
  },
  acToggleLabel: { color: '#CCC', fontSize: 13, fontWeight: '600' },

  /* Reminders & Export */
  cadenceRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginBottom: 12 },
  cadencePill: {
    flex: 1,
    minWidth: 70,
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#2A2A2A',
    backgroundColor: '#1A1A1A',
    alignItems: 'center',
  },
  cadencePillActive: { borderColor: '#7C5CFC', backgroundColor: '#7C5CFC25' },
  cadenceText: { color: '#999', fontSize: 12, fontWeight: '600' },
  cadenceTextActive: { color: '#B79FFF', fontWeight: '700' },
  secondaryBtn: {
    backgroundColor: '#1F1F1F',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#7C5CFC50',
  },
  secondaryBtnText: { color: '#B79FFF', fontSize: 13, fontWeight: '700' },
  exportBtn: {
    backgroundColor: '#4ECDC4',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  exportBtnText: { color: '#0D0D0D', fontSize: 14, fontWeight: '800' },
});
