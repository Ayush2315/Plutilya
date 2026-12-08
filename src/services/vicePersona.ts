import type { FriendLedgerStats } from '../db/splitsRepo';
import { formatINR } from '../theme/theme';

export const PLUTILYA_RADIO = [
  { quote: 'Good company. Good food. An exact split.', speaker: 'Plutilya Radio', tag: 'TABLE TALK' },
  { quote: 'Every share settled. That’s a clean getaway.', speaker: 'Plutilya Radio', tag: 'ALL CLEAR' },
  { quote: 'The only thing missing from this receipt is the afterparty.', speaker: 'Plutilya Radio', tag: 'AFTER HOURS' },
  { quote: 'A fresh ledger and a full weekend ahead.', speaker: 'Plutilya Radio', tag: 'FRESH START' },
];

export type PersonaTone = 'danger' | 'gold' | 'teal' | 'primary' | 'warning' | 'muted';

export interface UserPersona {
  badge: string;
  headline: string;
  message: string;
  tone: PersonaTone;
}

export interface FriendPersona {
  badge: string;
  tone: PersonaTone;
  message: string;
}

export function evaluateUserPersona(params: {
  owedToMeTotal: number;
  iOweTotal: number;
  settledCount: number;
}): UserPersona {
  const { owedToMeTotal, iOweTotal, settledCount } = params;
  if (iOweTotal > 0.005) {
    return {
      badge: 'Payment due',
      headline: 'You have open shares',
      message: `You owe ${formatINR(iOweTotal)} across your approved splits.`,
      tone: 'warning',
    };
  }
  if (owedToMeTotal > 0.005) {
    return {
      badge: 'Waiting for payment',
      headline: 'Friends owe you',
      message: `You’re waiting for ${formatINR(owedToMeTotal)} across approved splits.`,
      tone: 'gold',
    };
  }
  return {
    badge: settledCount > 0 ? 'All settled' : 'No open dues',
    headline: 'Your balances are clear',
    message: 'New approved shares will appear here.',
    tone: 'teal',
  };
}

export function evaluateFriendPersona(stats: FriendLedgerStats): FriendPersona {
  if (stats.net_balance > 0.005) {
    return {
      badge: 'Owes you',
      tone: 'warning',
      message: `${stats.friend_name} owes you ${formatINR(stats.net_balance)} after netting.`,
    };
  }
  if (stats.net_balance < -0.005) {
    return {
      badge: 'You owe',
      tone: 'gold',
      message: `You owe ${formatINR(Math.abs(stats.net_balance))} to ${stats.friend_name} after netting.`,
    };
  }
  return {
    badge: 'Net balance clear',
    tone: 'teal',
    message: 'Check separate balances for expenses that do not net together.',
  };
}
