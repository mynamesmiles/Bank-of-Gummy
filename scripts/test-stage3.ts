import assert from 'node:assert/strict';
import { Timestamp } from 'firebase/firestore';
import {
  calculateJobPayout,
  canChildSubmitJob,
  clampMonthlyDate,
  computeDueOccurrenceDates,
  describeRecurrence,
  describeSweetBoost,
  firstOccurrenceOnOrAfter,
  isJobOccurrenceActive,
  isValidIsoDate,
  jobOccurrenceId,
  MAX_CATCHUP_OCCURRENCES,
  nextOccurrenceAfter,
  normalizeWeekdays,
  planRecurringCatchUp,
  weekdayOfIso,
} from '../src/lib/jobsLogic';
import {
  computeBalanceTransition,
  jobTxId,
  nextLedgerSequence,
} from '../src/lib/ledgerLogic';
import type { CoinTransaction, GummyJob, JobStatus, SweetBoostType } from '../src/types';

// --- Optimistic-concurrency in-memory store mirroring Firestore runTransaction ---
interface MemChild {
  id: string;
  name: string;
  coinBalance: number;
  goodnessScore: number;
  lastLedgerSeq: number;
  version: number;
}

interface MemJob extends GummyJob {
  version: number;
}

class MemStage3Store {
  children = new Map<string, MemChild>();
  jobs = new Map<string, MemJob>();
  transactions = new Map<string, CoinTransaction>();

  seedChild(id: string, name: string, coinBalance: number, goodnessScore = 95, lastLedgerSeq = 0) {
    this.children.set(id, { id, name, coinBalance, goodnessScore, lastLedgerSeq, version: 1 });
  }

  seedJob(job: GummyJob) {
    this.jobs.set(job.id, { ...job, version: 1 });
  }

  async runCatchUpTx(job: GummyJob): Promise<boolean> {
    if (this.jobs.has(job.id)) return false;
    this.jobs.set(job.id, { ...job, version: 1 });
    return true;
  }

  async submitJob(jobId: string, nowIso = '2027-01-01T12:00:00.000Z'): Promise<void> {
    const job = this.jobs.get(jobId);
    if (!job) throw new Error('Job not found');
    if (job.status === 'submitted') throw new Error('Already submitted');
    if (job.status === 'approved') throw new Error('Already approved');
    if (!canChildSubmitJob(job)) throw new Error('Not open to submit');
    this.jobs.set(jobId, {
      ...job,
      status: 'submitted',
      submittedAtIso: nowIso,
      version: job.version + 1,
    });
  }

  async rejectJob(jobId: string, reason: string, allowRetry: boolean): Promise<void> {
    const job = this.jobs.get(jobId);
    if (!job) throw new Error('Job not found');
    if (job.status === 'approved') throw new Error('Cannot reject approved job');
    if (job.status !== 'submitted') throw new Error('Only submitted jobs can be rejected');
    this.jobs.set(jobId, {
      ...job,
      status: 'rejected',
      rejectionReason: reason.trim().slice(0, 200),
      allowRetry,
      version: job.version + 1,
    });
  }

  async approveJobTx(
    jobId: string,
    childId: string,
    options: {
      authorizedBy?: string;
      sweetBoostType?: SweetBoostType;
      sweetBoostValue?: number;
      overrideRewardCoins?: number | null;
      allowNonSubmitted?: boolean;
      nowIso?: string;
    } = {},
    injectConcurrentMutationBeforeCommit?: () => void
  ): Promise<{ totalReward: number; boostCoins: number; paidTxId: string; overridden: boolean }> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const jobSnap = this.jobs.get(jobId);
      const childSnap = this.children.get(childId);
      if (!jobSnap || !childSnap) throw new Error('Job or child not found');

      const readJobVersion = jobSnap.version;
      const readChildVersion = childSnap.version;
      const txId = jobTxId(jobId);

      if (jobSnap.status === 'approved' || Boolean(jobSnap.paidTxId) || this.transactions.has(txId)) {
        throw new Error('This job has already been approved and paid.');
      }
      if (!options.allowNonSubmitted && jobSnap.status !== 'submitted') {
        throw new Error('This job must be marked done before it can be approved.');
      }
      if (jobSnap.childId !== childId) {
        throw new Error('This job belongs to a different child profile.');
      }

      const calc = calculateJobPayout({
        baseRewardCoins: jobSnap.rewardCoins,
        sweetBoostType: options.sweetBoostType ?? jobSnap.sweetBoostType ?? 'none',
        sweetBoostValue:
          options.sweetBoostValue !== undefined
            ? options.sweetBoostValue
            : jobSnap.sweetBoostValue ?? 0,
        overrideRewardCoins: options.overrideRewardCoins,
        goodnessMultiplier: 1, // No automatic Goodness bonus in Stage 3
      });

      if (attempt === 0 && injectConcurrentMutationBeforeCommit) {
        injectConcurrentMutationBeforeCommit();
      }

      const liveJob = this.jobs.get(jobId)!;
      const liveChild = this.children.get(childId)!;
      if (liveJob.version !== readJobVersion || liveChild.version !== readChildVersion) {
        continue; // Retry optimistic conflict against fresh committed state
      }

      const resolvedTxId = calc.finalRewardCoins > 0 ? txId : '';
      this.jobs.set(jobId, {
        ...liveJob,
        status: 'approved',
        approvedAmountCoins: calc.finalRewardCoins,
        approvedBy: options.authorizedBy || 'Parent',
        approvedAtIso: options.nowIso || '2027-01-01T12:30:00.000Z',
        paidTxId: resolvedTxId,
        sweetBoostType: calc.sweetBoostType,
        sweetBoostValue: calc.sweetBoostValue,
        rejectionReason: '',
        version: liveJob.version + 1,
      });

      if (calc.finalRewardCoins > 0) {
        const transition = computeBalanceTransition(liveChild.coinBalance, calc.finalRewardCoins);
        const nextSeq = nextLedgerSequence(liveChild.lastLedgerSeq);
        liveChild.coinBalance = transition.balanceAfter;
        liveChild.lastLedgerSeq = nextSeq;
        liveChild.version += 1;

        this.transactions.set(txId, {
          id: txId,
          ownerId: liveJob.ownerId,
          childId,
          character: 'banker',
          type: 'job',
          amountCoins: transition.amountCoins,
          balanceBefore: transition.balanceBefore,
          balanceAfter: transition.balanceAfter,
          title: liveJob.title,
          note: 'Gummy Job completed and approved.',
          authorizedBy: options.authorizedBy || 'Parent',
          relatedEventId: jobId,
          ledgerSeq: nextSeq,
          createdAt: Timestamp.now(),
        });
      }

      return {
        totalReward: calc.finalRewardCoins,
        boostCoins: calc.boostCoins,
        paidTxId: resolvedTxId,
        overridden: calc.overridden,
      };
    }
    throw new Error('Transaction exceeded max retries');
  }
}

// --- Simulated Firestore rules check mirroring firestore.rules `match /jobs/{jobId}` ---
const ALLOWED_JOB_KEYS = new Set([
  'ownerId', 'childId', 'title', 'description', 'rewardCoins', 'dueDate', 'status',
  'seriesId', 'recurrenceType', 'recurrenceWeekdays', 'recurrenceDayOfMonth',
  'occurrenceDate', 'seriesState', 'sweetBoostType', 'sweetBoostValue',
  'submittedAtIso', 'approvedAtIso', 'approvedBy', 'approvedAmountCoins',
  'paidTxId', 'rejectionReason', 'allowRetry', 'createdAt', 'updatedAt',
]);
const REQUIRED_JOB_KEYS = [
  'ownerId', 'childId', 'title', 'description', 'rewardCoins', 'dueDate', 'status', 'createdAt', 'updatedAt',
];
const VALID_STATUSES = new Set(['open', 'submitted', 'approved', 'returned', 'rejected']);
const VALID_RECURRENCES = new Set(['one_off', 'daily', 'weekdays', 'weekly', 'monthly']);
const VALID_SERIES_STATES = new Set(['active', 'paused', 'archived']);
const VALID_BOOST_TYPES = new Set(['none', 'double', 'fixed']);
const VALID_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_OPT_ID = /^$|^[a-zA-Z0-9_-]{1,128}$/;
const VALID_OPT_DATE = /^$|^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

function simIsValidJob(data: Record<string, unknown>, authUid: string): boolean {
  const keys = Object.keys(data);
  if (!REQUIRED_JOB_KEYS.every((k) => k in data)) return false;
  if (!keys.every((k) => ALLOWED_JOB_KEYS.has(k))) return false;
  if (data.ownerId !== authUid) return false;
  if (typeof data.childId !== 'string' || !VALID_ID.test(data.childId)) return false;
  if (typeof data.title !== 'string' || data.title.length < 1 || data.title.length > 80) return false;
  if (typeof data.description !== 'string' || data.description.length > 240) return false;
  if (!Number.isInteger(data.rewardCoins) || (data.rewardCoins as number) < 0 || (data.rewardCoins as number) > 100000) return false;
  if (typeof data.dueDate !== 'string' || !VALID_OPT_DATE.test(data.dueDate)) return false;
  if (typeof data.status !== 'string' || !VALID_STATUSES.has(data.status)) return false;
  if ('seriesId' in data && (typeof data.seriesId !== 'string' || !VALID_OPT_ID.test(data.seriesId))) return false;
  if ('recurrenceType' in data && (typeof data.recurrenceType !== 'string' || !VALID_RECURRENCES.has(data.recurrenceType))) return false;
  if ('recurrenceWeekdays' in data) {
    if (!Array.isArray(data.recurrenceWeekdays) || data.recurrenceWeekdays.length > 7) return false;
    if (data.recurrenceWeekdays.length > 0 && (!Number.isInteger(data.recurrenceWeekdays[0]) || data.recurrenceWeekdays[0] < 0 || data.recurrenceWeekdays[0] > 6)) return false;
  }
  if ('recurrenceDayOfMonth' in data && (!Number.isInteger(data.recurrenceDayOfMonth) || (data.recurrenceDayOfMonth as number) < 1 || (data.recurrenceDayOfMonth as number) > 31)) return false;
  if ('occurrenceDate' in data && (typeof data.occurrenceDate !== 'string' || !VALID_OPT_DATE.test(data.occurrenceDate))) return false;
  if ('seriesState' in data && (typeof data.seriesState !== 'string' || !VALID_SERIES_STATES.has(data.seriesState))) return false;
  if ('sweetBoostType' in data && (typeof data.sweetBoostType !== 'string' || !VALID_BOOST_TYPES.has(data.sweetBoostType))) return false;
  if ('sweetBoostValue' in data && (!Number.isInteger(data.sweetBoostValue) || (data.sweetBoostValue as number) < 0 || (data.sweetBoostValue as number) > 100000)) return false;
  if ('paidTxId' in data && (typeof data.paidTxId !== 'string' || !VALID_OPT_ID.test(data.paidTxId))) return false;
  if ('allowRetry' in data && typeof data.allowRetry !== 'boolean') return false;
  return true;
}

function diffKeys(existing: Record<string, unknown>, incoming: Record<string, unknown>): string[] {
  const keys = new Set([...Object.keys(existing), ...Object.keys(incoming)]);
  const changed: string[] = [];
  for (const k of keys) {
    if (JSON.stringify(existing[k]) !== JSON.stringify(incoming[k])) changed.push(k);
  }
  return changed;
}

function simAllowJobUpdate(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
  auth: { uid: string; emailVerified: boolean },
  familyOwnerId: string
): boolean {
  if (!auth.emailVerified || auth.uid !== familyOwnerId) return false;
  if (!simIsValidJob(incoming, auth.uid)) return false;
  if (existing.ownerId !== auth.uid || existing.status === 'approved') return false;
  if (incoming.ownerId !== existing.ownerId || incoming.createdAt !== existing.createdAt) return false;
  const changed = diffKeys(existing, incoming);
  const onlyIn = (allowed: string[]) => changed.every((k) => allowed.includes(k));

  if (
    incoming.status === 'submitted' &&
    ['open', 'returned', 'rejected'].includes(existing.status as string) &&
    onlyIn(['status', 'submittedAtIso', 'updatedAt'])
  ) {
    return true;
  }
  if (
    ['rejected', 'returned'].includes(incoming.status as string) &&
    onlyIn(['status', 'rejectionReason', 'allowRetry', 'updatedAt'])
  ) {
    return true;
  }
  if (
    incoming.status === 'approved' &&
    onlyIn(['status', 'approvedAmountCoins', 'approvedBy', 'approvedAtIso', 'paidTxId', 'sweetBoostType', 'sweetBoostValue', 'rejectionReason', 'updatedAt'])
  ) {
    return true;
  }
  if (onlyIn(['seriesState', 'updatedAt'])) return true;
  if (onlyIn(['childId', 'title', 'description', 'rewardCoins', 'dueDate', 'recurrenceType', 'recurrenceWeekdays', 'recurrenceDayOfMonth', 'sweetBoostType', 'sweetBoostValue', 'seriesState', 'updatedAt'])) {
    return true;
  }
  if (incoming.status !== 'approved' && onlyIn(['status', 'updatedAt'])) return true;
  return false;
}

function makeJob(overrides: Partial<GummyJob> & { id: string; childId: string }): GummyJob {
  return {
    ownerId: 'uid_parent',
    title: 'Tidy bedroom',
    description: 'Put toys away and make the bed.',
    rewardCoins: 10,
    dueDate: '2027-01-01',
    status: 'open',
    seriesId: 'ser_1',
    recurrenceType: 'one_off',
    occurrenceDate: '2027-01-01',
    seriesState: 'active',
    sweetBoostType: 'none',
    sweetBoostValue: 0,
    ...overrides,
  };
}

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

async function run() {
  // 1. Date & clamping helpers
  await test('monthly date clamping handles Feb non-leap, Feb leap year, and Apr 30', () => {
    assert.equal(clampMonthlyDate(2027, 2, 31), '2027-02-28');
    assert.equal(clampMonthlyDate(2028, 2, 31), '2028-02-29');
    assert.equal(clampMonthlyDate(2027, 4, 31), '2027-04-30');
    assert.equal(clampMonthlyDate(2027, 3, 31), '2027-03-31');
    assert.equal(clampMonthlyDate(2027, 2, 15), '2027-02-15');
    assert.equal(isValidIsoDate('2028-02-29'), true);
    assert.equal(isValidIsoDate('2027-02-29'), false);
    assert.equal(isValidIsoDate(''), false);
  });

  // 2. Deterministic occurrence IDs
  await test('jobOccurrenceId is deterministic and stays within Firestore ID limit', () => {
    const a = jobOccurrenceId('ser_abc123', 'child_morgan', '2027-01-15');
    const b = jobOccurrenceId('ser_abc123', 'child_morgan', '2027-01-15');
    const c = jobOccurrenceId('ser_abc123', 'child_alex', '2027-01-15');
    assert.equal(a, b);
    assert.notEqual(a, c);
    assert.ok(VALID_ID.test(a));
    const maxLenId = jobOccurrenceId('s'.repeat(60), 'c'.repeat(60), '2027-01-15');
    assert.ok(maxLenId.length <= 128);
  });

  // 3. One-off jobs never recur
  await test('one-off jobs produce zero recurring occurrences', () => {
    assert.equal(nextOccurrenceAfter('2027-01-01', { recurrenceType: 'one_off' }), null);
    assert.deepEqual(
      computeDueOccurrenceDates('2027-01-01', { recurrenceType: 'one_off' }, '2027-02-01'),
      []
    );
    const planned = planRecurringCatchUp([makeJob({ id: 'j1', childId: 'c1', recurrenceType: 'one_off' })], '2027-02-01');
    assert.equal(planned.length, 0);
  });

  // 4. Daily recurrence + catch-up cap
  await test('daily recurrence computes missed days and caps catch-up at MAX_CATCHUP_OCCURRENCES', () => {
    assert.equal(nextOccurrenceAfter('2027-01-01', { recurrenceType: 'daily' }), '2027-01-02');
    assert.deepEqual(
      computeDueOccurrenceDates('2027-01-01', { recurrenceType: 'daily' }, '2027-01-04'),
      ['2027-01-02', '2027-01-03', '2027-01-04']
    );
    const capped = computeDueOccurrenceDates('2027-01-01', { recurrenceType: 'daily' }, '2027-01-25');
    assert.equal(capped.length, MAX_CATCHUP_OCCURRENCES);
    assert.equal(capped[0], '2027-01-02');
    assert.equal(capped[6], '2027-01-08');
  });

  // 5. Selected weekdays recurrence
  await test('selected weekdays recurrence skips unselected days cleanly', () => {
    // 2027-01-01 is Friday (5)
    assert.equal(weekdayOfIso('2027-01-01'), 5);
    const rule = { recurrenceType: 'weekdays' as const, recurrenceWeekdays: [1, 3, 5] }; // Mon, Wed, Fri
    assert.deepEqual(
      computeDueOccurrenceDates('2027-01-01', rule, '2027-01-08'),
      ['2027-01-04', '2027-01-06', '2027-01-08']
    );
    assert.equal(firstOccurrenceOnOrAfter('2027-01-02', rule), '2027-01-04'); // Sat -> Mon
    assert.deepEqual(normalizeWeekdays([5, 1, 5, 9, -1, 3]), [1, 3, 5]);
    assert.equal(describeRecurrence({ recurrenceType: 'weekdays', recurrenceWeekdays: [1, 2, 3, 4, 5] }), 'Mon–Fri');
  });

  // 6. Weekly recurrence
  await test('weekly recurrence advances by 7 days', () => {
    assert.equal(nextOccurrenceAfter('2027-01-01', { recurrenceType: 'weekly' }), '2027-01-08');
    assert.deepEqual(
      computeDueOccurrenceDates('2027-01-01', { recurrenceType: 'weekly' }, '2027-01-20'),
      ['2027-01-08', '2027-01-15']
    );
  });

  // 7. Monthly recurrence across shorter months & leap year
  await test('monthly recurrence remembers target day 31 across Feb and Apr without drifting', () => {
    const rule = { recurrenceType: 'monthly' as const, recurrenceDayOfMonth: 31 };
    assert.deepEqual(
      computeDueOccurrenceDates('2027-01-31', rule, '2027-05-31'),
      ['2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']
    );
    assert.equal(nextOccurrenceAfter('2028-01-31', rule), '2028-02-29'); // Leap year!
    assert.equal(nextOccurrenceAfter('2028-02-29', rule), '2028-03-31');
  });

  // 8. Multi-child independent assignments & duplicate occurrence prevention
  await test('recurring catch-up handles multiple children independently with zero duplicates', async () => {
    const store = new MemStage3Store();
    const morganBase = makeJob({
      id: jobOccurrenceId('ser_dishes', 'c_morgan', '2027-01-01'),
      seriesId: 'ser_dishes',
      childId: 'c_morgan',
      recurrenceType: 'daily',
      occurrenceDate: '2027-01-01',
      status: 'approved', // Morgan finished Jan 1
    });
    const alexBase = makeJob({
      id: jobOccurrenceId('ser_dishes', 'c_alex', '2027-01-01'),
      seriesId: 'ser_dishes',
      childId: 'c_alex',
      recurrenceType: 'daily',
      occurrenceDate: '2027-01-01',
      status: 'open', // Alex hasn't done Jan 1 yet
    });
    store.seedJob(morganBase);
    store.seedJob(alexBase);

    const planned = planRecurringCatchUp(Array.from(store.jobs.values()), '2027-01-03');
    assert.equal(planned.length, 4); // 2 days × 2 children
    for (const p of planned) {
      const created = await store.runCatchUpTx(
        makeJob({
          id: p.id,
          seriesId: p.seriesId,
          childId: p.childId,
          recurrenceType: 'daily',
          occurrenceDate: p.occurrenceDate,
          dueDate: p.occurrenceDate,
        })
      );
      assert.equal(created, true);
    }

    // Re-running catch-up creates zero duplicates
    const secondPlan = planRecurringCatchUp(Array.from(store.jobs.values()), '2027-01-03');
    assert.equal(secondPlan.length, 0);
    const dupAttempt = await store.runCatchUpTx(
      makeJob({ id: planned[0].id, seriesId: 'ser_dishes', childId: 'c_morgan', occurrenceDate: '2027-01-02' })
    );
    assert.equal(dupAttempt, false);

    // Independent status preserved
    assert.equal(store.jobs.get(morganBase.id)!.status, 'approved');
    assert.equal(store.jobs.get(alexBase.id)!.status, 'open');
  });

  // 9. Paused and archived jobs are skipped by catch-up & hidden from child submit
  await test('paused and archived recurring jobs skip catch-up and block child submission', () => {
    const pausedJob = makeJob({
      id: 'j_paused',
      childId: 'c1',
      recurrenceType: 'daily',
      occurrenceDate: '2027-01-01',
      seriesState: 'paused',
    });
    const archivedJob = makeJob({
      id: 'j_archived',
      childId: 'c1',
      recurrenceType: 'daily',
      occurrenceDate: '2027-01-01',
      seriesState: 'archived',
    });
    assert.equal(isJobOccurrenceActive(pausedJob), false);
    assert.equal(isJobOccurrenceActive(archivedJob), false);
    assert.equal(canChildSubmitJob(pausedJob), false);
    assert.equal(canChildSubmitJob(archivedJob), false);
    assert.equal(planRecurringCatchUp([pausedJob, archivedJob], '2027-01-05').length, 0);
  });

  // 10. Child submission awards NO Coins and blocks duplicate submission
  await test('child submission records submittedAtIso, awards zero Coins, blocks duplicates', async () => {
    const store = new MemStage3Store();
    store.seedChild('c1', 'Morgan', 25, 95);
    store.seedJob(makeJob({ id: 'j1', childId: 'c1', rewardCoins: 10 }));

    await store.submitJob('j1', '2027-01-01T10:15:00.000Z');
    const submitted = store.jobs.get('j1')!;
    assert.equal(submitted.status, 'submitted');
    assert.equal(submitted.submittedAtIso, '2027-01-01T10:15:00.000Z');
    assert.equal(store.children.get('c1')!.coinBalance, 25); // Unchanged!
    assert.equal(store.transactions.size, 0);

    await assert.rejects(() => store.submitJob('j1'), /Already submitted/);
  });

  // 11. Parent approval atomically pays via Stage 2 ledger with NO automatic Goodness bonus
  await test('parent approval writes Stage 2 ledger entry with balanceBefore/After and NO automatic Goodness bonus', async () => {
    const store = new MemStage3Store();
    store.seedChild('c1', 'Morgan', 25, 100, 3); // Max Goodness score = 100
    store.seedJob(makeJob({ id: 'j_pay', childId: 'c1', rewardCoins: 10 }));

    await store.submitJob('j_pay');
    const res = await store.approveJobTx('j_pay', 'c1', { authorizedBy: 'Miles' });

    assert.equal(res.totalReward, 10); // NO automatic Goodness bonus!
    assert.equal(res.boostCoins, 0);
    assert.equal(res.overridden, false);
    assert.equal(res.paidTxId, jobTxId('j_pay'));

    const child = store.children.get('c1')!;
    assert.equal(child.coinBalance, 35);
    assert.equal(child.lastLedgerSeq, 4);

    const tx = store.transactions.get(jobTxId('j_pay'))!;
    assert.equal(tx.type, 'job');
    assert.equal(tx.amountCoins, 10);
    assert.equal(tx.balanceBefore, 25);
    assert.equal(tx.balanceAfter, 35);
    assert.equal(tx.ledgerSeq, 4);
    assert.equal(tx.authorizedBy, 'Miles');
    assert.equal(tx.relatedEventId, 'j_pay');

    const job = store.jobs.get('j_pay')!;
    assert.equal(job.status, 'approved');
    assert.equal(job.approvedAmountCoins, 10);
    assert.equal(job.approvedBy, 'Miles');
    assert.equal(job.paidTxId, jobTxId('j_pay'));
    assert.ok(job.approvedAtIso);
  });

  // 12. Numerical Goodness bonuses are removed from Jobs (even if legacy goodnessMultiplier is passed)
  await test('calculateJobPayout ignores goodnessMultiplier and applies zero Goodness bonus', () => {
    const stage3 = calculateJobPayout({ baseRewardCoins: 10 });
    assert.equal(stage3.finalRewardCoins, 10);
    const ignored = calculateJobPayout({ baseRewardCoins: 10, goodnessMultiplier: 1.2 });
    assert.equal(ignored.finalRewardCoins, 10);
  });

  // 13. Sweet Boosts (double & fixed +X Coins)
  await test('Sweet Boosts calculate double and fixed bonus rewards accurately', async () => {
    assert.equal(describeSweetBoost('none'), null);
    assert.equal(describeSweetBoost('double'), 'Double reward Sweet Boost');
    assert.equal(describeSweetBoost('fixed', 5), '+5 bonus Sweet Boost');

    const dbl = calculateJobPayout({ baseRewardCoins: 12, sweetBoostType: 'double' });
    assert.equal(dbl.boostCoins, 12);
    assert.equal(dbl.calculatedRewardCoins, 24);
    assert.equal(dbl.finalRewardCoins, 24);

    const fxd = calculateJobPayout({ baseRewardCoins: 12, sweetBoostType: 'fixed', sweetBoostValue: 7 });
    assert.equal(fxd.boostCoins, 7);
    assert.equal(fxd.calculatedRewardCoins, 19);
    assert.equal(fxd.finalRewardCoins, 19);

    const store = new MemStage3Store();
    store.seedChild('c1', 'Morgan', 10, 95);
    store.seedJob(makeJob({ id: 'j_boost', childId: 'c1', rewardCoins: 10, sweetBoostType: 'fixed', sweetBoostValue: 5 }));
    await store.submitJob('j_boost');
    const res = await store.approveJobTx('j_boost', 'c1');
    assert.equal(res.totalReward, 15);
    assert.equal(store.children.get('c1')!.coinBalance, 25);
  });

  // 14. Custom approval amount override (higher, lower, and zero)
  await test('parent can override approval reward amount higher, lower, or to zero Coins', async () => {
    const store = new MemStage3Store();
    store.seedChild('c1', 'Morgan', 20, 80);
    store.seedJob(makeJob({ id: 'j_ovr_up', childId: 'c1', rewardCoins: 10 }));
    store.seedJob(makeJob({ id: 'j_ovr_zero', childId: 'c1', rewardCoins: 10 }));

    await store.submitJob('j_ovr_up');
    const up = await store.approveJobTx('j_ovr_up', 'c1', { overrideRewardCoins: 18 });
    assert.equal(up.totalReward, 18);
    assert.equal(up.overridden, true);
    assert.equal(store.children.get('c1')!.coinBalance, 38);

    await store.submitJob('j_ovr_zero');
    const zero = await store.approveJobTx('j_ovr_zero', 'c1', { overrideRewardCoins: 0 });
    assert.equal(zero.totalReward, 0);
    assert.equal(zero.paidTxId, '');
    assert.equal(store.transactions.has(jobTxId('j_ovr_zero')), false); // No 0-amount tx
    assert.equal(store.children.get('c1')!.coinBalance, 38);
  });

  // 15. Parent rejection with optional reason and retry toggle
  await test('parent rejection creates no Coin tx and respects allowRetry toggle', async () => {
    const store = new MemStage3Store();
    store.seedChild('c1', 'Morgan', 20, 80);
    store.seedJob(makeJob({ id: 'j_rej_retry', childId: 'c1', rewardCoins: 10 }));
    store.seedJob(makeJob({ id: 'j_rej_final', childId: 'c1', rewardCoins: 10 }));

    await store.submitJob('j_rej_retry');
    await store.rejectJob('j_rej_retry', 'Please pick up socks too', true);
    assert.equal(store.jobs.get('j_rej_retry')!.status, 'rejected');
    assert.equal(store.jobs.get('j_rej_retry')!.allowRetry, true);
    assert.equal(store.transactions.size, 0);
    assert.equal(canChildSubmitJob(store.jobs.get('j_rej_retry')!), true);

    // Retry works and then pays on approval
    await store.submitJob('j_rej_retry');
    const paid = await store.approveJobTx('j_rej_retry', 'c1');
    assert.equal(paid.totalReward, 10);

    // Non-retryable rejection blocks child resubmit
    await store.submitJob('j_rej_final');
    await store.rejectJob('j_rej_final', 'Already done by someone else', false);
    assert.equal(canChildSubmitJob(store.jobs.get('j_rej_final')!), false);
    await assert.rejects(() => store.submitJob('j_rej_final'), /Not open to submit/);
  });

  // 16. Duplicate approval prevention
  await test('duplicate approval on already-paid job is blocked', async () => {
    const store = new MemStage3Store();
    store.seedChild('c1', 'Morgan', 0, 80);
    store.seedJob(makeJob({ id: 'j_dup', childId: 'c1', rewardCoins: 10 }));
    await store.submitJob('j_dup');
    await store.approveJobTx('j_dup', 'c1');
    await assert.rejects(() => store.approveJobTx('j_dup', 'c1'), /already been approved and paid/);
    assert.equal(store.children.get('c1')!.coinBalance, 10);
    assert.equal(store.transactions.size, 1);
  });

  // 17. Simultaneous approval race simulation
  await test('simultaneous approval race allows only one payout', async () => {
    const store = new MemStage3Store();
    store.seedChild('c1', 'Morgan', 5, 80);
    store.seedJob(makeJob({ id: 'j_race', childId: 'c1', rewardCoins: 15 }));
    await store.submitJob('j_race');

    let secondApproved = false;
    await assert.rejects(
      () =>
        store.approveJobTx('j_race', 'c1', { authorizedBy: 'Parent A' }, () => {
          // Simulate Parent B committing approval first right before Parent A commits
          const liveJob = store.jobs.get('j_race')!;
          const liveChild = store.children.get('c1')!;
          store.jobs.set('j_race', {
            ...liveJob,
            status: 'approved',
            approvedAmountCoins: 15,
            approvedBy: 'Parent B',
            paidTxId: jobTxId('j_race'),
            version: liveJob.version + 1,
          });
          liveChild.coinBalance += 15;
          liveChild.lastLedgerSeq += 1;
          liveChild.version += 1;
          store.transactions.set(jobTxId('j_race'), {
            id: jobTxId('j_race'),
            ownerId: 'uid_parent',
            childId: 'c1',
            character: 'banker',
            type: 'job',
            amountCoins: 15,
            balanceBefore: 5,
            balanceAfter: 20,
            title: 'Tidy bedroom',
            note: 'Approved by Parent B',
            createdAt: Timestamp.now(),
          });
          secondApproved = true;
        }),
      /already been approved and paid/
    );
    assert.equal(secondApproved, true);
    assert.equal(store.children.get('c1')!.coinBalance, 20); // Paid ONCE, not 35!
    assert.equal(store.transactions.size, 1);
  });

  // 18. Security rules simulation: child cannot approve or alter reward; approved jobs immutable; validation
  await test('simulated Firestore rules block child-submit tampering, approved edits, and invalid payloads', () => {
    const authParent = { uid: 'uid_parent', emailVerified: true };
    const authOther = { uid: 'uid_stranger', emailVerified: true };
    const baseDoc: Record<string, unknown> = {
      ownerId: 'uid_parent',
      childId: 'c_morgan',
      title: 'Feed the dog',
      description: 'One scoop in the bowl',
      rewardCoins: 10,
      dueDate: '', // Optional deadline allowed!
      status: 'open' as JobStatus,
      seriesId: 'ser_dog',
      recurrenceType: 'daily',
      occurrenceDate: '2027-01-01',
      seriesState: 'active',
      sweetBoostType: 'none',
      sweetBoostValue: 0,
      createdAt: 't1',
      updatedAt: 't1',
    };

    assert.equal(simIsValidJob(baseDoc, 'uid_parent'), true);
    assert.equal(simIsValidJob({ ...baseDoc, dueDate: '2027/01/01' }, 'uid_parent'), false);
    assert.equal(simIsValidJob({ ...baseDoc, sweetBoostType: 'triple' }, 'uid_parent'), false);
    assert.equal(simIsValidJob({ ...baseDoc, recurrenceType: 'hourly' }, 'uid_parent'), false);
    assert.equal(simIsValidJob({ ...baseDoc, surpriseField: true }, 'uid_parent'), false);

    // Valid child submission
    const childSubmit = {
      ...baseDoc,
      status: 'submitted',
      submittedAtIso: '2027-01-01T10:00:00.000Z',
      updatedAt: 't2',
    };
    assert.equal(simAllowJobUpdate(baseDoc, childSubmit, authParent, 'uid_parent'), true);

    // Child submit attempt trying to sneak reward change -> DENIED!
    assert.equal(
      simAllowJobUpdate(baseDoc, { ...childSubmit, rewardCoins: 999 }, authParent, 'uid_parent'),
      false
    );
    // Child submit attempt trying to sneak Sweet Boost -> DENIED!
    assert.equal(
      simAllowJobUpdate(baseDoc, { ...childSubmit, sweetBoostType: 'double' }, authParent, 'uid_parent'),
      false
    );
    // Stranger denied
    assert.equal(simAllowJobUpdate(baseDoc, childSubmit, authOther, 'uid_parent'), false);

    // Approved job cannot be edited or re-approved
    const approvedDoc = {
      ...childSubmit,
      status: 'approved',
      approvedAmountCoins: 10,
      approvedBy: 'Miles',
      approvedAtIso: '2027-01-01T11:00:00.000Z',
      paidTxId: jobTxId('j1'),
      rejectionReason: '',
      updatedAt: 't3',
    };
    assert.equal(simAllowJobUpdate(childSubmit, approvedDoc, authParent, 'uid_parent'), true);
    assert.equal(
      simAllowJobUpdate(approvedDoc, { ...approvedDoc, rewardCoins: 50, updatedAt: 't4' }, authParent, 'uid_parent'),
      false
    );
    assert.equal(
      simAllowJobUpdate(approvedDoc, { ...approvedDoc, status: 'open', updatedAt: 't4' }, authParent, 'uid_parent'),
      false
    );
  });

  // 19. Cannot approve job belonging to another child or unsubmitted job
  await test('approveJobTx rejects wrong child or unsubmitted status', async () => {
    const store = new MemStage3Store();
    store.seedChild('c1', 'Morgan', 10);
    store.seedChild('c2', 'Alex', 10);
    store.seedJob(makeJob({ id: 'j_check', childId: 'c1', rewardCoins: 10 }));

    await assert.rejects(() => store.approveJobTx('j_check', 'c1'), /marked done/);
    await store.submitJob('j_check');
    await assert.rejects(() => store.approveJobTx('j_check', 'c2'), /different child/);
  });

  console.log(`\nPASS: All ${passed} Stage 3 Gummy Jobs tests passed.`);
}

run().catch((err) => {
  console.error('Stage 3 tests failed:', err);
  process.exit(1);
});
