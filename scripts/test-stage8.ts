import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyGoodnessDelta,
  applyJobBonus,
  applyShopDiscount,
  clampGoodnessScore,
  getGoodnessBenefits,
  getJobGoodnessBonusPercent,
  getJobGoodnessMultiplier,
  getJudgeSuggestedReductionPercent,
  getShopGoodnessDiscountPercent,
  getStarGoodnessBonusPercent,
  GOODNESS_DEFAULT,
  GOODNESS_MAX,
  GOODNESS_MIN,
  suggestJudgeConsequenceReduction,
} from '../src/lib/goodness';
import { calculateJobPayout } from '../src/lib/jobsLogic';
import {
  computeBalanceTransition,
  judgeAmendTxId,
  judgeCompTxId,
  judgeFineTxId,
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
  GOODNESS_POSITIVE_CATEGORIES,
  isCommitmentCompleted,
  isCommitmentOpen,
  isParentInitiatedCase,
  PARENT_ISSUE_OUTCOMES,
  selectTwoAdventureSuggestions,
} from '../src/lib/stage8Logic';
import type { Adventure, Commitment, FairnessConcern } from '../src/types';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

console.log('--- Stage 8 Verification Tests: Goodness, Gummy Judge & Gummy Adventures ---');

// =====================================================================
// PART 1: GOODNESS CALCULATIONS, BOUNDARIES & BENEFITS
// =====================================================================

test('Goodness constants and clamping strictly enforce 50..100 (default 50)', () => {
  assert.equal(GOODNESS_DEFAULT, 50);
  assert.equal(GOODNESS_MIN, 50);
  assert.equal(GOODNESS_MAX, 100);
  assert.equal(clampGoodnessScore(0), 50);
  assert.equal(clampGoodnessScore(-15), 50);
  assert.equal(clampGoodnessScore(49), 50);
  assert.equal(clampGoodnessScore(50), 50);
  assert.equal(clampGoodnessScore(75.4), 75);
  assert.equal(clampGoodnessScore(100), 100);
  assert.equal(clampGoodnessScore(135), 100);
  assert.equal(clampGoodnessScore(Number.NaN), 50);
});

test('applyGoodnessDelta respects 50..100 floor/ceiling and tracks applied delta', () => {
  const up = applyGoodnessDelta(50, 8);
  assert.deepEqual(up, { scoreBefore: 50, requestedDelta: 8, scoreAfter: 58, appliedDelta: 8 });

  const floor = applyGoodnessDelta(52, -10);
  assert.deepEqual(floor, { scoreBefore: 52, requestedDelta: -10, scoreAfter: 50, appliedDelta: -2 });

  const atFloor = applyGoodnessDelta(50, -5);
  assert.deepEqual(atFloor, { scoreBefore: 50, requestedDelta: -5, scoreAfter: 50, appliedDelta: 0 });

  const cap = applyGoodnessDelta(97, 10);
  assert.deepEqual(cap, { scoreBefore: 97, requestedDelta: 10, scoreAfter: 100, appliedDelta: 3 });

  // Legacy score below 50 is safely normalised to 50 before applying delta
  const legacy = applyGoodnessDelta(30, 5);
  assert.deepEqual(legacy, { scoreBefore: 50, requestedDelta: 5, scoreAfter: 55, appliedDelta: 5 });
});

test('Goodness positive categories cover all 7 required values', () => {
  const expected = [
    'Kindness',
    'Honesty',
    'Helpfulness',
    'Responsibility',
    'Trust',
    'Contribution',
    'Keeping Promises',
  ];
  for (const cat of expected) {
    assert.ok(GOODNESS_POSITIVE_CATEGORIES.includes(cat as never), `Missing category ${cat}`);
  }
});

test('Star Savings Goodness bonus table: 50=0%, 60=2%, 70=4%, 80=6%, 90=8%, 100=10% (+0.2%/pt)', () => {
  assert.equal(getStarGoodnessBonusPercent(50), 0);
  assert.equal(getStarGoodnessBonusPercent(55), 1);
  assert.equal(getStarGoodnessBonusPercent(60), 2);
  assert.equal(getStarGoodnessBonusPercent(63), 2.6);
  assert.equal(getStarGoodnessBonusPercent(70), 4);
  assert.equal(getStarGoodnessBonusPercent(80), 6);
  assert.equal(getStarGoodnessBonusPercent(90), 8);
  assert.equal(getStarGoodnessBonusPercent(100), 10);
  // Clamping boundaries
  assert.equal(getStarGoodnessBonusPercent(10), 0);
  assert.equal(getStarGoodnessBonusPercent(150), 10);
});

test('Star Savings maturity calculation applies Goodness bonus to profit ONLY, never principal, rounded to whole Coins, no artificial minimum profit', () => {
  // Principal 100, 1.2x => base profit = 20. Goodness 100 => +10% of 20 = +2 Coins => total 122 (NOT +10% of 100!).
  const m100 = calculateStarContractPayout({
    principalCoins: 100,
    multiplier: 1.2,
    goodnessScoreAtMaturity: 100,
  });
  assert.equal(m100.baseProfitCoins, 20);
  assert.equal(m100.goodnessBonusPercent, 10);
  assert.equal(m100.goodnessBonusOnProfitCoins, 2);
  assert.equal(m100.totalProfitCoins, 22);
  assert.equal(m100.totalPayoutCoins, 122);

  // Goodness 80 => +6% of 20 = 1.2 => rounded to nearest whole Coin = 1
  const m80 = calculateStarContractPayout({
    principalCoins: 100,
    multiplier: 1.2,
    goodnessScoreAtMaturity: 80,
  });
  assert.equal(m80.goodnessBonusPercent, 6);
  assert.equal(m80.goodnessBonusOnProfitCoins, 1);
  assert.equal(m80.totalPayoutCoins, 121);

  // Goodness 50 => 0% bonus
  const m50 = calculateStarContractPayout({
    principalCoins: 100,
    multiplier: 1.2,
    goodnessScoreAtMaturity: 50,
  });
  assert.equal(m50.goodnessBonusPercent, 0);
  assert.equal(m50.goodnessBonusOnProfitCoins, 0);
  assert.equal(m50.totalPayoutCoins, 120);

  // Small principal where base profit is 0 (1.05 * 5 = 5.25 => rounds to 5 => profit 0): NO artificial minimum profit
  const tiny = calculateStarContractPayout({
    principalCoins: 5,
    multiplier: 1.05,
    goodnessScoreAtMaturity: 100,
  });
  assert.equal(tiny.baseProfitCoins, 0);
  assert.equal(tiny.goodnessBonusOnProfitCoins, 0);
  assert.equal(tiny.totalProfitCoins, 0);
  assert.equal(tiny.totalPayoutCoins, 5);

  // Purchase preview (goodnessScoreAtMaturity: null) applies 0% bonus
  const atPurchase = calculateStarContractPayout({
    principalCoins: 100,
    multiplier: 1.2,
    goodnessScoreAtMaturity: null,
  });
  assert.equal(atPurchase.goodnessBonusPercent, 0);
  assert.equal(atPurchase.totalPayoutCoins, 120);
});

test('Modest capped Goodness benefits for Jobs (0..10%), Shop discounts (0..10%), and Judge reduction suggestion (0..20%)', () => {
  assert.equal(getJobGoodnessBonusPercent(50), 0);
  assert.equal(getJobGoodnessBonusPercent(100), 10);
  assert.equal(getJobGoodnessMultiplier(50), 1);
  assert.equal(getJobGoodnessMultiplier(100), 1.1);

  assert.equal(getShopGoodnessDiscountPercent(50), 0);
  assert.equal(getShopGoodnessDiscountPercent(100), 10);
  assert.equal(getJudgeSuggestedReductionPercent(50), 0);
  assert.equal(getJudgeSuggestedReductionPercent(100), 20);

  // Shop discount on 50 Coins at Goodness 100 => 10% off = 5 saved, final 45
  const disc = applyShopDiscount(50, 100);
  assert.equal(disc.finalPrice, 45);
  assert.equal(disc.savedCoins, 5);
  assert.equal(disc.discountPercent, 10);

  // Shop discount on 0-coin free item stays 0
  const freeDisc = applyShopDiscount(0, 100);
  assert.equal(freeDisc.finalPrice, 0);
  assert.equal(freeDisc.savedCoins, 0);

  // Job bonus integrates cleanly with Stage 3 calculateJobPayout and respects explicit parent override
  const jobCalc = calculateJobPayout({
    baseRewardCoins: 20,
    sweetBoostType: 'none',
    goodnessMultiplier: getJobGoodnessMultiplier(100),
  });
  assert.equal(jobCalc.calculatedRewardCoins, 22);
  assert.equal(jobCalc.finalRewardCoins, 22);

  const jobOverride = calculateJobPayout({
    baseRewardCoins: 20,
    sweetBoostType: 'none',
    goodnessMultiplier: getJobGoodnessMultiplier(100),
    overrideRewardCoins: 25,
  });
  assert.equal(jobOverride.finalRewardCoins, 25);
  assert.equal(jobOverride.overridden, true);

  // Direct helper parity
  assert.equal(applyJobBonus(20, 100).totalReward, 22);

  // Benefits summary
  const summary = getGoodnessBenefits(80);
  assert.equal(summary.score, 80);
  assert.equal(summary.starBonusPercent, 6);
  assert.equal(summary.shopDiscountPercent, 6);
  assert.equal(summary.jobBonusPercent, 6);
  assert.equal(summary.judgeReductionPercent, 12);
});

// =====================================================================
// PART 2: GUMMY JUDGE DECISIONS, SUGGESTIONS, LEDGER & AUDIT TRAIL
// =====================================================================

test('Judge Goodness reduction suggestion always shows original AND suggested transparently', () => {
  const s100 = suggestJudgeConsequenceReduction({
    goodnessScore: 100,
    proposedFineCoins: 20,
    proposedRestrictionMinutes: 60,
  });
  assert.equal(s100.reductionPercent, 20);
  assert.equal(s100.originalFineCoins, 20);
  assert.equal(s100.suggestedFineCoins, 16);
  assert.equal(s100.originalRestrictionMinutes, 60);
  assert.equal(s100.suggestedRestrictionMinutes, 48);

  const s50 = suggestJudgeConsequenceReduction({
    goodnessScore: 50,
    proposedFineCoins: 20,
    proposedRestrictionMinutes: 60,
  });
  assert.equal(s50.reductionPercent, 0);
  assert.equal(s50.suggestedFineCoins, 20);
  assert.equal(s50.suggestedRestrictionMinutes, 60);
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

test('Ledger integrity: all Coin movements in bankService.ts use computeBalanceTransition + buildStage2TxPayload inside runTransaction, and recordGoodnessEvent never touches coinBalance', () => {
  const bankServiceSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/lib/bankService.ts'),
    'utf8'
  );

  // Check recordGoodnessEvent block never writes coinBalance or transactions
  const geStart = bankServiceSrc.indexOf('export async function recordGoodnessEvent(');
  assert.ok(geStart > 0, 'recordGoodnessEvent not found');
  const geBody = bankServiceSrc.slice(geStart);
  assert.equal(geBody.includes('coinBalance'), false, 'recordGoodnessEvent must never touch coinBalance');
  assert.equal(geBody.includes("'transactions'"), false, 'recordGoodnessEvent must never write transactions');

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

  // Ensure no direct updateDoc writes coinBalance outside runTransaction (only createSampleFamily initial setDoc and tx.update inside runTransaction)
  const updateDocCoinMatches = bankServiceSrc.match(/updateDoc\([^)]*coinBalance/gs);
  assert.equal(updateDocCoinMatches, null, 'No updateDoc call may bypass runTransaction for coinBalance');
});

test('Firestore rules and blueprint static sync check for Stage 8 (Note: static verification only — Firestore Emulator not run)', () => {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const blueprint = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf8')
  );

  // Rules checks
  assert.ok(rules.includes('isValidWeeklyAdventureOffer'), 'Missing weeklyAdventureOffer validator in rules');
  assert.ok(rules.includes('goodnessScoreAtMaturity'), 'Missing goodnessScoreAtMaturity in rules');
  assert.ok(rules.includes('goodnessBonusOnProfitCoins'), 'Missing goodnessBonusOnProfitCoins in rules');
  assert.ok(
    rules.includes("data.goodnessBonusPercent is number"),
    'goodnessBonusPercent must accept decimal 0.2% increments in rules'
  );
  assert.ok(
    rules.includes("data.discountPercent is number"),
    'discountPercent must accept decimal 0.2% increments in rules'
  );
  assert.ok(rules.includes('isValidIntRange(data.scoreAfter, 50, 100)'), 'Goodness events must enforce 50..100 scoreAfter');
  assert.ok(rules.includes('data.delta != 0'), 'Goodness events must disallow zero delta');
  assert.ok(rules.includes('isValidIntRange(incoming().goodnessScore, 50, 100)'), 'Child goodnessScore updates must enforce 50..100');
  assert.ok(rules.includes("'Parent Lost Temper'"), 'Missing Parent Lost Temper concern kind in rules');
  assert.ok(rules.includes("'privilege_restriction'"), 'Missing Judge outcome types in rules');
  assert.ok(rules.includes('auditTrail.size() >= existing().auditTrail.size()'), 'Missing append-only auditTrail guard in rules');
  assert.ok(rules.includes("'postponed', 'cancelled'"), 'Missing Stage 8 commitment statuses in rules');
  // Concerns remain non-deletable, transactions & goodnessEvents remain immutable
  assert.ok(/match \/concerns\/\{concernId\}[\s\S]*?allow delete: if false;/.test(rules));
  assert.ok(/match \/transactions\/\{txId\}[\s\S]*?allow update, delete: if false;/.test(rules));
  assert.ok(/match \/goodnessEvents\/\{eventId\}[\s\S]*?allow update, delete: if false;/.test(rules));

  // Blueprint sync checks
  assert.ok('weeklyAdventureOffer' in blueprint.entities.Family.properties);
  assert.equal(blueprint.entities.StarSaving.properties.goodnessBonusPercent.type, 'number');
  assert.equal(blueprint.entities.ShopRequest.properties.discountPercent.type, 'number');
  assert.ok('auditTrail' in blueprint.entities.FairnessConcern.properties);
  assert.ok('linkedConcernId' in blueprint.entities.Commitment.properties);
  assert.ok('inPool' in blueprint.entities.Adventure.properties);
  assert.ok('recordedBy' in blueprint.entities.GoodnessEvent.properties);

  // Type check sanity on FairnessConcern
  const sampleConcern: Partial<FairnessConcern> = {
    initiatedBy: 'parent',
    kind: 'Parent Issue',
    outcomeType: 'privilege_restriction',
  };
  assert.equal(sampleConcern.initiatedBy, 'parent');
});

console.log(`\nALL ${passed} STAGE 8 TESTS PASSED.`);
