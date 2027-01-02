import { CharacterKey, CoinTransaction, TransactionType } from '../types';

export const MIN_COIN_BALANCE = 0;
export const MAX_COIN_BALANCE = 1000000;
export const MAX_SINGLE_ADJUSTMENT = 100000;

export const TRANSACTION_TYPES: readonly TransactionType[] = [
  'allowance',
  'job',
  'job_bonus',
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
  'credit',
] as const;

export interface TransactionCategoryMeta {
  label: string;
  childSummary: string;
  defaultCharacter: CharacterKey;
}

export const TRANSACTION_CATEGORY_META: Record<TransactionType, TransactionCategoryMeta> = {
  allowance: {
    label: 'Pocket Money',
    childSummary: 'Regular allowance paid in',
    defaultCharacter: 'banker',
  },
  job: {
    label: 'Gummy Job',
    childSummary: 'Earned from finishing a job',
    defaultCharacter: 'banker',
  },
  job_bonus: {
    label: 'Job Bonus',
    childSummary: 'Extra coins for great effort',
    defaultCharacter: 'banker',
  },
  bill: {
    label: 'Mini-Bill',
    childSummary: 'Paid a recurring responsibility',
    defaultCharacter: 'banker',
  },
  savings_deposit: {
    label: 'Star Saving Deposit',
    childSummary: 'Tucked away in Star Savings',
    defaultCharacter: 'banker',
  },
  savings_maturity: {
    label: 'Star Saving Return',
    childSummary: 'Returned from Star Savings',
    defaultCharacter: 'banker',
  },
  shop_purchase: {
    label: 'Shop Purchase',
    childSummary: 'Spent on an approved reward',
    defaultCharacter: 'shopkeeper',
  },
  refund: {
    label: 'Shop Refund',
    childSummary: 'Coins returned from the Shop',
    defaultCharacter: 'shopkeeper',
  },
  fine: {
    label: 'Judge Fine',
    childSummary: 'Responsibility fine recorded',
    defaultCharacter: 'judge',
  },
  compensation: {
    label: 'Compensation',
    childSummary: 'Fairness payout received',
    defaultCharacter: 'judge',
  },
  opening_balance: {
    label: 'Opening Balance',
    childSummary: 'Starting coins when ledger began',
    defaultCharacter: 'banker',
  },
  reversal: {
    label: 'Reversal',
    childSummary: 'Corrected an earlier entry',
    defaultCharacter: 'banker',
  },
  adjustment: {
    label: 'Parent Adjustment',
    childSummary: 'Updated directly by a parent',
    defaultCharacter: 'banker',
  },
  credit: {
    label: 'Credit',
    childSummary: 'Credit linked to an earlier deduction',
    defaultCharacter: 'banker',
  },
};

export function sanitizeIdSegment(raw: string, maxLen = 60): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, maxLen);
  return cleaned || 'x';
}

export function createActionKey(prefix = 'act'): string {
  const rand =
    typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  const ts = Date.now().toString(36);
  return `${sanitizeIdSegment(prefix, 16)}_${ts}_${rand}`.slice(0, 80);
}

// Deterministic transaction IDs for duplicate / retry protection
export const openingTxId = (childId: string): string =>
  `opening_${sanitizeIdSegment(childId, 110)}`;

export const reversalTxId = (originalTxId: string): string =>
  `rev_${sanitizeIdSegment(originalTxId, 118)}`;

export const adjustmentTxId = (actionKey: string): string =>
  `adj_${sanitizeIdSegment(actionKey, 118)}`;

export const creditTxId = (originalTxId: string, actionKey: string): string =>
  `cred_${sanitizeIdSegment(originalTxId, 48)}_${sanitizeIdSegment(actionKey, 58)}`;

export const allowanceTxId = (childId: string, scheduledDate: string): string =>
  `allow_${sanitizeIdSegment(childId, 80)}_${sanitizeIdSegment(scheduledDate, 20)}`;

export const allowanceRuleTxId = (
  childId: string,
  ruleId: string,
  scheduledDate: string
): string =>
  `allowr_${sanitizeIdSegment(childId, 32)}_${sanitizeIdSegment(ruleId, 44)}_${sanitizeIdSegment(scheduledDate, 20)}`;

export const jobTxId = (jobId: string): string =>
  `job_${sanitizeIdSegment(jobId, 118)}`;

export const billTxId = (billId: string, dueDate: string): string =>
  `bill_${sanitizeIdSegment(billId, 80)}_${sanitizeIdSegment(dueDate, 20)}`;

export const savingDepositTxId = (savingId: string): string =>
  `savdep_${sanitizeIdSegment(savingId, 110)}`;

export const savingMaturityTxId = (savingId: string): string =>
  `savmat_${sanitizeIdSegment(savingId, 110)}`;

export const shopTxId = (reqId: string): string =>
  `shop_${sanitizeIdSegment(reqId, 118)}`;

export const shopRefundTxId = (reqId: string): string =>
  `shopref_${sanitizeIdSegment(reqId, 112)}`;

export const judgeFineTxId = (caseId: string, actionKey = 'initial'): string =>
  `jfine_${sanitizeIdSegment(caseId, 52)}_${sanitizeIdSegment(actionKey, 58)}`;

export const judgeCompTxId = (caseId: string, actionKey = 'initial'): string =>
  `jcomp_${sanitizeIdSegment(caseId, 52)}_${sanitizeIdSegment(actionKey, 58)}`;

export const judgeAmendTxId = (caseId: string, actionKey: string): string =>
  `jamend_${sanitizeIdSegment(caseId, 50)}_${sanitizeIdSegment(actionKey, 58)}`;

export const judgeCorrectionTxId = (caseId: string, targetTxId: string): string =>
  `jamend_${sanitizeIdSegment(caseId, 44)}_corr_${sanitizeIdSegment(targetTxId, 58)}`;

export const judgeHeroEventId = (caseId: string, actionKey = 'initial'): string =>
  `he_jdg_${sanitizeIdSegment(caseId, 50)}_${sanitizeIdSegment(actionKey, 56)}`;

export const judgeCorrectionHeroEventId = (caseId: string, targetHeroEventId: string): string =>
  `he_jcorr_${sanitizeIdSegment(caseId, 42)}_${sanitizeIdSegment(targetHeroEventId, 60)}`;

export interface CoinValidationResult {
  ok: boolean;
  value: number;
  error?: string;
}

export function validateCoinAmount(
  raw: string | number,
  options: { min?: number; max?: number; label?: string } = {}
): CoinValidationResult {
  const min = options.min ?? 1;
  const max = options.max ?? MAX_SINGLE_ADJUSTMENT;
  const label = options.label ?? 'Coin amount';
  const str = typeof raw === 'number' ? String(raw) : raw.trim();

  if (!str) {
    return { ok: false, value: 0, error: `Please enter a whole-number ${label.toLowerCase()}.` };
  }
  if (!/^-?\d+$/.test(str)) {
    return {
      ok: false,
      value: 0,
      error: `${label} must be a whole number of Gummy Coins (no decimals).`,
    };
  }
  const num = Number(str);
  if (!Number.isSafeInteger(num)) {
    return { ok: false, value: 0, error: `${label} is out of range.` };
  }
  if (num < min) {
    return {
      ok: false,
      value: num,
      error:
        min === 1
          ? `${label} must be at least 1 Coin.`
          : `${label} must be at least ${min} Coins.`,
    };
  }
  if (num > max) {
    return {
      ok: false,
      value: num,
      error: `${label} cannot be more than ${max.toLocaleString('en-GB')} Coins at once.`,
    };
  }
  return { ok: true, value: num };
}

export interface BalanceTransition {
  balanceBefore: number;
  amountCoins: number;
  balanceAfter: number;
}

export function computeBalanceTransition(
  currentBalance: number,
  signedDelta: number,
  maxBalance = MAX_COIN_BALANCE
): BalanceTransition {
  if (!Number.isInteger(currentBalance) || currentBalance < MIN_COIN_BALANCE) {
    throw new Error('The child balance is not a valid whole number.');
  }
  if (!Number.isInteger(signedDelta) || signedDelta === 0) {
    throw new Error('Coin movement must be a non-zero whole number.');
  }
  const balanceAfter = currentBalance + signedDelta;
  if (balanceAfter < MIN_COIN_BALANCE) {
    const shortBy = Math.abs(balanceAfter);
    throw new Error(
      `Not enough Gummy Coins. This child has ${currentBalance} Coins and would be short by ${shortBy}. Balances cannot go below 0.`
    );
  }
  if (balanceAfter > maxBalance) {
    throw new Error(
      `Balance cannot exceed ${maxBalance.toLocaleString('en-GB')} Gummy Coins.`
    );
  }
  return {
    balanceBefore: currentBalance,
    amountCoins: signedDelta,
    balanceAfter,
  };
}

export function nextLedgerSequence(currentLastSeq?: number | null): number {
  const safe = Number.isInteger(currentLastSeq) && (currentLastSeq as number) >= 0 ? (currentLastSeq as number) : 0;
  return safe + 1;
}

export function computeReversalTransition(
  originalTx: Pick<CoinTransaction, 'id' | 'type' | 'amountCoins' | 'title'>,
  currentBalance: number,
  alreadyReversed: boolean
): BalanceTransition {
  if (alreadyReversed) {
    throw new Error('This transaction has already been reversed.');
  }
  if (originalTx.type === 'reversal') {
    throw new Error(
      'Reversal entries cannot be reversed again. Please use a manual parent adjustment instead.'
    );
  }
  if (!Number.isInteger(originalTx.amountCoins) || originalTx.amountCoins === 0) {
    throw new Error('This transaction has an invalid Coin amount and cannot be reversed.');
  }
  const reverseDelta = -originalTx.amountCoins;
  if (currentBalance + reverseDelta < MIN_COIN_BALANCE) {
    const missing = Math.abs(currentBalance + reverseDelta);
    throw new Error(
      `Cannot reverse "${originalTx.title}" because ${missing} Coin${missing === 1 ? ' has' : 's have'} already been spent (current balance: ${currentBalance}, reversal needs: ${Math.abs(reverseDelta)}). Use a manual parent adjustment instead if needed.`
    );
  }
  return computeBalanceTransition(currentBalance, reverseDelta);
}

export function getTransactionTimestampMs(
  tx: Pick<CoinTransaction, 'createdAt' | 'processedAtIso'>
): number {
  const ts = tx.createdAt;
  if (ts && typeof ts.toMillis === 'function') {
    return ts.toMillis();
  }
  if (tx.processedAtIso) {
    const parsed = Date.parse(tx.processedAtIso);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

export function compareTransactionsNewestFirst(a: CoinTransaction, b: CoinTransaction): number {
  const ta = getTransactionTimestampMs(a);
  const tb = getTransactionTimestampMs(b);
  // Same child with ledgerSeq: strict sequence ordering wins even within same millisecond
  if (a.childId === b.childId && typeof a.ledgerSeq === 'number' && typeof b.ledgerSeq === 'number') {
    if (b.ledgerSeq !== a.ledgerSeq) return b.ledgerSeq - a.ledgerSeq;
  }
  if (tb !== ta) return tb - ta;
  const seqA = typeof a.ledgerSeq === 'number' ? a.ledgerSeq : -1;
  const seqB = typeof b.ledgerSeq === 'number' ? b.ledgerSeq : -1;
  if (seqB !== seqA) return seqB - seqA;
  return b.id.localeCompare(a.id);
}

export function buildReversedTxMap(transactions: CoinTransaction[]): Map<string, CoinTransaction> {
  const map = new Map<string, CoinTransaction>();
  for (const tx of transactions) {
    if (tx.type === 'reversal' && tx.reversesTxId) {
      map.set(tx.reversesTxId, tx);
    }
  }
  return map;
}

export interface CreditSummary {
  originalTxId: string;
  originalAmount: number;
  creditedTotal: number;
  remainingAmount: number;
  creditTxs: CoinTransaction[];
  isFullyCredited: boolean;
  isPartiallyCredited: boolean;
}

export function buildCreditSummaryMap(
  transactions: CoinTransaction[]
): Map<string, CreditSummary> {
  const reversedIds = new Set<string>();
  const creditsByOrig = new Map<string, CoinTransaction[]>();

  for (const tx of transactions) {
    if (tx.type === 'reversal' && tx.reversesTxId) {
      reversedIds.add(tx.reversesTxId);
    }
    if (tx.type === 'credit' && tx.creditsTxId && tx.amountCoins > 0) {
      const list = creditsByOrig.get(tx.creditsTxId) || [];
      list.push(tx);
      creditsByOrig.set(tx.creditsTxId, list);
    }
  }

  const map = new Map<string, CreditSummary>();
  for (const tx of transactions) {
    if (tx.amountCoins >= 0 || tx.type === 'credit' || tx.type === 'reversal') continue;
    const originalAmount = Math.abs(tx.amountCoins);
    const matchingCredits = (creditsByOrig.get(tx.id) || [])
      .filter((c) => c.childId === tx.childId)
      .sort(compareTransactionsNewestFirst);
    const creditedTotal = matchingCredits.reduce(
      (sum, c) => sum + (Number.isInteger(c.amountCoins) ? c.amountCoins : 0),
      0
    );
    const remainingAmount = reversedIds.has(tx.id)
      ? 0
      : Math.max(0, originalAmount - creditedTotal);
    map.set(tx.id, {
      originalTxId: tx.id,
      originalAmount,
      creditedTotal,
      remainingAmount,
      creditTxs: matchingCredits,
      isFullyCredited: creditedTotal >= originalAmount && originalAmount > 0,
      isPartiallyCredited: creditedTotal > 0 && creditedTotal < originalAmount,
    });
  }
  return map;
}

export interface CreditValidationResult {
  transition: BalanceTransition;
  creditedAfter: number;
  remainingAfter: number;
}

export function validateCreditRequest(
  originalTx: Pick<CoinTransaction, 'id' | 'type' | 'amountCoins' | 'title' | 'childId'>,
  rawAmount: string | number,
  alreadyCreditedTotal: number,
  hasHistoricalReversal: boolean,
  currentBalance: number
): CreditValidationResult {
  if (originalTx.type === 'credit') {
    throw new Error('Credit entries cannot be credited again.');
  }
  if (originalTx.type === 'reversal') {
    throw new Error('Historical reversal entries cannot be credited.');
  }
  if (!Number.isInteger(originalTx.amountCoins) || originalTx.amountCoins >= 0) {
    throw new Error('Only negative deductions can be credited.');
  }
  if (hasHistoricalReversal) {
    throw new Error('This transaction was already reversed and cannot be credited.');
  }
  const check = validateCoinAmount(rawAmount, {
    min: 1,
    max: Math.abs(originalTx.amountCoins),
    label: 'Credit amount',
  });
  if (!check.ok) {
    throw new Error(check.error || 'Please enter a valid whole-number credit amount.');
  }
  const originalDeduction = Math.abs(originalTx.amountCoins);
  const safeAlreadyCredited = Math.max(0, Math.round(alreadyCreditedTotal || 0));
  const remaining = Math.max(0, originalDeduction - safeAlreadyCredited);
  if (remaining === 0) {
    throw new Error(`"${originalTx.title}" has already been credited in full.`);
  }
  if (check.value > remaining) {
    throw new Error(
      `Credit amount (${check.value}) exceeds the remaining ${remaining} Coin${remaining === 1 ? '' : 's'} available to credit.`
    );
  }
  const transition = computeBalanceTransition(currentBalance, check.value);
  return {
    transition,
    creditedAfter: safeAlreadyCredited + check.value,
    remainingAfter: remaining - check.value,
  };
}

function safeTimeZone(tz?: string): string {
  if (!tz) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz }).format(new Date());
    return tz;
  } catch {
    return 'UTC';
  }
}

export interface DateFormatParts {
  dateKey: string;
  dateLabel: string;
  timeLabel: string;
}

/**
 * Formats an actual calendar date and time in the family's timezone.
 * Never returns relative labels like "Today" or "Yesterday" for ledger entries.
 */
export function formatActualDateTime(ms: number, timezone?: string): DateFormatParts {
  if (!ms || !Number.isFinite(ms)) {
    return { dateKey: 'unknown', dateLabel: 'Date pending', timeLabel: '—' };
  }
  const tz = safeTimeZone(timezone);
  const dt = new Date(ms);

  const keyFmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const dateFmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const timeFmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  return {
    dateKey: keyFmt.format(dt),
    dateLabel: dateFmt.format(dt),
    timeLabel: timeFmt.format(dt),
  };
}

export interface TransactionDateGroup {
  dateKey: string;
  dateLabel: string;
  entries: {
    tx: CoinTransaction;
    timeLabel: string;
  }[];
}

export function groupTransactionsByDate(
  transactions: CoinTransaction[],
  timezone?: string
): TransactionDateGroup[] {
  const sorted = [...transactions].sort(compareTransactionsNewestFirst);
  const groups = new Map<string, TransactionDateGroup>();

  for (const tx of sorted) {
    const ms = getTransactionTimestampMs(tx);
    const { dateKey, dateLabel, timeLabel } = formatActualDateTime(ms, timezone);
    let group = groups.get(dateKey);
    if (!group) {
      group = { dateKey, dateLabel, entries: [] };
      groups.set(dateKey, group);
    }
    group.entries.push({ tx, timeLabel });
  }

  return Array.from(groups.values());
}

export function getChildFacingCategoryLabel(type: TransactionType): string {
  return TRANSACTION_CATEGORY_META[type]?.label || 'Coin Entry';
}
