import type { FriendLedgerStats } from '../db/splitsRepo';
import { formatINR } from '../theme/theme';

export interface GtaQuote {
  id: string;
  quote: string;
  speaker: string;
  tag: string;
}

// Verified GTA 6 Trailer 1 & Trailer 2 dialogues paired with Vice City money energy
export const GTA6_QUOTES: GtaQuote[] = [
  {
    id: 'trust',
    quote: '"Trust?" — "Trust."',
    speaker: 'Lucia & Jason · Leonida',
    tag: 'SQUAD CODE',
  },
  {
    id: 'checks',
    quote: '"What, that\'s why you came by? Just go get me my checks!"',
    speaker: 'Jason Duval · Trailer 2',
    tag: 'DUES RUN',
  },
  {
    id: 'team',
    quote: '"The only way we\'re gonna get through this is by sticking together. Being a team."',
    speaker: 'Lucia Caminos · Trailer 1',
    tag: 'VICE RULES',
  },
  {
    id: 'right',
    quote: '"If we\'re gonna do this, we\'re doing it right."',
    speaker: 'Vice City · Trailer 2',
    tag: 'EXACT PAISA',
  },
  {
    id: 'beginnings',
    quote: '"To new beginnings." — "You and me Lu, we got this."',
    speaker: 'Jason & Lucia · Trailer 2',
    tag: 'LEONIDA NIGHTS',
  },
  {
    id: 'luck',
    quote: '"Lucia, do you know why you\'re here?" — "Bad luck, I guess."',
    speaker: 'Trailer 1 · Opening',
    tag: 'IMPULSE BUY',
  },
  {
    id: 'vice',
    quote: '"Say Vice City, baby. Vice City, baby!"',
    speaker: 'Vice City · Trailer 2',
    tag: 'VIBE CHECK',
  },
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
  roast: string;
}

export function evaluateUserPersona(params: {
  owedToMeTotal: number;
  iOweTotal: number;
  settledCount: number;
}): UserPersona {
  const { owedToMeTotal, iOweTotal, settledCount } = params;

  if (iOweTotal > 0.005 && (iOweTotal > owedToMeTotal || owedToMeTotal <= 0.005)) {
    return {
      badge: 'Certified Broke 💀',
      headline: 'Down Bad in Leonida',
      message: `Yo broke self can't even pay ${formatINR(iOweTotal, false)} rn — get your bread up fr 💀`,
      tone: 'danger',
    };
  }

  if (owedToMeTotal >= 1000 || (owedToMeTotal >= 400 && owedToMeTotal >= iOweTotal * 2)) {
    return {
      badge: 'Sugar Daddy 💸',
      headline: 'Funding the Whole Squad',
      message: `Man either you a saint, dumb, or straight up loaded — ${formatINR(owedToMeTotal, false)} floating out there 💰`,
      tone: 'gold',
    };
  }

  if (settledCount >= 2 && iOweTotal <= 0.005 && owedToMeTotal < 400) {
    return {
      badge: 'Main Character ✨',
      headline: 'Living Life Unbothered',
      message: "Man you just living life ain't you — pays on time, collects on time, zero drama 🌴",
      tone: 'teal',
    };
  }

  return {
    badge: 'Vice Hustler 🌴',
    headline: 'Keep the Squad Moving',
    message: '"The only way we\'re gonna get through this is by sticking together. Being a team."',
    tone: 'primary',
  };
}

export function evaluateFriendPersona(stats: FriendLedgerStats): FriendPersona {
  if (stats.net_balance > 0.005) {
    if (stats.net_balance >= 1000) {
      return {
        badge: 'Down Bad 💀',
        tone: 'danger',
        roast: `Yo broke self net owes ${formatINR(stats.net_balance)} and still acting unbothered — Jason wants his checks 💀`,
      };
    }
    return {
      badge: 'Certified Broke 💀',
      tone: 'warning',
      roast: `Yo broke self can't pay ${formatINR(stats.net_balance)} rn — drop that UPI before Vice City sunrise 😭`,
    };
  }

  if (stats.net_balance < -0.005) {
    const netOwed = Math.abs(stats.net_balance);
    return {
      badge: 'Sugar Daddy 💸',
      tone: 'gold',
      roast: `Man either ${stats.friend_name} is a saint, dumb, or straight up loaded — you net owe ${formatINR(netOwed)} 💰`,
    };
  }

  if (stats.settled_count > 0) {
    return {
      badge: 'Main Character ✨',
      tone: 'teal',
      roast: `Man ${stats.friend_name} just living life ain't they — pays & settles cleanly, vibes immaculate ✨`,
    };
  }

  return {
    badge: 'Day One 🤝',
    tone: 'muted',
    roast: '"Trust?" — "Trust." No open tab right now — ready for the next run.',
  };
}
