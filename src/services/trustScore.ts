/**
 * Plutilya Trust Index (0–100) & Immutable Balance calculator.
 * Starts at 0 ("No Record") when there is zero ledger history — never copies a 300–900 credit score.
 */

export type TrustTone = 'muted' | 'mint' | 'yellow' | 'warning' | 'danger';

export interface TrustInput {
  totalLent: number;
  totalBorrowed: number;
  currentlyOwedToMe: number;
  currentlyIOwe: number;
  settledCount: number;
  avgSettleDays: number;
  reminderCount: number;
  overdueDays?: number;
}

export interface TrustFactor {
  label: string;
  value: string;
  impact: 'positive' | 'neutral' | 'negative';
}

export interface TrustReport {
  score: number; // 0 - 100
  hasRecord: boolean;
  grade: '—' | 'S' | 'A' | 'B' | 'C' | 'D';
  label: string;
  tone: TrustTone;
  summary: string;
  factors: TrustFactor[];
}

export function trustTierFromScore(score: number, hasRecord: boolean): {
  grade: TrustReport['grade'];
  label: string;
  tone: TrustTone;
  summary: string;
} {
  if (!hasRecord) {
    return {
      grade: '—',
      label: 'No Record',
      tone: 'muted',
      summary: 'No splits or settlements yet. Score starts at 0 and builds as you use Plutilya.',
    };
  }
  if (score >= 85) {
    return {
      grade: 'S',
      label: 'Gold Partner',
      tone: 'mint',
      summary: 'Generous creditor with fast, zero-reminder settlements.',
    };
  }
  if (score >= 65) {
    return {
      grade: 'A',
      label: 'Reliable',
      tone: 'mint',
      summary: 'Consistent settlement history and positive ledger contribution.',
    };
  }
  if (score >= 40) {
    return {
      grade: 'B',
      label: 'Building',
      tone: 'yellow',
      summary: 'Active ledger standing — clearing dues quickly boosts this further.',
    };
  }
  if (score >= 15) {
    return {
      grade: 'C',
      label: 'Delayed',
      tone: 'warning',
      summary: 'Pending dues, delays, or reminder nudges are lowering this index.',
    };
  }
  return {
    grade: 'D',
    label: 'High Friction',
    tone: 'danger',
    summary: 'Repeated reminders or overdue balances — clear dues before splitting more.',
  };
}

export function calculateTrustReport(input: TrustInput): TrustReport {
  const lent = Math.max(0, input.totalLent);
  const borrowed = Math.max(0, input.totalBorrowed);
  const owedToMe = Math.max(0, input.currentlyOwedToMe);
  const iOwe = Math.max(0, input.currentlyIOwe);
  const settled = Math.max(0, input.settledCount);
  const avgDays = Math.max(0, input.avgSettleDays);
  const reminders = Math.max(0, input.reminderCount);
  const overdue = Math.max(0, input.overdueDays ?? 0);

  const hasRecord = lent > 0 || borrowed > 0 || settled > 0 || reminders > 0;

  if (!hasRecord) {
    const tier = trustTierFromScore(0, false);
    return {
      score: 0,
      hasRecord: false,
      ...tier,
      factors: [
        { label: 'Lending Share', value: 'No record', impact: 'neutral' },
        { label: 'Settle Speed', value: '—', impact: 'neutral' },
        { label: 'Reminders Needed', value: '0', impact: 'neutral' },
        { label: 'Cleared Splits', value: '0', impact: 'neutral' },
      ],
    };
  }

  // Starts from 0 and earns points strictly from verified peer ledger behavior (0–100)
  let score = 0;

  // 1. Cleared splits track record (up to +40 pts)
  score += Math.min(40, settled * 10);

  // 2. Lending vs borrowing share & net creditor support (up to +35 pts)
  const totalVol = lent + borrowed;
  const lendRatio = totalVol > 0 ? lent / totalVol : 0;
  if (totalVol > 0) {
    score += Math.round(lendRatio * 25);
  }
  if (owedToMe > iOwe && owedToMe >= 200) {
    score += Math.min(10, Math.round(owedToMe / 500) * 2);
  }

  // 3. Settlement speed bonus (up to +25 pts) or slow penalty
  if (settled > 0) {
    if (avgDays <= 1.5) score += 25;
    else if (avgDays <= 3) score += 18;
    else if (avgDays <= 7) score += 8;
    else score -= Math.min(20, Math.round((avgDays - 7) * 2));
  }

  // 4. Reminder & overdue friction penalties
  if (reminders > 0) {
    score -= reminders * 12;
  }
  if (iOwe > 0 && overdue > 3) {
    score -= Math.min(25, Math.round((overdue - 3) * 2.5));
  }
  if (iOwe > owedToMe * 1.5 && iOwe >= 500) {
    score -= Math.min(15, Math.round((iOwe - owedToMe) / 500) * 3);
  }

  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const tier = trustTierFromScore(clamped, true);

  const factors: TrustFactor[] = [
    {
      label: 'Lending Share',
      value: totalVol > 0 ? `${Math.round(lendRatio * 100)}% given` : 'No history',
      impact: lendRatio >= 0.55 ? 'positive' : lendRatio < 0.35 ? 'negative' : 'neutral',
    },
    {
      label: 'Settle Speed',
      value: settled > 0 ? `${avgDays.toFixed(1)} days` : '—',
      impact:
        settled === 0 ? 'neutral' : avgDays <= 3 ? 'positive' : avgDays > 7 ? 'negative' : 'neutral',
    },
    {
      label: 'Reminders Needed',
      value: `${reminders} nudge${reminders === 1 ? '' : 's'}`,
      impact: reminders === 0 ? 'positive' : reminders >= 2 ? 'negative' : 'neutral',
    },
    {
      label: 'Cleared Splits',
      value: `${settled}`,
      impact: settled >= 2 ? 'positive' : 'neutral',
    },
  ];

  return { score: clamped, hasRecord: true, ...tier, factors };
}

export interface SplitBalanceItem {
  amount: number;
  direction: 'owed_to_me' | 'i_owe';
  isImmutable: boolean;
  isSettled: boolean;
}

export interface SplitBalanceBreakdown {
  /** Nettable balance after cross-offsetting non-immutable splits (+ = owed to me, - = I owe). */
  nettableBalance: number;
  nettableOwedToMe: number;
  nettableIOwe: number;
  /** Immutable splits NEVER net against other spends — tracked separately. */
  immutableOwedToMe: number;
  immutableIOwe: number;
  /** Combined display totals keeping immutable items un-netted. */
  totalOwedToMeSeparate: number;
  totalIOweSeparate: number;
}

/**
 * Computes nettable vs immutable balances.
 * Example: If Rahul owes ₹1,000 (immutable) and you owe Rahul ₹50 (immutable or separate),
 * immutableOwedToMe remains ₹1,000 and immutableIOwe remains ₹50 (NOT collapsed to ₹950).
 */
export function calculateSplitBalances(
  items: SplitBalanceItem[],
): SplitBalanceBreakdown {
  let netOwed = 0;
  let netIOwe = 0;
  let immOwed = 0;
  let immIOwe = 0;

  for (const item of items) {
    if (item.isSettled) continue;
    const amt = Math.max(0, item.amount);
    if (item.isImmutable) {
      if (item.direction === 'owed_to_me') immOwed += amt;
      else immIOwe += amt;
    } else {
      if (item.direction === 'owed_to_me') netOwed += amt;
      else netIOwe += amt;
    }
  }

  const r = (n: number) => Math.round(n * 100) / 100;
  const nettableBalance = r(netOwed - netIOwe);
  const nettableOwedToMe = nettableBalance > 0 ? nettableBalance : 0;
  const nettableIOwe = nettableBalance < 0 ? Math.abs(nettableBalance) : 0;

  return {
    nettableBalance,
    nettableOwedToMe: r(nettableOwedToMe),
    nettableIOwe: r(nettableIOwe),
    immutableOwedToMe: r(immOwed),
    immutableIOwe: r(immIOwe),
    totalOwedToMeSeparate: r(nettableOwedToMe + immOwed),
    totalIOweSeparate: r(nettableIOwe + immIOwe),
  };
}
