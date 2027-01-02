import React, { useMemo, useState } from 'react';
import { ASSETS } from '../lib/assets';
import { claimStarSaving, createStarSaving, submitJobOccurrence } from '../lib/bankService';
import { daysUntil, formatShortDate } from '../lib/dates';
import {
  clampGoodnessScore,
  getJobGoodnessBonusPercent,
  getJobGoodnessMultiplier,
  getStarGoodnessBonusPercent,
} from '../lib/goodness';
import {
  calculateJobPayout,
  canChildSubmitJob,
  describeRecurrence,
  describeSweetBoost,
} from '../lib/jobsLogic';
import {
  baseRateFromMultiplier,
  calculateStarContractPayout,
  describeAllowanceSchedule,
  formatMultiplier,
  getBillStatus,
  getEffectiveAllowanceSchedules,
  getFamilyStarOptions,
  getSavingDisplayMultiplier,
} from '../lib/stage4to7Logic';
import {
  ChildProfile,
  CoinTransaction,
  GummyJob,
  MiniBill,
  StarSaving,
  StarSavingOption,
} from '../types';
import { SafeImage } from './SafeImage';
import { TransactionLedger } from './TransactionLedger';

interface BankerHubProps {
  familyId: string;
  ownerId: string;
  currencyName: string;
  timezone?: string;
  starOptions?: StarSavingOption[];
  child: ChildProfile;
  jobs: GummyJob[];
  bills: MiniBill[];
  savings: StarSaving[];
  transactions: CoinTransaction[];
  hasOlderTransactions?: boolean;
  loadingOlderTransactions?: boolean;
  onLoadOlderTransactions?: () => Promise<void>;
  readOnlyPreview?: boolean;
  onNotice: (msg: string) => void;
}

type BankerSection = 'jobs' | 'savings' | 'bills' | 'history';

export const BankerHub: React.FC<BankerHubProps> = ({
  familyId,
  ownerId,
  currencyName,
  timezone,
  starOptions,
  child,
  jobs,
  bills,
  savings,
  transactions,
  hasOlderTransactions = false,
  loadingOlderTransactions = false,
  onLoadOlderTransactions,
  readOnlyPreview = false,
  onNotice,
}) => {
  const [section, setSection] = useState<BankerSection>('jobs');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Star Savings form
  const [starLabel, setStarLabel] = useState('');
  const [starAmount, setStarAmount] = useState('10');
  const [starTermIdx, setStarTermIdx] = useState(1);

  const availableTerms = useMemo(
    () => getFamilyStarOptions({ starSavingOptions: starOptions }),
    [starOptions]
  );
  const safeTermIdx = Math.min(Math.max(0, starTermIdx), Math.max(0, availableTerms.length - 1));
  const selectedTerm = availableTerms[safeTermIdx];
  const previewAmount = Math.max(0, Number(starAmount) || 0);
  const childGoodnessScore = clampGoodnessScore(child.goodnessScore);
  const jobGoodnessMult = getJobGoodnessMultiplier(childGoodnessScore);
  const jobGoodnessPct = getJobGoodnessBonusPercent(childGoodnessScore);
  const starGoodnessPct = getStarGoodnessBonusPercent(childGoodnessScore);
  const starPreview = calculateStarContractPayout({
    principalCoins: previewAmount || 10,
    multiplier: selectedTerm.multiplier,
    goodnessScoreAtMaturity: childGoodnessScore,
  });

  const childJobs = useMemo(
    () => jobs.filter((j) => j.childId === child.id && (j.seriesState || 'active') !== 'archived'),
    [jobs, child.id]
  );
  const todoJobs = useMemo(
    () => childJobs.filter((j) => canChildSubmitJob(j)),
    [childJobs]
  );
  const waitingJobs = useMemo(
    () => childJobs.filter((j) => (j.seriesState || 'active') === 'active' && j.status === 'submitted'),
    [childJobs]
  );
  const pastJobs = useMemo(
    () =>
      childJobs
        .filter(
          (j) =>
            j.status === 'approved' ||
            (j.status === 'rejected' && j.allowRetry === false)
        )
        .sort((a, b) =>
          (b.approvedAtIso || b.occurrenceDate || b.dueDate || '').localeCompare(
            a.approvedAtIso || a.occurrenceDate || a.dueDate || ''
          )
        ),
    [childJobs]
  );
  const pausedJobCount = useMemo(
    () =>
      childJobs.filter((j) => j.seriesState === 'paused' && j.status !== 'approved').length,
    [childJobs]
  );
  const childBills = useMemo(
    () => bills.filter((b) => b.childId === child.id),
    [bills, child.id]
  );
  const childAllowances = useMemo(
    () => getEffectiveAllowanceSchedules(child).filter((s) => s.status !== 'cancelled'),
    [child]
  );
  const childSavings = useMemo(
    () => savings.filter((s) => s.childId === child.id),
    [savings, child.id]
  );
  const childTx = useMemo(
    () => transactions.filter((t) => t.childId === child.id),
    [transactions, child.id]
  );

  const formatIsoMoment = (iso?: string) => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('en-GB', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const handleMarkJobDone = async (job: GummyJob) => {
    if (readOnlyPreview) return;
    setBusyId(job.id);
    setError(null);
    try {
      await submitJobOccurrence(familyId, job.id);
      onNotice(`Sent "${job.title}" to the parent desk to check!`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update job.');
    } finally {
      setBusyId(null);
    }
  };

  const handleStartStar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnlyPreview) return;
    const amount = Math.round(Number(starAmount));
    if (!Number.isFinite(amount) || amount < 1) {
      setError('Enter at least 1 coin to start a Star Saving.');
      return;
    }
    if (amount > child.coinBalance) {
      setError(`You have ${child.coinBalance} ${currencyName} available right now.`);
      return;
    }
    setBusyId('new-star');
    setError(null);
    try {
      await createStarSaving(
        familyId,
        ownerId,
        child,
        {
          label: starLabel.trim() || `${selectedTerm.label}`,
          principalCoins: amount,
          termDays: selectedTerm.termDays,
          baseRatePercent: baseRateFromMultiplier(selectedTerm.multiplier),
          multiplier: selectedTerm.multiplier,
          allowEarlyBreak: selectedTerm.allowEarlyBreak,
        },
        child.name
      );
      setStarLabel('');
      setStarAmount('10');
      onNotice(`Star Saving started! ${amount} ${currencyName} are growing patiently.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start Star Saving.');
    } finally {
      setBusyId(null);
    }
  };

  const handleClaimStar = async (saving: StarSaving, early: boolean) => {
    if (readOnlyPreview) return;
    setBusyId(saving.id);
    setError(null);
    try {
      const payout = await claimStarSaving(familyId, ownerId, saving, child, early, child.name);
      onNotice(
        early
          ? `Returned ${payout} ${currencyName} from "${saving.label}".`
          : `Star matured! You received ${payout} ${currencyName} for waiting.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not claim Star Saving.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Character Header */}
      <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center gap-6">
        <div className="w-24 h-24 rounded-2xl overflow-hidden border border-[#E5E1D8] bg-[#F9F8F5] shrink-0">
          <SafeImage
            src={ASSETS.banker}
            alt="The Gummy Banker"
            fallbackTitle="The Gummy Banker"
            className="w-full h-full object-cover object-top"
          />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-xs font-medium text-[#1B6F50] mb-1">Money and Progress</p>
          <h1 className="font-display text-3xl font-semibold text-[#1F2320] mb-1">
            The Gummy Banker
          </h1>
          <p className="text-sm text-[#5B615C] max-w-xl">
            Manage what you earn, keep track of pocket money and Mini-Bills, and tuck coins into Star Savings to watch patience pay off.
          </p>
        </div>
        <div className="sm:text-right shrink-0">
          <p className="text-xs text-[#7A807A]">Coin balance</p>
          <p className="font-display text-3xl font-semibold text-[#1B6F50] tabular-nums">
            {child.coinBalance}
          </p>
          <p className="text-xs text-[#5B615C] tabular-nums">
            {currencyName} (whole coins)
          </p>
        </div>
      </section>

      {/* Segmented Navigation */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F3F1EC] rounded-xl w-fit">
        {(
          [
            ['jobs', 'Gummy Jobs'],
            ['savings', 'Star Savings'],
            ['bills', 'Bills & Allowance'],
            ['history', 'History'],
          ] as [BankerSection, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSection(key)}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              section === key
                ? 'bg-white text-[#1F2320] shadow-xs'
                : 'text-[#5B615C] hover:text-[#1F2320]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && (
        <p className="text-sm text-[#B8424D] bg-[#FCECEE] border border-[#B8424D]/20 rounded-lg px-4 py-2.5" role="alert">
          {error}
        </p>
      )}

      {/* Jobs */}
      {section === 'jobs' && (
        <div className="space-y-6">
          <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-5">
              <div>
                <h2 className="font-display text-xl font-semibold text-[#1F2320]">
                  {child.name}’s Gummy Jobs
                </h2>
                <p className="text-xs text-[#5B615C] mt-0.5">
                  Mark a job done when you finish. Coins are added after a parent checks it.
                </p>
              </div>
              {pausedJobCount > 0 && (
                <p className="text-xs text-[#7A807A]">
                  {pausedJobCount} paused job{pausedJobCount === 1 ? '' : 's'}
                </p>
              )}
            </div>

            {todoJobs.length === 0 ? (
              <p className="text-sm text-[#5B615C] py-4">
                No jobs to do right now. Enjoy your day!
              </p>
            ) : (
              <ul className="divide-y divide-[#E5E1D8]">
                {todoJobs.map((job) => {
                  const payout = calculateJobPayout({
                    baseRewardCoins: job.rewardCoins,
                    sweetBoostType: job.sweetBoostType,
                    sweetBoostValue: job.sweetBoostValue,
                    goodnessMultiplier: jobGoodnessMult,
                  });
                  const baseWithBoost = calculateJobPayout({
                    baseRewardCoins: job.rewardCoins,
                    sweetBoostType: job.sweetBoostType,
                    sweetBoostValue: job.sweetBoostValue,
                    goodnessMultiplier: 1,
                  }).calculatedRewardCoins;
                  const goodnessExtra = Math.max(0, payout.calculatedRewardCoins - baseWithBoost);
                  const boostLabel = describeSweetBoost(job.sweetBoostType, job.sweetBoostValue);
                  const recurrence = describeRecurrence(job);
                  const isRetry = job.status === 'rejected' || job.status === 'returned';
                  return (
                    <li
                      key={job.id}
                      className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <p className="text-sm font-semibold text-[#1F2320]">{job.title}</p>
                          <span className="text-xs text-[#7A807A]">{recurrence}</span>
                        </div>
                        {job.description && (
                          <p className="text-sm text-[#5B615C]">{job.description}</p>
                        )}
                        <p className="text-xs text-[#5B615C] tabular-nums">
                          {payout.boostCoins > 0 || goodnessExtra > 0 ? (
                            <>
                              Base {payout.baseRewardCoins} {currencyName}
                              {payout.boostCoins > 0 ? ` · ${boostLabel}` : ''}
                              {goodnessExtra > 0 ? ` · Goodness +${jobGoodnessPct}%` : ''}
                              <span aria-hidden="true"> · </span>
                              <span className="font-semibold text-[#1B6F50]">
                                {payout.calculatedRewardCoins} {currencyName} total
                              </span>
                            </>
                          ) : (
                            <span className="font-medium text-[#1B6F50]">
                              {payout.baseRewardCoins} {currencyName}
                            </span>
                          )}
                          {job.dueDate && (
                            <>
                              <span aria-hidden="true"> · </span>
                              Due {formatShortDate(job.dueDate)}
                            </>
                          )}
                        </p>
                        {isRetry && (
                          <p className="text-xs text-[#B8424D]">
                            {job.rejectionReason
                              ? `Parent note: ${job.rejectionReason} — you can try again.`
                              : 'Needs another look — you can try again.'}
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={readOnlyPreview || busyId === job.id}
                        onClick={() => handleMarkJobDone(job)}
                        className="px-4 py-2 rounded-lg bg-[#1B6F50] text-white text-xs font-semibold hover:bg-[#13523B] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        {busyId === job.id ? 'Sending...' : isRetry ? 'Try again' : 'Mark done'}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {waitingJobs.length > 0 && (
            <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6">
              <h3 className="font-display text-lg font-semibold text-[#1F2320] mb-3">
                Waiting for parent check
              </h3>
              <ul className="divide-y divide-[#E5E1D8]">
                {waitingJobs.map((job) => {
                  const payout = calculateJobPayout({
                    baseRewardCoins: job.rewardCoins,
                    sweetBoostType: job.sweetBoostType,
                    sweetBoostValue: job.sweetBoostValue,
                    goodnessMultiplier: jobGoodnessMult,
                  });
                  return (
                    <li key={job.id} className="py-3.5 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#1F2320]">{job.title}</p>
                        <p className="text-xs text-[#9F6313] mt-0.5 tabular-nums">
                          Submitted{job.submittedAtIso ? ` ${formatIsoMoment(job.submittedAtIso)}` : ''}
                          <span aria-hidden="true"> · </span>
                          {payout.calculatedRewardCoins} {currencyName} after approval
                        </p>
                      </div>
                      <span className="text-xs text-[#7A807A] whitespace-nowrap">
                        {describeRecurrence(job)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {pastJobs.length > 0 && (
            <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6">
              <h3 className="font-display text-lg font-semibold text-[#1F2320] mb-3">
                Completed & past
              </h3>
              <ul className="divide-y divide-[#E5E1D8]">
                {pastJobs.slice(0, 20).map((job) => {
                  const isPaid = job.status === 'approved';
                  const paidAmt =
                    typeof job.approvedAmountCoins === 'number'
                      ? job.approvedAmountCoins
                      : job.rewardCoins;
                  return (
                    <li key={job.id} className="py-3 flex flex-wrap items-baseline justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#1F2320]">{job.title}</p>
                        {isPaid ? (
                          <p className="text-xs text-[#1B6F50] mt-0.5 tabular-nums">
                            Paid +{paidAmt} {currencyName}
                            {job.approvedAtIso ? ` · ${formatIsoMoment(job.approvedAtIso)}` : ''}
                          </p>
                        ) : (
                          <p className="text-xs text-[#B8424D] mt-0.5">
                            Not approved{job.rejectionReason ? `: ${job.rejectionReason}` : ''}
                            {' · '}Retry closed
                          </p>
                        )}
                      </div>
                      <span className="text-xs text-[#7A807A] whitespace-nowrap">
                        {describeRecurrence(job)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      )}

      {/* Star Savings */}
      {section === 'savings' && (
        <section className="grid lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleStartStar}
            className="lg:col-span-5 bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-4"
          >
            <div>
              <h2 className="font-display text-xl font-semibold text-[#1F2320] mb-1">
                Plant a Star Saving
              </h2>
              <p className="text-xs text-[#5B615C]">
                Deposit coins for a fixed time at a simple multiplier. Profit is fixed once at maturity (no compounding).
              </p>
            </div>
            <label className="block">
              <span className="block text-xs font-medium text-[#5B615C] mb-1">Label</span>
              <input
                type="text"
                maxLength={80}
                disabled={readOnlyPreview}
                value={starLabel}
                onChange={(e) => setStarLabel(e.target.value)}
                placeholder="e.g. Summer Lego Set"
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm focus:outline-none focus:border-[#1B6F50] disabled:bg-[#F3F1EC]"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-[#5B615C] mb-1">
                Coins to deposit (max {child.coinBalance})
              </span>
              <input
                type="number"
                min={1}
                max={Math.max(1, child.coinBalance)}
                disabled={readOnlyPreview}
                value={starAmount}
                onChange={(e) => setStarAmount(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm tabular-nums focus:outline-none focus:border-[#1B6F50] disabled:bg-[#F3F1EC]"
              />
            </label>
            <div>
              <span className="block text-xs font-medium text-[#5B615C] mb-1.5">Fixed-term plan</span>
              <div className="space-y-2">
                {availableTerms.map((term, idx) => (
                  <button
                    key={term.id}
                    type="button"
                    disabled={readOnlyPreview}
                    onClick={() => setStarTermIdx(idx)}
                    className={`w-full px-3.5 py-2.5 rounded-lg border text-left flex items-center justify-between text-sm transition-colors cursor-pointer disabled:opacity-60 ${
                      safeTermIdx === idx
                        ? 'border-[#1B6F50] bg-[#E7F3EE]/50 text-[#1F2320]'
                        : 'border-[#E5E1D8] text-[#5B615C] hover:border-[#D4CEC2]'
                    }`}
                  >
                    <div>
                      <p className="font-medium">{term.label}</p>
                      <p className="text-[11px] text-[#7A807A]">
                        {term.termDays} days · {term.allowEarlyBreak ? 'Early withdrawal allowed (no profit)' : 'Locked until maturity'}
                      </p>
                    </div>
                    <span className="font-mono text-xs font-semibold text-[#1B6F50] tabular-nums shrink-0 ml-2">
                      {formatMultiplier(term.multiplier)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
            <div className="pt-3 border-t border-[#E5E1D8] space-y-1 text-sm tabular-nums">
              <div className="flex items-baseline justify-between">
                <span className="text-[#5B615C]">Estimated maturity payout</span>
                <span className="font-mono font-semibold text-[#1B6F50]">
                  {previewAmount > 0
                    ? `${starPreview.totalPayoutCoins} ${currencyName} (+${starPreview.totalProfitCoins})`
                    : '—'}
                </span>
              </div>
              {previewAmount > 0 && (
                <p className="text-[11px] text-[#7A807A]">
                  Base profit: +{starPreview.baseProfitCoins}
                  {starGoodnessPct > 0
                    ? ` · Goodness profit bonus at score ${childGoodnessScore} (+${starGoodnessPct}% on profit only): +${starPreview.goodnessBonusOnProfitCoins}`
                    : ' · Goodness bonus (0–10% on profit only) is evaluated at maturity.'}
                </p>
              )}
            </div>
            <button
              type="submit"
              disabled={readOnlyPreview || busyId === 'new-star' || child.coinBalance < 1}
              className="w-full px-4 py-2.5 rounded-lg bg-[#1B6F50] text-white text-sm font-semibold hover:bg-[#13523B] transition-colors disabled:opacity-50 cursor-pointer"
            >
              {busyId === 'new-star' ? 'Saving...' : 'Start Star Saving'}
            </button>
            <p className="text-[11px] text-[#7A807A]">
              Savings that reach their maturity date are paid out automatically the next time Parent Mode is opened (or you can claim them right here once due).
            </p>
          </form>

          <div className="lg:col-span-7 bg-white border border-[#E5E1D8] rounded-2xl p-6">
            <h2 className="font-display text-xl font-semibold text-[#1F2320] mb-4">
              Your Star Savings
            </h2>
            {childSavings.length === 0 ? (
              <p className="text-sm text-[#5B615C] py-6">
                No Star Savings yet. Tuck away a few coins to watch them grow!
              </p>
            ) : (
              <ul className="divide-y divide-[#E5E1D8]">
                {childSavings.map((s) => {
                  const left = daysUntil(s.maturesDate);
                  const ready = left <= 0;
                  const displayMultiplier = getSavingDisplayMultiplier(s);
                  const calc = calculateStarContractPayout({
                    principalCoins: s.principalCoins,
                    multiplier: s.multiplier,
                    baseRatePercent: s.baseRatePercent,
                    goodnessScoreAtMaturity:
                      s.status === 'active'
                        ? childGoodnessScore
                        : s.goodnessScoreAtMaturity ?? null,
                    legacyLockedGoodnessBonusPercent:
                      s.status !== 'active' && s.goodnessScoreAtMaturity === undefined
                        ? s.goodnessBonusPercent
                        : undefined,
                  });
                  const allowEarly = s.earlyBreakEnabled !== false;
                  const progress = Math.min(
                    100,
                    Math.max(0, Math.round(((s.termDays - Math.max(0, left)) / Math.max(1, s.termDays)) * 100))
                  );
                  return (
                    <li key={s.id} className="py-4 space-y-2.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-[#1F2320]">{s.label}</p>
                          <p className="text-xs text-[#5B615C] tabular-nums">
                            {s.principalCoins} saved · {formatMultiplier(displayMultiplier)} · +{calc.baseProfitCoins} base profit
                            {calc.goodnessBonusOnProfitCoins > 0
                              ? ` + ${calc.goodnessBonusOnProfitCoins} Goodness bonus (${calc.goodnessBonusPercent}%)`
                              : ''}
                            {' · '}Matures {formatShortDate(s.maturesDate)}
                          </p>
                        </div>
                        <span className="font-mono text-sm font-semibold text-[#1B6F50] tabular-nums">
                          {s.status === 'matured' && typeof s.actualPaidCoins === 'number'
                            ? `${s.actualPaidCoins} ${currencyName}`
                            : `${calc.totalPayoutCoins} ${currencyName}`}
                        </span>
                      </div>

                      {s.status === 'active' ? (
                        <>
                          <div className="h-2 rounded-full bg-[#F3F1EC] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#1B6F50] origin-left transition-transform"
                              style={{ transform: `scaleX(${Math.max(0.03, progress / 100)})` }}
                            />
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="text-[#7A807A] tabular-nums">
                              {ready
                                ? 'Ready — pays out on next Parent Mode open'
                                : `${left} day${left === 1 ? '' : 's'} left`}
                              {!ready && !allowEarly ? ' · Locked until maturity' : ''}
                            </span>
                            <div className="flex items-center gap-3">
                              {!ready && allowEarly && !readOnlyPreview && (
                                <button
                                  type="button"
                                  disabled={busyId === s.id}
                                  onClick={() => handleClaimStar(s, true)}
                                  className="text-[#7A807A] hover:text-[#1F2320] underline underline-offset-2 cursor-pointer"
                                >
                                  Withdraw early (returns principal only)
                                </button>
                              )}
                              {ready && !readOnlyPreview && (
                                <button
                                  type="button"
                                  disabled={busyId === s.id}
                                  onClick={() => handleClaimStar(s, false)}
                                  className="px-3.5 py-1.5 rounded-lg bg-[#1B6F50] text-white font-semibold hover:bg-[#13523B] cursor-pointer"
                                >
                                  Claim {calc.totalPayoutCoins} {currencyName}
                                </button>
                              )}
                            </div>
                          </div>
                        </>
                      ) : (
                        <p className="text-xs text-[#7A807A]">
                          {s.status === 'matured'
                            ? `Matured and paid out${s.processedAtIso ? ` · ${formatIsoMoment(s.processedAtIso)}` : ''}`
                            : `Withdrawn early (principal returned)${s.processedAtIso ? ` · ${formatIsoMoment(s.processedAtIso)}` : ''}`}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      )}

      {/* Pocket Money & Mini-Bills */}
      {section === 'bills' && (
        <div className="space-y-6">
          <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6">
            <div className="mb-4">
              <h2 className="font-display text-xl font-semibold text-[#1F2320]">
                Pocket money schedules
              </h2>
              <p className="text-sm text-[#5B615C] mt-0.5">
                Recurring allowances are added automatically the next time Parent Mode is opened on or after payday.
              </p>
            </div>
            {childAllowances.length === 0 ? (
              <p className="text-sm text-[#5B615C] py-3">
                No regular pocket money schedules set up yet.
              </p>
            ) : (
              <ul className="divide-y divide-[#E5E1D8]">
                {childAllowances.map((alw) => {
                  const isPaused = alw.status === 'paused';
                  return (
                    <li key={alw.id} className="py-3.5 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className={`text-sm font-semibold ${isPaused ? 'text-[#7A807A]' : 'text-[#1F2320]'}`}>
                          {alw.label}
                          {isPaused ? ' (Paused)' : ''}
                        </p>
                        <p className="text-xs text-[#5B615C] mt-0.5 tabular-nums">
                          {describeAllowanceSchedule(alw)}
                          <span aria-hidden="true"> · </span>
                          Next payday {formatShortDate(alw.nextDueDate)}
                          {alw.lastPaidDueDate ? ` · Last paid ${formatShortDate(alw.lastPaidDueDate)}` : ''}
                        </p>
                      </div>
                      <span className="font-mono text-sm font-semibold text-[#1B6F50] tabular-nums">
                        +{alw.amountCoins} {currencyName}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6">
            <div className="mb-5">
              <h2 className="font-display text-xl font-semibold text-[#1F2320]">
                Mini-Bills
              </h2>
              <p className="text-sm text-[#5B615C] mt-0.5">
                Due Mini-Bills are processed automatically when Parent Mode opens. If you have fewer Coins than a bill, only what you have is taken down to 0 — never debt or carryover.
              </p>
            </div>
            {childBills.length === 0 ? (
              <p className="text-sm text-[#5B615C] py-6">
                No Mini-Bills right now. Parents can add one in the Parent Desk.
              </p>
            ) : (
              <ul className="divide-y divide-[#E5E1D8]">
                {childBills.map((bill) => {
                  const status = getBillStatus(bill);
                  const isDue = status === 'active' && daysUntil(bill.nextDueDate) <= 0;
                  return (
                    <li key={bill.id} className="py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p
                          className={`text-sm font-semibold ${
                            status === 'active' ? 'text-[#1F2320]' : 'text-[#7A807A] line-through'
                          }`}
                        >
                          {bill.title}
                        </p>
                        {bill.description && (
                          <p className="text-xs text-[#5B615C] mt-0.5">{bill.description}</p>
                        )}
                        <p className="text-xs text-[#5B615C] mt-1 tabular-nums">
                          {bill.amountCoins} {currencyName}
                          <span aria-hidden="true"> · </span>
                          {bill.cadence}
                          {status === 'active'
                            ? ` · Next due ${formatShortDate(bill.nextDueDate)}`
                            : ` · ${status === 'paused' ? 'Paused' : 'Cancelled'}`}
                        </p>
                        {bill.lastPaymentStatus && (
                          <p className="text-xs text-[#7A807A] mt-1 tabular-nums">
                            Last due {bill.lastScheduledDueDate ? formatShortDate(bill.lastScheduledDueDate) : '—'}:{' '}
                            {bill.lastPaymentStatus === 'full'
                              ? `Paid in full (${bill.lastPaidCoins ?? bill.amountCoins} ${currencyName})`
                              : bill.lastPaymentStatus === 'partial'
                              ? `Partial payment (${bill.lastPaidCoins ?? 0} ${currencyName} paid, ${bill.lastShortfallCoins ?? 0} waived — no debt)`
                              : `Skipped (0 ${currencyName} balance — no debt)`}
                            {bill.lastProcessedAtIso ? ` · Processed ${formatIsoMoment(bill.lastProcessedAtIso)}` : ''}
                          </p>
                        )}
                      </div>
                      <span
                        className={`text-xs font-medium whitespace-nowrap shrink-0 ${
                          isDue
                            ? 'text-[#9F6313]'
                            : status === 'active'
                            ? 'text-[#1B6F50]'
                            : 'text-[#7A807A]'
                        }`}
                      >
                        {status === 'active'
                          ? isDue
                            ? 'Awaiting parent check'
                            : 'Scheduled'
                          : status === 'paused'
                          ? 'Paused'
                          : 'Cancelled'}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}

      {/* History */}
      {section === 'history' && (
        <TransactionLedger
          mode="child"
          currencyName={currencyName}
          timezone={timezone}
          transactions={childTx}
          lockedChildId={child.id}
          hasOlderAvailable={hasOlderTransactions}
          loadingOlder={loadingOlderTransactions}
          onLoadOlder={onLoadOlderTransactions}
        />
      )}
    </div>
  );
};

