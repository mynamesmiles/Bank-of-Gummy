import React, { useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, History, PlusCircle } from 'lucide-react';
import {
  buildCreditSummaryMap,
  buildReversedTxMap,
  createActionKey,
  getChildFacingCategoryLabel,
  groupTransactionsByDate,
  TRANSACTION_CATEGORY_META,
  TRANSACTION_TYPES,
  validateCoinAmount,
} from '../lib/ledgerLogic';
import { ChildProfile, CoinTransaction, TransactionType } from '../types';

interface TransactionLedgerProps {
  mode: 'child' | 'parent';
  currencyName: string;
  timezone?: string;
  transactions: CoinTransaction[];
  childrenList?: ChildProfile[];
  /** Optional single-child lock when rendered in child mode */
  lockedChildId?: string;
  hasOlderAvailable?: boolean;
  loadingOlder?: boolean;
  onLoadOlder?: () => Promise<void>;
  onCreditTransaction?: (
    tx: CoinTransaction,
    input: { amount: number; reason: string; actionKey: string }
  ) => Promise<void>;
}

export const TransactionLedger: React.FC<TransactionLedgerProps> = ({
  mode,
  currencyName,
  timezone,
  transactions,
  childrenList = [],
  lockedChildId,
  hasOlderAvailable = false,
  loadingOlder = false,
  onLoadOlder,
  onCreditTransaction,
}) => {
  const [selectedChildFilter, setSelectedChildFilter] = useState<string>('all');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [creditingTxId, setCreditingTxId] = useState<string | null>(null);
  const [creditAmountInput, setCreditAmountInput] = useState('');
  const [creditReason, setCreditReason] = useState('');
  const [creditActionKey, setCreditActionKey] = useState('');
  const [creditBusy, setCreditBusy] = useState(false);
  const [creditError, setCreditError] = useState<string | null>(null);

  const childMap = useMemo(
    () => new Map(childrenList.map((c) => [c.id, c])),
    [childrenList]
  );

  // Derived immutably from historical reversal records — original transactions are never mutated
  const reversedMap = useMemo(() => buildReversedTxMap(transactions), [transactions]);
  // Derived immutably from linked credit entries
  const creditSummaryMap = useMemo(() => buildCreditSummaryMap(transactions), [transactions]);

  const txById = useMemo(
    () => new Map(transactions.map((t) => [t.id, t])),
    [transactions]
  );

  const filtered = useMemo(() => {
    return transactions.filter((tx) => {
      if (lockedChildId && tx.childId !== lockedChildId) return false;
      if (!lockedChildId && selectedChildFilter !== 'all' && tx.childId !== selectedChildFilter) {
        return false;
      }
      if (selectedCategory !== 'all' && tx.type !== selectedCategory) return false;
      return true;
    });
  }, [transactions, lockedChildId, selectedChildFilter, selectedCategory]);

  const dateGroups = useMemo(
    () => groupTransactionsByDate(filtered, timezone),
    [filtered, timezone]
  );

  const presentTypes = useMemo(() => {
    const set = new Set<TransactionType>(
      transactions
        .filter((tx) => !lockedChildId || tx.childId === lockedChildId)
        .map((t) => t.type)
    );
    return TRANSACTION_TYPES.filter((t) => set.has(t));
  }, [transactions, lockedChildId]);

  const openCreditForm = (tx: CoinTransaction, remainingAmount: number) => {
    setCreditingTxId(tx.id);
    setCreditAmountInput(String(remainingAmount));
    setCreditReason('');
    // One idempotency key per logical confirmation flow; reused on retry until cancelled or completed
    setCreditActionKey(createActionKey('cred'));
    setCreditError(null);
  };

  const resetCreditForm = () => {
    setCreditingTxId(null);
    setCreditAmountInput('');
    setCreditReason('');
    setCreditActionKey('');
    setCreditError(null);
  };

  const handleConfirmCredit = async (tx: CoinTransaction, remainingAmount: number) => {
    if (!onCreditTransaction) return;
    const check = validateCoinAmount(creditAmountInput, {
      min: 1,
      max: remainingAmount,
      label: 'Credit amount',
    });
    if (!check.ok) {
      setCreditError(check.error || 'Please enter a valid whole-number credit amount.');
      return;
    }
    const cleanReason = creditReason.trim();
    if (!cleanReason) {
      setCreditError('Please enter a short reason for this credit.');
      return;
    }
    setCreditBusy(true);
    setCreditError(null);
    try {
      await onCreditTransaction(tx, {
        amount: check.value,
        reason: cleanReason,
        actionKey: creditActionKey || createActionKey('cred'),
      });
      resetCreditForm();
    } catch (err) {
      setCreditError(
        err instanceof Error ? err.message : 'Could not add this credit.'
      );
    } finally {
      setCreditBusy(false);
    }
  };

  const canCredit = (tx: CoinTransaction): boolean => {
    if (mode !== 'parent' || !onCreditTransaction) return false;
    if (tx.amountCoins >= 0 || tx.type === 'credit' || tx.type === 'reversal') return false;
    if (reversedMap.has(tx.id)) return false;
    const summary = creditSummaryMap.get(tx.id);
    return Boolean(summary && summary.remainingAmount > 0);
  };

  return (
    <section className="bg-white border border-[#E5E1D8] rounded-2xl p-5 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-semibold text-[#1F2320] flex items-center gap-2">
            <History className="w-5 h-5 text-[#1B6F50]" aria-hidden="true" />
            {mode === 'parent' ? 'Family Coin Ledger' : 'Transaction history'}
          </h2>
          <p className="text-xs text-[#5B615C] mt-0.5">
            {mode === 'parent'
              ? `Every ${currencyName} movement is kept permanently. Incorrect deductions can be corrected with a linked credit.`
              : `Every ${currencyName} you earn, save, or spend, grouped by date.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {mode === 'parent' && childrenList.length > 0 && (
            <label className="sr-only" htmlFor="ledger-child-filter">
              Filter by child
            </label>
          )}
          {mode === 'parent' && childrenList.length > 0 && (
            <select
              id="ledger-child-filter"
              value={selectedChildFilter}
              onChange={(e) => setSelectedChildFilter(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs text-[#1F2320]"
            >
              <option value="all">All children</option>
              {childrenList.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  {ch.name}
                  {ch.status === 'archived' ? ' (archived)' : ''}
                </option>
              ))}
            </select>
          )}

          {presentTypes.length > 1 && (
            <>
              <label className="sr-only" htmlFor="ledger-type-filter">
                Filter by category
              </label>
              <select
                id="ledger-type-filter"
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs text-[#1F2320]"
              >
                <option value="all">All categories</option>
                {presentTypes.map((t) => (
                  <option key={t} value={t}>
                    {TRANSACTION_CATEGORY_META[t].label}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>
      </div>

      {creditError && (
        <div
          role="alert"
          className="text-xs sm:text-sm text-[#B8424D] bg-[#FCECEE] border border-[#B8424D]/25 rounded-xl px-4 py-2.5"
        >
          {creditError}
        </div>
      )}

      {dateGroups.length === 0 ? (
        <div className="py-10 text-center space-y-1">
          <p className="text-sm font-medium text-[#1F2320]">No transactions found yet</p>
          <p className="text-xs text-[#5B615C]">
            {selectedCategory !== 'all' || selectedChildFilter !== 'all'
              ? 'Try clearing the filters to view more entries.'
              : 'Complete a Gummy Job, pay a Mini-Bill, or receive pocket money to see your first entry.'}
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {dateGroups.map((group) => (
            <div key={group.dateKey} className="space-y-2">
              <div className="flex items-center justify-between border-b border-[#E5E1D8] pb-1.5">
                <h3 className="text-xs font-semibold tracking-wide text-[#5B615C] uppercase">
                  {group.dateLabel}
                </h3>
                <span className="text-[11px] text-[#7A807A] tabular-nums">
                  {group.entries.length} {group.entries.length === 1 ? 'entry' : 'entries'}
                </span>
              </div>

              <ul className="divide-y divide-[#E5E1D8]/80">
                {group.entries.map(({ tx, timeLabel }) => {
                  const isAddition = tx.amountCoins > 0;
                  const child = childMap.get(tx.childId);
                  const reversalTx = reversedMap.get(tx.id);
                  const originalReversedTx = tx.reversesTxId ? txById.get(tx.reversesTxId) : undefined;
                  const creditSummary = creditSummaryMap.get(tx.id);
                  const originalCreditedTx = tx.creditsTxId ? txById.get(tx.creditsTxId) : undefined;
                  const categoryLabel = getChildFacingCategoryLabel(tx.type);
                  const isCrediting = creditingTxId === tx.id;
                  const showBeforeAfter = typeof tx.balanceBefore === 'number';

                  return (
                    <li
                      key={tx.id}
                      id={`tx-${tx.id}`}
                      className="py-3.5 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <span
                            className={`mt-0.5 w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                              isAddition
                                ? 'bg-[#E7F3EE] text-[#1B6F50]'
                                : 'bg-[#FCECEE] text-[#B8424D]'
                            }`}
                            aria-hidden="true"
                          >
                            {isAddition ? (
                              <ArrowDownLeft className="w-4 h-4" />
                            ) : (
                              <ArrowUpRight className="w-4 h-4" />
                            )}
                          </span>

                          <div className="min-w-0 space-y-0.5">
                            <p className="text-sm font-semibold text-[#1F2320] break-words">
                              {tx.title}
                            </p>
                            <p className="text-xs text-[#5B615C] break-words">
                              {tx.note || TRANSACTION_CATEGORY_META[tx.type]?.childSummary || ''}
                            </p>
                            {tx.type === 'shop_purchase' && typeof tx.originalPriceCoins === 'number' && (
                              <p className="text-[11px] font-medium text-[#1F2320] tabular-nums">
                                Original {tx.originalPriceCoins} · Discount -{tx.discountCoins ?? 0} · Final {tx.finalPriceCoins ?? Math.abs(tx.amountCoins)} {currencyName}
                              </p>
                            )}
                            <p className="text-[11px] text-[#7A807A] flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                              <span>{timeLabel}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-medium text-[#5B615C]">{categoryLabel}</span>
                              {mode === 'parent' && child && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{child.name}</span>
                                </>
                              )}
                              {tx.authorizedBy && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>By {tx.authorizedBy}</span>
                                </>
                              )}
                              {tx.scheduledDate && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>Scheduled {tx.scheduledDate}</span>
                                </>
                              )}
                              {mode === 'parent' && typeof tx.ledgerSeq === 'number' && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>#{tx.ledgerSeq}</span>
                                </>
                              )}
                            </p>

                            {creditSummary && creditSummary.creditedTotal > 0 && (
                              <p className="text-[11px] font-medium text-[#1B6F50] pt-0.5 tabular-nums">
                                {creditSummary.isFullyCredited
                                  ? `Credited in full (+${creditSummary.creditedTotal} ${currencyName})`
                                  : `Credited +${creditSummary.creditedTotal} of ${creditSummary.originalAmount} ${currencyName} · ${creditSummary.remainingAmount} remaining`}
                                {creditSummary.creditTxs[0] && (
                                  <a
                                    href={`#tx-${creditSummary.creditTxs[0].id}`}
                                    className="ml-1.5 underline underline-offset-2 hover:text-[#13523B]"
                                  >
                                    View credit
                                  </a>
                                )}
                              </p>
                            )}
                            {tx.type === 'credit' && tx.creditsTxId && (
                              <p className="text-[11px] font-medium text-[#1B6F50] pt-0.5">
                                Credit for:{' '}
                                <a
                                  href={`#tx-${tx.creditsTxId}`}
                                  className="underline underline-offset-2 hover:text-[#13523B]"
                                >
                                  {originalCreditedTx ? originalCreditedTx.title : tx.creditsTxId}
                                </a>
                              </p>
                            )}
                            {reversalTx && (
                              <p className="text-[11px] font-medium text-[#9F6313] pt-0.5">
                                Reversed by a later entry ({reversalTx.amountCoins > 0 ? `+${reversalTx.amountCoins}` : reversalTx.amountCoins} Coins)
                                <a
                                  href={`#tx-${reversalTx.id}`}
                                  className="ml-1.5 underline underline-offset-2 hover:text-[#7B4B0B]"
                                >
                                  View reversal
                                </a>
                              </p>
                            )}
                            {tx.type === 'reversal' && tx.reversesTxId && (
                              <p className="text-[11px] font-medium text-[#3C4D7E] pt-0.5">
                                Reverses:{' '}
                                <a
                                  href={`#tx-${tx.reversesTxId}`}
                                  className="underline underline-offset-2 hover:text-[#2B3860]"
                                >
                                  {originalReversedTx ? originalReversedTx.title : tx.reversesTxId}
                                </a>
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="text-right shrink-0 space-y-0.5">
                          <p
                            className={`font-mono text-sm sm:text-base font-semibold tabular-nums whitespace-nowrap ${
                              isAddition ? 'text-[#1B6F50]' : 'text-[#B8424D]'
                            }`}
                          >
                            {isAddition ? `+${tx.amountCoins}` : tx.amountCoins}
                          </p>
                          <p className="font-mono text-[11px] text-[#5B615C] tabular-nums whitespace-nowrap">
                            {showBeforeAfter
                              ? `${tx.balanceBefore} → ${tx.balanceAfter}`
                              : `Bal ${tx.balanceAfter}`}
                          </p>
                          {canCredit(tx) && creditSummary && !isCrediting && (
                            <button
                              type="button"
                              onClick={() => openCreditForm(tx, creditSummary.remainingAmount)}
                              className="inline-flex items-center gap-1 mt-1 text-[11px] font-medium text-[#5B615C] hover:text-[#1B6F50] cursor-pointer"
                            >
                              <PlusCircle className="w-3 h-3" aria-hidden="true" />
                              Credit
                            </button>
                          )}
                        </div>
                      </div>

                      {isCrediting && creditSummary && (
                        <div className="ml-11 p-3.5 rounded-xl bg-[#F9F8F5] border border-[#E5E1D8] space-y-2.5">
                          <div className="space-y-0.5">
                            <p className="text-xs font-semibold text-[#1F2320]">
                              Credit this transaction
                            </p>
                            <p className="text-[11px] text-[#5B615C] tabular-nums">
                              Original deduction: {creditSummary.originalAmount} {currencyName}
                              {creditSummary.creditedTotal > 0
                                ? ` · Already credited: ${creditSummary.creditedTotal} · Remaining: ${creditSummary.remainingAmount}`
                                : ` · Remaining to credit: ${creditSummary.remainingAmount}`}
                              . The original entry stays unchanged.
                            </p>
                          </div>
                          <div className="grid sm:grid-cols-4 gap-2">
                            <label className="block sm:col-span-1">
                              <span className="sr-only">Credit amount</span>
                              <input
                                type="number"
                                step={1}
                                min={1}
                                max={creditSummary.remainingAmount}
                                value={creditAmountInput}
                                onChange={(e) => setCreditAmountInput(e.target.value)}
                                placeholder="Coins"
                                className="w-full px-3 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs tabular-nums"
                              />
                            </label>
                            <label className="block sm:col-span-3">
                              <span className="sr-only">Reason for credit</span>
                              <input
                                type="text"
                                maxLength={80}
                                value={creditReason}
                                onChange={(e) => setCreditReason(e.target.value)}
                                placeholder="Reason for credit (e.g. Deduction made by mistake)"
                                className="w-full px-3 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                              />
                            </label>
                          </div>
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            <button
                              type="button"
                              disabled={creditBusy}
                              onClick={resetCreditForm}
                              className="px-3 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs font-medium text-[#5B615C] cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={creditBusy}
                              onClick={() => void handleConfirmCredit(tx, creditSummary.remainingAmount)}
                              className="px-3.5 py-1.5 rounded-lg bg-[#1B6F50] text-white text-xs font-semibold hover:bg-[#13523B] disabled:opacity-60 cursor-pointer"
                            >
                              {creditBusy ? 'Crediting...' : 'Confirm credit'}
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}

      {onLoadOlder && hasOlderAvailable && (
        <div className="pt-2 flex justify-center border-t border-[#E5E1D8]">
          <button
            type="button"
            disabled={loadingOlder}
            onClick={() => void onLoadOlder()}
            className="px-4 py-2 rounded-lg border border-[#D4CEC2] bg-[#F9F8F5] text-xs font-medium text-[#1F2320] hover:bg-[#F3F1EC] disabled:opacity-60 cursor-pointer"
          >
            {loadingOlder ? 'Loading older transactions...' : 'Load older transactions'}
          </button>
        </div>
      )}
    </section>
  );
};
