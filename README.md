# Plutilya

Plutilya is an expense tracker and shared ledger for everyday bills in Indian rupees. Log your own purchases, split a receipt with friends, and see who paid for each item and what each person owes.

[**Open the web app →**](https://plutilya.expo.app/) · [Download Android 1.0.1](https://expo.dev/artifacts/eas/NsAGMhXmruN-If9TOEdw5r-VGw46Hx-b6bUWe-Cyloo.apk)

![Plutilya dashboard showing monthly spending, balances, and recent expenses with sample data](docs/images/plutilya-dashboard.png)

## What you can do

- **Track personal spending.** Add everyday expenses, see your spending by category, and export your records as CSV.
- **Split an entire bill or individual items.** Split ₹150 three ways and each person’s share is ₹50. For an itemized receipt, choose who shares each line and who paid for it. One friend can pay for the pizza while another pays for the drinks.
- **See what’s outstanding by person.** Regular approved shares offset each other for the same person, regardless of who created the receipt. Shares waiting for approval appear alongside the confirmed balances.
- **Calculate while you enter an expense.** Open the calculator next to Search or inside Add Expense, then send the result to the bill total or an item price. Item prices add up automatically as you enter them.
- **Review a bill and settle it line by line.** Open the receipt to see which items you’re part of, raise a question with the person who paid, or mark an individual share as paid for them to confirm.
- **Correct saved expenses.** Edit the description, category, or notes after saving. Eligible changes to the amounts or shares go back through approval.
- **Share with people you know.** Find friends by username or mobile number, create groups, and review invitations, split requests, and payment confirmations in Activity.

## Try it

Open the web app and choose **Continue as Guest** to try a personal ledger without creating an account. Sign in with Google or email when you want to sync your records or share a bill with someone.

The current source includes the features above. The Android 1.0.1 download is an earlier build.

## Run locally

Use **Node.js 24 LTS (24.3 or later)** and npm.

```sh
git clone https://github.com/Ayush2315/Plutilya.git
cd Plutilya
npm ci
npm run web
```

Open the URL Expo prints in the terminal. To start the native development server, run `npm start` and follow the on-screen device or simulator instructions. Use `npm run export:web` to export a web build into `dist/`.

Run `npm run lint`, `npm run typecheck`, and `npm test` before submitting changes.

### Enable sign-in and sync

Guest mode works without a Supabase project. To test account sign-in and cross-device sync against your own backend:

1. Create a Supabase project and run [`supabase/schema.sql`](supabase/schema.sql) in its SQL Editor. Apply the [SQL migrations](supabase/migrations) in filename order.
2. Create a `.env` file at the repository root with your project URL and public client key. Use a publishable or legacy anon key for this app.
3. In Supabase Authentication, set the Site URL to your web origin and allow the exact callback URLs for your clients. Expo Web typically starts at `http://localhost:8081`. Standalone mobile builds use `plutilya://auth-callback`. Enable the Google provider in Supabase if you want Google sign-in.
4. Restart Expo, then verify sharing with two accounts in separate browser profiles or on separate devices.

```dotenv
EXPO_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=your-publishable-or-anon-key
```

## How it works

| Layer | Implementation |
| --- | --- |
| App | TypeScript, Expo SDK 58, React Native, and Expo Router |
| Local storage | SQLite with separate workspaces for guests and signed-in accounts |
| Sync and access | Supabase Auth and Postgres, with row-level security for shared records |
| Split calculations | Integer paise are used to allocate shares and keep them equal to the bill total |

See [the security notes](docs/SECURITY.md) for more detail. To report an issue, include your platform, the steps to reproduce it, and sample amounts if the problem involves a split. [GitHub Issues](https://github.com/Ayush2315/Plutilya/issues)

## License

[MIT](LICENSE)
