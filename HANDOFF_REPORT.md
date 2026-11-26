# HANDOFF REPORT — Milestone 9: Scheduled Due Reminders + CSV Export + EAS Pre-Flight Polish

## 1. Status
**Completed** — `npx tsc --noEmit` passed with **0 errors** (and zero npm config warnings), all 3 Expo packages (`expo-notifications`, `expo-file-system`, `expo-sharing`) are installed, and EAS pre-flight checks are verified.

## 2. Files Created / Modified

| # | File | Action | Summary |
|---|------|--------|---------|
| 1 | `package.json` (and `package-lock.json`) | **Modified** | Installed `expo-notifications` (`~58.1.10`), `expo-file-system` (`~58.0.15`), and `expo-sharing` (`~58.0.24`). |
| 2 | `app.json` | **Modified** | Added `expo-sharing` (via `expo install`) and `expo-notifications` to the `plugins` array; verified all referenced icon/adaptive-icon assets exist on disk. |
| 3 | `.npmrc` | **Created / Fixed** | Added clean UTF-8 (no BOM) `legacy-peer-deps=true` so EAS cloud `npm install` skips the React 19 peer dependency conflict. |
| 4 | `src/db/splitsRepo.ts` | **Modified** | Added `PendingDueRow` and `getAllPendingDues()` to query unsettled dues grouped by friend (`total_owed DESC`). |
| 5 | `src/services/splitEngine.ts` | **Modified** | Added `formatAllDuesReminderMessage(dues)` to format a polite WhatsApp/SMS reminder listing all pending balances. |
| 6 | `src/services/reminderService.ts` | **Created** | Local scheduled notification engine supporting `'off' | 'daily' | 'weekly' | 'biweekly'` cadences persisted in `app_settings`, Android channel setup, foreground display handler, and `sendTestDueNotification()`. |
| 7 | `src/services/csvExport.ts` | **Created** | Exports all `expenses` rows (newest first) as RFC-4180 CSV (`plutilya_expenses_YYYY-MM-DD.csv`) to `Paths.cache` via `expo-file-system` (`File` + `Paths`) and shares via `expo-sharing`. |
| 8 | `app/(tabs)/groups.tsx` | **Modified** | Added the **"💸 Total Pending Dues"** banner at the top with live unsettled total + friend count and 1-tap **"Share All Reminders"** button. |
| 9 | `app/(tabs)/settings.tsx` | **Modified** | Added **"⏰ Scheduled Due Reminders"** card (4 cadence pills + **"Test Reminder Notification"** button) and **"📤 Backup & Export"** card (**"Export Expenses (CSV)"** button with loading state & alerts). |

## 3. Key Functions / Features Added

- **Global Pending Dues ([`src/db/splitsRepo.ts`](file:///f:/Codec/plutilya/src/db/splitsRepo.ts), [`src/services/splitEngine.ts`](file:///f:/Codec/plutilya/src/services/splitEngine.ts)):**
  - `getAllPendingDues()` — aggregates unsettled `item_splits` (`is_settled = 0`) joined with `friends`, filtering `> 0.005` and ordering `total_owed DESC`.
  - `formatAllDuesReminderMessage(dues)` — generates a multi-friend WhatsApp/SMS reminder string with grand total.
- **Scheduled Due Reminders ([`src/services/reminderService.ts`](file:///f:/Codec/plutilya/src/services/reminderService.ts)):**
  - Configures `Notifications.setNotificationHandler` for foreground banners/sounds and Android notification channel `'due-reminders'`.
  - `configureDueReminder(cadence)` — requests permissions, clears existing scheduled notifications, schedules Daily (7:00 PM), Weekly (Sunday 7:00 PM), or Bi-weekly (every 14 days), and persists `due_reminder_cadence` in `app_settings`.
  - `sendTestDueNotification()` — fetches live `getAllPendingDues()` and fires an immediate local notification (e.g., `"3 friends owe you ₹1,420 total"` or `"All settled!"`).
- **CSV Export ([`src/services/csvExport.ts`](file:///f:/Codec/plutilya/src/services/csvExport.ts)):**
  - `exportExpensesToCsv()` — RFC-4180 escaped CSV (`ID,Date,Amount (INR),Merchant,App,Category,Source,Notes`), saved to `Paths.cache` using SDK 58 `File`/`Paths`, shared via `Sharing.shareAsync()`, with graceful handling when there are no expenses or sharing is unavailable.

## 4. EAS Pre-Flight Verification

| Check | Status | Details |
|-------|--------|---------|
| `.npmrc` | ✅ Verified | Rewritten in UTF-8 (without BOM) containing `legacy-peer-deps=true`; verified zero npm config warnings. |
| `app.json` asset paths | ✅ Verified | Confirmed `./assets/icon.png`, `./assets/android-icon-foreground.png`, `./assets/android-icon-background.png`, `./assets/android-icon-monochrome.png`, and `./assets/favicon.png` all exist in `assets/`. |
| `app.json` plugins | ✅ Verified | Includes `expo-sqlite`, `expo-router`, `expo-status-bar`, `expo-sharing`, `expo-notifications`. |
| TypeScript (`npx tsc --noEmit`) | ✅ Verified | Exited with code `0` (**0 errors**). |

## 5. Known Issues / Next Steps (APK Build Checklist)
1. **Install/Login to EAS CLI:**
   ```bash
   npm install -g eas-cli
   eas login
   ```
2. **Initialize EAS Project (first build only):**
   ```bash
   cd f:\Codec\plutilya
   eas build:configure
   ```
3. **Trigger Preview APK Build:**
   ```bash
   eas build -p android --profile preview
   ```
4. **Post-Install Device Verification:**
   - Open **Settings** → tap **Grant Notification Access** (for bank/UPI auto-capture).
   - Tap **Test Reminder Notification** in **⏰ Scheduled Due Reminders** to verify notification permissions and live due summary delivery.
   - Select `Daily`, `Weekly`, or `Bi-weekly` cadence.
   - Tap **Export Expenses (CSV)** in **📤 Backup & Export** and verify the `.csv` opens in your spreadsheet/drive share sheet.
   - Open **Groups** tab and test **Share All Reminders** when unsettled friend splits exist.
