import React, { useMemo, useState } from 'react';
import { ASSETS } from '../lib/assets';
import { claimStarSaving, createStarSaving, payBill, setJobStatus } from '../lib/bankService';
import { daysUntil, formatShortDate } from '../lib/dates';
import {
  applyJobBonus,
  calculateStarPayout,
  getGoodnessBenefits,
  STAR_TERMS,
} from '../lib/goodness';
import {
  ChildProfile,
  CoinTransaction,
  GummyJob,
  MiniBill,
  StarSaving,
} from '../types';
import { SafeImage } from './SafeImage';

interface BankerHubProps {
  familyId: string;
  ownerId: string;
  currencyName: string;
  child: ChildProfile;
  jobs: GummyJob[];
  bills: MiniBill[];
  savings: StarSaving[];
  transactions: CoinTransaction[];
  onNotice: (msg: string) => void;
}

type BankerSection = 'jobs' | 'savings' | 'bills' | 'history';

export const BankerHub: React.FC<BankerHubProps> = ({
  familyId,
  ownerId,
  currencyName,
  child,
  jobs,
  bills,
  savings,
  transactions,
  onNotice,
}) => {
  const [section, setSection] = useState<BankerSection>('jobs');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Star Savings form
  const [starLabel, setStarLabel] = useState('');
  const [starAmount, setStarAmount] = useState('10');
  const [starTermIdx, setStarTermIdx] = useState(1);

  const goodness = getGoodnessBenefits(child.goodnessScore);
  const selectedTerm = STAR_TERMS[starTermIdx];
  const previewAmount = Math.max(0, Number(starAmount) || 0);
  const starPreview = calculateStarPayout(
    previewAmount || 10,
    selectedTerm.baseRatePercent,
    goodness.starBonusPercent
  );

  const childJobs = useMemo(
    () => jobs.filter((j) => j.childId === child.id),
    [jobs, child.id]
  );
  const childBills = useMemo(
    () => bills.filter((b) => b.childId === child.id),
    [bills, child.id]
  );
  const childSavings = useMemo(
    () => savings.filter((s) => s.childId === child.id),
    [savings, child.id]
  );
  const childTx = useMemo(
    () => transactions.filter((t) => t.childId === child.id),
    [transactions, child.id]
  );

  const handleMarkJobDone = async (job: GummyJob) => {
    setBusyId(job.id);
    setError(null);
    try {
      await setJobStatus(familyId, job.id, 'submitted');
      onNotice(`Sent "${job.title}" to the parent desk to check!`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update job.');
    } finally {
      setBusyId(null);
    }
  };

  const handlePayBill = async (bill: MiniBill) => {
    setBusyId(bill.id);
    setError(null);
    try {
      await payBill(familyId, ownerId, bill, child);
      onNotice(`Paid "${bill.title}" (${bill.amountCoins} ${currencyName}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not pay bill.');
    } finally {
      setBusyId(null);
    }
  };

  const handleStartStar = async (e: React.FormEvent) => {
    e.preventDefault();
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
      await createStarSaving(familyId, ownerId, child, {
        label: starLabel.trim() || `${selectedTerm.label}`,
        principalCoins: amount,
        termDays: selectedTerm.termDays,
        baseRatePercent: selectedTerm.baseRatePercent,
      });
      setStarLabel('');
      setStarAmount('10');
      onNotice(`Star Saving started! ${amount} coins are growing patiently.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start Star Saving.');
    } finally {
      setBusyId(null);
    }
  };

  const handleClaimStar = async (saving: StarSaving, early: boolean) => {
    setBusyId(saving.id);
    setError(null);
    try {
      const payout = await claimStarSaving(familyId, ownerId, saving, child, early);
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
            Manage what you earn, handle recurring Mini-Bills on time, and tuck coins into Star Savings to watch patience pay off.
          </p>
        </div>
        <div className="sm:text-right shrink-0">
          <p className="text-xs text-[#7A807A]">Available balance</p>
          <p className="font-display text-3xl font-semibold text-[#1B6F50] tabular-nums">
            {child.coinBalance}
          </p>
          <p className="text-xs text-[#5B615C] tabular-nums">{currencyName}</p>
        </div>
      </section>

      {/* Segmented Navigation */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F3F1EC] rounded-xl w-fit">
        {(
          [
            ['jobs', 'Gummy Jobs'],
            ['savings', 'Star Savings'],
            ['bills', 'Mini-Bills'],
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
        <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2 mb-5">
            <h2 className="font-display text-xl font-semibold text-[#1F2320]">
              {child.name}’s Gummy Jobs
            </h2>
            <p className="text-xs text-[#5B615C] tabular-nums">
              Goodness bonus: +{goodness.jobBonusPercent}% on completed jobs
            </p>
          </div>
          {childJobs.length === 0 ? (
            <p className="text-sm text-[#5B615C] py-6">
              No Gummy Jobs assigned yet. Parents can create, duplicate, or delegate jobs from the Parents tab.
            </p>
          ) : (
            <ul className="divide-y divide-[#E5E1D8]">
              {childJobs.map((job) => {
                const { totalReward, bonusCoins } = applyJobBonus(
                  job.rewardCoins,
                  child.goodnessScore
                );
                return (
                  <li key={job.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#1F2320]">{job.title}</p>
                      {job.description && (
                        <p className="text-sm text-[#5B615C] mt-0.5">{job.description}</p>
                      )}
                      <p className="text-xs text-[#7A807A] mt-1 tabular-nums">
                        {totalReward} coins
                        {bonusCoins > 0 ? ` (${job.rewardCoins} + ${bonusCoins} Goodness)` : ''}
                        <span aria-hidden="true"> · </span>
                        Due {formatShortDate(job.dueDate)}
                        <span aria-hidden="true"> · </span>
                        <span
                          className={
                            job.status === 'approved'
                              ? 'text-[#1B6F50]'
                              : job.status === 'submitted'
                              ? 'text-[#9F6313]'
                              : job.status === 'returned'
                              ? 'text-[#B8424D]'
                              : 'text-[#5B615C]'
                          }
                        >
                          {job.status === 'open'
                            ? 'Ready to do'
                            : job.status === 'submitted'
                            ? 'Waiting for parent check'
                            : job.status === 'approved'
                            ? 'Paid'
                            : 'Try again'}
                        </span>
                      </p>
                    </div>

                    {(job.status === 'open' || job.status === 'returned') && (
                      <button
                        type="button"
                        disabled={busyId === job.id}
                        onClick={() => handleMarkJobDone(job)}
                        className="px-4 py-2 rounded-lg bg-[#1B6F50] text-white text-xs font-semibold hover:bg-[#13523B] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                      >
                        {busyId === job.id ? 'Sending...' : 'Mark done'}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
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
                Deposit coins for a fixed time. Waiting earns extra coins — lifted by your Goodness score.
              </p>
            </div>
            <label className="block">
              <span className="block text-xs font-medium text-[#5B615C] mb-1">Label</span>
              <input
                type="text"
                maxLength={80}
                value={starLabel}
                onChange={(e) => setStarLabel(e.target.value)}
                placeholder="e.g. Summer Lego Set"
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm focus:outline-none focus:border-[#1B6F50]"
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
                value={starAmount}
                onChange={(e) => setStarAmount(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm tabular-nums focus:outline-none focus:border-[#1B6F50]"
              />
            </label>
            <div>
              <span className="block text-xs font-medium text-[#5B615C] mb-1.5">Waiting time</span>
              <div className="space-y-2">
                {STAR_TERMS.map((term, idx) => (
                  <button
                    key={term.label}
                    type="button"
                    onClick={() => setStarTermIdx(idx)}
                    className={`w-full px-3.5 py-2.5 rounded-lg border text-left flex items-center justify-between text-sm transition-colors cursor-pointer ${
                      starTermIdx === idx
                        ? 'border-[#1B6F50] bg-[#E7F3EE]/50 text-[#1F2320]'
                        : 'border-[#E5E1D8] text-[#5B615C] hover:border-[#D4CEC2]'
                    }`}
                  >
                    <span className="font-medium">{term.label}</span>
                    <span className="font-mono text-xs tabular-nums">
                      {term.baseRatePercent}% + {goodness.starBonusPercent}% Goodness
                    </span>
                  </button>
                ))}
              </div>
            </div>
            <div className="pt-3 border-t border-[#E5E1D8] flex items-baseline justify-between text-sm tabular-nums">
              <span className="text-[#5B615C]">Estimated maturity payout</span>
              <span className="font-mono font-semibold text-[#1B6F50]">
                {previewAmount > 0 ? `${starPreview.totalPayout} coins (+${starPreview.bonusCoins})` : '—'}
              </span>
            </div>
            <button
              type="submit"
              disabled={busyId === 'new-star' || child.coinBalance < 1}
              className="w-full px-4 py-2.5 rounded-lg bg-[#1B6F50] text-white text-sm font-semibold hover:bg-[#13523B] transition-colors disabled:opacity-50 cursor-pointer"
            >
              {busyId === 'new-star' ? 'Saving...' : 'Start Star Saving'}
            </button>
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
                  const calc = calculateStarPayout(
                    s.principalCoins,
                    s.baseRatePercent,
                    s.goodnessBonusPercent
                  );
                  const progress = Math.min(
                    100,
                    Math.max(0, Math.round(((s.termDays - Math.max(0, left)) / s.termDays) * 100))
                  );
                  return (
                    <li key={s.id} className="py-4 space-y-2.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-[#1F2320]">{s.label}</p>
                          <p className="text-xs text-[#5B615C] tabular-nums">
                            {s.principalCoins} saved · +{calc.bonusCoins} bonus ({calc.totalRatePercent}%) · Matures {formatShortDate(s.maturesDate)}
                          </p>
                        </div>
                        <span className="font-mono text-sm font-semibold text-[#1B6F50] tabular-nums">
                          {calc.totalPayout} coins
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
                              {ready ? 'Ready to claim!' : `${left} day${left === 1 ? '' : 's'} left`}
                            </span>
                            <div className="flex items-center gap-3">
                              {!ready && (
                                <button
                                  type="button"
                                  disabled={busyId === s.id}
                                  onClick={() => handleClaimStar(s, true)}
                                  className="text-[#7A807A] hover:text-[#1F2320] underline underline-offset-2 cursor-pointer"
                                >
                                  Withdraw early (no bonus)
                                </button>
                              )}
                              {ready && (
                                <button
                                  type="button"
                                  disabled={busyId === s.id}
                                  onClick={() => handleClaimStar(s, false)}
                                  className="px-3.5 py-1.5 rounded-lg bg-[#1B6F50] text-white font-semibold hover:bg-[#13523B] cursor-pointer"
                                >
                                  Claim {calc.totalPayout} coins
                                </button>
                              )}
                            </div>
                          </div>
                        </>
                      ) : (
                        <p className="text-xs text-[#7A807A]">
                          {s.status === 'matured' ? 'Matured and paid out' : 'Withdrawn early'}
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

      {/* Mini-Bills */}
      {section === 'bills' && (
        <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6">
          <div className="mb-5">
            <h2 className="font-display text-xl font-semibold text-[#1F2320]">
              Mini-Bills
            </h2>
            <p className="text-sm text-[#5B615C] mt-0.5">
              Small recurring expenses teach that money helps care for responsibilities too.
            </p>
          </div>
          {childBills.filter((b) => b.active).length === 0 ? (
            <p className="text-sm text-[#5B615C] py-6">
              No active Mini-Bills right now. Parents can add one in the Parents tab.
            </p>
          ) : (
            <ul className="divide-y divide-[#E5E1D8]">
              {childBills
                .filter((b) => b.active)
                .map((bill) => {
                  const canAfford = child.coinBalance >= bill.amountCoins;
                  return (
                    <li key={bill.id} className="py-4 flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <p className="text-sm font-semibold text-[#1F2320]">{bill.title}</p>
                        <p className="text-xs text-[#5B615C] mt-0.5 tabular-nums">
                          {bill.amountCoins} {currencyName}
                          <span aria-hidden="true"> · </span>
                          {bill.cadence}
                          <span aria-hidden="true"> · </span>
                          Due {formatShortDate(bill.nextDueDate)}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={!canAfford || busyId === bill.id}
                        onClick={() => handlePayBill(bill)}
                        className="px-4 py-2 rounded-lg border border-[#1B6F50] text-[#1B6F50] text-xs font-semibold hover:bg-[#E7F3EE] transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 cursor-pointer"
                      >
                        {busyId === bill.id
                          ? 'Paying...'
                          : canAfford
                          ? `Pay ${bill.amountCoins} coins`
                          : 'Need more coins'}
                      </button>
                    </li>
                  );
                })}
            </ul>
          )}
        </section>
      )}

      {/* History */}
      {section === 'history' && (
        <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6">
          <h2 className="font-display text-xl font-semibold text-[#1F2320] mb-4">
            Transaction history
          </h2>
          {childTx.length === 0 ? (
            <p className="text-sm text-[#5B615C] py-6">
              Your ledger is empty. Complete a job, pay a Mini-Bill, or receive pocket money to see your first entry.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[#E5E1D8] text-left text-xs text-[#7A807A]">
                    <th className="pb-2.5 pr-4 font-medium">Entry</th>
                    <th className="pb-2.5 pr-4 font-medium">Character</th>
                    <th className="pb-2.5 pr-4 font-medium text-right">Amount</th>
                    <th className="pb-2.5 font-medium text-right">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E1D8]">
                  {childTx.map((tx) => (
                    <tr key={tx.id} className="hover:bg-[#F9F8F5]">
                      <td className="py-3 pr-4">
                        <p className="font-medium text-[#1F2320]">{tx.title}</p>
                        {tx.note && <p className="text-xs text-[#7A807A]">{tx.note}</p>}
                      </td>
                      <td className="py-3 pr-4 text-xs capitalize text-[#5B615C] whitespace-nowrap">
                        {tx.character}
                      </td>
                      <td
                        className={`py-3 pr-4 font-mono text-right tabular-nums whitespace-nowrap font-medium ${
                          tx.amountCoins >= 0 ? 'text-[#1B6F50]' : 'text-[#B8424D]'
                        }`}
                      >
                        {tx.amountCoins >= 0 ? `+${tx.amountCoins}` : tx.amountCoins}
                      </td>
                      <td className="py-3 font-mono text-right tabular-nums text-[#5B615C] whitespace-nowrap">
                        {tx.balanceAfter}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
