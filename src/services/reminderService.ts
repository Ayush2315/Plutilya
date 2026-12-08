import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { getSetting, setSetting } from '../db/settingsRepo';
import { getAllPendingDues } from '../db/splitsRepo';

export type ReminderCadence = 'off' | 'daily' | 'weekly' | 'biweekly';

export const DUE_REMINDER_CADENCE_KEY = 'due_reminder_cadence';
const REMINDER_CHANNEL_ID = 'due-reminders';

// Display local notifications even while the app is open in the foreground (native only).
if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

async function ensurePermissionsAndChannel(): Promise<void> {
  if (Platform.OS === 'web') {
    throw new Error('Scheduled reminders are available on the Android APK.');
  }
  const existing = await Notifications.getPermissionsAsync();
  let finalStatus = existing.status;

  if (finalStatus !== 'granted') {
    const requested = await Notifications.requestPermissionsAsync();
    finalStatus = requested.status;
  }

  if (finalStatus !== 'granted') {
    throw new Error(
      'Notification permission denied. Enable notifications for Plutilya in system settings.',
    );
  }

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(REMINDER_CHANNEL_ID, {
      name: 'Due Reminders',
      importance: AndroidImportance.HIGH,
      sound: 'default',
    });
  }
}

/** Read the saved due reminder cadence from app_settings (defaults to 'off'). */
export async function getSavedDueReminderCadence(): Promise<ReminderCadence> {
  if (Platform.OS === 'web') return 'off';
  const val = await getSetting(DUE_REMINDER_CADENCE_KEY);
  if (val === 'daily' || val === 'weekly' || val === 'biweekly' || val === 'off') {
    return val;
  }
  return 'off';
}

/**
 * Configures recurring local due reminders (at 7:00 PM local time for daily/weekly,
 * or every 14 days for biweekly) and persists the selection in app_settings.
 */
export async function configureDueReminder(
  cadence: ReminderCadence,
): Promise<void> {
  if (Platform.OS === 'web') {
    throw new Error('Scheduled reminders are available on the Android APK.');
  }
  await Notifications.cancelAllScheduledNotificationsAsync();

  if (cadence === 'off') {
    await setSetting(DUE_REMINDER_CADENCE_KEY, 'off');
    return;
  }

  await ensurePermissionsAndChannel();

  let trigger: Notifications.NotificationTriggerInput;
  const channelOpt =
    Platform.OS === 'android' ? { channelId: REMINDER_CHANNEL_ID } : {};

  if (cadence === 'daily') {
    trigger = {
      type: Notifications.SchedulableTriggerInputTypes.DAILY,
      hour: 19,
      minute: 0,
      ...channelOpt,
    };
  } else if (cadence === 'weekly') {
    // weekday: 1 = Sunday
    trigger = {
      type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
      weekday: 1,
      hour: 19,
      minute: 0,
      ...channelOpt,
    };
  } else {
    trigger = {
      type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
      seconds: 14 * 24 * 60 * 60,
      repeats: true,
      ...channelOpt,
    };
  }

  await Notifications.scheduleNotificationAsync({
    content: {
      title: '💸 Plutilya Due Reminder',
      body: 'Check pending friend balances and send a quick nudge!',
      sound: 'default',
    },
    trigger,
  });

  await setSetting(DUE_REMINDER_CADENCE_KEY, cadence);
}

/**
 * Fires an immediate local notification summarizing live pending friend dues.
 */
export async function sendTestDueNotification(): Promise<{
  friendCount: number;
  totalOwed: number;
}> {
  await ensurePermissionsAndChannel();

  const dues = await getAllPendingDues();
  const friendCount = dues.length;
  const totalOwed =
    Math.round(dues.reduce((sum, d) => sum + d.total_owed, 0) * 100) / 100;

  let body: string;
  if (friendCount === 0) {
    body = 'All settled! No friends currently owe you anything.';
  } else {
    const noun = friendCount === 1 ? '1 friend owes you' : `${friendCount} friends owe you`;
    const amountStr = Number.isInteger(totalOwed)
      ? totalOwed.toLocaleString('en-IN')
      : totalOwed.toFixed(2);
    body = `${noun} ₹${amountStr} total`;
  }

  await Notifications.scheduleNotificationAsync({
    content: {
      title: '💸 Plutilya Due Reminder',
      body,
      sound: 'default',
    },
    trigger: Platform.OS === 'android' ? { channelId: REMINDER_CHANNEL_ID } : null,
  });

  return { friendCount, totalOwed };
}
