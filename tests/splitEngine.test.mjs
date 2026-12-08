import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateItemizedSplitDetailed } from '../src/services/splitEngine.ts';
import { normalizeIndianMobile, usernameIdentity } from '../src/utils/authValidation.ts';

test('a ₹150 bill split across three people gives me ₹50', () => {
  const split = calculateItemizedSplitDetailed({
    expenseTotal: 150,
    items: [{ id: 1, item_name: 'Lunch', unit_price: 150, quantity: 1 }],
    participants: [{ id: 'ME', name: 'Me' }, { id: 2, name: 'Al' }, { id: 3, name: 'Bo' }],
    assignments: { 1: { ME: 1, 2: 1, 3: 1 } },
  });
  assert.deepEqual(split.results.map(({ finalTotal }) => finalTotal), [50, 50, 50]);
});

test('identity keys ignore handle case, separators and equivalent mobile formatting', () => {
  assert.equal(usernameIdentity(' @Ali_Ce '), usernameIdentity('alice'));
  assert.equal(normalizeIndianMobile('+91 (98765) 43210'), normalizeIndianMobile('09876543210'));
  assert.equal(normalizeIndianMobile('98765'), null);
});

const participants = [
  { id: 'ME', name: 'Me' },
  ...Array.from({ length: 5 }, (_, id) => ({ id, name: `Friend ${id}` })),
];
const everyone = Object.fromEntries(participants.map(({ id }) => [id, 1]));
const paise = (amount) => Math.round(amount * 100);

test('rounding never creates a negative or extra paise for tiny shares', () => {
  for (let line = 1; line <= 20; line++) {
    for (let total = 0; total <= 30; total++) {
      const split = calculateItemizedSplitDetailed({
        expenseTotal: total / 100,
        items: [{ id: 1, item_name: 'Item', unit_price: line / 100, quantity: 1 }],
        participants,
        assignments: { 1: everyone },
      });
      assert.equal(split.isBalanced, true);
      assert.equal(split.results.reduce((sum, share) => sum + paise(share.finalTotal), 0), total);
      assert.equal(split.results.reduce((sum, share) => sum + paise(share.itemSubtotal), 0), line);
      for (const share of split.results) {
        assert.ok(share.finalTotal >= 0 && share.itemSubtotal >= 0);
        assert.equal(paise(share.finalTotal), paise(share.itemSubtotal) + paise(share.extraFeeShare));
      }
    }
  }
});

test('partial previews allocate only the assigned portion of a discounted bill', () => {
  const split = calculateItemizedSplitDetailed({
    expenseTotal: 50,
    items: [
      { id: 1, item_name: 'First item', unit_price: 20, quantity: 1 },
      { id: 2, item_name: 'Unassigned item', unit_price: 80, quantity: 1 },
    ],
    participants,
    assignments: { 1: { 0: 1 } },
  });
  assert.equal(split.isBalanced, false);
  assert.equal(split.results.find(({ participantId }) => participantId === 0).finalTotal, 10);
  assert.equal(split.results.find(({ participantId }) => participantId === 'ME').finalTotal, 0);
});

test('unitemized totals split evenly with deterministic paise rounding', () => {
  const split = calculateItemizedSplitDetailed({
    expenseTotal: 0.03,
    items: [],
    participants,
    assignments: {},
  });
  assert.equal(split.isBalanced, true);
  assert.deepEqual(split.results.map(({ finalTotal }) => paise(finalTotal)), [1, 1, 1, 0, 0, 0]);
});
