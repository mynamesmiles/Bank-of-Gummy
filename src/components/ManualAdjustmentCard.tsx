import React, { useMemo, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { adjustCoins } from '../lib/bankService';
import {
  computeBalanceTransition,
  createActionKey,
  validateCoinAmount,
} from '../lib/ledgerLogic';
import { ChildProfile } from '../types';

interface ManualAdjustmentCardProps {
  familyId: string;
  ownerId: string;
  currencyName: string;
  authorizedBy: string;
  activeChildren: ChildProfile[];
  onNotice: (msg: string) => void;
}

export const ManualAdjustmentCard: React.FC<ManualAdjustmentCardProps> = ({
  familyId,
  ownerId,
  currencyName,
  authorizedBy,
  activeChildren,
  onNotice,
}) => {
  const [childId, setChildId] = useState(activeChildren[0]?.id || '');
  const [direction, setDirection] = useState<'add' | 'remove'>('add');
  const [amountInput, setAmountInput] = useState('5');
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [actionKey, setActionKey] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedChild =
    activeChildren.find((c) => c.id === childId) || activeChildren[0] || null;

  const preview = useMemo(() => {
    if (!selectedChild) return { ok: false, error: 'Add a child first.', balanceAfter: 0, amount: 0 };
    const check = validateCoinAmount(amountInput, {
      min: 1,
      max: 100000,
      label: 'Adjustment amount',
    });
    if (!check.ok) {
      return { ok: false, error: check.error || 'Enter a whole number.', balanceAfter: selectedChild.coinBalance, amount: 0 };
    }
    try {
      const signed = direction === 'add' ? check.value : -check.value;
      const transition = computeBalanceTransition(selectedChild.coinBalance, signed);
      return {
        ok: true,
        error: null,
        amount: check.value,
        balanceAfter: transition.balanceAfter,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Invalid balance change.',
        balanceAfter: selectedChild.coinBalance,
        amount: check.value,
      };
    }
  }, [selectedChild, amountInput, direction]);

  const handleReview = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!selectedChild) {
      setError('Please select a child.');
      return;
    }
    if (!preview.ok) {
      setError(preview.error || 'Please check the Coin amount.');
      return;
    }
    if (!reason.trim()) {
      setError('Please enter a short reason so the ledger stays clear.');
      return;
    }
    // Generate ONE idempotency key per logical confirmation; reused if retried
    setActionKey(createActionKey('adj'));
    setConfirming(true);
  };

  const handleConfirm = async () => {
    if (!selectedChild || !preview.ok) return;
    setBusy(true);
    setError(null);
    try {
      const res = await adjustCoins(familyId, ownerId, selectedChild.id, {
        direction,
        amount: preview.amount,
        reason: reason.trim(),
        authorizedBy,
        actionKey: actionKey || createActionKey('adj'),
      });
      const signedText = res.amountCoins >= 0 ? `+${res.amountCoins}` : String(res.amountCoins);
      onNotice(
        res.duplicate
          ? 'This adjustment was already recorded — no duplicate created.'
          : `Updated ${selectedChild.name}’s balance (${signedText} ${currencyName}). New balance: ${res.balanceAfter}.`
      );
      setReason('');
      setAmountInput('5');
      setConfirming(false);
      setActionKey('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not apply adjustment.');
    } finally {
      setBusy(false);
    }
  };

  const resetConfirmation = () => {
    setConfirming(false);
    setActionKey('');
    setError(null);
  };

  return (
    <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-4">
      <div>
        <h2 className="font-display text-xl font-semibold text-[#1F2320]">
          Manual Coin Adjustment
        </h2>
        <p className="text-xs text-[#5B615C] mt-0.5">
          Whole {currencyName} only. Deductions cannot take a balance below 0. Every change is permanently recorded under {authorizedBy}.
        </p>
      </div>

      {activeChildren.length === 0 ? (
        <p className="text-sm text-[#5B615C]">Add an active child in the Family tab first.</p>
      ) : !confirming ? (
        <form onSubmit={handleReview} className="space-y-3.5">
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-xs font-medium text-[#5B615C] mb-1">Child</span>
              <select
                value={selectedChild?.id || ''}
                onChange={(e) => setChildId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
              >
                {activeChildren.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.coinBalance} {currencyName})
                  </option>
                ))}
              </select>
            </label>

            <div>
              <span className="block text-xs font-medium text-[#5B615C] mb-1">Action</span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setDirection('add')}
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-sm font-medium cursor-pointer transition-colors ${
                    direction === 'add'
                      ? 'bg-[#E7F3EE] border-[#1B6F50] text-[#13523B]'
                      : 'border-[#D4CEC2] text-[#5B615C] hover:bg-[#F9F8F5]'
                  }`}
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  Add
                </button>
                <button
                  type="button"
                  onClick={() => setDirection('remove')}
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-sm font-medium cursor-pointer transition-colors ${
                    direction === 'remove'
                      ? 'bg-[#FCECEE] border-[#B8424D] text-[#93303A]'
                      : 'border-[#D4CEC2] text-[#5B615C] hover:bg-[#F9F8F5]'
                  }`}
                >
                  <Minus className="w-4 h-4" aria-hidden="true" />
                  Remove
                </button>
              </div>
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-3">
            <label className="block">
              <span className="block text-xs font-medium text-[#5B615C] mb-1">
                Whole Coins
              </span>
              <input
                type="number"
                step={1}
                min={1}
                max={100000}
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm tabular-nums"
              />
            </label>
            <label className="sm:col-span-2 block">
              <span className="block text-xs font-medium text-[#5B615C] mb-1">
                Reason (shown in history)
              </span>
              <input
                type="text"
                maxLength={80}
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={
                  direction === 'add'
                    ? 'e.g. Birthday gift from Gran'
                    : 'e.g. Correction for duplicate pocket money'
                }
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
              />
            </label>
          </div>

          {selectedChild && (
            <div className="p-3 rounded-xl bg-[#F9F8F5] border border-[#E5E1D8] flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
              <span className="text-[#5B615C]">
                Current balance: <strong className="text-[#1F2320]">{selectedChild.coinBalance}</strong>
              </span>
              {preview.ok ? (
                <span className={direction === 'add' ? 'text-[#1B6F50] font-semibold' : 'text-[#B8424D] font-semibold'}>
                  Resulting balance: {preview.balanceAfter} {currencyName}
                </span>
              ) : (
                <span className="text-[#B8424D] font-medium">{preview.error}</span>
              )}
            </div>
          )}

          {error && (
            <p className="text-xs text-[#B8424D]" role="alert">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={!preview.ok}
            className="w-full px-4 py-2.5 rounded-lg bg-[#1F2320] text-white text-sm font-semibold hover:bg-[#323834] disabled:opacity-50 cursor-pointer"
          >
            Review adjustment
          </button>
        </form>
      ) : (
        <div className="p-4 rounded-xl bg-[#F9F8F5] border border-[#E5E1D8] space-y-4">
          <div className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#5B615C]">
              Confirm before saving
            </p>
            <p className="text-sm text-[#1F2320]">
              {direction === 'add' ? 'Add' : 'Remove'}{' '}
              <strong className="font-mono tabular-nums">{preview.amount}</strong> {currencyName}{' '}
              {direction === 'add' ? 'to' : 'from'}{' '}
              <strong>{selectedChild?.name}</strong>?
            </p>
            <p className="text-xs text-[#5B615C]">
              Reason: <span className="text-[#1F2320]">{reason.trim()}</span>
            </p>
            <p className="text-xs text-[#5B615C] tabular-nums">
              Balance change:{' '}
              <span className="font-mono font-semibold text-[#1F2320]">
                {selectedChild?.coinBalance} → {preview.balanceAfter} {currencyName}
              </span>{' '}
              · Authorised by {authorizedBy}
            </p>
          </div>

          {error && (
            <p className="text-xs text-[#B8424D]" role="alert">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={resetConfirmation}
              className="px-4 py-2 rounded-lg border border-[#D4CEC2] bg-white text-xs font-medium text-[#5B615C] cursor-pointer"
            >
              Back
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleConfirm()}
              className={`px-4 py-2 rounded-lg text-white text-xs font-semibold disabled:opacity-60 cursor-pointer ${
                direction === 'add'
                  ? 'bg-[#1B6F50] hover:bg-[#13523B]'
                  : 'bg-[#B8424D] hover:bg-[#93303A]'
              }`}
            >
              {busy
                ? 'Saving...'
                : direction === 'add'
                ? `Confirm +${preview.amount} Coins`
                : `Confirm -${preview.amount} Coins`}
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
