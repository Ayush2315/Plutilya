// ─── Pure TypeScript split calculation engine (zero UI deps) ─────────
import type { ReceiptItemPaymentInput } from '../db/itemPaymentsRepo';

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
  return paise / 100;
}

/**
 * Allocate whole paise by largest remainder, preferring ME when remainders tie.
 * Taking the floor first ensures a share can never go below zero.
 */
function apportionPaise(
  total: number,
  weights: { key: string; weight: number }[],
): Map<string, number> {
  const weightTotal = weights.reduce((sum, entry) => sum + entry.weight, 0);
  if (weightTotal === 0 || total === 0) return new Map();

  if (weights.every(({ weight }) => weight === weights[0].weight)) {
    const base = Math.floor(total / weights.length);
    let remaining = total % weights.length;
    const shares = new Map<string, number>();
    if (weights.some(({ key }) => key === 'ME') && remaining > 0) {
      shares.set('ME', base + 1);
      remaining--;
    }
    for (const { key } of weights) {
      if (shares.has(key)) continue;
      const extra = remaining > 0 && key !== 'ME' ? 1 : 0;
      shares.set(key, base + extra);
      remaining -= extra;
    }
    return shares;
  }

  const shares = weights.map(({ key, weight }) => {
    const exact = total * (weight / weightTotal);
    const paise = Math.floor(exact);
    return { key, paise, remainder: exact - paise };
  });
  const remainder = total - shares.reduce((sum, entry) => sum + entry.paise, 0);
  shares.sort((a, b) => b.remainder - a.remainder || Number(b.key === 'ME') - Number(a.key === 'ME'));
  for (const share of shares.slice(0, remainder)) share.paise += 1;
  return new Map(shares.map(({ key, paise }) => [key, paise]));
}

/** Distribute one saved share across its receipt lines without losing a paise. */
export function allocateShareToItems(result: ParticipantResult, fallbackItemId: number) {
  const lines = result.itemBreakdown;
  if (lines.length === 0) return [{ itemId: fallbackItemId, shareQty: 1, amount: result.finalTotal }];
  const shares = apportionPaise(toPaise(result.finalTotal), lines.map((line, index) => ({
    key: String(index),
    weight: result.itemSubtotal > 0 ? line.amount : 1,
  })));
  return lines.map((line, index) => ({ ...line, amount: fromPaise(shares.get(String(index)) ?? 0) }));
}

export function allocateReceiptPayments(
  items: SplitItem[],
  results: ParticipantResult[],
  payerFor: (itemId: number) => SplitParticipant,
  equalSplit: boolean,
): ReceiptItemPaymentInput[] {
  const positions = new Map(items.map(({ id }, index) => [id, index]));
  const equalBreakdown = equalSplit ? items.map((item) => ({
    itemId: item.id, item_name: item.item_name, shareQty: 1, amount: item.unit_price * item.quantity,
  })) : [];
  const subtotal = equalBreakdown.reduce((sum, line) => sum + line.amount, 0);

  return results.flatMap((person) => {
    if (person.finalTotal <= 0) return [];
    const result = equalSplit ? { ...person, itemBreakdown: equalBreakdown, itemSubtotal: subtotal } : person;
    return allocateShareToItems(result, 0).flatMap((line) => {
      const itemIndex = positions.get(line.itemId);
      if (itemIndex === undefined || line.amount <= 0) return [];
      const payer = payerFor(line.itemId);
      return [{
        item_index: itemIndex,
        payer_friend_id: payer.id === 'ME' ? null : payer.id,
        debtor_friend_id: person.participantId === 'ME' ? null : person.participantId,
        payer_label: payer.name,
        debtor_label: person.name,
        share_quantity: Math.max(line.shareQty, 1e-9),
        share_amount: line.amount,
      }];
    });
  });
}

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
        key: String(p.id),
        weight: itemAssign[String(p.id)] ?? 0,
      }))
      .filter((entry) => Number.isFinite(entry.weight) && entry.weight > 0);
    if (activeWeights.length === 0) continue;

    assignedTotalPaise += linePaise;
    const itemShares = apportionPaise(linePaise, activeWeights);
    for (const { key, weight } of activeWeights) {
      const paise = itemShares.get(key) ?? 0;
      participantPaiseSubs.set(key, (participantPaiseSubs.get(key) ?? 0) + paise);
      participantBreakdowns.get(key)?.push({
        itemId: item.id,
        item_name: item.item_name,
        shareQty: weight,
        amount: fromPaise(paise),
      });
    }
  }

  const unassignedPaise = Math.max(0, itemsTotalPaise - assignedTotalPaise);
  const isBalanced = unassignedPaise === 0 && assignedTotalPaise > 0;

  // A partial preview includes only the fees or discount attributable to assigned items.
  const targetTotalPaise = itemsTotalPaise === 0
    ? expensePaise
    : Math.round(expensePaise * (assignedTotalPaise / itemsTotalPaise));
  const finalShares = apportionPaise(
    targetTotalPaise,
    participants
      .map((p) => ({
        key: String(p.id),
        weight: itemsTotalPaise === 0 ? 1 : (participantPaiseSubs.get(String(p.id)) ?? 0),
      }))
      .filter(({ weight }) => weight > 0),
  );

  const results: ParticipantResult[] = participants.map((p) => {
    const key = String(p.id);
    const subPaise = participantPaiseSubs.get(key) ?? 0;
    const totalPaise = finalShares.get(key) ?? 0;
    return {
      participantId: p.id,
      name: p.name,
      itemSubtotal: fromPaise(subPaise),
      extraFeeShare: fromPaise(totalPaise - subPaise),
      finalTotal: fromPaise(totalPaise),
      itemBreakdown: participantBreakdowns.get(key) ?? [],
    };
  });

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
    'Here are the outstanding balances from our shared expenses in Plutilya.',
    '',
  ];

  for (const d of dues) {
    lines.push(`• *${d.friend_name}*: ₹${d.total_owed.toFixed(2)}`);
  }

  lines.push('', `*Total outstanding* ₹${total.toFixed(2)}`);
  return lines.join('\n');
}
