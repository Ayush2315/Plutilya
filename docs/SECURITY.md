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

## Reference Postgres / Supabase RLS (For Future Cloud Sync)
If migrating `plutilya.db` to a multi-user Postgres backend, enable Row-Level Security on every table:
```sql
ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE item_splits ENABLE ROW LEVEL SECURITY;
ALTER TABLE users ENABLE ROW LEVEL SECURITY;

-- Only creator can settle immutable spends or mark spends paid
CREATE POLICY "creator_manages_expense" ON expenses
  FOR ALL USING (auth.uid() = created_by_user_id);

-- Visitors can only read public profile fields; dues remain 1-on-1
CREATE POLICY "public_profile_read" ON users
  FOR SELECT USING (auth.uid() = id OR is_public = 1);
```
