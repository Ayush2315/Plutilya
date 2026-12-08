# Plutilya Security Architecture

## Active Defenses (Local-First Build)
1. **Password Hashing & Constant-Time Verification (`src/utils/authValidation.ts`):**
   - Uses `crypto.getRandomValues` (128-bit CSPRNG) salts and `PBKDF2-HMAC-SHA256` (`10,000` iterations, `pbkdf2$10000$<salt>$<hex>`).
   - Constant-time string comparison (`timingSafeEqual`) prevents timing side-channel leaks.
   - Legacy `salt:sha256` hashes upgrade transparently to PBKDF2 on login.
2. **Brute-Force & Enumeration Protection (`src/db/authRepo.ts`):**
   - Tracks failed login attempts per identifier (`5` failures trigger a `60s` lockout cooldown).
   - Returns generic `Invalid credentials.` errors instead of revealing whether an email or `@username` exists.
3. **Database-Layer Authorization (`src/db/splitsRepo.ts`, `src/db/expensesRepo.ts`):**
   - Enforces creator ownership (`created_by_user_id`) in `toggleFriendExpenseSettled`, `resolveFriendSplitClaim`, and `markExpenseAsPaid`.
   - Blocks non-creator claims on `is_immutable = 1` spends inside `claimFriendSplitPaid`.
   - Strictly scopes friend profile queries (`getFriendProfileSummary`) to `WHERE s.friend_id = ?` so 1-on-1 dues never expose third-party balances.
4. **Input & URI Sanitization (`src/utils/authValidation.ts`):**
   - `sanitizeImageUri` allows only `data:image/(png|jpeg|jpg|webp);base64,...`, `file://`, `content://`, and `https://` (blocking `javascript:`, `data:text/html`, and `data:image/svg+xml`).
   - `sanitizeText` and `sanitizePhoneNumber` strip control characters and enforce strict length bounds.
5. **Web Security Headers (`metro.config.js`):**
   - Sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `COOP`, and `COEP`.

## Cloud authorization

Apply [the release migration](../supabase/migrations/202612060001_release_consent.sql) after the [base schema](../supabase/schema.sql). The profile table is owner-readable. The signed-in directory exposes public profile fields and withholds phone numbers. Friend discovery matches an exact handle or normalized Indian mobile number and returns a limited result.

Only recipients can respond to pending invitations. New shared expenses require an accepted friendship, and split recipients control their own approval. A change to the amount, direction, or immutability of a shared split resets approval. A payment claim is restricted to an accepted, unpaid, non-immutable share, with creator confirmation tracked separately.

Each local account and the guest session open a separate ledger database. Identity settings and the retained legacy database live on the device. This separation protects account views inside Plutilya. Browser storage and SQLite files remain subject to device and browser access controls.

The [ledger sync migration](../supabase/migrations/202612060002_ledger_sync.sql) adds owner-only receipt lines, authenticated write and change-feed endpoints, and withdrawal records. Withdrawal removes the receipt lines and blocks further payment or approval actions on that bill.
