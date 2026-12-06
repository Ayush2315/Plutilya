# Plutilya

A local-first, cloud-synced expense tracker, itemized bill splitter, and peer ledger built with **Expo**, **React Native**, **Expo Router**, **SQLite**, and **Supabase** — running seamlessly across **Android**, **iOS**, and **Web**.

- **Live Web App:** [https://plutilya.expo.app](https://plutilya.expo.app)
- **Android APK (Direct Download):** [Download Latest Release (.apk)](https://expo.dev/artifacts/eas/zHEse2gAmwTnS2Tln7xBP5-Sar13hQp6z7fS8aVQOIk.apk)

---

## Key Features

### Authentication & Identity
- **Google OAuth + Email/Password Auth:** Sign in via verified **Google OAuth** (Web popup/redirect & native mobile deep-link `/auth-callback`) or **Email + Password + Confirm Password** with email confirmation and globally unique `@username` handles.
- **GitHub-Style `@username` Profiles:** Customize display name, optional mobile number, bio, avatar, **Payment QR Code**, and **Public / Private** visibility. Visiting a friend's profile strictly isolates **1-on-1 dues** between you and them (edit controls hidden for visitors).
- **Guest Mode:** Explore or use the ledger locally offline before signing in.

### WhatsApp-Style Friends, Requests & Mutual Consent
- **Dedicated Friends Tab:** Search registered users by **mobile phone number** (normalized digits matching e.g. `+91 98765 43210` or `9876543210`) or **`@username`**.
- **Friend Request Approval:** Friends must explicitly **Approve** incoming friend requests before either side can split expenses together.
- **Consent Before Debt Applies:** Incoming splits created toward you require explicit **Approve / Decline (Dispute)** confirmation before adding to active dues or impacting your Trust Index.
- **Invite Link & Web APK Download:** Invite friends not yet on Plutilya via `https://plutilya.expo.app?invite=1`, where they can sign up on Web or tap **Download Android App (.apk)**.

### Notifications & Full Activity Log
- **Top Circular Notification Bell:** Compact floating alert panel displaying urgent actionable items—**Friend Requests**, **Expenses Created Toward You**, and **Group Invites**—with inline **Approve / Join / Decline** buttons.
- **Settings → Activity Tab:** Chronological audit log of all logged expenses, splits saved, settlements, sync events, group creations, and friend approvals.

### Splitting, Immutable Balances & Trust Index
- **Itemized & Fair Splitting:** Split bills line-by-line or equally across friends and groups with proportional fee/discount distribution and paise-exact rounding.
- **Flexible Payment States:** Track creator-paid, friend-paid, or **"No One Paid Yet"** spends; participants can request **Mark Myself Paid** (`Pending Confirm`), while creators directly settle/confirm.
- **Immutable (Separate) Spends:** Mark specific loans or drops as **Immutable** so they never net against other spends and remain strictly creator-only to settle.
- **Plutilya Trust Index (`0–100`):** Behavior-driven score starting at **`0 / 100 · No Record`** (not copied from traditional `300–900` credit scores), updating dynamically from settlement history, payment claims, and response behavior.

### Cross-Device Sync, Web Multi-Tab & Themes
- **Automatic Supabase Sync & RLS:** Background sync on login, app focus, and ledger changes with automatic JWT token refresh (`refresh_token`) and strict PostgreSQL Row-Level Security (1-on-1 `peer_splits` isolation, no anonymous table reads).
- **Multi-Tab Web SQLite (`BroadcastChannel` RPC):** Opening multiple or duplicate browser tabs shares one live OPFS SQLite database seamlessly without `createSyncAccessHandle` lock errors, and automatically promotes a secondary tab if the primary tab closes.
- **Dual Editorial Themes:** Instant toggle between **Void-Ink Dark** and **Warm Paper Light** palettes, plus **SMS Parser Lab**, **Bill Scan (OCR)**, and **CSV Export**.

---

## Tech Stack

- **Framework:** Expo SDK 58 · React Native 0.88 · React 19 · TypeScript
- **Navigation:** Expo Router (file-based tabs & stack routes)
- **Local Database:** `expo-sqlite` (native SQLite on mobile; `wa-sqlite` + OPFS with `BroadcastChannel` RPC on Web)
- **Cloud Backend:** Supabase Auth (Google OAuth + Email/Password) & PostgreSQL REST + RLS (`supabase/schema.sql`)
- **Security:** `PBKDF2-HMAC-SHA256` local shadows, constant-time string comparison, login throttling, URI/XSS sanitization, authenticated-only RLS policies, and Android minimal permissions (`app.json` + [docs/SECURITY.md](docs/SECURITY.md))
- **UI & Charts:** `lucide-react-native` · `react-native-svg` · `expo-linear-gradient`

---

## Project Structure

```text
plutilya/
├── app/
│   ├── (tabs)/
│   │   ├── _layout.tsx         # Navigation shell, Notification Bell, Search & Theme toggle
│   │   ├── dashboard.tsx       # Financial overview, charts & Trust summary
│   │   ├── add-expense.tsx     # New Drop entry, OCR scan, Paid By & Immutable toggle
│   │   ├── friends.tsx         # Mobile no. & @username search, requests & invite sharing
│   │   ├── groups.tsx          # Squad groups & member dues
│   │   └── settings.tsx        # Preferences, Cloud Sync, Activity Log & CSV export
│   ├── category/[name].tsx     # Category spend breakdown
│   ├── expense/[id].tsx        # Expense details, Split consent, Creator/Participant settle
│   ├── group/[id].tsx          # Squad dues summary
│   ├── profile/[id].tsx        # GitHub-style profile, QR, 1-on-1 dues & Trust Index
│   ├── split/[id].tsx          # Itemized bill splitter
│   ├── auth.tsx                # Sign-in / Sign-up / Account switcher
│   └── auth-callback.tsx       # Native & web OAuth deep-link callback handler
├── src/
│   ├── components/             # UI primitives, NotificationBellPanel, AuthGateView, charts
│   ├── constants/              # Categories, item catalog & appLinks (Web / APK URLs)
│   ├── context/                # AuthContext, ThemeContext & ViceFeedbackContext
│   ├── db/                     # SQLite schema, multi-tab RPC bridge & repositories
│   ├── services/               # Split engine, Trust Index, SMS parser, OCR & Supabase sync
│   ├── theme/                  # Void-Ink Dark & Warm Paper Light design tokens
│   └── utils/                  # Auth validation, PBKDF2 hashing, date & sync helpers
├── supabase/
│   └── schema.sql              # Postgres tables, RPCs (phone/username search) & RLS policies
├── docs/
│   └── SECURITY.md             # Security architecture & hardening guide
├── app.json                    # Expo config, plutilya:// scheme & blockedPermissions
└── eas.json                    # EAS Build profiles (Android preview APK & production AAB)
```

---

## Getting Started

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Supabase (Optional for Local-Only, Required for Cloud Sync)
1. Create a free Supabase project and run [supabase/schema.sql](supabase/schema.sql) in the **Supabase SQL Editor**.
2. In **Authentication → URL Configuration → Redirect URLs**, add your web origin and `plutilya://**` for native mobile deep links.
3. Configure `.env` (or `eas.json` build env) with:
   ```env
   EXPO_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
   EXPO_PUBLIC_SUPABASE_ANON_KEY=your-publishable-or-anon-key
   ```

### 3. Run Locally
```bash
# Start Expo dev server (Android, iOS, Web)
npx expo start

# Or launch directly on Web / Android
npx expo start --web
npx expo start --android
```

### 4. Typecheck, Bundle & Build
```bash
# TypeScript check
npx tsc --noEmit

# Export production Web bundle (dist/)
npx expo export -p web

# Deploy Web Hosting on Expo EAS
eas deploy --prod --non-interactive --dev-domain plutilya

# Build Android APK / Production AAB via EAS
eas build -p android --profile preview
eas build -p android --profile production
```

---

## License

MIT — see [LICENSE](LICENSE).
