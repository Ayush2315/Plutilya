/**
 * Pure-TS Trust Score (Credit Report) & Immutable Balance calculator.
 * Zero React Native / SQLite dependencies so it is 100% unit-testable.
 */

export type TrustTone = 'mint' | 'yellow' | 'warning' | 'danger';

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
  score: number; // 300 - 900
  grade: 'A+' | 'A' | 'B' | 'C' | 'D';
  label: string;
  tone: TrustTone;
  summary: string;
  factors: TrustFactor[];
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

  let score = 650;

  // 1. Lending generosity & net creditor standing (up to +140)
  const totalVol = lent + borrowed;
  const lendRatio = totalVol > 0 ? lent / totalVol : 0.5;
  const lendBoost =
    totalVol > 0 ? Math.round((lendRatio - 0.35) * 180) : 0; // -63 to +117
  score += Math.max(-70, Math.min(130, lendBoost));

  if (owedToMe > iOwe && owedToMe >= 500) {
    score += Math.min(35, Math.round(owedToMe / 500) * 5);
  }

  // 2. Settlement track record & speed (up to +110)
  score += Math.min(60, settled * 10);
  if (settled > 0) {
    if (avgDays <= 1.5) score += 50;
    else if (avgDays <= 3) score += 25;
    else if (avgDays > 7) score -= Math.min(80, Math.round((avgDays - 7) * 6));
  }

  // 3. Reminder & overdue penalties
  if (reminders > 0) {
    score -= Math.min(140, reminders * 25);
  }
  if (iOwe > 0 && overdue > 3) {
    score -= Math.min(110, Math.round((overdue - 3) * 8));
  }
  if (iOwe > owedToMe * 1.5 && iOwe >= 500) {
    score -= Math.min(55, Math.round((iOwe - owedToMe) / 400) * 6);
  }

  const clamped = Math.max(300, Math.min(900, Math.round(score)));

  let grade: TrustReport['grade'] = 'B';
  let label = 'Fair Standing';
  let tone: TrustTone = 'yellow';
  let summary = 'Balanced ledger with steady settlement history.';

  if (clamped >= 800) {
    grade = 'A+';
    label = 'Apex Creditor';
    tone = 'mint';
    summary = 'Generous lender with fast, zero-drama settlements.';
  } else if (clamped >= 700) {
    grade = 'A';
    label = 'Trusted';
    tone = 'mint';
    summary = 'Favorable credit standing — reliable to split and lend with.';
  } else if (clamped >= 600) {
    grade = 'B';
    label = 'Fair Standing';
    tone = 'yellow';
    summary = 'Mostly on time; keep clearing dues promptly to reach A-tier.';
  } else if (clamped >= 480) {
    grade = 'C';
    label = 'Slow Settler';
    tone = 'warning';
    summary = 'Pending dues or reminder delays are pulling down this rating.';
  } else {
    grade = 'D';
    label = 'High Risk';
    tone = 'danger';
    summary = 'Frequent reminders and overdue balances — settle up before borrowing more.';
  }

  const factors: TrustFactor[] = [
    {
      label: 'Lending Share',
      value: totalVol > 0 ? `${Math.round(lendRatio * 100)}% given` : 'No history',
      impact: lendRatio >= 0.55 ? 'positive' : lendRatio < 0.35 ? 'negative' : 'neutral',
    },
    {
      label: 'Avg Settle Speed',
      value: settled > 0 ? `${avgDays.toFixed(1)} days` : '—',
      impact:
        settled === 0 ? 'neutral' : avgDays <= 3 ? 'positive' : avgDays > 7 ? 'negative' : 'neutral',
    },
    {
      label: 'Reminders Needed',
      value: `${reminders} nudge${reminders === 1 ? '' : 's'}`,
      impact: reminders === 0 ? 'positive' : reminders >= 3 ? 'negative' : 'neutral',
    },
    {
      label: 'Cleared Splits',
      value: `${settled}`,
      impact: settled >= 3 ? 'positive' : 'neutral',
    },
  ];

  return { score: clamped, grade, label, tone, summary, factors };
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
