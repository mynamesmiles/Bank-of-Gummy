import assert from 'node:assert/strict';
import { Timestamp } from 'firebase/firestore';
import {
  adjustmentTxId,
  allowanceTxId,
  billTxId,
  buildCreditSummaryMap,
  buildReversedTxMap,
  compareTransactionsNewestFirst,
  computeBalanceTransition,
  computeReversalTransition,
  creditTxId,
  formatActualDateTime,
  getChildFacingCategoryLabel,
  groupTransactionsByDate,
  jobTxId,
  nextLedgerSequence,
  openingTxId,
  reversalTxId,
  savingDepositTxId,
  savingMaturityTxId,
  shopTxId,
  TRANSACTION_TYPES,
  validateCoinAmount,
  validateCreditRequest,
} from '../src/lib/ledgerLogic';
import type { CoinTransaction } from '../src/types';

// Minimal in-memory optimistic-concurrency transaction simulator mirroring Firestore runTransaction
interface MemChild {
  id: string;
  name: string;
  coinBalance: number;
  lastLedgerSeq: number;
  version: number;
}

class MemLedgerStore {
  children = new Map<string, MemChild>();
  transactions = new Map<string, CoinTransaction>();

  seedChild(id: string, name: string, coinBalance: number, lastLedgerSeq = 0) {
    this.children.set(id, { id, name, coinBalance, lastLedgerSeq, version: 1 });
  }

  /** Simulates atomic read-check-write with conflict detection */
  async runTx<T>(
    childId: string,
    fn: (child: Readonly<MemChild>, txMap: ReadonlyMap<string, CoinTransaction>) => {
      result: T;
      nextBalance?: number;
      nextSeq?: number;
      newTx?: CoinTransaction;
    },
    injectConcurrentMutationBeforeCommit?: () => void
  ): Promise<T> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const snap = this.children.get(childId);
      if (!snap) throw new Error('Child not found');
      const readVersion = snap.version;
      const snapshotCopy = { ...snap };
      const outcome = fn(snapshotCopy, this.transactions);

      if (attempt === 0 && injectConcurrentMutationBeforeCommit) {
        injectConcurrentMutationBeforeCommit();
      }

      const live = this.children.get(childId)!;
      if (live.version !== readVersion) {
        // Optimistic conflict detected — retry against latest committed balance
        continue;
      }

      if (outcome.newTx && this.transactions.has(outcome.newTx.id)) {
        throw new Error(`Duplicate tx ID blocked: ${outcome.newTx.id}`);
      }
      if (typeof outcome.nextBalance === 'number') {
        live.coinBalance = outcome.nextBalance;
      }
      if (typeof outcome.nextSeq === 'number') {
        live.lastLedgerSeq = outcome.nextSeq;
      }
      if (outcome.newTx || typeof outcome.nextBalance === 'number' || typeof outcome.nextSeq === 'number') {
        live.version += 1;
      }
      if (outcome.newTx) {
        this.transactions.set(outcome.newTx.id, outcome.newTx);
      }
      return outcome.result;
    }
    throw new Error('Transaction exceeded max retries');
  }
}

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

function makeFakeTs(iso: string) {
  const ms = Date.parse(iso);
  return {
    toMillis: () => ms,
    seconds: Math.floor(ms / 1000),
    nanoseconds: 0,
  } as unknown as Timestamp;
}

async function main() {
  // 1. Initial balance & whole-number validation
  await test('1. Initial balance validation accepts whole integers and rejects decimals/negatives', () => {
    assert.deepEqual(validateCoinAmount('0', { min: 0, max: 1000000 }), { ok: true, value: 0 });
    assert.deepEqual(validateCoinAmount('25', { min: 1 }), { ok: true, value: 25 });
    assert.equal(validateCoinAmount('5.5', { min: 1 }).ok, false);
    assert.equal(validateCoinAmount('-3', { min: 1 }).ok, false);
    assert.equal(validateCoinAmount('0', { min: 1 }).ok, false);
    assert.equal(validateCoinAmount('', { min: 1 }).ok, false);
    assert.equal(validateCoinAmount('100001', { min: 1, max: 100000 }).ok, false);
    assert.equal(validateCoinAmount('12abc', { min: 1 }).ok, false);
  });

  // 2. Adding Coins
  await test('2. Adding Coins updates balance accurately', () => {
    const t = computeBalanceTransition(20, 15);
    assert.deepEqual(t, { balanceBefore: 20, amountCoins: 15, balanceAfter: 35 });
    assert.equal(nextLedgerSequence(undefined), 1);
    assert.equal(nextLedgerSequence(4), 5);
  });

  // 3. Removing Coins
  await test('3. Removing Coins updates balance accurately down to zero', () => {
    const t = computeBalanceTransition(15, -15);
    assert.deepEqual(t, { balanceBefore: 15, amountCoins: -15, balanceAfter: 0 });
  });

  // 4. Rejecting deductions exceeding available balance (no overdrafts)
  await test('4. Rejects deductions that would make balance negative', () => {
    assert.throws(
      () => computeBalanceTransition(10, -11),
      /Not enough Gummy Coins.*short by 1/i
    );
    assert.throws(() => computeBalanceTransition(0, -1), /cannot go below 0/i);
    assert.throws(() => computeBalanceTransition(1000000, 1), /cannot exceed/i);
  });

  // 5. Before/after balance tracking
  await test('5. Tracks accurate balanceBefore and balanceAfter across sequential movements', () => {
    const b1 = computeBalanceTransition(0, 30);
    const b2 = computeBalanceTransition(b1.balanceAfter, -12);
    const b3 = computeBalanceTransition(b2.balanceAfter, 5);
    assert.equal(b1.balanceBefore, 0);
    assert.equal(b1.balanceAfter, 30);
    assert.equal(b2.balanceBefore, 30);
    assert.equal(b2.balanceAfter, 18);
    assert.equal(b3.balanceBefore, 18);
    assert.equal(b3.balanceAfter, 23);
  });

  // 6. Accurate actual dates & times (never relative "Today"/"Yesterday") and grouping
  await test('6. Formats actual dates and times in family timezone and groups newest first', () => {
    const isoA = '2027-01-01T09:15:00.000Z';
    const isoB = '2027-01-01T14:40:00.000Z';
    const isoC = '2026-12-31T23:30:00.000Z'; // 2027-01-01T00:30 in Europe/Berlin? Stay in UTC for exact assertion
    const parts = formatActualDateTime(Date.parse(isoB), 'UTC');
    assert.equal(parts.dateKey, '2027-01-01');
    assert.equal(parts.timeLabel, '14:40');
    assert.equal(/today|yesterday|tomorrow/i.test(parts.dateLabel), false);
    assert.match(parts.dateLabel, /2027/);

    const txs: CoinTransaction[] = [
      {
        id: 't1',
        ownerId: 'u1',
        childId: 'c1',
        character: 'banker',
        type: 'allowance',
        amountCoins: 10,
        balanceBefore: 0,
        balanceAfter: 10,
        title: 'Pocket money',
        note: '',
        ledgerSeq: 1,
        createdAt: makeFakeTs(isoC),
      },
      {
        id: 't2',
        ownerId: 'u1',
        childId: 'c1',
        character: 'banker',
        type: 'job',
        amountCoins: 5,
        balanceBefore: 10,
        balanceAfter: 15,
        title: 'Morning job',
        note: '',
        ledgerSeq: 2,
        createdAt: makeFakeTs(isoA),
      },
      {
        id: 't3',
        ownerId: 'u1',
        childId: 'c1',
        character: 'shopkeeper',
        type: 'shop_purchase',
        amountCoins: -4,
        balanceBefore: 15,
        balanceAfter: 11,
        title: 'Sticker pack',
        note: '',
        ledgerSeq: 3,
        createdAt: makeFakeTs(isoB),
      },
    ];

    // Same-timestamp sequence ordering check
    const sameTimeA = { ...txs[1], id: 'same_a', ledgerSeq: 10, createdAt: makeFakeTs(isoB) };
    const sameTimeB = { ...txs[2], id: 'same_b', ledgerSeq: 11, createdAt: makeFakeTs(isoB) };
    assert.ok(compareTransactionsNewestFirst(sameTimeB, sameTimeA) < 0);

    const groups = groupTransactionsByDate(txs, 'UTC');
    assert.equal(groups.length, 2);
    assert.equal(groups[0].dateKey, '2027-01-01');
    assert.deepEqual(
      groups[0].entries.map((e) => e.tx.id),
      ['t3', 't2']
    );
    assert.equal(groups[1].dateKey, '2026-12-31');
    assert.equal(groups[1].entries[0].tx.id, 't1');
  });

  // 7. Duplicate submission prevention via deterministic IDs
  await test('7. Deterministic transaction IDs prevent duplicate payouts/adjustments on retry', () => {
    assert.equal(adjustmentTxId('act_123'), adjustmentTxId('act_123'));
    assert.notEqual(adjustmentTxId('act_123'), adjustmentTxId('act_124'));
    assert.equal(allowanceTxId('ch_1', '2027-01-03'), allowanceTxId('ch_1', '2027-01-03'));
    assert.equal(jobTxId('job_9'), 'job_job_9');
    assert.equal(billTxId('bill_2', '2027-01-07'), 'bill_bill_2_2027-01-07');
    assert.equal(savingDepositTxId('sav_1'), 'savdep_sav_1');
    assert.equal(savingMaturityTxId('sav_1'), 'savmat_sav_1');
    assert.equal(shopTxId('req_5'), 'shop_req_5');
    assert.equal(openingTxId('ch_maya'), 'opening_ch_maya');
    assert.equal(reversalTxId('tx_abc'), 'rev_tx_abc');

    // Verify all future-compatible categories are present
    for (const cat of [
      'job',
      'job_bonus',
      'allowance',
      'bill',
      'savings_deposit',
      'savings_maturity',
      'shop_purchase',
      'refund',
      'fine',
      'compensation',
      'opening_balance',
      'reversal',
      'adjustment',
    ]) {
      assert.ok(TRANSACTION_TYPES.includes(cat as never), `Missing category: ${cat}`);
    }
  });

  // 8. Concurrent balance changes (optimistic retry prevents lost updates and overdrafts)
  await test('8. Concurrent balance updates retry atomically without lost updates or overdrafts', async () => {
    const store = new MemLedgerStore();
    store.seedChild('maya', 'Maya', 20, 0);

    // Tx A reads balance=20 and tries to spend 12; before it commits, Tx B spends 10 -> live=10
    // On retry, Tx A sees balance=10 and MUST reject -12 instead of silently going to -2!
    let injected = false;
    await assert.rejects(
      () =>
        store.runTx(
          'maya',
          (child) => {
            const tr = computeBalanceTransition(child.coinBalance, -12);
            const nextSeq = nextLedgerSequence(child.lastLedgerSeq);
            return {
              result: tr,
              nextBalance: tr.balanceAfter,
              nextSeq,
              newTx: {
                id: 'tx_spend_12',
                ownerId: 'u1',
                childId: 'maya',
                character: 'shopkeeper',
                type: 'shop_purchase',
                amountCoins: tr.amountCoins,
                balanceBefore: tr.balanceBefore,
                balanceAfter: tr.balanceAfter,
                title: 'Toy',
                note: '',
                ledgerSeq: nextSeq,
              },
            };
          },
          () => {
            if (!injected) {
              injected = true;
              const live = store.children.get('maya')!;
              live.coinBalance = 10;
              live.lastLedgerSeq = 1;
              live.version += 1;
            }
          }
        ),
      /Not enough Gummy Coins/i
    );
    assert.equal(store.children.get('maya')!.coinBalance, 10);
    assert.equal(store.transactions.has('tx_spend_12'), false);
  });

  // 9. Reversal of an existing transaction (preserves original immutable entry)
  await test('9. Reversal creates a linked immutable entry and blocks reversal when coins are already spent', () => {
    const original: CoinTransaction = {
      id: 'tx_bonus_1',
      ownerId: 'u1',
      childId: 'maya',
      character: 'banker',
      type: 'adjustment',
      amountCoins: 15,
      balanceBefore: 20,
      balanceAfter: 35,
      title: 'Bonus error',
      note: '',
      ledgerSeq: 2,
    };

    const revTransition = computeReversalTransition(original, 35, false);
    assert.deepEqual(revTransition, { balanceBefore: 35, amountCoins: -15, balanceAfter: 20 });

    const revTx: CoinTransaction = {
      ...original,
      id: reversalTxId(original.id),
      type: 'reversal',
      amountCoins: revTransition.amountCoins,
      balanceBefore: revTransition.balanceBefore,
      balanceAfter: revTransition.balanceAfter,
      reversesTxId: original.id,
      ledgerSeq: 3,
    };
    const revMap = buildReversedTxMap([original, revTx]);
    assert.equal(revMap.get(original.id)?.id, 'rev_tx_bonus_1');

    // Original transaction was never mutated
    assert.equal(original.amountCoins, 15);

    // Reject reversal when child already spent coins
    assert.throws(
      () => computeReversalTransition(original, 8, false),
      /already been spent.*manual parent adjustment/i
    );

    // Reject reversing a reversal
    assert.throws(
      () => computeReversalTransition(revTx, 50, false),
      /Reversal entries cannot be reversed again/i
    );
  });

  // 10. Double-reversal prevention
  await test('10. Double reversal is blocked by both logic and deterministic reversal ID', async () => {
    const orig: CoinTransaction = {
      id: 'tx_pay_1',
      ownerId: 'u1',
      childId: 'maya',
      character: 'banker',
      type: 'allowance',
      amountCoins: 10,
      balanceBefore: 10,
      balanceAfter: 20,
      title: 'Sunday Pocket Money',
      note: '',
      ledgerSeq: 1,
    };
    assert.throws(
      () => computeReversalTransition(orig, 20, true),
      /already been reversed/i
    );

    const store = new MemLedgerStore();
    store.seedChild('maya', 'Maya', 20, 1);
    store.transactions.set(orig.id, orig);

    // First reversal succeeds
    await store.runTx('maya', (child, txMap) => {
      const revId = reversalTxId(orig.id);
      assert.equal(txMap.has(revId), false);
      const tr = computeReversalTransition(orig, child.coinBalance, false);
      const seq = nextLedgerSequence(child.lastLedgerSeq);
      return {
        result: revId,
        nextBalance: tr.balanceAfter,
        nextSeq: seq,
        newTx: {
          ...orig,
          id: revId,
          type: 'reversal',
          amountCoins: tr.amountCoins,
          balanceBefore: tr.balanceBefore,
          balanceAfter: tr.balanceAfter,
          reversesTxId: orig.id,
          ledgerSeq: seq,
        },
      };
    });

    // Second reversal attempt sees existing deterministic ID and fails
    await assert.rejects(
      () =>
        store.runTx('maya', (child, txMap) => {
          const revId = reversalTxId(orig.id);
          const tr = computeReversalTransition(orig, child.coinBalance, txMap.has(revId));
          return { result: revId, nextBalance: tr.balanceAfter };
        }),
      /already been reversed/i
    );
    assert.equal(store.children.get('maya')!.coinBalance, 10);
  });

  // 11. New-child opening-balance initialization (deterministic ID, zero-start skip, idempotency)
  await test('11. New-child opening-balance initialization writes deterministic entry and is idempotent', async () => {
    const store = new MemLedgerStore();
    store.seedChild('c_new_pos', 'Maya', 48, 0);
    store.seedChild('c_new_zero', 'Sam', 0, 0);

    const initOpening = async (childId: string): Promise<boolean> => {
      const txId = openingTxId(childId);
      return store.runTx(childId, (child, txMap) => {
        if (txMap.has(txId) || child.coinBalance <= 0) {
          return { result: false, nextBalance: child.coinBalance, nextSeq: child.lastLedgerSeq };
        }
        const seq = nextLedgerSequence(child.lastLedgerSeq);
        return {
          result: true,
          nextBalance: child.coinBalance,
          nextSeq: seq,
          newTx: {
            id: txId,
            ownerId: 'u1',
            childId,
            character: 'banker',
            type: 'opening_balance',
            amountCoins: child.coinBalance,
            balanceBefore: 0,
            balanceAfter: child.coinBalance,
            title: 'Opening Coin Balance',
            note: 'Starting balance set when child profile was created.',
            authorizedBy: 'Parent',
            ledgerSeq: seq,
          },
        };
      });
    };

    assert.equal(await initOpening('c_new_pos'), true);
    assert.equal(await initOpening('c_new_zero'), false);
    assert.equal(await initOpening('c_new_pos'), false); // Idempotent retry

    const openingEntry = store.transactions.get(openingTxId('c_new_pos'));
    assert.ok(openingEntry);
    assert.equal(openingEntry.type, 'opening_balance');
    assert.equal(openingEntry.balanceBefore, 0);
    assert.equal(openingEntry.amountCoins, 48);
    assert.equal(openingEntry.balanceAfter, 48);
    assert.equal(openingEntry.ledgerSeq, 1);
    assert.equal(store.children.get('c_new_pos')!.coinBalance, 48);
    assert.equal(store.children.get('c_new_pos')!.lastLedgerSeq, 1);
    assert.equal(store.transactions.has(openingTxId('c_new_zero')), false);
  });

  // 12. Preservation of existing transaction history
  await test('12. Legacy transactions without balanceBefore/ledgerSeq remain sortable and displayable', () => {
    const legacyTx: CoinTransaction = {
      id: 'legacy_1',
      ownerId: 'u1',
      childId: 'c1',
      character: 'banker',
      type: 'allowance',
      amountCoins: 15,
      balanceAfter: 48,
      title: 'Sunday Pocket Money',
      note: 'Legacy entry',
      createdAt: makeFakeTs('2026-12-20T10:00:00.000Z'),
    };
    const stage2Tx: CoinTransaction = {
      id: 'stage2_1',
      ownerId: 'u1',
      childId: 'c1',
      character: 'banker',
      type: 'job',
      amountCoins: 8,
      balanceBefore: 48,
      balanceAfter: 56,
      title: 'Tidy toys',
      note: '',
      authorizedBy: 'Parent',
      ledgerSeq: 1,
      processedAtIso: '2027-01-01T12:00:00.000Z',
      createdAt: makeFakeTs('2027-01-01T12:00:00.000Z'),
    };

    const groups = groupTransactionsByDate([legacyTx, stage2Tx], 'UTC');
    assert.equal(groups.length, 2);
    assert.equal(groups[0].entries[0].tx.id, 'stage2_1');
    assert.equal(groups[1].entries[0].tx.id, 'legacy_1');
    assert.equal(groups[1].entries[0].tx.balanceAfter, 48);
  });

  // --- Simulated Firestore Security Rule Evaluator (NOT the live Firestore Emulator) ---
  // Mirrors match /families/{familyId}/transactions/{txId} in firestore.rules exactly
  // so we can verify both previously failing payloads and attack payloads locally.
  const isValidId = (id: unknown): id is string =>
    typeof id === 'string' && id.length >= 1 && id.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(id);
  const isValidIntRange = (v: unknown, minVal: number, maxVal: number): v is number =>
    typeof v === 'number' && Number.isInteger(v) && v >= minVal && v <= maxVal;
  const isValidDateStr = (d: unknown): boolean =>
    typeof d === 'string' && d.length === 10 && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(d);

  const ALLOWED_TX_KEYS = new Set([
    'ownerId', 'childId', 'character', 'type', 'amountCoins', 'balanceBefore', 'balanceAfter',
    'title', 'note', 'authorizedBy', 'relatedEventId', 'scheduledDate',
    'reversesTxId', 'creditsTxId', 'ledgerSeq', 'processedAtIso', 'createdAt',
  ]);
  const REQUIRED_TX_KEYS = [
    'ownerId', 'childId', 'character', 'type', 'amountCoins', 'balanceAfter', 'title', 'note', 'createdAt',
  ];
  const ALLOWED_CHARS = new Set(['banker', 'shopkeeper', 'judge']);
  const ALLOWED_TYPES = new Set<string>(TRANSACTION_TYPES);

  interface SimAuth { uid: string; emailVerified: boolean }
  interface SimContext {
    familyOwnerUid: string;
    existingChildren: Set<string>;
    existingTxs: Map<string, Record<string, unknown>>;
  }

  function simGetTx(auth: SimAuth | null, familyId: string, txId: string, ctx: SimContext): boolean {
    const isVerified = !!auth && auth.emailVerified;
    const isFamilyOwner = isVerified && auth!.uid === ctx.familyOwnerUid;
    const existing = ctx.existingTxs.get(txId) ?? null;
    return (
      isVerified &&
      isValidId(familyId) &&
      isValidId(txId) &&
      isFamilyOwner &&
      (existing === null || existing.ownerId === auth!.uid)
    );
  }

  function simCreateTx(
    auth: SimAuth | null,
    familyId: string,
    txId: string,
    data: Record<string, unknown>,
    ctx: SimContext
  ): boolean {
    if (!auth || !auth.emailVerified) return false;
    if (!isValidId(familyId) || !isValidId(txId)) return false;
    if (auth.uid !== ctx.familyOwnerUid) return false;
    if (ctx.existingTxs.has(txId)) return false; // create only
    const keys = Object.keys(data);
    if (!REQUIRED_TX_KEYS.every((k) => k in data)) return false;
    if (!keys.every((k) => ALLOWED_TX_KEYS.has(k))) return false;
    if (!isValidId(data.ownerId) || data.ownerId !== auth.uid) return false;
    if (!isValidId(data.childId) || !ctx.existingChildren.has(data.childId)) return false;
    if (typeof data.character !== 'string' || !ALLOWED_CHARS.has(data.character)) return false;
    if (typeof data.type !== 'string' || !ALLOWED_TYPES.has(data.type)) return false;
    if (!isValidIntRange(data.amountCoins, -1000000, 1000000) || data.amountCoins === 0) return false;
    if (!isValidIntRange(data.balanceAfter, 0, 1000000)) return false;
    if ('balanceBefore' in data) {
      if (!isValidIntRange(data.balanceBefore, 0, 1000000)) return false;
      if (data.balanceBefore + data.amountCoins !== data.balanceAfter) return false;
    }
    if (typeof data.title !== 'string' || data.title.length < 1 || data.title.length > 80) return false;
    if (typeof data.note !== 'string' || data.note.length > 200) return false;
    if ('authorizedBy' in data && (typeof data.authorizedBy !== 'string' || data.authorizedBy.length > 80)) return false;
    if ('relatedEventId' in data && !isValidId(data.relatedEventId)) return false;
    if ('scheduledDate' in data && !isValidDateStr(data.scheduledDate)) return false;
    if ('reversesTxId' in data && !isValidId(data.reversesTxId)) return false;
    if ('creditsTxId' in data && !isValidId(data.creditsTxId)) return false;
    if ('ledgerSeq' in data && !isValidIntRange(data.ledgerSeq, 1, 100000000)) return false;
    if ('processedAtIso' in data && (typeof data.processedAtIso !== 'string' || data.processedAtIso.length > 40)) return false;
    if (data.createdAt !== 'SERVER_TIME') return false;
    if (data.type === 'opening_balance') {
      if (txId !== `opening_${data.childId}`) return false;
      if (typeof data.amountCoins !== 'number' || data.amountCoins <= 0) return false;
      if ('balanceBefore' in data && data.balanceBefore !== 0) return false;
    }
    if (data.type === 'reversal') {
      if (typeof data.reversesTxId !== 'string' || txId !== `rev_${data.reversesTxId}`) return false;
      const orig = ctx.existingTxs.get(data.reversesTxId);
      if (!orig || orig.type === 'reversal' || orig.childId !== data.childId || orig.amountCoins !== -data.amountCoins) {
        return false;
      }
    }
    if ('creditsTxId' in data && data.type !== 'credit') return false;
    if (data.type === 'credit') {
      if (typeof data.creditsTxId !== 'string' || data.amountCoins <= 0) return false;
      if (!/^cred_[a-zA-Z0-9_-]+$/.test(txId)) return false;
      const orig = ctx.existingTxs.get(data.creditsTxId);
      if (
        !orig ||
        orig.childId !== data.childId ||
        typeof orig.amountCoins !== 'number' ||
        orig.amountCoins >= 0 ||
        orig.type === 'credit' ||
        orig.type === 'reversal' ||
        data.amountCoins > -orig.amountCoins
      ) {
        return false;
      }
    }
    return true;
  }

  const ownerAuth: SimAuth = { uid: 'uZkv7KIq3CV8Ef0UoxkErSQennl1', emailVerified: true };
  const intruderAuth: SimAuth = { uid: 'other_user_uid', emailVerified: true };
  const unverifiedAuth: SimAuth = { uid: ownerAuth.uid, emailVerified: false };
  const famId = 'fam_test_1';
  const morganId = 'ch_child_1';
  const simCtx: SimContext = {
    familyOwnerUid: ownerAuth.uid,
    existingChildren: new Set([morganId]),
    existingTxs: new Map(),
  };

  // 13. Valid new-child opening-balance transaction
  await test('13. [Sim Rule] Valid new-child opening-balance transaction succeeds and rejects non-zero balanceBefore or negative amount', () => {
    const txId = openingTxId(morganId);
    assert.equal(simGetTx(ownerAuth, famId, txId, simCtx), true);

    const openingPayload = {
      ownerId: ownerAuth.uid,
      childId: morganId,
      character: 'banker',
      type: 'opening_balance',
      amountCoins: 40,
      balanceBefore: 0,
      balanceAfter: 40,
      title: 'Opening Coin Balance',
      note: 'Starting balance set when child profile was created.',
      authorizedBy: 'Parent',
      ledgerSeq: 1,
      processedAtIso: '2027-01-01T14:00:00.000Z',
      createdAt: 'SERVER_TIME',
    };
    assert.equal(simCreateTx(ownerAuth, famId, txId, openingPayload, simCtx), true);
    // Must reject non-zero balanceBefore or negative opening amount
    assert.equal(
      simCreateTx(ownerAuth, famId, txId, { ...openingPayload, balanceBefore: 5, balanceAfter: 45 }, simCtx),
      false
    );
    assert.equal(
      simCreateTx(ownerAuth, famId, txId, { ...openingPayload, amountCoins: -10, balanceBefore: 10, balanceAfter: 0 }, simCtx),
      false
    );
  });

  // 14. Valid parent manual adjustment (Morgan: 5 -> 10, +5, Reason: Test, Authorised by: Miles)
  await test('14. [Sim Rule] Valid parent manual adjustment succeeds (non-existent get + create)', () => {
    const txId = adjustmentTxId('adj_m123_abc');
    assert.equal(simGetTx(ownerAuth, famId, txId, simCtx), true);

    const adjPayload = {
      ownerId: ownerAuth.uid,
      childId: morganId,
      character: 'banker',
      type: 'adjustment',
      amountCoins: 5,
      balanceBefore: 5,
      balanceAfter: 10,
      title: 'Test',
      note: 'Manual parent addition.',
      authorizedBy: 'Miles',
      ledgerSeq: 2,
      processedAtIso: '2027-01-01T14:00:00.000Z',
      createdAt: 'SERVER_TIME',
    };
    assert.equal(simCreateTx(ownerAuth, famId, txId, adjPayload, simCtx), true);
  });

  // 15. Reject unauthorised get and create
  await test('15. [Sim Rule] Rejects unauthorised, unverified, and spoofed-owner transaction reads/writes', () => {
    const txId = adjustmentTxId('adj_m123_unauth');
    const payload = {
      ownerId: ownerAuth.uid,
      childId: morganId,
      character: 'banker',
      type: 'adjustment',
      amountCoins: 5,
      balanceBefore: 5,
      balanceAfter: 10,
      title: 'Test',
      note: 'Manual parent addition.',
      authorizedBy: 'Miles',
      ledgerSeq: 1,
      processedAtIso: '2027-01-01T14:00:00.000Z',
      createdAt: 'SERVER_TIME',
    };
    assert.equal(simGetTx(null, famId, txId, simCtx), false);
    assert.equal(simGetTx(intruderAuth, famId, txId, simCtx), false);
    assert.equal(simGetTx(unverifiedAuth, famId, txId, simCtx), false);
    assert.equal(simCreateTx(null, famId, txId, payload, simCtx), false);
    assert.equal(simCreateTx(intruderAuth, famId, txId, payload, simCtx), false);
    assert.equal(simCreateTx(unverifiedAuth, famId, txId, payload, simCtx), false);
    assert.equal(simCreateTx(intruderAuth, famId, txId, { ...payload, ownerId: intruderAuth.uid }, simCtx), false);
  });

  // 16. Reject invalid balance calculation
  await test('16. [Sim Rule] Rejects invalid balanceBefore + amountCoins != balanceAfter and non-integer/zero amounts', () => {
    const txId = adjustmentTxId('adj_m123_badmath');
    const base = {
      ownerId: ownerAuth.uid,
      childId: morganId,
      character: 'banker',
      type: 'adjustment',
      amountCoins: 5,
      balanceBefore: 5,
      balanceAfter: 11, // wrong: 5 + 5 != 11
      title: 'Bad math',
      note: '',
      ledgerSeq: 1,
      createdAt: 'SERVER_TIME',
    };
    assert.equal(simCreateTx(ownerAuth, famId, txId, base, simCtx), false);
    assert.equal(simCreateTx(ownerAuth, famId, txId, { ...base, amountCoins: 0, balanceAfter: 5 }, simCtx), false);
    assert.equal(simCreateTx(ownerAuth, famId, txId, { ...base, amountCoins: 2.5, balanceAfter: 7.5 }, simCtx), false);
    // Negative balanceBefore must be rejected
    assert.equal(
      simCreateTx(
        ownerAuth,
        famId,
        openingTxId(morganId),
        { ...base, type: 'opening_balance', amountCoins: 40, balanceBefore: -35, balanceAfter: 5 },
        simCtx
      ),
      false
    );
  });

  // 17. Reject invalid document IDs
  await test('17. [Sim Rule] Rejects invalid transaction document IDs and mismatched opening/reversal IDs', () => {
    const base = {
      ownerId: ownerAuth.uid,
      childId: morganId,
      character: 'banker',
      type: 'adjustment',
      amountCoins: 5,
      balanceBefore: 5,
      balanceAfter: 10,
      title: 'Test',
      note: '',
      ledgerSeq: 1,
      createdAt: 'SERVER_TIME',
    };
    assert.equal(simCreateTx(ownerAuth, famId, 'bad id with spaces', base, simCtx), false);
    assert.equal(simCreateTx(ownerAuth, famId, 'bad.dot', base, simCtx), false);
    assert.equal(simCreateTx(ownerAuth, famId, 'x'.repeat(129), base, simCtx), false);
    assert.equal(
      simCreateTx(
        ownerAuth,
        famId,
        'wrong_opening_id',
        { ...base, type: 'opening_balance', amountCoins: 40, balanceBefore: 0, balanceAfter: 40 },
        simCtx
      ),
      false
    );
    assert.equal(
      simCreateTx(
        ownerAuth,
        famId,
        'wrong_rev_id',
        { ...base, type: 'reversal', amountCoins: -5, balanceBefore: 10, balanceAfter: 5, reversesTxId: 'tx_1' },
        simCtx
      ),
      false
    );
  });

  // 18. Preserve immutable transaction records (no overwrite / update / delete)
  await test('18. [Sim Rule] Preserves immutability (cannot overwrite existing transaction ID)', () => {
    const txId = adjustmentTxId('adj_m123_imm');
    const payload = {
      ownerId: ownerAuth.uid,
      childId: morganId,
      character: 'banker',
      type: 'adjustment',
      amountCoins: 5,
      balanceBefore: 5,
      balanceAfter: 10,
      title: 'Test',
      note: '',
      ledgerSeq: 1,
      createdAt: 'SERVER_TIME',
    };
    assert.equal(simCreateTx(ownerAuth, famId, txId, payload, simCtx), true);
    simCtx.existingTxs.set(txId, payload);
    assert.equal(simCreateTx(ownerAuth, famId, txId, payload, simCtx), false);
  });

  // 19. Preserve overdraft protection
  await test('19. [Sim Rule] Preserves overdraft protection (negative balanceAfter rejected)', () => {
    const txId = adjustmentTxId('adj_m123_overdraft');
    const payload = {
      ownerId: ownerAuth.uid,
      childId: morganId,
      character: 'banker',
      type: 'adjustment',
      amountCoins: -6,
      balanceBefore: 5,
      balanceAfter: -1,
      title: 'Too large deduction',
      note: '',
      ledgerSeq: 1,
      createdAt: 'SERVER_TIME',
    };
    assert.equal(simCreateTx(ownerAuth, famId, txId, payload, simCtx), false);
    assert.throws(() => computeBalanceTransition(5, -6), /cannot go below 0/i);
  });

  // 20. Full credit on a negative deduction (original untouched, balanceBefore/After accurate)
  await test('20. Full credit adds back full deduction, preserves original, and tracks balanceBefore/After', () => {
    const orig: CoinTransaction = {
      id: 'tx_ded_10',
      ownerId: ownerAuth.uid,
      childId: morganId,
      character: 'banker',
      type: 'adjustment',
      amountCoins: -10,
      balanceBefore: 25,
      balanceAfter: 15,
      title: 'Incorrect deduction',
      note: '',
      ledgerSeq: 1,
    };
    const res = validateCreditRequest(orig, 10, 0, false, 15);
    assert.deepEqual(res.transition, { balanceBefore: 15, amountCoins: 10, balanceAfter: 25 });
    assert.equal(res.creditedAfter, 10);
    assert.equal(res.remainingAfter, 0);
    assert.equal(orig.amountCoins, -10);
    assert.equal(getChildFacingCategoryLabel('credit'), 'Credit');

    const creditTx: CoinTransaction = {
      id: creditTxId(orig.id, 'cred_full_1'),
      ownerId: ownerAuth.uid,
      childId: morganId,
      character: 'banker',
      type: 'credit',
      amountCoins: 10,
      balanceBefore: 15,
      balanceAfter: 25,
      title: 'Deduction made by mistake',
      note: 'Deduction made by mistake (Credit for "Incorrect deduction")',
      authorizedBy: 'Miles',
      relatedEventId: orig.id,
      creditsTxId: orig.id,
      ledgerSeq: 2,
    };
    const summaryMap = buildCreditSummaryMap([orig, creditTx]);
    const summary = summaryMap.get(orig.id)!;
    assert.equal(summary.originalAmount, 10);
    assert.equal(summary.creditedTotal, 10);
    assert.equal(summary.remainingAmount, 0);
    assert.equal(summary.isFullyCredited, true);
    assert.equal(summary.creditTxs[0].id, creditTx.id);
  });

  // 21. Partial credit & multiple partial credits
  await test('21. Supports multiple partial credits up to the exact original deduction', () => {
    const orig: CoinTransaction = {
      id: 'tx_ded_part',
      ownerId: ownerAuth.uid,
      childId: morganId,
      character: 'shopkeeper',
      type: 'shop_purchase',
      amountCoins: -10,
      balanceBefore: 20,
      balanceAfter: 10,
      title: 'Sticker pack',
      note: '',
      ledgerSeq: 1,
    };
    const c1 = validateCreditRequest(orig, 4, 0, false, 10);
    assert.deepEqual(c1.transition, { balanceBefore: 10, amountCoins: 4, balanceAfter: 14 });
    assert.equal(c1.creditedAfter, 4);
    assert.equal(c1.remainingAfter, 6);

    const c2 = validateCreditRequest(orig, 6, c1.creditedAfter, false, c1.transition.balanceAfter);
    assert.deepEqual(c2.transition, { balanceBefore: 14, amountCoins: 6, balanceAfter: 20 });
    assert.equal(c2.creditedAfter, 10);
    assert.equal(c2.remainingAfter, 0);

    // Any further credit must fail
    assert.throws(
      () => validateCreditRequest(orig, 1, c2.creditedAfter, false, c2.transition.balanceAfter),
      /already been credited in full/i
    );

    const partTx1: CoinTransaction = {
      id: creditTxId(orig.id, 'p1'),
      ownerId: ownerAuth.uid,
      childId: morganId,
      character: 'shopkeeper',
      type: 'credit',
      amountCoins: 4,
      balanceBefore: 10,
      balanceAfter: 14,
      title: 'Partial refund',
      note: '',
      creditsTxId: orig.id,
      ledgerSeq: 2,
    };
    const midSummary = buildCreditSummaryMap([orig, partTx1]).get(orig.id)!;
    assert.equal(midSummary.isPartiallyCredited, true);
    assert.equal(midSummary.creditedTotal, 4);
    assert.equal(midSummary.remainingAmount, 6);
  });

  // 22. Reject over-credit, positive tx, credit-of-credit, and invalid amounts
  await test('22. Rejects over-crediting, positive/credit/reversal originals, and invalid amounts', () => {
    const origNeg: CoinTransaction = {
      id: 'tx_neg',
      ownerId: ownerAuth.uid,
      childId: morganId,
      character: 'banker',
      type: 'fine',
      amountCoins: -10,
      balanceBefore: 10,
      balanceAfter: 0,
      title: 'Late tidy',
      note: '',
    };
    const origPos: CoinTransaction = { ...origNeg, id: 'tx_pos', amountCoins: 10, type: 'allowance' };
    const origCredit: CoinTransaction = { ...origNeg, id: 'tx_cred', type: 'credit', amountCoins: 5 };
    const origRev: CoinTransaction = { ...origNeg, id: 'tx_rev', type: 'reversal', amountCoins: 10 };

    assert.throws(() => validateCreditRequest(origNeg, 11, 0, false, 0), /cannot be more than 10/i);
    assert.throws(() => validateCreditRequest(origNeg, 7, 4, false, 4), /exceeds the remaining 6/i);
    assert.throws(() => validateCreditRequest(origPos, 5, 0, false, 10), /Only negative deductions/i);
    assert.throws(() => validateCreditRequest(origCredit, 5, 0, false, 10), /Credit entries cannot be credited/i);
    assert.throws(() => validateCreditRequest(origRev, 5, 0, false, 10), /Historical reversal entries cannot be credited/i);
    assert.throws(() => validateCreditRequest(origNeg, 0, 0, false, 10), /at least 1/i);
    assert.throws(() => validateCreditRequest(origNeg, -5, 0, false, 10), /at least 1/i);
    assert.throws(() => validateCreditRequest(origNeg, 2.5, 0, false, 10), /whole number/i);
    assert.throws(() => validateCreditRequest(origNeg, '', 0, false, 10), /enter a whole-number/i);
    assert.throws(() => validateCreditRequest(origNeg, 'abc', 0, false, 10), /whole number/i);
  });

  // 23. Duplicate submission prevention (deterministic creditTxId)
  await test('23. Deterministic creditTxId prevents duplicate credits on retry', () => {
    const idA = creditTxId('tx_ded_10', 'cred_key_1');
    const idB = creditTxId('tx_ded_10', 'cred_key_1');
    const idC = creditTxId('tx_ded_10', 'cred_key_2');
    assert.equal(idA, idB);
    assert.notEqual(idA, idC);
    assert.match(idA, /^cred_[a-zA-Z0-9_-]+$/);
  });

  // 24. Two simultaneous credit attempts serialized on childRef cannot over-credit
  await test('24. Simultaneous credit attempts cannot over-credit the same original transaction', async () => {
    const store = new MemLedgerStore();
    store.seedChild(morganId, 'Morgan', 10, 1);
    const orig: CoinTransaction = {
      id: 'tx_race_10',
      ownerId: ownerAuth.uid,
      childId: morganId,
      character: 'banker',
      type: 'adjustment',
      amountCoins: -10,
      balanceBefore: 20,
      balanceAfter: 10,
      title: 'Accidental deduction',
      note: '',
      ledgerSeq: 1,
    };
    store.transactions.set(orig.id, orig);

    const sumCredits = (txMap: ReadonlyMap<string, CoinTransaction>) =>
      Array.from(txMap.values())
        .filter((t) => t.type === 'credit' && t.creditsTxId === orig.id)
        .reduce((sum, t) => sum + t.amountCoins, 0);

    let injected = false;
    // Device B reads balance=10, credited=0, wants to credit +7;
    // before Device B commits, Device A commits +7 (balance=17, lastLedgerSeq=2, version=2).
    // Device B retries against committed state, sees credited=7 (remaining=3), and MUST reject +7!
    await assert.rejects(
      () =>
        store.runTx(
          morganId,
          (child, txMap) => {
            const already = sumCredits(txMap);
            const validated = validateCreditRequest(orig, 7, already, false, child.coinBalance);
            const seq = nextLedgerSequence(child.lastLedgerSeq);
            return {
              result: validated,
              nextBalance: validated.transition.balanceAfter,
              nextSeq: seq,
              newTx: {
                id: creditTxId(orig.id, 'dev_b'),
                ownerId: ownerAuth.uid,
                childId: morganId,
                character: 'banker',
                type: 'credit',
                amountCoins: validated.transition.amountCoins,
                balanceBefore: validated.transition.balanceBefore,
                balanceAfter: validated.transition.balanceAfter,
                title: 'Device B credit',
                note: '',
                creditsTxId: orig.id,
                ledgerSeq: seq,
              },
            };
          },
          () => {
            if (!injected) {
              injected = true;
              const live = store.children.get(morganId)!;
              store.transactions.set(creditTxId(orig.id, 'dev_a'), {
                id: creditTxId(orig.id, 'dev_a'),
                ownerId: ownerAuth.uid,
                childId: morganId,
                character: 'banker',
                type: 'credit',
                amountCoins: 7,
                balanceBefore: 10,
                balanceAfter: 17,
                title: 'Device A credit',
                note: '',
                creditsTxId: orig.id,
                ledgerSeq: 2,
              });
              live.coinBalance = 17;
              live.lastLedgerSeq = 2;
              live.version += 1;
            }
          }
        ),
      /exceeds the remaining 3/i
    );
    assert.equal(store.children.get(morganId)!.coinBalance, 17);
    assert.equal(sumCredits(store.transactions), 7);
    assert.equal(store.transactions.has(creditTxId(orig.id, 'dev_b')), false);
  });

  // 25. Historical reversals remain readable and block double-crediting
  await test('25. Historical reversal records remain displayable and prevent crediting already-reversed deductions', () => {
    const orig: CoinTransaction = {
      id: 'tx_hist_rev',
      ownerId: ownerAuth.uid,
      childId: morganId,
      character: 'banker',
      type: 'bill',
      amountCoins: -5,
      balanceBefore: 20,
      balanceAfter: 15,
      title: 'Old bill',
      note: '',
      ledgerSeq: 1,
    };
    const rev: CoinTransaction = {
      id: reversalTxId(orig.id),
      ownerId: ownerAuth.uid,
      childId: morganId,
      character: 'banker',
      type: 'reversal',
      amountCoins: 5,
      balanceBefore: 15,
      balanceAfter: 20,
      title: 'Reversal: Old bill',
      note: '',
      reversesTxId: orig.id,
      ledgerSeq: 2,
    };
    assert.equal(buildReversedTxMap([orig, rev]).get(orig.id)?.id, rev.id);
    assert.equal(getChildFacingCategoryLabel('reversal'), 'Reversal');
    const summary = buildCreditSummaryMap([orig, rev]).get(orig.id)!;
    assert.equal(summary.remainingAmount, 0);
    assert.throws(() => validateCreditRequest(orig, 5, 0, true, 20), /already reversed/i);
  });

  // 26. Simulated Firestore rules for credit transactions
  await test('26. [Sim Rule] Enforces credit link, child match, positive amount <= deduction, and cred_ ID prefix', () => {
    const creditCtx: SimContext = {
      familyOwnerUid: ownerAuth.uid,
      existingChildren: new Set([morganId, 'other_child']),
      existingTxs: new Map([
        ['tx_orig_neg', { childId: morganId, type: 'adjustment', amountCoins: -10 }],
        ['tx_orig_pos', { childId: morganId, type: 'allowance', amountCoins: 10 }],
        ['tx_orig_rev', { childId: morganId, type: 'reversal', amountCoins: -5 }],
      ]),
    };
    const validCredit = {
      ownerId: ownerAuth.uid,
      childId: morganId,
      character: 'banker',
      type: 'credit',
      amountCoins: 6,
      balanceBefore: 10,
      balanceAfter: 16,
      title: 'Partial credit',
      note: 'Partial credit (Credit for "Incorrect deduction")',
      authorizedBy: 'Miles',
      relatedEventId: 'tx_orig_neg',
      creditsTxId: 'tx_orig_neg',
      ledgerSeq: 2,
      processedAtIso: '2027-01-01T14:30:00.000Z',
      createdAt: 'SERVER_TIME',
    };
    const cid = creditTxId('tx_orig_neg', 'act1');
    assert.equal(simCreateTx(ownerAuth, famId, cid, validCredit, creditCtx), true);
    // Reject unauthorized / non-matching child / positive original / reversal original / over-credit / bad ID / non-credit carrying creditsTxId
    assert.equal(simCreateTx(intruderAuth, famId, cid, validCredit, creditCtx), false);
    assert.equal(simCreateTx(ownerAuth, famId, cid, { ...validCredit, childId: 'other_child' }, creditCtx), false);
    assert.equal(simCreateTx(ownerAuth, famId, cid, { ...validCredit, creditsTxId: 'tx_orig_pos' }, creditCtx), false);
    assert.equal(simCreateTx(ownerAuth, famId, cid, { ...validCredit, creditsTxId: 'tx_orig_rev' }, creditCtx), false);
    assert.equal(simCreateTx(ownerAuth, famId, cid, { ...validCredit, amountCoins: 11, balanceAfter: 21 }, creditCtx), false);
    assert.equal(simCreateTx(ownerAuth, famId, 'bad_prefix_1', validCredit, creditCtx), false);
    assert.equal(simCreateTx(ownerAuth, famId, cid, { ...validCredit, type: 'adjustment' }, creditCtx), false);
  });

  console.log(`\nALL ${passed}/26 STAGE 2 TEST SCENARIOS PASSED.`);
  console.log('(Note: Tests 13-19 and 26 use an in-memory mirror of firestore.rules; Firestore Emulator is unavailable because Java is not installed.)');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
