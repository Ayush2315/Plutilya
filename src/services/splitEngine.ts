// ─── Pure TypeScript split calculation engine (zero UI deps) ─────────

export interface SplitItem {
  id: number;
  item_name: string;
  unit_price: number;
  quantity: number;
}

export interface SplitParticipant {
  id: number | 'ME';
  name: string;
}

/** itemId → participantKey → shareWeight (qty assigned to that person) */
export type SplitAssignments = Record<number, Record<string, number>>;

export interface ParticipantItemDetail {
  itemId: number;
  item_name: string;
  shareQty: number;
  amount: number;
}

export interface ParticipantResult {
  participantId: number | 'ME';
  name: string;
  itemSubtotal: number;
  extraFeeShare: number;
  finalTotal: number;
  itemBreakdown: ParticipantItemDetail[];
}

export interface ItemizedSplitSummary {
  results: ParticipantResult[];
  itemsTotal: number;
  assignedItemsTotal: number;
  unassignedItemsTotal: number;
  extraFeeTotal: number;
  isBalanced: boolean;
}

function toPaise(rupees: number): number {
  return Math.round((Number.isFinite(rupees) ? rupees : 0) * 100);
}

function fromPaise(paise: number): number {
  return Math.round(paise) / 100;
}

/**
 * Calculates per-participant split with exact paise rounding and proportional extra fee/discount distribution.
 * Rounding drift is absorbed by 'ME' (or the largest share) so sum(finalTotal) === expenseTotal when all items are assigned.
 */
export function calculateItemizedSplitDetailed(params: {
  expenseTotal: number;
  items: SplitItem[];
  participants: SplitParticipant[];
  assignments: SplitAssignments;
}): ItemizedSplitSummary {
  const { expenseTotal, items, participants, assignments } = params;

  const expensePaise = Math.max(0, toPaise(expenseTotal));
  const itemsTotalPaise = items.reduce(
    (sum, item) => sum + Math.max(0, toPaise(item.unit_price * item.quantity)),
    0,
  );
  const extraFeePaise = expensePaise - itemsTotalPaise;

  if (participants.length === 0) {
    return {
      results: [],
      itemsTotal: fromPaise(itemsTotalPaise),
      assignedItemsTotal: 0,
      unassignedItemsTotal: fromPaise(itemsTotalPaise),
      extraFeeTotal: fromPaise(extraFeePaise),
      isBalanced: false,
    };
  }

  const participantPaiseSubs = new Map<string, number>();
  const participantBreakdowns = new Map<string, ParticipantItemDetail[]>();
  for (const p of participants) {
    const key = String(p.id);
    participantPaiseSubs.set(key, 0);
    participantBreakdowns.set(key, []);
  }

  let assignedTotalPaise = 0;

  // Allocate each item strictly in paise across its assigned participants
  for (const item of items) {
    const linePaise = Math.max(0, toPaise(item.unit_price * item.quantity));
    const itemAssign = assignments[item.id] ?? {};
    const activeWeights = participants
      .map((p) => ({
        pKey: String(p.id),
        weight: Math.max(0, itemAssign[String(p.id)] ?? 0),
      }))
      .filter((entry) => entry.weight > 0);

    const totalWeight = activeWeights.reduce((s, e) => s + e.weight, 0);
    if (totalWeight <= 0 || linePaise <= 0) {
      // Zero-price items still record qty if assigned, ₹0 amount
      if (totalWeight > 0 && linePaise === 0) {
        for (const entry of activeWeights) {
          participantBreakdowns.get(entry.pKey)?.push({
            itemId: item.id,
            item_name: item.item_name,
            shareQty: entry.weight,
            amount: 0,
          });
        }
      }
      continue;
    }

    assignedTotalPaise += linePaise;
    let allocatedForItem = 0;
    const rawShares = activeWeights.map((entry) => {
      const share = Math.round((linePaise * entry.weight) / totalWeight);
      allocatedForItem += share;
      return { ...entry, paise: share };
    });

    // Absorb per-item rounding drift on 'ME' if participating, else largest weight
    const itemDrift = linePaise - allocatedForItem;
    if (itemDrift !== 0 && rawShares.length > 0) {
      const meIndex = rawShares.findIndex((s) => s.pKey === 'ME');
      const adjustIdx =
        meIndex >= 0
          ? meIndex
          : rawShares.reduce(
              (best, cur, idx, arr) => (cur.weight > arr[best].weight ? idx : best),
              0,
            );
      rawShares[adjustIdx].paise += itemDrift;
    }

    for (const share of rawShares) {
      participantPaiseSubs.set(
        share.pKey,
        (participantPaiseSubs.get(share.pKey) ?? 0) + share.paise,
      );
      participantBreakdowns.get(share.pKey)?.push({
        itemId: item.id,
        item_name: item.item_name,
        shareQty: share.weight,
        amount: fromPaise(share.paise),
      });
    }
  }

  const unassignedPaise = Math.max(0, itemsTotalPaise - assignedTotalPaise);
  const isBalanced = unassignedPaise === 0 && assignedTotalPaise > 0;

  // Target total to distribute = assigned items + proportional extra fees
  // When balanced, assignedTotalPaise + extraFeePaise === expensePaise.
  // Proportional base is assignedTotalPaise (or equal if 0).
  const targetTotalPaise =
    assignedTotalPaise > 0 ? assignedTotalPaise + extraFeePaise : Math.max(0, extraFeePaise);

  const results: ParticipantResult[] = participants.map((p) => {
    const key = String(p.id);
    const subPaise = participantPaiseSubs.get(key) ?? 0;
    let feePaise = 0;

    if (assignedTotalPaise > 0) {
      feePaise = Math.round((subPaise / assignedTotalPaise) * extraFeePaise);
    } else if (extraFeePaise !== 0) {
      feePaise = Math.round(extraFeePaise / participants.length);
    }

    const totalPaise = Math.max(0, subPaise + feePaise);
    return {
      participantId: p.id,
      name: p.name,
      itemSubtotal: fromPaise(subPaise),
      extraFeeShare: fromPaise(feePaise),
      finalTotal: fromPaise(totalPaise),
      itemBreakdown: participantBreakdowns.get(key) ?? [],
    };
  });

  // Absorb overall fee rounding drift on 'ME' (or largest share)
  const currentTotalPaise = results.reduce((s, r) => s + toPaise(r.finalTotal), 0);
  const overallDrift = targetTotalPaise - currentTotalPaise;
  if (overallDrift !== 0 && results.length > 0 && targetTotalPaise >= 0) {
    const meIdx = results.findIndex((r) => r.participantId === 'ME');
    const targetIdx =
      meIdx >= 0
        ? meIdx
        : results.reduce(
            (maxI, r, i, arr) => (r.finalTotal > arr[maxI].finalTotal ? i : maxI),
            0,
          );
    const nextFee = toPaise(results[targetIdx].extraFeeShare) + overallDrift;
    const nextFinal = Math.max(0, toPaise(results[targetIdx].finalTotal) + overallDrift);
    results[targetIdx].extraFeeShare = fromPaise(nextFee);
    results[targetIdx].finalTotal = fromPaise(nextFinal);
  }

  return {
    results,
    itemsTotal: fromPaise(itemsTotalPaise),
    assignedItemsTotal: fromPaise(assignedTotalPaise),
    unassignedItemsTotal: fromPaise(unassignedPaise),
    extraFeeTotal: fromPaise(extraFeePaise),
    isBalanced: isBalanced || (itemsTotalPaise === 0 && expensePaise > 0),
  };
}

/**
 * Backwards-compatible wrapper returning ParticipantResult[] directly.
 */
export function calculateItemizedSplit(params: {
  expenseTotal: number;
  items: SplitItem[];
  participants: SplitParticipant[];
  assignments: SplitAssignments;
}): ParticipantResult[] {
  return calculateItemizedSplitDetailed(params).results;
}

/**
 * Formats a WhatsApp-friendly bill split share message.
 */
export function formatSplitShareMessage(
  expense: { merchant: string; amount: number; paidByName?: string | null },
  splitResults: ParticipantResult[],
): string {
  const paidByLabel = expense.paidByName ? `Paid by ${expense.paidByName}` : 'Paid by Me';
  const lines: string[] = [
    `💸 *Bill Split — ${expense.merchant}*`,
    `Total: ₹${expense.amount.toFixed(2)} (${paidByLabel})`,
    '',
  ];

  for (const r of splitResults) {
    lines.push(`👤 *${r.name}*: ₹${r.finalTotal.toFixed(2)}`);
    for (const item of r.itemBreakdown) {
      lines.push(
        `   • ${item.item_name} (${item.shareQty}x) = ₹${item.amount.toFixed(2)}`,
      );
    }
    if (Math.abs(r.extraFeeShare) >= 0.01) {
      lines.push(
        `   ${r.extraFeeShare > 0 ? '+ Fees/Taxes' : '− Discount'}: ₹${Math.abs(r.extraFeeShare).toFixed(2)}`,
      );
    }
  }

  lines.push('', '🌴 _Split via Plutilya_');
  return lines.join('\n');
}

/**
 * Formats a polite WhatsApp/SMS reminder listing all friends' pending balances.
 */
export function formatAllDuesReminderMessage(
  dues: { friend_name: string; total_owed: number }[],
): string {
  const total = dues.reduce((sum, d) => sum + d.total_owed, 0);
  const lines: string[] = [
    'Hey squad! 👋 Quick Plutilya check-in on pending dues:',
    '',
  ];

  for (const d of dues) {
    lines.push(`• *${d.friend_name}*: ₹${d.total_owed.toFixed(2)}`);
  }

  lines.push('', `*Total Pending:* ₹${total.toFixed(2)}`, '🌴 _Sent via Plutilya_');
  return lines.join('\n');
}
