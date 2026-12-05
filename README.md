# Plutilya

A local-first expense tracker, itemized bill splitter, and peer ledger built with **Expo**, **React Native**, **Expo Router**, and **SQLite** — running seamlessly across **Web**, **Android**, and **iOS**.

**Live Web App:** [plutilya.expo.app](https://plutilya.expo.app)

---

## Key Features

- **Local-First SQLite Ledger:** Instant, offline-capable expense tracking on Web (`wa-sqlite` + OPFS) and native mobile (`expo-sqlite`), with zero mandatory cloud lock-in.
- **Itemized & Fair Splitting:** Split bills line-by-line or equally across friends and squads with proportional tax/delivery distribution and paise-exact rounding.
- **Flexible Payment States:**
  - Log creator-paid, friend-paid, or **"No One Paid Yet"** spends.
  - Participants can **Mark Myself Paid** to send a confirmation request to the spend creator, while creators can mark splits paid directly.
- **Immutable (Non-Nettable) Spends:** Mark specific loans or spends as **Immutable** so they stay tracked separately from nettable balances and can only be settled by the creator.
- **Trust Credit Report (`300–900`):** Calculates a personal and per-friend credit-style Trust Score based on lending ratio, settlement speed, and reminder history.
- **GitHub-Style `@username` Profiles:**
  - Sign in with **Email + `@username`** or **Google OAuth**, or continue as Guest.
  - Upload a **Profile Picture** and **Payment QR Code**, set an optional phone number and bio, and toggle **Public / Private** visibility.
  - Visiting someone else's profile strictly isolates **1-on-1 dues** between you and them.
- **Dual Editorial Themes:** Instant switching between **Void-Ink Dark** and **Warm Paper Light** modes, persisted in SQLite.
- **SMS Parser Lab & Bill OCR:** Parse Indian UPI/bank debit alerts into structured expenses and export your ledger to CSV.

---

## Tech Stack

- **Framework:** Expo SDK 58 · React Native 0.88 · React 19 · TypeScript
- **Navigation:** Expo Router (file-based tabs & stack routes)
- **Database:** `expo-sqlite` (on-device SQLite / WebAssembly)
- **Icons & Charts:** `lucide-react-native` (per-icon tree-shaken via Babel) · `react-native-svg`
- **Security:** `PBKDF2-HMAC-SHA256` password hashing with `crypto.getRandomValues` salts, constant-time verification, login rate-limiting, URI sanitization, and strict COOP/COEP + CSP-ready headers (see [docs/SECURITY.md](docs/SECURITY.md)).

---

## Project Structure

```text
plutilya/
├── app/
│   ├── (tabs)/          # Main tabs: dashboard, add-expense, groups, settings
│   ├── category/[name]  # Category drill-down
│   ├── expense/[id]     # Receipt & split settlement detail
│   ├── group/[id]       # Squad dues & group view
│   ├── profile/[id]     # GitHub-style user/friend profile, QR & Trust Report
│   ├── split/[id]       # Itemized bill splitter
│   └── auth.tsx         # Sign-in / Sign-up / Account switcher
├── src/
│   ├── components/      # UI primitives, charts, motion & auth views
│   ├── constants/       # Categories & item catalog
│   ├── context/         # Auth, Theme & feedback providers
│   ├── db/              # SQLite schema & parameterized repositories
│   ├── services/        # Split engine, Trust Score, SMS parser & OCR
│   ├── theme/           # Void-Ink Dark & Warm Paper Light palettes
│   └── utils/           # Validation, hashing, formatting & dialogs
├── docs/
│   └── SECURITY.md      # Security architecture & RLS reference
├── public/
│   └── _headers         # Web COOP/COEP & security headers
├── babel.config.js      # Per-icon Lucide tree-shaking transform
├── metro.config.js      # WASM support, inlineRequires & security headers
└── vercel.json          # Vercel deployment & header configuration
```

---

## Getting Started

### 1. Install dependencies
```bash
npm install
```

### 2. Run locally
```bash
# Start Expo dev server (Web, Android, iOS)
npx expo start

# Or launch directly on web
npx expo start --web
```

### 3. Build & Export
```bash
# Typecheck
npx tsc --noEmit

# Export production web bundle (dist/)
npx expo export -p web

# Build Android APK / Production AAB via EAS
eas build -p android --profile preview
eas build -p android --profile production
```

---

## License

MIT — see [LICENSE](LICENSE).
