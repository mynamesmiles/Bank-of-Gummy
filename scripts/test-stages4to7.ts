import assert from 'node:assert/strict';
import fs from 'node:fs';
import { advanceBillDate, advanceMonthlyClamped } from '../src/lib/dates';
import { allowanceRuleTxId, billTxId, shopRefundTxId, shopTxId } from '../src/lib/ledgerLogic';
import {
  buildComingUpEvents,
  calculateGoalProgressPercent,
  calculateStarContractPayout,
  calculateStarGoodnessBonusPercent,
  computeDueAllowanceDates,
  computeDueBillDates,
  computeMiniBillPayment,
  DEFAULT_STAR_OPTIONS,
  describeAllowanceSchedule,
  formatMultiplier,
  getActiveFamilyParents,
  getBillStatus,
  getEffectiveAllowanceSchedules,
  getFamilyParents,
  getFamilyStarOptions,
  getSavingDisplayMultiplier,
  isChildEligibleForShopItem,
  isSafeImageUrl,
  isShopItemInStock,
  MODERN_SHOP_CATEGORIES,
  nextMonthlyDateOnOrAfter,
  nextWeekdayDateOnOrAfter,
  normalizeShopCategory,
} from '../src/lib/stage4to7Logic';
import { ChildProfile, MiniBill, StarSaving } from '../src/types';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  PASS  ${name}`);
}

console.log('Running Stage 1 (multi-parent) & Stages 4–7 verification suite...');

// --- Stage 1: Multi-parent helpers ---
check('Multi-parent legacy fallback returns single parent', () => {
  const parents = getFamilyParents({ parentDisplayName: 'Miles' });
  assert.equal(parents.length, 1);
  assert.equal(parents[0].id, 'parent');
  assert.equal(parents[0].displayName, 'Miles');
  assert.equal(parents[0].status, 'active');
});

check('Multi-parent active filter excludes archived parents but keeps at least one', () => {
  const active = getActiveFamilyParents({
    parentDisplayName: 'Miles',
    parents: [
      { id: 'parent', displayName: 'Miles', status: 'active' },
      { id: 'parent_2', displayName: 'Sarah', status: 'archived' },
    ],
  });
  assert.equal(active.length, 1);
  assert.equal(active[0].displayName, 'Miles');

  const fallback = getActiveFamilyParents({
    parentDisplayName: 'Miles',
    parents: [{ id: 'parent', displayName: 'Miles', status: 'archived' }],
  });
  assert.equal(fallback.length, 1);
});

// --- Stage 4: Mini-Bills ---
check('Monthly date clamping handles Jan 31 -> Feb 28 -> Mar 31 (non-leap)', () => {
  const feb = advanceMonthlyClamped('2027-01-31', 31);
  assert.equal(feb, '2027-02-28');
  const mar = advanceMonthlyClamped(feb, 31);
  assert.equal(mar, '2027-03-31');
  const apr = advanceMonthlyClamped(mar, 31);
  assert.equal(apr, '2027-04-30');
});

check('Monthly date clamping handles leap year Jan 31 -> Feb 29 -> Mar 31', () => {
  const feb = advanceBillDate('2028-01-31', 'Monthly', 31);
  assert.equal(feb, '2028-02-29');
  const mar = advanceBillDate(feb, 'Monthly', 31);
  assert.equal(mar, '2028-03-31');
});

check('Mini-Bill payment covers full, partial down to 0, and skipped_zero (no debt)', () => {
  const full = computeMiniBillPayment(20, 12);
  assert.equal(full.status, 'full');
  assert.equal(full.deductedCoins, 12);
  assert.equal(full.shortfallCoins, 0);
  assert.equal(full.balanceAfter, 8);

  const partial = computeMiniBillPayment(5, 12);
  assert.equal(partial.status, 'partial');
  assert.equal(partial.deductedCoins, 5);
  assert.equal(partial.shortfallCoins, 7);
  assert.equal(partial.balanceAfter, 0);

  const skipped = computeMiniBillPayment(0, 12);
  assert.equal(skipped.status, 'skipped_zero');
  assert.equal(skipped.deductedCoins, 0);
  assert.equal(skipped.shortfallCoins, 12);
  assert.equal(skipped.balanceAfter, 0);

  const zeroBill = computeMiniBillPayment(10, 0);
  assert.equal(zeroBill.status, 'full');
  assert.equal(zeroBill.deductedCoins, 0);
  assert.equal(zeroBill.balanceAfter, 10);
});

check('Mini-Bill due dates reject future bills and cap catch-up occurrences', () => {
  const future = computeDueBillDates('2027-02-01', 'Monthly', '2027-01-15', 1);
  assert.deepEqual(future.dueDates, []);
  assert.equal(future.nextAfter, '2027-02-01');

  const overdue = computeDueBillDates('2027-01-01', 'Weekly', '2027-01-15', undefined, 12);
  assert.deepEqual(overdue.dueDates, ['2027-01-01', '2027-01-08', '2027-01-15']);
  assert.equal(overdue.nextAfter, '2027-01-22');

  const idA = billTxId('bill_1', '2027-01-01');
  const idB = billTxId('bill_1', '2027-01-01');
  const idC = billTxId('bill_1', '2027-01-08');
  assert.equal(idA, idB);
  assert.notEqual(idA, idC);
});

check('Mini-Bill status helper preserves legacy active boolean', () => {
  assert.equal(getBillStatus({ active: true }), 'active');
  assert.equal(getBillStatus({ active: false }), 'paused');
  assert.equal(getBillStatus({ active: false, status: 'cancelled' }), 'cancelled');
  assert.equal(getBillStatus({ active: true, status: 'paused' }), 'paused');
});

// --- Stage 5: Multiple Allowances ---
check('Legacy single weekly allowance adapts cleanly when allowances array is absent', () => {
  const adapted = getEffectiveAllowanceSchedules({
    id: 'child_1',
    allowanceAmount: 10,
    allowanceDay: 'Sunday',
    nextAllowanceDate: '2027-01-03',
  });
  assert.equal(adapted.length, 1);
  assert.equal(adapted[0].isLegacyAdapter, true);
  assert.equal(adapted[0].cadence, 'Weekly');
  assert.equal(adapted[0].amountCoins, 10);
  assert.equal(describeAllowanceSchedule(adapted[0]), 'Weekly every Sunday');
});

check('Multiple allowances support weekly & monthly clamped schedules independently', () => {
  const explicit = getEffectiveAllowanceSchedules({
    id: 'child_1',
    allowanceAmount: 10,
    allowanceDay: 'Sunday',
    nextAllowanceDate: '2027-01-03',
    allowances: [
      {
        id: 'alw_wk',
        label: 'Sunday Pocket Money',
        amountCoins: 8,
        cadence: 'Weekly',
        weekday: 0,
        nextDueDate: '2027-01-03',
        status: 'active',
      },
      {
        id: 'alw_mo',
        label: 'Monthly Bonus',
        amountCoins: 20,
        cadence: 'Monthly',
        dayOfMonth: 31,
        nextDueDate: '2027-01-31',
        status: 'active',
      },
    ],
  });
  assert.equal(explicit.length, 2);
  assert.equal(describeAllowanceSchedule(explicit[1]), 'Monthly on day 31');

  const dueMonthly = computeDueAllowanceDates('2027-01-31', 'Monthly', '2027-02-28', 31);
  assert.deepEqual(dueMonthly.dueDates, ['2027-01-31', '2027-02-28']);
  assert.equal(dueMonthly.nextAfter, '2027-03-31');

  assert.equal(nextWeekdayDateOnOrAfter('2027-01-01', 0), '2027-01-03');
  assert.equal(nextMonthlyDateOnOrAfter('2027-02-10', 31), '2027-02-28');
  assert.notEqual(
    allowanceRuleTxId('c1', 'alw_wk', '2027-01-03'),
    allowanceRuleTxId('c1', 'alw_mo', '2027-01-03')
  );
});

// --- Stage 6: Star Savings ---
check('Star Savings multiplier payout has no compounding and no forced min-1 profit', () => {
  const flat = calculateStarContractPayout({ principalCoins: 10, multiplier: 1.0 });
  assert.equal(flat.baseProfitCoins, 0);
  assert.equal(flat.totalProfitCoins, 0);
  assert.equal(flat.totalPayoutCoins, 10);

  const grow = calculateStarContractPayout({ principalCoins: 100, multiplier: 1.15 });
  assert.equal(grow.baseProfitCoins, 15);
  assert.equal(grow.goodnessBonusPercent, 0);
  assert.equal(grow.goodnessBonusOnProfitCoins, 0);
  assert.equal(grow.totalPayoutCoins, 115);

  // Even small principal at 1.02x rounds to 0 profit (no forced min-1 profit)
  const tiny = calculateStarContractPayout({ principalCoins: 5, multiplier: 1.02 });
  assert.equal(tiny.baseProfitCoins, 0);
  assert.equal(tiny.totalPayoutCoins, 5);
  assert.equal(formatMultiplier(1.1), '1.1×');
});

check('Prepared Stage 8 Goodness hook matches scale (50=0%..100=10%) and is NOT auto-applied', () => {
  assert.equal(calculateStarGoodnessBonusPercent(null), 0);
  assert.equal(calculateStarGoodnessBonusPercent(50), 0);
  assert.equal(calculateStarGoodnessBonusPercent(60), 2);
  assert.equal(calculateStarGoodnessBonusPercent(70), 4);
  assert.equal(calculateStarGoodnessBonusPercent(80), 6);
  assert.equal(calculateStarGoodnessBonusPercent(90), 8);
  assert.equal(calculateStarGoodnessBonusPercent(100), 10);

  const stage8Preview = calculateStarContractPayout({
    principalCoins: 100,
    multiplier: 1.2,
    goodnessScoreAtMaturity: 100,
  });
  assert.equal(stage8Preview.baseProfitCoins, 20);
  assert.equal(stage8Preview.goodnessBonusOnProfitCoins, 2); // 10% of 20 profit ONLY
  assert.equal(stage8Preview.totalPayoutCoins, 122);

  assert.equal(getFamilyStarOptions({}).length, DEFAULT_STAR_OPTIONS.length);
  assert.equal(getSavingDisplayMultiplier({ baseRatePercent: 10 }), 1.1);
});

// --- Stage 7: Gummy Shop ---
check('Shop categories map legacy values cleanly to 4 new categories', () => {
  assert.equal(MODERN_SHOP_CATEGORIES.length, 4);
  assert.equal(normalizeShopCategory('Treat'), 'Little Treats');
  assert.equal(normalizeShopCategory('Toy'), 'Fun Stuff');
  assert.equal(normalizeShopCategory('Experience'), 'Big Adventures');
  assert.equal(normalizeShopCategory('Family Time'), 'Dream Rewards');
  assert.equal(normalizeShopCategory('Big Adventures'), 'Big Adventures');
});

check('Shop eligibility, stock, safe image URL, goal %, and refund ID work properly', () => {
  assert.equal(isChildEligibleForShopItem({}, 'c1'), true);
  assert.equal(isChildEligibleForShopItem({ eligibleChildIds: ['c1'] }, 'c1'), true);
  assert.equal(isChildEligibleForShopItem({ eligibleChildIds: ['c1'] }, 'c2'), false);

  assert.equal(isShopItemInStock({ quantityLimit: null, quantityRemaining: null }), true);
  assert.equal(isShopItemInStock({ quantityLimit: 3, quantityRemaining: 1 }), true);
  assert.equal(isShopItemInStock({ quantityLimit: 3, quantityRemaining: 0 }), false);

  assert.equal(isSafeImageUrl('https://example.com/pic.png'), true);
  assert.equal(isSafeImageUrl('http://example.com/pic.png'), true);
  assert.equal(isSafeImageUrl('/assets/item.png'), true);
  assert.equal(isSafeImageUrl('javascript:alert(1)'), false);

  assert.equal(calculateGoalProgressPercent(25, 100), 25);
  assert.equal(calculateGoalProgressPercent(150, 100), 100);
  assert.equal(calculateGoalProgressPercent(10, 0), 0);

  assert.ok(shopRefundTxId('req_abc').startsWith('shopref_'));
  assert.notEqual(shopRefundTxId('req_abc'), shopTxId('req_abc'));
});

// --- Coming Up integration ---
check('Coming Up filters allowances/bills to <=7 days, marks overdue awaiting parent, sorts by date', () => {
  const child = {
    id: 'c1',
    name: 'Morgan',
    age: 8,
    avatarColor: 'emerald',
    coinBalance: 50,
    goodnessScore: 50,
    allowanceAmount: 10,
    allowanceDay: 'Sunday',
    nextAllowanceDate: '2027-01-03', // 2 days away from 2027-01-01
    goalTitle: '',
    goalTargetCoins: 0,
    goalShopItemId: '',
  } as ChildProfile;

  const bills: MiniBill[] = [
    {
      id: 'b_soon',
      ownerId: 'u1',
      childId: 'c1',
      title: 'Overdue Bill',
      amountCoins: 5,
      cadence: 'Monthly',
      nextDueDate: '2026-12-30',
      active: true,
      status: 'active',
    },
    {
      id: 'b_far',
      ownerId: 'u1',
      childId: 'c1',
      title: 'Far Bill',
      amountCoins: 5,
      cadence: 'Monthly',
      nextDueDate: '2027-01-25',
      active: true,
      status: 'active',
    },
  ];

  const savings: StarSaving[] = [
    {
      id: 's1',
      ownerId: 'u1',
      childId: 'c1',
      label: 'Lego Star',
      principalCoins: 20,
      termDays: 14,
      baseRatePercent: 10,
      goodnessBonusPercent: 0,
      multiplier: 1.1,
      startDate: '2026-12-20',
      maturesDate: '2027-01-10',
      status: 'active',
    },
  ];

  const events = buildComingUpEvents({
    child,
    currencyName: 'Coins',
    bills,
    savings,
    adventures: [
      {
        id: 'a1',
        ownerId: 'u1',
        title: 'Park Picnic',
        description: '',
        scheduledDate: '2027-01-05',
        status: 'upcoming',
        favoriteChildIds: [],
      },
    ],
    today: '2027-01-01',
  });

  assert.equal(events.some((e) => e.title === 'Far Bill'), false);
  const overdue = events.find((e) => e.title === 'Overdue Bill');
  assert.ok(overdue);
  assert.equal(overdue.awaitingParentProcessing, true);
  assert.ok(overdue.detail.toLowerCase().includes('awaiting parent'));

  const dates = events.map((e) => e.date);
  const sorted = [...dates].sort();
  assert.deepEqual(dates, sorted);
});

// --- Firestore Rules structural checks (Emulator unavailable: Java not installed) ---
check('firestore.rules includes Stages 1-7 structural protections', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  assert.ok(rules.includes('parent_[a-zA-Z0-9_'), 'Multi-parent PIN credential match');
  assert.ok(rules.includes('starSavingOptions'), 'Family starSavingOptions validation');
  assert.ok(rules.includes('allowances'), 'Child allowances list validation');
  assert.ok(rules.includes('shopref_'), 'Shop refund tx enforcement');
  assert.ok(rules.includes('Little Treats'), 'New Shop category validation');
  assert.ok(rules.includes('Family Time'), 'Legacy Shop category preserved');
  assert.ok(rules.includes('cancelled'), 'Shop request & bill cancelled status');
  assert.ok(rules.includes('earlyBreakEnabled'), 'Star savings earlyBreakEnabled');
});

console.log(`\nALL ${passed} Stage 1 (multi-parent) & Stages 4–7 tests PASSED.`);
console.log('NOTE: Firestore Rules Emulator tests were skipped because Java is not installed in this container.');
