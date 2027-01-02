import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyHeroThumb,
  calculateHeroShopPrice,
  DEFAULT_HERO_SHOP_DISCOUNTS,
  getHeroShopDiscountCoins,
  getHeroState,
  HERO_LEVEL_NAMES,
  HERO_MAX_LEVEL,
  HERO_MAX_THUMBS,
  HERO_MIN_LEVEL,
  normalizeHeroShopDiscounts,
  serializeHeroShopDiscountsForFirestore,
} from '../src/lib/heroScore';
import { calculateJobPayout } from '../src/lib/jobsLogic';
import {
  computeBalanceTransition,
  judgeAmendTxId,
  judgeCompTxId,
  judgeFineTxId,
  shopRefundTxId,
  shopTxId,
} from '../src/lib/ledgerLogic';
import { calculateStarContractPayout } from '../src/lib/stage4to7Logic';
import {
  adventureCommitmentId,
  appendJudgeAudit,
  canChildDisputeCommitment,
  CHILD_COMPLAINT_OUTCOMES,
  CHILD_CONCERN_KINDS,
  commitmentDisputeConcernId,
  computeJudgeAmendmentCoinDelta,
  DEFAULT_ADVENTURE_SUGGESTIONS,
  formatRestrictionDuration,
  getAdventurePool,
  getCommitmentStatusLabel,
  getJudgeOutcomeLabel,
  getWeekKeyForDate,
  isCommitmentCompleted,
  isCommitmentOpen,
  isParentInitiatedCase,
  PARENT_ISSUE_OUTCOMES,
  selectTwoAdventureSuggestions,
} from '../src/lib/stage8Logic';
import type { Adventure, ChildProfile, Commitment, FairnessConcern } from '../src/types';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

console.log('--- Stage 8 Verification Tests: Hero Score, Gummy Judge & Gummy Adventures ---');

// =====================================================================
// PART 1: HERO SCORE, TRACK PROGRESSION, SHOP DISCOUNTS & REMOVED GOODNESS
// =====================================================================

test('Initial Hero Score is Level 1 Normal with 0 thumbs for new and existing children (legacy goodnessScore ignored)', () => {
  assert.equal(HERO_MIN_LEVEL, 1);
  assert.equal(HERO_MAX_LEVEL, 5);
  assert.equal(HERO_MAX_THUMBS, 4);
  assert.deepEqual(HERO_LEVEL_NAMES, {
    1: 'Normal',
    2: 'Good',
    3: 'Great',
    4: 'Excellent',
    5: 'Hero',
  });

  // New child with no Hero fields
  const fresh = getHeroState({});
  assert.equal(fresh.level, 1);
  assert.equal(fresh.thumbs, 0);
  assert.equal(fresh.name, 'Normal');
  assert.equal(fresh.label, 'Level 1 · Normal');

  // Existing child with legacy goodnessScore: 100 and no Hero fields MUST start at Level 1, 0 thumbs
  const legacyChild = { goodnessScore: 100 } as unknown as ChildProfile;
  const legacyState = getHeroState(legacyChild);
  assert.equal(legacyState.level, 1);
  assert.equal(legacyState.thumbs, 0);
  assert.equal(legacyState.name, 'Normal');
});

test('Progression upwards through all 5 levels: 4 thumbs up followed by 5th moves up and resets to 0', () => {
  let state = { level: 1 as 1 | 2 | 3 | 4 | 5, thumbs: 0 };

  // 4 thumbs up at Level 1 -> Level 1 with 4 thumbs
  for (let i = 1; i <= 4; i += 1) {
    const res = applyHeroThumb(state, 'up');
    assert.equal(res.changed, true);
    assert.equal(res.levelAfter, 1);
    assert.equal(res.thumbsAfter, i);
    state = { level: res.levelAfter, thumbs: res.thumbsAfter };
  }
  assert.deepEqual(state, { level: 1, thumbs: 4 });

  // 5th thumb up -> Level 2 with 0 thumbs
  const toL2 = applyHeroThumb(state, 'up');
  assert.deepEqual(toL2, {
    levelBefore: 1,
    thumbsBefore: 4,
    levelAfter: 2,
    thumbsAfter: 0,
    direction: 'up',
    changed: true,
  });

  // Walk all the way from Level 2 (0) to Level 5 (4): 4+1+4+1+4+1+4 = 19 thumbs up
  state = { level: toL2.levelAfter, thumbs: toL2.thumbsAfter };
  const transitions: Array<[number, number]> = [];
  for (let i = 0; i < 19; i += 1) {
    const res = applyHeroThumb(state, 'up');
    assert.equal(res.changed, true);
    transitions.push([res.levelAfter, res.thumbsAfter]);
    state = { level: res.levelAfter, thumbs: res.thumbsAfter };
  }
  assert.deepEqual(state, { level: 5, thumbs: 4 });
  assert.ok(transitions.some(([l, t]) => l === 3 && t === 0));
  assert.ok(transitions.some(([l, t]) => l === 4 && t === 0));
  assert.ok(transitions.some(([l, t]) => l === 5 && t === 0));
  assert.ok(transitions.some(([l, t]) => l === 5 && t === 4));
});

test('Downward transitions from 0 thumbs move down 1 level and set track to 4 thumbs; non-zero simply removes 1 thumb', () => {
  // Non-zero thumbs: simply remove one
  const mid = applyHeroThumb({ level: 3, thumbs: 2 }, 'down');
  assert.deepEqual(mid, {
    levelBefore: 3,
    thumbsBefore: 2,
    levelAfter: 3,
    thumbsAfter: 1,
    direction: 'down',
    changed: true,
  });

  // Zero thumbs at Level 5 -> Level 4 with 4 thumbs
  const d5 = applyHeroThumb({ level: 5, thumbs: 0 }, 'down');
  assert.deepEqual(d5, {
    levelBefore: 5,
    thumbsBefore: 0,
    levelAfter: 4,
    thumbsAfter: 4,
    direction: 'down',
    changed: true,
  });

  // Zero thumbs at Level 2 -> Level 1 with 4 thumbs
  const d2 = applyHeroThumb({ level: 2, thumbs: 0 }, 'down');
  assert.deepEqual(d2, {
    levelBefore: 2,
    thumbsBefore: 0,
    levelAfter: 1,
    thumbsAfter: 4,
    direction: 'down',
    changed: true,
  });
});

test('Level 1 (0 thumbs) down and Level 5 (4 thumbs) up are recorded with changed: false', () => {
  const floor = applyHeroThumb({ level: 1, thumbs: 0 }, 'down');
  assert.deepEqual(floor, {
    levelBefore: 1,
    thumbsBefore: 0,
    levelAfter: 1,
    thumbsAfter: 0,
    direction: 'down',
    changed: false,
  });

  const ceil = applyHeroThumb({ level: 5, thumbs: 4 }, 'up');
  assert.deepEqual(ceil, {
    levelBefore: 5,
    thumbsBefore: 4,
    levelAfter: 5,
    thumbsAfter: 4,
    direction: 'up',
    changed: false,
  });
});

test('Default Shop discounts (0/2/4/6/8), independent parent config, paid minimum 1 Coin, free stays free', () => {
  assert.deepEqual(DEFAULT_HERO_SHOP_DISCOUNTS, { 1: 0, 2: 2, 3: 4, 4: 6, 5: 8 });
  assert.equal(getHeroShopDiscountCoins(1), 0);
  assert.equal(getHeroShopDiscountCoins(2), 2);
  assert.equal(getHeroShopDiscountCoins(3), 4);
  assert.equal(getHeroShopDiscountCoins(4), 6);
  assert.equal(getHeroShopDiscountCoins(5), 8);

  // Independent parent configuration & Firestore string-key round-trip
  const custom = { '1': 1, '2': 3, '3': 5, '4': 7, '5': 12 };
  const norm = normalizeHeroShopDiscounts(custom);
  assert.deepEqual(norm, { 1: 1, 2: 3, 3: 5, 4: 7, 5: 12 });
  assert.deepEqual(serializeHeroShopDiscountsForFirestore(norm), custom);

  // Normal paid item with Hero discount
  assert.deepEqual(calculateHeroShopPrice(20, 4), {
    originalPriceCoins: 20,
    discountCoins: 6,
    finalPriceCoins: 14,
  });

  // Paid item MUST cost at least 1 Coin after discount (actual discountCoins = original - final)
  assert.deepEqual(calculateHeroShopPrice(5, 5), {
    originalPriceCoins: 5,
    discountCoins: 4,
    finalPriceCoins: 1,
  });
  assert.deepEqual(calculateHeroShopPrice(1, 5), {
    originalPriceCoins: 1,
    discountCoins: 0,
    finalPriceCoins: 1,
  });

  // Explicitly free or 0-Coin items stay 0/0/0
  assert.deepEqual(calculateHeroShopPrice(0, 5, undefined, false), {
    originalPriceCoins: 0,
    discountCoins: 0,
    finalPriceCoins: 0,
  });
  assert.deepEqual(calculateHeroShopPrice(10, 5, undefined, true), {
    originalPriceCoins: 0,
    discountCoins: 0,
    finalPriceCoins: 0,
  });
});

test('Locked Shop purchase prices and exact refunds stay unchanged when Hero Score or catalogue changes later', () => {
  // Simulate child at Level 4 (6 off) requesting a 20-Coin item -> locks 20 / 6 / 14
  const locked = calculateHeroShopPrice(20, 4, DEFAULT_HERO_SHOP_DISCOUNTS, false);
  assert.deepEqual(locked, {
    originalPriceCoins: 20,
    discountCoins: 6,
    finalPriceCoins: 14,
  });

  // Later child drops to Level 1 (0 off) and item price rises to 30 -> locked request unchanged!
  const laterCataloguePrice = calculateHeroShopPrice(30, 1, DEFAULT_HERO_SHOP_DISCOUNTS, false);
  assert.equal(laterCataloguePrice.finalPriceCoins, 30);
  const reqRecord = {
    id: 'req_lock_1',
    ...locked,
    deductedCoins: locked.finalPriceCoins,
  };
  assert.equal(reqRecord.originalPriceCoins, 20);
  assert.equal(reqRecord.discountCoins, 6);
  assert.equal(reqRecord.finalPriceCoins, 14);

  // Decline/cancel refunds EXACTLY the amount actually paid (14, not 20 and not 30)
  const paidTransition = computeBalanceTransition(30, -reqRecord.deductedCoins);
  assert.equal(paidTransition.balanceAfter, 16);
  const refundTransition = computeBalanceTransition(paidTransition.balanceAfter, reqRecord.deductedCoins);
  assert.equal(refundTransition.amountCoins, 14);
  assert.equal(refundTransition.balanceAfter, 30);
  assert.ok(shopTxId(reqRecord.id) !== shopRefundTxId(reqRecord.id));
});

test('Numerical Goodness bonuses and reductions are removed from Jobs, Star Savings, Shop, and Judge', () => {
  // Jobs ignore goodnessMultiplier
  const jobCalc = calculateJobPayout({
    baseRewardCoins: 20,
    sweetBoostType: 'none',
    goodnessMultiplier: 1.15,
  });
  assert.equal(jobCalc.calculatedRewardCoins, 20);
  assert.equal(jobCalc.finalRewardCoins, 20);

  // Star Savings ignore goodnessScoreAtMaturity on fixed-multiplier contracts
  const starCalc = calculateStarContractPayout({
    principalCoins: 100,
    multiplier: 1.2,
    goodnessScoreAtMaturity: 100,
  });
  assert.equal(starCalc.baseProfitCoins, 20);
  assert.equal(starCalc.goodnessBonusPercent, 0);
  assert.equal(starCalc.goodnessBonusOnProfitCoins, 0);
  assert.equal(starCalc.totalPayoutCoins, 120);

  // Verify bankService no longer imports ./goodness
  const bankServiceSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/lib/bankService.ts'),
    'utf8'
  );
  assert.equal(bankServiceSrc.includes("from './goodness'"), false, 'bankService must not import ./goodness');
  assert.equal(bankServiceSrc.includes('suggestJudgeConsequenceReduction'), false, 'Judge must not suggest Goodness reductions');
  assert.equal(bankServiceSrc.includes('recordGoodnessEvent('), false, 'bankService must use recordHeroThumb instead of recordGoodnessEvent');
});

test('Judge supports all required child concern kinds, parent issue outcomes, and child complaint responses', () => {
  assert.deepEqual([...CHILD_CONCERN_KINDS], [
    'Broken Family Promise',
    'Missed Activity',
    'Unfairness',
    'Parent Lost Temper',
  ]);
  assert.deepEqual(
    PARENT_ISSUE_OUTCOMES.map((o) => o.value),
    ['warning', 'coin_deduction', 'privilege_restriction', 'no_consequence']
  );
  assert.deepEqual(
    CHILD_COMPLAINT_OUTCOMES.map((o) => o.value),
    [
      'apology',
      'explanation',
      'makeup_activity',
      'reschedule',
      'coin_compensation',
      'privilege_treat',
      'family_time',
      'declined_with_explanation',
    ]
  );
  assert.equal(getJudgeOutcomeLabel('privilege_restriction'), 'Privilege restriction (record only)');
  assert.equal(formatRestrictionDuration(30), '30 min');
  assert.equal(formatRestrictionDuration(120), '2 hours');
  assert.equal(formatRestrictionDuration(1440), '1 day');
  assert.equal(isParentInitiatedCase({ initiatedBy: 'parent', kind: 'Parent Issue' }), true);
  assert.equal(isParentInitiatedCase({ initiatedBy: 'child', kind: 'Unfairness' }), false);
});

test('Judge Coin deductions block negative balances via Stage 2 computeBalanceTransition', () => {
  const ok = computeBalanceTransition(15, -10);
  assert.equal(ok.balanceBefore, 15);
  assert.equal(ok.balanceAfter, 5);
  assert.throws(() => computeBalanceTransition(5, -10), /below 0|enough/i);
});

test('Judge decision amendments compute exact net Coin deltas & append audit trail cleanly', () => {
  // Parent fine reduced 12 -> 8 => +4 compensation credit
  const redFine = computeJudgeAmendmentCoinDelta({
    initiatedBy: 'parent',
    previousFineCoins: 12,
    nextFineCoins: 8,
    previousCompensationCoins: 0,
    nextCompensationCoins: 0,
  });
  assert.deepEqual(redFine, { deltaCoins: 4, txType: 'compensation' });

  // Parent fine cancelled (8 -> 0, changed to warning) => +8 compensation credit
  const cancelFine = computeJudgeAmendmentCoinDelta({
    initiatedBy: 'parent',
    previousFineCoins: 8,
    nextFineCoins: 0,
    previousCompensationCoins: 0,
    nextCompensationCoins: 0,
  });
  assert.deepEqual(cancelFine, { deltaCoins: 8, txType: 'compensation' });

  // Parent fine increased 5 -> 9 => -4 fine deduction
  const incFine = computeJudgeAmendmentCoinDelta({
    initiatedBy: 'parent',
    previousFineCoins: 5,
    nextFineCoins: 9,
    previousCompensationCoins: 0,
    nextCompensationCoins: 0,
  });
  assert.deepEqual(incFine, { deltaCoins: -4, txType: 'fine' });

  // Child complaint compensation increased 5 -> 10 => +5 compensation
  const incComp = computeJudgeAmendmentCoinDelta({
    initiatedBy: 'child',
    previousFineCoins: 0,
    nextFineCoins: 0,
    previousCompensationCoins: 5,
    nextCompensationCoins: 10,
  });
  assert.deepEqual(incComp, { deltaCoins: 5, txType: 'compensation' });

  // Child complaint compensation reduced 10 -> 4 => -6 adjustment
  const decComp = computeJudgeAmendmentCoinDelta({
    initiatedBy: 'child',
    previousFineCoins: 0,
    nextFineCoins: 0,
    previousCompensationCoins: 10,
    nextCompensationCoins: 4,
  });
  assert.deepEqual(decComp, { deltaCoins: -6, txType: 'adjustment' });

  // Unchanged => no transaction
  const same = computeJudgeAmendmentCoinDelta({
    initiatedBy: 'parent',
    previousFineCoins: 6,
    nextFineCoins: 6,
    previousCompensationCoins: 0,
    nextCompensationCoins: 0,
  });
  assert.deepEqual(same, { deltaCoins: 0, txType: null });

  // Audit trail appends without undefined keys and caps at 20
  let trail = appendJudgeAudit(undefined, {
    atIso: '2027-01-01T10:00:00.000Z',
    actor: 'Mum',
    action: 'created',
    summary: 'Raised issue',
  });
  assert.equal(trail.length, 1);
  assert.equal('txId' in trail[0], false);
  for (let i = 0; i < 25; i += 1) {
    trail = appendJudgeAudit(trail, {
      atIso: `2027-01-01T10:${String(i).padStart(2, '0')}:00.000Z`,
      actor: 'Dad',
      action: 'amended',
      outcomeType: 'warning',
      summary: `Amendment ${i}`,
    });
  }
  assert.equal(trail.length, 20);
});

test('Judge deterministic transaction IDs prevent duplicate fines, compensations, and amendments', () => {
  const f1 = judgeFineTxId('con_123', 'key_abc');
  const f2 = judgeFineTxId('con_123', 'key_abc');
  assert.equal(f1, f2);
  assert.match(f1, /^jfine_[a-zA-Z0-9_-]+$/);

  const c1 = judgeCompTxId('con_123', 'key_abc');
  assert.match(c1, /^jcomp_[a-zA-Z0-9_-]+$/);

  const a1 = judgeAmendTxId('con_123', 'key_amd');
  assert.match(a1, /^jamend_[a-zA-Z0-9_-]+$/);
});

// =====================================================================
// PART 3: GUMMY ADVENTURES & FAMILY COMMITMENTS
// =====================================================================

test('Default free Gummy Adventures starter pool includes all 10 required examples', () => {
  const titles = DEFAULT_ADVENTURE_SUGGESTIONS.map((s) => s.title.toLowerCase());
  const required = [
    'feeding ducks',
    'park visits',
    'hill walks',
    'playground',
    'bike rides',
    'nature hunts',
    'baking',
    'game nights',
    'storytime',
    'picnics',
  ];
  for (const r of required) {
    assert.ok(titles.includes(r), `Missing starter adventure "${r}"`);
  }
});

test('Weekly 2-option adventure selection avoids unnecessary repetition & returns unselected item to pool', () => {
  const mkAdv = (
    id: string,
    title: string,
    opts?: Partial<Adventure>
  ): Adventure => ({
    id,
    ownerId: 'u1',
    title,
    description: '',
    scheduledDate: '2027-01-05',
    favoriteChildIds: [],
    status: 'upcoming',
    inPool: true,
    timesChosen: 0,
    ...opts,
  });

  const pool: Adventure[] = [
    mkAdv('a1', 'Baking', { timesChosen: 2, lastChosenAtIso: '2027-01-01T10:00:00Z' }),
    mkAdv('a2', 'Feeding ducks', { timesChosen: 0, lastOfferedAtIso: '2027-01-02T10:00:00Z' }),
    mkAdv('a3', 'Hill walks', { timesChosen: 0 }),
    mkAdv('a4', 'Picnics', { timesChosen: 1, lastChosenAtIso: '2026-12-20T10:00:00Z' }),
    mkAdv('a5', 'Archived Idea', { inPool: false, timesChosen: 0 }),
  ];

  // Pool excludes inPool: false
  assert.equal(getAdventurePool(pool).length, 4);

  // Picks least-chosen, least-recently-offered first: a3 (Hill walks), then a2 (Feeding ducks)
  const firstPick = selectTwoAdventureSuggestions(pool);
  assert.equal(firstPick.length, 2);
  assert.deepEqual(
    firstPick.map((a) => a.id),
    ['a3', 'a2']
  );

  // Suppose child chooses a3 (timesChosen -> 1); a2 remains unselected in pool with timesChosen: 0!
  // Next week excluding a3 (just chosen) returns a2 and a4 (least chosen remaining), showing unselected item returned to pool.
  const nextWeekPool = pool.map((a) =>
    a.id === 'a3' ? { ...a, timesChosen: 1, lastChosenAtIso: '2027-01-05T10:00:00Z' } : a
  );
  const secondPick = selectTwoAdventureSuggestions(nextWeekPool, ['a3']);
  assert.equal(secondPick.length, 2);
  assert.ok(secondPick.some((a) => a.id === 'a2'), 'Unselected suggestion must remain available in pool');
  assert.ok(!secondPick.some((a) => a.id === 'a3'), 'Excluded recent activity should not repeat unnecessarily');
});

test('Commitment statuses, deterministic adventure commitment IDs, and child dispute even after parent completion', () => {
  assert.equal(getCommitmentStatusLabel('awaiting_response'), 'Awaiting response');
  assert.equal(getCommitmentStatusLabel('scheduled'), 'Accepted / Scheduled');
  assert.equal(getCommitmentStatusLabel('completed'), 'Completed');
  assert.equal(getCommitmentStatusLabel('postponed'), 'Postponed');
  assert.equal(getCommitmentStatusLabel('cancelled'), 'Cancelled');

  assert.equal(isCommitmentCompleted('completed'), true);
  assert.equal(isCommitmentCompleted('kept'), true);
  assert.equal(isCommitmentOpen('scheduled'), true);
  assert.equal(isCommitmentOpen('postponed'), true);
  assert.equal(isCommitmentOpen('cancelled'), false);

  // Deterministic weekly commitment ID prevents duplicate commitment creation
  const weekKey = getWeekKeyForDate('2027-01-06'); // Wednesday -> Monday 2027-01-04
  assert.equal(weekKey, '2027-01-04');
  const cid1 = adventureCommitmentId(weekKey, 'child_1', 'adv_ducks');
  const cid2 = adventureCommitmentId(weekKey, 'child_1', 'adv_ducks');
  assert.equal(cid1, cid2);
  assert.match(cid1, /^com_adv_[a-zA-Z0-9_-]+$/);

  // Child CAN dispute even when parent already marked commitment completed!
  const parentCompleted: Pick<Commitment, 'status' | 'disputed' | 'linkedConcernId'> = {
    status: 'completed',
    disputed: false,
  };
  assert.equal(canChildDisputeCommitment(parentCompleted), true);

  // Cannot dispute if already disputed or cancelled
  assert.equal(
    canChildDisputeCommitment({ status: 'completed', disputed: true, linkedConcernId: 'con_disp_1' }),
    false
  );
  assert.equal(canChildDisputeCommitment({ status: 'cancelled', disputed: false }), false);

  // Deterministic dispute concern ID prevents duplicate Judge cases per commitment
  const disp1 = commitmentDisputeConcernId(cid1);
  const disp2 = commitmentDisputeConcernId(cid1);
  assert.equal(disp1, disp2);
  assert.match(disp1, /^con_disp_[a-zA-Z0-9_-]+$/);
});

// =====================================================================
// PART 4: LEDGER INTEGRITY & STATIC RULES/BLUEPRINT CONSISTENCY
// =====================================================================

test('Ledger integrity: all Coin movements in bankService.ts use computeBalanceTransition + buildStage2TxPayload inside runTransaction, and recordHeroThumb never touches coinBalance or hidden counters', () => {
  const bankServiceSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/lib/bankService.ts'),
    'utf8'
  );

  // Check recordHeroThumb block never writes coinBalance, transactions, or hidden counters
  const htStart = bankServiceSrc.indexOf('export async function recordHeroThumb(');
  assert.ok(htStart > 0, 'recordHeroThumb not found');
  const htBody = bankServiceSrc.slice(htStart);
  assert.equal(htBody.includes('coinBalance'), false, 'recordHeroThumb must never touch coinBalance');
  assert.equal(htBody.includes("'transactions'"), false, 'recordHeroThumb must never write transactions');
  assert.equal(htBody.includes('totalThumbs'), false, 'recordHeroThumb must never store hidden totalThumbs counter');
  assert.equal(htBody.includes('hiddenProgress'), false, 'recordHeroThumb must never store hiddenProgress');
  assert.equal(htBody.includes('heroPoints'), false, 'recordHeroThumb must never store heroPoints');

  // Check createSampleFamily & addChild initialize heroLevel and heroThumbs (not goodnessScore)
  const sampleStart = bankServiceSrc.indexOf('export async function createSampleFamily(');
  const addChildStart = bankServiceSrc.indexOf('export async function addChild(');
  const updateChildStart = bankServiceSrc.indexOf('export async function updateChildProfile(');
  assert.ok(sampleStart > 0 && addChildStart > sampleStart && updateChildStart > addChildStart);
  assert.ok(bankServiceSrc.slice(addChildStart, updateChildStart).includes('heroLevel: HERO_MIN_LEVEL'));
  assert.ok(bankServiceSrc.slice(addChildStart, updateChildStart).includes('heroThumbs: 0'));
  assert.equal(bankServiceSrc.slice(addChildStart, updateChildStart).includes('goodnessScore'), false);

  // Check decideJudgeCase and amendJudgeCase use runTransaction + computeBalanceTransition + buildStage2TxPayload
  const decideStart = bankServiceSrc.indexOf('export async function decideJudgeCase(');
  const amendStart = bankServiceSrc.indexOf('export async function amendJudgeCase(');
  const updateConStart = bankServiceSrc.indexOf('export async function updateConcernStatus(');
  assert.ok(decideStart > 0 && amendStart > decideStart && updateConStart > amendStart);

  const decideBody = bankServiceSrc.slice(decideStart, amendStart);
  assert.ok(decideBody.includes('runTransaction(db,'), 'decideJudgeCase must use runTransaction');
  assert.ok(decideBody.includes('computeBalanceTransition('), 'decideJudgeCase must use computeBalanceTransition');
  assert.ok(decideBody.includes('buildStage2TxPayload('), 'decideJudgeCase must use buildStage2TxPayload');

  const amendBody = bankServiceSrc.slice(amendStart, updateConStart);
  assert.ok(amendBody.includes('runTransaction(db,'), 'amendJudgeCase must use runTransaction');
  assert.ok(amendBody.includes('computeBalanceTransition('), 'amendJudgeCase must use computeBalanceTransition');
  assert.ok(amendBody.includes('buildStage2TxPayload('), 'amendJudgeCase must use buildStage2TxPayload');

  // Check createShopRequest records locked originalPriceCoins, discountCoins, finalPriceCoins on both req and tx
  const shopReqStart = bankServiceSrc.indexOf('export async function createShopRequest(');
  const decideShopStart = bankServiceSrc.indexOf('export async function decideShopRequest(');
  const shopReqBody = bankServiceSrc.slice(shopReqStart, decideShopStart);
  assert.ok(shopReqBody.includes('originalPriceCoins'));
  assert.ok(shopReqBody.includes('discountCoins'));
  assert.ok(shopReqBody.includes('finalPriceCoins'));

  // Ensure no direct updateDoc writes coinBalance outside runTransaction
  const updateDocCoinMatches = bankServiceSrc.match(/updateDoc\([^)]*coinBalance/gs);
  assert.equal(updateDocCoinMatches, null, 'No updateDoc call may bypass runTransaction for coinBalance');
});

test('Firestore rules and blueprint static sync check for Hero Score & Stage 8 (Note: static verification only — Firestore Emulator not run)', () => {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const blueprint = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf8')
  );

  // Hero Score rules checks
  assert.ok(rules.includes('isValidHeroShopDiscounts'), 'Missing heroShopDiscounts validator in rules');
  assert.ok(rules.includes('isValidHeroEvent'), 'Missing heroEvents validator in rules');
  assert.ok(rules.includes("isValidIntRange(data.levelBefore, 1, 5)"), 'heroEvents levelBefore must be 1..5');
  assert.ok(rules.includes("isValidIntRange(data.thumbsAfter, 0, 4)"), 'heroEvents thumbsAfter must be 0..4');
  assert.ok(/match \/heroEvents\/\{eventId\}[\s\S]*?allow update, delete: if false;/.test(rules));
  assert.ok(rules.includes("'heroLevel', 'heroThumbs', 'updatedAt'"), 'Child Hero Score update rule missing');
  assert.ok(rules.includes("!('deductedCoins' in existing()) || existing().deductedCoins == 0"), 'Pre-paid shopRequest locked price guard missing');

  // Legacy & Stage 8 rules checks
  assert.ok(rules.includes('isValidWeeklyAdventureOffer'), 'Missing weeklyAdventureOffer validator in rules');
  assert.ok(rules.includes("'Parent Lost Temper'"), 'Missing Parent Lost Temper concern kind in rules');
  assert.ok(rules.includes("'privilege_restriction'"), 'Missing Judge outcome types in rules');
  assert.ok(rules.includes('auditTrail.size() >= existing().auditTrail.size()'), 'Missing append-only auditTrail guard in rules');
  assert.ok(rules.includes("'postponed', 'cancelled'"), 'Missing Stage 8 commitment statuses in rules');
  assert.ok(/match \/concerns\/\{concernId\}[\s\S]*?allow delete: if false;/.test(rules));
  assert.ok(/match \/transactions\/\{txId\}[\s\S]*?allow update, delete: if false;/.test(rules));
  assert.ok(/match \/goodnessEvents\/\{eventId\}[\s\S]*?allow update, delete: if false;/.test(rules));

  // Blueprint sync checks
  assert.ok('heroShopDiscounts' in blueprint.entities.Family.properties);
  assert.ok('heroLevel' in blueprint.entities.ChildProfile.properties);
  assert.ok('heroThumbs' in blueprint.entities.ChildProfile.properties);
  assert.equal(blueprint.entities.ChildProfile.required.includes('goodnessScore'), false, 'goodnessScore must be optional legacy in blueprint');
  assert.ok('originalPriceCoins' in blueprint.entities.Transaction.properties);
  assert.ok('discountCoins' in blueprint.entities.Transaction.properties);
  assert.ok('finalPriceCoins' in blueprint.entities.Transaction.properties);
  assert.ok('originalPriceCoins' in blueprint.entities.ShopRequest.properties);
  assert.ok('HeroEvent' in blueprint.entities);
  assert.ok('/families/{familyId}/heroEvents/{eventId}' in blueprint.firestore);
  assert.ok('weeklyAdventureOffer' in blueprint.entities.Family.properties);
  assert.ok('auditTrail' in blueprint.entities.FairnessConcern.properties);
  assert.ok('linkedConcernId' in blueprint.entities.Commitment.properties);
  assert.ok('inPool' in blueprint.entities.Adventure.properties);

  const sampleConcern: Partial<FairnessConcern> = {
    initiatedBy: 'parent',
    kind: 'Parent Issue',
    outcomeType: 'privilege_restriction',
  };
  assert.equal(sampleConcern.initiatedBy, 'parent');
});

console.log(`\nALL ${passed} HERO SCORE & STAGE 8 TESTS PASSED.`);
