import React, { useMemo, useState } from 'react';
import { ArrowRight, Check, Target } from 'lucide-react';
import { ASSETS } from '../lib/assets';
import { updateChildGoal } from '../lib/bankService';
import { daysUntil, formatShortDate, todayIso } from '../lib/dates';
import { clampGoodnessScore, getGoodnessBenefits } from '../lib/goodness';
import {
  buildComingUpEvents,
  calculateGoalProgressPercent,
  getEffectiveAllowanceSchedules,
} from '../lib/stage4to7Logic';
import { isCommitmentOpen } from '../lib/stage8Logic';
import {
  ActiveTab,
  Adventure,
  ChildProfile,
  Commitment,
  FairnessConcern,
  GummyJob,
  MiniBill,
  ShopItem,
  ShopRequest,
  StarSaving,
} from '../types';
import { SafeImage } from './SafeImage';

interface ChildOverviewProps {
  familyId: string;
  currencyName: string;
  child: ChildProfile;
  jobs: GummyJob[];
  bills: MiniBill[];
  savings: StarSaving[];
  shopItems: ShopItem[];
  shopRequests: ShopRequest[];
  adventures: Adventure[];
  commitments: Commitment[];
  concerns: FairnessConcern[];
  readOnlyPreview?: boolean;
  onNavigate: (tab: ActiveTab) => void;
}

export const ChildOverview: React.FC<ChildOverviewProps> = ({
  familyId,
  currencyName,
  child,
  jobs,
  bills,
  savings,
  shopItems,
  shopRequests,
  adventures,
  commitments,
  concerns,
  readOnlyPreview = false,
  onNavigate,
}) => {
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalTitle, setGoalTitle] = useState(child.goalTitle);
  const [goalTarget, setGoalTarget] = useState(String(child.goalTargetCoins || ''));
  const [savingGoal, setSavingGoal] = useState(false);
  const [showAllComingUp, setShowAllComingUp] = useState(false);

  const clampedScore = clampGoodnessScore(child.goodnessScore);
  const goodness = getGoodnessBenefits(clampedScore);
  const childJobs = useMemo(
    () =>
      jobs.filter(
        (j) =>
          j.childId === child.id &&
          (j.seriesState || 'active') === 'active' &&
          j.status !== 'approved' &&
          !(j.status === 'rejected' && j.allowRetry === false)
      ),
    [jobs, child.id]
  );
  const childBills = useMemo(
    () => bills.filter((b) => b.childId === child.id && b.active),
    [bills, child.id]
  );
  const childSavings = useMemo(
    () => savings.filter((s) => s.childId === child.id && s.status === 'active'),
    [savings, child.id]
  );
  const pendingRequests = useMemo(
    () => shopRequests.filter((r) => r.childId === child.id && r.status === 'pending'),
    [shopRequests, child.id]
  );
  const openCommitments = useMemo(
    () => commitments.filter((c) => c.childId === child.id && isCommitmentOpen(c.status)),
    [commitments, child.id]
  );
  const openConcerns = useMemo(
    () => concerns.filter((c) => c.childId === child.id && c.status !== 'resolved'),
    [concerns, child.id]
  );

  const totalSavedInStars = childSavings.reduce((acc, s) => acc + s.principalCoins, 0);
  const activeAllowances = useMemo(
    () => getEffectiveAllowanceSchedules(child).filter((a) => a.status === 'active' && a.amountCoins > 0),
    [child]
  );

  const comingUp = useMemo(
    () =>
      buildComingUpEvents({
        child,
        currencyName,
        bills: childBills,
        savings: childSavings,
        adventures,
        commitments,
        today: todayIso(),
      }),
    [child, currencyName, childBills, childSavings, adventures, commitments]
  );
  const visibleComingUp = showAllComingUp ? comingUp : comingUp.slice(0, 5);

  const goalPct = calculateGoalProgressPercent(child.coinBalance, child.goalTargetCoins);
  const coinsLeftForGoal = Math.max(0, child.goalTargetCoins - child.coinBalance);

  const handleSaveGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = Number(goalTarget);
    if (!goalTitle.trim() || !Number.isFinite(target) || target < 1) return;
    setSavingGoal(true);
    try {
      await updateChildGoal(familyId, child.id, goalTitle, Math.round(target), '');
      setEditingGoal(false);
    } finally {
      setSavingGoal(false);
    }
  };

  const openGoalEditor = () => {
    setGoalTitle(child.goalTitle);
    setGoalTarget(child.goalTargetCoins ? String(child.goalTargetCoins) : '');
    setEditingGoal(true);
  };

  return (
    <div className="space-y-8">
      {/* Primary Focal Anchor: Balance, Goodness & Current Goal */}
      <section className="grid lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 bg-white border border-[#E5E1D8] rounded-2xl p-6 sm:p-8 flex flex-col justify-between">
          <div>
            <p className="text-sm text-[#5B615C] mb-1">
              Hello, {child.name}
            </p>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-2">
              <span className="font-display text-5xl sm:text-6xl font-semibold text-[#1F2320] tabular-nums leading-none">
                {child.coinBalance}
              </span>
              <span className="text-base font-medium text-[#1B6F50]">{currencyName}</span>
            </div>
            <p className="text-xs text-[#7A807A] tabular-nums">
              {totalSavedInStars > 0
                ? `${totalSavedInStars} coins growing in Star Savings`
                : ''}
              {totalSavedInStars > 0 && activeAllowances.length > 0 ? ' · ' : ''}
              {activeAllowances.length === 1
                ? `${activeAllowances[0].amountCoins} ${activeAllowances[0].cadence.toLowerCase()} pocket money`
                : activeAllowances.length > 1
                ? `${activeAllowances.length} pocket money schedules`
                : totalSavedInStars === 0
                ? 'Whole coins ready to save or spend'
                : ''}
            </p>
          </div>

          {/* Current Goal */}
          <div className="mt-8 pt-6 border-t border-[#E5E1D8]">
            {!editingGoal ? (
              <div>
                <div className="flex items-center justify-between gap-4 mb-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Target className="w-4 h-4 text-[#B8424D] shrink-0" aria-hidden="true" />
                    <span className="text-sm font-semibold text-[#1F2320] truncate">
                      {child.goalTitle ? `Goal: ${child.goalTitle}` : 'Pick a savings goal'}
                    </span>
                  </div>
                  {!readOnlyPreview && (
                    <button
                      type="button"
                      onClick={openGoalEditor}
                      className="text-xs font-medium text-[#5B615C] hover:text-[#1F2320] underline underline-offset-4 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {child.goalTitle ? 'Change goal' : 'Set goal'}
                    </button>
                  )}
                </div>

                {child.goalTitle && child.goalTargetCoins > 0 ? (
                  <>
                    <div className="h-2.5 w-full rounded-full bg-[#F3F1EC] overflow-hidden mb-2">
                      <div
                        className="h-full rounded-full bg-[#1B6F50] transition-transform duration-300 origin-left"
                        style={{ transform: `scaleX(${Math.max(0.02, goalPct / 100)})` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-xs text-[#5B615C] tabular-nums">
                      <span>
                        {child.coinBalance} of {child.goalTargetCoins} coins ({goalPct}%)
                      </span>
                      <span>
                        {coinsLeftForGoal === 0 ? 'Goal reached' : `${coinsLeftForGoal} more to go`}
                      </span>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-[#7A807A]">
                    Choose something you want from the Gummy Shop or type your own idea.
                  </p>
                )}
              </div>
            ) : (
              <form onSubmit={handleSaveGoal} className="space-y-3">
                <div className="grid sm:grid-cols-3 gap-3">
                  <input
                    type="text"
                    maxLength={80}
                    value={goalTitle}
                    onChange={(e) => setGoalTitle(e.target.value)}
                    placeholder="What are you saving for?"
                    className="sm:col-span-2 px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm focus:outline-none focus:border-[#1B6F50]"
                    required
                  />
                  <input
                    type="number"
                    min={1}
                    max={100000}
                    value={goalTarget}
                    onChange={(e) => setGoalTarget(e.target.value)}
                    placeholder="Coins"
                    className="px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm tabular-nums focus:outline-none focus:border-[#1B6F50]"
                    required
                  />
                </div>
                {shopItems.filter((i) => i.active).length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#5B615C]">
                    <span>Quick pick:</span>
                    {shopItems
                      .filter((i) => i.active)
                      .slice(0, 3)
                      .map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setGoalTitle(item.title);
                            setGoalTarget(String(item.basePriceCoins));
                          }}
                          className="underline decoration-[#D4CEC2] hover:text-[#1F2320] cursor-pointer"
                        >
                          {item.title} ({item.basePriceCoins})
                        </button>
                      ))}
                  </div>
                )}
                <div className="flex items-center gap-3 justify-end">
                  <button
                    type="button"
                    onClick={() => setEditingGoal(false)}
                    className="text-xs font-medium text-[#5B615C] hover:text-[#1F2320] px-3 py-1.5 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingGoal}
                    className="px-4 py-1.5 rounded-lg bg-[#1B6F50] text-white text-xs font-semibold hover:bg-[#13523B] cursor-pointer"
                  >
                    Save goal
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>

        {/* Gummy Goodness Card */}
        <div className="lg:col-span-5 bg-white border border-[#E5E1D8] rounded-2xl p-6 sm:p-8 flex flex-col justify-between">
          <div className="flex items-start gap-4">
            <div className="w-20 h-20 rounded-xl overflow-hidden border border-[#E5E1D8] bg-[#F9F8F5] shrink-0">
              <SafeImage
                src={ASSETS.goodness}
                alt="Gummy Goodness heart emblem"
                fallbackTitle="Goodness"
                className="w-full h-full object-cover"
              />
            </div>
            <div>
              <p className="text-xs font-medium text-[#9F6313] mb-0.5">Gummy Goodness</p>
              <h2 className="font-display text-2xl font-semibold text-[#1F2320]">
                {goodness.tierName}
              </h2>
              <p className="font-mono text-sm text-[#5B615C] tabular-nums mt-0.5">
                Score {clampedScore} / 100
              </p>
            </div>
          </div>

          <div className="my-5">
            <div className="h-2 w-full rounded-full bg-[#FBF3E2] overflow-hidden mb-2">
              <div
                className="h-full rounded-full bg-[#9F6313] transition-transform duration-300 origin-left"
                style={{ transform: `scaleX(${Math.max(0.03, (clampedScore - 50) / 50)})` }}
              />
            </div>
            <p className="text-xs text-[#5B615C] leading-relaxed">{goodness.description}</p>
          </div>

          <div className="pt-4 border-t border-[#E5E1D8] grid grid-cols-3 gap-3 text-center">
            <div>
              <p className="font-mono text-sm font-semibold text-[#1B6F50] tabular-nums">
                +{goodness.starBonusPercent}%
              </p>
              <p className="text-[11px] text-[#5B615C]">Star profit</p>
            </div>
            <div>
              <p className="font-mono text-sm font-semibold text-[#B8424D] tabular-nums">
                {goodness.shopDiscountPercent}% off
              </p>
              <p className="text-[11px] text-[#5B615C]">Shop price</p>
            </div>
            <div>
              <p className="font-mono text-sm font-semibold text-[#9F6313] tabular-nums">
                +{goodness.jobBonusPercent}%
              </p>
              <p className="text-[11px] text-[#5B615C]">Job bonus</p>
            </div>
          </div>
        </div>
      </section>

      {/* Two-Column Calm Summary: Coming Up + Pending Wishes & Things To Do */}
      <section className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-[#E5E1D8] rounded-2xl p-6">
          <div className="flex items-center justify-between gap-4 mb-4">
            <h2 className="font-display text-xl font-semibold text-[#1F2320]">Coming up</h2>
            <span className="text-xs text-[#7A807A]">Bills & pocket money within 7 days</span>
          </div>

          {comingUp.length === 0 ? (
            <p className="text-sm text-[#5B615C] py-6">
              Nothing coming up in the next week.
            </p>
          ) : (
            <>
              <ul className="divide-y divide-[#E5E1D8]">
                {visibleComingUp.map((item) => {
                  const days = daysUntil(item.date);
                  const toneColor =
                    item.tone === 'banker'
                      ? 'text-[#1B6F50]'
                      : item.tone === 'shopkeeper'
                      ? 'text-[#B8424D]'
                      : 'text-[#3C4D7E]';
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => onNavigate(item.targetTab)}
                        className="w-full py-3.5 flex items-center justify-between gap-4 text-left hover:bg-[#F9F8F5] -mx-2 px-2 rounded-lg transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#1F2320] truncate">{item.title}</p>
                          <p className="text-xs text-[#5B615C] mt-0.5">
                            <span className={toneColor}>{item.kind}</span>
                            <span aria-hidden="true"> · </span>
                            <span className="tabular-nums">{item.detail}</span>
                          </p>
                        </div>
                        <span className={`text-xs font-mono tabular-nums whitespace-nowrap shrink-0 ${item.awaitingParentProcessing ? 'text-[#9F6313]' : 'text-[#5B615C]'}`}>
                          {formatShortDate(item.date)}
                          {days <= 0 ? ' (awaiting)' : ''}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {comingUp.length > 5 && (
                <div className="pt-3 border-t border-[#E5E1D8] mt-1">
                  <button
                    type="button"
                    onClick={() => setShowAllComingUp((prev) => !prev)}
                    className="text-xs font-medium text-[#1B6F50] hover:underline underline-offset-2 cursor-pointer"
                  >
                    {showAllComingUp
                      ? 'Show fewer'
                      : `Show more (${comingUp.length - 5} more)`}
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        <div className="lg:col-span-5 bg-white border border-[#E5E1D8] rounded-2xl p-6 flex flex-col justify-between">
          <div>
            <h2 className="font-display text-xl font-semibold text-[#1F2320] mb-4">
              Pending & open
            </h2>
            <div className="divide-y divide-[#E5E1D8]">
              <button
                type="button"
                onClick={() => onNavigate('banker')}
                className="w-full py-3 flex items-center justify-between text-left hover:bg-[#F9F8F5] -mx-2 px-2 rounded-lg transition-colors cursor-pointer"
              >
                <div>
                  <p className="text-sm font-medium text-[#1F2320]">Gummy Jobs to do</p>
                  <p className="text-xs text-[#5B615C]">
                    {childJobs.filter((j) => j.status === 'submitted').length} waiting for check
                  </p>
                </div>
                <span className="font-mono text-base font-semibold text-[#1B6F50] tabular-nums">
                  {childJobs.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('shopkeeper')}
                className="w-full py-3 flex items-center justify-between text-left hover:bg-[#F9F8F5] -mx-2 px-2 rounded-lg transition-colors cursor-pointer"
              >
                <div>
                  <p className="text-sm font-medium text-[#1F2320]">Pending purchases & wishes</p>
                  <p className="text-xs text-[#5B615C]">
                    {pendingRequests.length > 0
                      ? pendingRequests[0].title
                      : 'No requests waiting'}
                  </p>
                </div>
                <span className="font-mono text-base font-semibold text-[#B8424D] tabular-nums">
                  {pendingRequests.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('judge')}
                className="w-full py-3 flex items-center justify-between text-left hover:bg-[#F9F8F5] -mx-2 px-2 rounded-lg transition-colors cursor-pointer"
              >
                <div>
                  <p className="text-sm font-medium text-[#1F2320]">Commitments & concerns</p>
                  <p className="text-xs text-[#5B615C]">
                    {openCommitments.length} promises · {openConcerns.length} concerns open
                  </p>
                </div>
                <span className="font-mono text-base font-semibold text-[#3C4D7E] tabular-nums">
                  {openCommitments.length + openConcerns.length}
                </span>
              </button>
            </div>
          </div>

          <p className="mt-5 pt-4 border-t border-[#E5E1D8] text-xs text-[#7A807A] flex items-center gap-2">
            <Check className="w-3.5 h-3.5 text-[#1B6F50] shrink-0" aria-hidden="true" />
            Everything stays in sync for both kids and parents.
          </p>
        </div>
      </section>

      {/* Three Friendly Character Doorways */}
      <section className="grid md:grid-cols-3 gap-6">
        <button
          type="button"
          onClick={() => onNavigate('banker')}
          className="group bg-white border border-[#E5E1D8] hover:border-[#1B6F50]/50 rounded-2xl p-5 flex items-center gap-4 text-left transition-colors cursor-pointer"
        >
          <div className="w-16 h-16 rounded-xl overflow-hidden bg-[#F9F8F5] border border-[#E5E1D8] shrink-0">
            <SafeImage
              src={ASSETS.banker}
              alt="The Gummy Banker"
              fallbackTitle="Banker"
              className="w-full h-full object-cover object-top"
            />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-[#1B6F50]">Money & progress</p>
            <h3 className="font-display text-lg font-semibold text-[#1F2320] flex items-center gap-1.5">
              Gummy Banker
              <ArrowRight className="w-4 h-4 text-[#7A807A] group-hover:translate-x-0.5 transition-transform" aria-hidden="true" />
            </h3>
            <p className="text-xs text-[#5B615C] truncate">Jobs, Mini-Bills & Star Savings</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('shopkeeper')}
          className="group bg-white border border-[#E5E1D8] hover:border-[#B8424D]/50 rounded-2xl p-5 flex items-center gap-4 text-left transition-colors cursor-pointer"
        >
          <div className="w-16 h-16 rounded-xl overflow-hidden bg-[#F9F8F5] border border-[#E5E1D8] shrink-0">
            <SafeImage
              src={ASSETS.shopkeeper}
              alt="The Gummy Shopkeeper"
              fallbackTitle="Shopkeeper"
              className="w-full h-full object-cover object-top"
            />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-[#B8424D]">Incentives & wishes</p>
            <h3 className="font-display text-lg font-semibold text-[#1F2320] flex items-center gap-1.5">
              Gummy Shopkeeper
              <ArrowRight className="w-4 h-4 text-[#7A807A] group-hover:translate-x-0.5 transition-transform" aria-hidden="true" />
            </h3>
            <p className="text-xs text-[#5B615C] truncate">Rewards, wishes & free adventures</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('judge')}
          className="group bg-white border border-[#E5E1D8] hover:border-[#3C4D7E]/50 rounded-2xl p-5 flex items-center gap-4 text-left transition-colors cursor-pointer"
        >
          <div className="w-16 h-16 rounded-xl overflow-hidden bg-[#F9F8F5] border border-[#E5E1D8] shrink-0">
            <SafeImage
              src={ASSETS.judge}
              alt="The Gummy Judge"
              fallbackTitle="Judge"
              className="w-full h-full object-cover object-top"
            />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-[#3C4D7E]">Consequences & fairness</p>
            <h3 className="font-display text-lg font-semibold text-[#1F2320] flex items-center gap-1.5">
              Gummy Judge
              <ArrowRight className="w-4 h-4 text-[#7A807A] group-hover:translate-x-0.5 transition-transform" aria-hidden="true" />
            </h3>
            <p className="text-xs text-[#5B615C] truncate">Promises, concerns & Goodness</p>
          </div>
        </button>
      </section>
    </div>
  );
};
