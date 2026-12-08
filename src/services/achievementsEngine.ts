import type * as SQLite from 'expo-sqlite';
import { openPlutilyaDb } from '../db/dbClient';
import { getLocalDateKey, parseUtcTimestamp, toSqliteUtc } from '../utils/dateUtils';

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  return openPlutilyaDb();
}

export interface VisibleGoal {
  id: string;
  title: string;
  description: string;
  current: number;
  target: number;
  completed: boolean;
  xp: number;
}

export interface SecretAchievement {
  id: string;
  title: string;
  subtitle: string;
  quote: string;
  xp: number;
  unlockedAt?: string;
}

export interface GoalsSnapshot {
  streakDays: number;
  respectXp: number;
  rankTitle: string;
  nextRankXp: number;
  visibleGoals: VisibleGoal[];
  unlockedSecrets: SecretAchievement[];
  totalSecretCount: number;
}

// Secret achievements are NEVER exposed in lists until unlocked in SQLite.
const SECRET_CATALOG: Record<string, SecretAchievement> = {
  secret_night_owl: {
    id: 'secret_night_owl',
    title: 'After Hours',
    subtitle: 'Logged an expense between midnight and 4 AM',
    quote: 'Midnight snack, daylight-clear receipt.',
    xp: 120,
  },
  secret_on_time: {
    id: 'secret_on_time',
    title: 'Flash Checks',
    subtitle: 'Settled a split within 1 hour of creating it',
    quote: 'Paid before the group chat could ask.',
    xp: 150,
  },
  secret_late: {
    id: 'secret_late',
    title: 'Fashionably Late',
    subtitle: 'Settled a split after letting it sit for 24+ hours',
    quote: 'One old balance off the books.',
    xp: 100,
  },
  secret_sugar_daddy: {
    id: 'secret_sugar_daddy',
    title: 'Covered the Table',
    subtitle: 'Had ₹2,500+ pending owed across the squad',
    quote: 'You covered the table. Now the table has your back.',
    xp: 200,
  },
  secret_broke_check: {
    id: 'secret_broke_check',
    title: 'Checked the Ledger',
    subtitle: 'Checked your dues while owing ₹500+ to friends',
    quote: 'A quick look at the ledger beats a surprise later.',
    xp: 100,
  },
  secret_trust_team: {
    id: 'secret_trust_team',
    title: 'Good Company',
    subtitle: 'Settled 3+ splits across multiple friends',
    quote: 'Good plans start with a clear tab.',
    xp: 175,
  },
  secret_receipt_detective: {
    id: 'secret_receipt_detective',
    title: 'Receipt Detective',
    subtitle: 'Saved 3 itemized bills with 4+ line items each',
    quote: 'Follow the receipt. The maths always leaves a trail.',
    xp: 150,
  },
  secret_vice_easter_egg: {
    id: 'secret_vice_easter_egg',
    title: 'Plutilya Radio Unlock',
    subtitle: 'Found the hidden five-tap radio station',
    quote: 'The late-night station is on the air.',
    xp: 125,
  },
};

function computeRank(xp: number): { rankTitle: string; nextRankXp: number } {
  if (xp >= 900) return { rankTitle: 'Vice Kingpin', nextRankXp: 1500 };
  if (xp >= 500) return { rankTitle: 'Night Shift Star', nextRankXp: 900 };
  if (xp >= 200) return { rankTitle: 'Vice Hustler', nextRankXp: 500 };
  return { rankTitle: 'Street Rookie', nextRankXp: 200 };
}

function computeStreakDays(days: string[]): number {
  if (days.length === 0) return 0;
  const set = new Set(days);
  const today = new Date();
  const todayKey = getLocalDateKey(today);
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  const yesterdayKey = getLocalDateKey(yesterday);

  // Streak stays alive if active today or yesterday
  let cursor = set.has(todayKey)
    ? today
    : set.has(yesterdayKey)
      ? yesterday
      : null;

  if (!cursor) return 0;

  let streak = 0;
  while (cursor) {
    const key = getLocalDateKey(cursor);
    if (!set.has(key)) break;
    streak += 1;
    cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() - 1);
  }
  return streak;
}

async function unlockSecret(
  db: SQLite.SQLiteDatabase,
  id: string,
): Promise<SecretAchievement | null> {
  const def = SECRET_CATALOG[id];
  if (!def) return null;

  const inserted = await db.runAsync(
    `INSERT OR IGNORE INTO unlocked_achievements (id, unlocked_at) VALUES (?, datetime('now'))`,
    [id],
  );
  return inserted.changes ? def : null;
}

/** Record today's usage in daily_checkins and evaluate any new secret unlocks. */
export async function recordAppCheckinAndEvaluate(options?: {
  justLoggedExpenseAt?: Date;
  justSettledCreatedAt?: string | null;
  justCheckedDuesIOwe?: number;
  triggerEasterEgg?: boolean;
}): Promise<SecretAchievement[]> {
  const db = await getDb();
  const todayKey = getLocalDateKey(new Date());
  await db.runAsync(
    `INSERT OR IGNORE INTO daily_checkins (day) VALUES (?)`,
    [todayKey],
  );

  const newlyUnlocked: SecretAchievement[] = [];

  if (options?.triggerEasterEgg) {
    const unlocked = await unlockSecret(db, 'secret_vice_easter_egg');
    if (unlocked) newlyUnlocked.push(unlocked);
  }

  // Night owl check (00:00 - 04:00 local)
  if (options?.justLoggedExpenseAt) {
    const hour = options.justLoggedExpenseAt.getHours();
    if (hour >= 0 && hour < 4) {
      const unlocked = await unlockSecret(db, 'secret_night_owl');
      if (unlocked) newlyUnlocked.push(unlocked);
    }
  }

  // Settlement speed checks
  if (options?.justSettledCreatedAt) {
    const createdMs = parseUtcTimestamp(options.justSettledCreatedAt).getTime();
    const diffHours = (Date.now() - createdMs) / (1000 * 60 * 60);
    if (diffHours <= 1) {
      const unlocked = await unlockSecret(db, 'secret_on_time');
      if (unlocked) newlyUnlocked.push(unlocked);
    }
    if (diffHours >= 24) {
      const unlocked = await unlockSecret(db, 'secret_late');
      if (unlocked) newlyUnlocked.push(unlocked);
    }
  }

  // Broke check
  if ((options?.justCheckedDuesIOwe ?? 0) >= 500) {
    const unlocked = await unlockSecret(db, 'secret_broke_check');
    if (unlocked) newlyUnlocked.push(unlocked);
  }

  // Aggregate checks
  const milestones = await db.getFirstAsync<{
    owed: number;
    settled: number;
    friends: number;
    bigOrders: number;
  }>(`SELECT
    (SELECT COALESCE(SUM(share_amount), 0) FROM item_splits
       WHERE is_settled = 0 AND approval_status = 'accepted' AND direction = 'owed_to_me') AS owed,
    (SELECT COUNT(*) FROM item_splits WHERE is_settled = 1 AND approval_status = 'accepted') AS settled,
    (SELECT COUNT(DISTINCT friend_id) FROM item_splits WHERE is_settled = 1 AND approval_status = 'accepted') AS friends,
    (SELECT COUNT(*) FROM (
       SELECT expense_id FROM expense_items GROUP BY expense_id HAVING COUNT(*) >= 4
     )) AS bigOrders
  `);
  if ((milestones?.owed ?? 0) >= 2500) {
    const unlocked = await unlockSecret(db, 'secret_sugar_daddy');
    if (unlocked) newlyUnlocked.push(unlocked);
  }

  if (milestones && milestones.settled >= 3 && milestones.friends >= 2) {
    const unlocked = await unlockSecret(db, 'secret_trust_team');
    if (unlocked) newlyUnlocked.push(unlocked);
  }

  if ((milestones?.bigOrders ?? 0) >= 3) {
    const unlocked = await unlockSecret(db, 'secret_receipt_detective');
    if (unlocked) newlyUnlocked.push(unlocked);
  }

  return newlyUnlocked;
}

/** Load visible daily/squad goals + ONLY unlocked secret achievements. */
export async function getGoalsSnapshot(): Promise<GoalsSnapshot> {
  const db = await getDb();

  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const [checkins, progress, unlockedRows] =
    await Promise.all([
      db.getAllAsync<{ day: string }>(`SELECT day FROM daily_checkins ORDER BY day DESC`),
      db.getFirstAsync<{ logged: number; settled: number; itemized: number }>(
        `SELECT EXISTS (SELECT 1 FROM expenses WHERE remote_creator_id IS NULL AND timestamp >= ? AND timestamp < ?) AS logged,
          (SELECT COUNT(DISTINCT ei.expense_id || ':' || s.friend_id)
           FROM item_splits s JOIN expense_items ei ON ei.id = s.expense_item_id
           WHERE s.is_settled = 1 AND s.approval_status = 'accepted') AS settled,
          (SELECT COUNT(DISTINCT expense_id) FROM expense_items) AS itemized`,
        [toSqliteUtc(start), toSqliteUtc(end)],
      ),
      db.getAllAsync<{ id: string; unlocked_at: string }>(
        `SELECT id, unlocked_at FROM unlocked_achievements ORDER BY unlocked_at DESC`,
      ),
    ]);

  const todayLogged = progress?.logged ?? 0;
  const streakDays = computeStreakDays(checkins.map((c) => c.day));
  const settledCount = progress?.settled ?? 0;
  const itemizedCount = progress?.itemized ?? 0;

  const visibleGoals: VisibleGoal[] = [
    {
      id: 'daily_drop',
      title: 'Daily Drop',
      description: 'Log at least 1 expense today',
      current: Math.min(1, todayLogged),
      target: 1,
      completed: todayLogged >= 1,
      xp: 25,
    },
    {
      id: 'vice_streak',
      title: '3-Day Streak',
      description: 'Open & stay active 3 days straight',
      current: Math.min(3, streakDays),
      target: 3,
      completed: streakDays >= 3,
      xp: 75,
    },
    {
      id: 'clean_sheet',
      title: 'Clean Sheet',
      description: 'Settle 3 friend splits',
      current: Math.min(3, settledCount),
      target: 3,
      completed: settledCount >= 3,
      xp: 100,
    },
    {
      id: 'receipt_mogul',
      title: 'Receipt Mogul',
      description: 'Save 5 itemized bills',
      current: Math.min(5, itemizedCount),
      target: 5,
      completed: itemizedCount >= 5,
      xp: 100,
    },
  ];

  const unlockedSecrets: SecretAchievement[] = [];
  for (const r of unlockedRows) {
    const def = SECRET_CATALOG[r.id];
    if (def) {
      unlockedSecrets.push({ ...def, unlockedAt: r.unlocked_at });
    }
  }

  const goalXp = visibleGoals.reduce((s, g) => s + (g.completed ? g.xp : 0), 0);
  const secretXp = unlockedSecrets.reduce((s, a) => s + a.xp, 0);
  const respectXp = goalXp + secretXp + streakDays * 10;
  const { rankTitle, nextRankXp } = computeRank(respectXp);

  return {
    streakDays,
    respectXp,
    rankTitle,
    nextRankXp,
    visibleGoals,
    unlockedSecrets,
    totalSecretCount: Object.keys(SECRET_CATALOG).length,
  };
}
