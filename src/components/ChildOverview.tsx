import React, { useMemo, useState } from 'react';
import { CalendarClock, CheckCircle2, Coins, Scale, ShoppingBag, Sparkles, Target } from 'lucide-react';
import { ASSETS } from '../lib/assets';
import { updateChildGoal } from '../lib/bankService';
import { daysUntil, formatShortDate, todayIso } from '../lib/dates';
import { getHeroShopDiscountCoins, getHeroState } from '../lib/heroScore';
import { calculateJobPayout, canChildSubmitJob, describeRecurrence } from '../lib/jobsLogic';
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
  HeroShopDiscounts,
  MiniBill,
  ShopItem,
  ShopRequest,
  StarSaving,
  WeeklyAdventureOffer,
} from '../types';
import { HeroTrack } from './HeroTrack';
import { SafeImage } from './SafeImage';
import { BottomSheet, GummyCard, GummyTone } from './ui';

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
  weeklyAdventureOffer?: WeeklyAdventureOffer | null;
  heroShopDiscounts?: HeroShopDiscounts;
  readOnlyPreview?: boolean;
  onNavigate: (tab: ActiveTab) => void;
}

interface ChildNeedItem {
  id: string;
  title: string;
  subtitle: string;
  figure: string;
  tone: GummyTone;
  targetTab: ActiveTab;
  actionLabel: string;
  detail: string;
  icon: React.ReactNode;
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
  weeklyAdventureOffer = null,
  heroShopDiscounts,
  readOnlyPreview = false,
  onNavigate,
}) => {
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalTitle, setGoalTitle] = useState(child.goalTitle);
  const [goalTarget, setGoalTarget] = useState(String(child.goalTargetCoins || ''));
  const [savingGoal, setSavingGoal] = useState(false);
  const [showAllNeeds, setShowAllNeeds] = useState(false);
  const [showAllComingUp, setShowAllComingUp] = useState(false);
  const [selectedNeed, setSelectedNeed] = useState<ChildNeedItem | null>(null);
  const [selectedComingId, setSelectedComingId] = useState<string | null>(null);

  const hero = getHeroState(child);
  const shopDiscountCoins = getHeroShopDiscountCoins(hero.level, heroShopDiscounts);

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

  const todoJobs = useMemo(
    () => childJobs.filter((j) => canChildSubmitJob(j)),
    [childJobs]
  );

  const childBills = useMemo(
    () => bills.filter((b) => b.childId === child.id && b.active),
    [bills, child.id]
  );

  const childSavings = useMemo(
    () => savings.filter((s) => s.childId === child.id && s.status === 'active'),
    [savings, child.id]
  );

  const readySavings = useMemo(
    () =>
      savings.filter(
        (s) =>
          s.childId === child.id &&
          (s.status === 'matured' || (s.status === 'active' && daysUntil(s.maturesDate) <= 0))
      ),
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

  const needsYouItems = useMemo<ChildNeedItem[]>(() => {
    const list: ChildNeedItem[] = [];

    for (const c of openConcerns) {
      const needsReply = c.initiatedBy === 'parent' && !c.childResponse;
      list.push({
        id: `concern_${c.id}`,
        title: c.title,
        subtitle: needsReply ? 'Judge case · Reply requested' : 'Judge case · Open',
        figure: needsReply ? 'Reply' : 'Open',
        tone: 'judge',
        targetTab: 'judge',
        actionLabel: 'Open in Judge',
        detail: c.details || 'Review this case and share your side with the Gummy Judge.',
        icon: <Scale className="w-5 h-5" />,
      });
    }

    if (weeklyAdventureOffer?.status === 'offered' && weeklyAdventureOffer.childId === child.id) {
      list.push({
        id: `adv_${weeklyAdventureOffer.weekKey}`,
        title: 'Pick this week’s adventure',
        subtitle: 'Free family adventure waiting',
        figure: 'Pick 1',
        tone: 'shop',
        targetTab: 'shopkeeper',
        actionLabel: 'Pick in Shop',
        detail: 'Your parent offered two free Gummy Adventures for this week. Pick your favourite!',
        icon: <Sparkles className="w-5 h-5" />,
      });
    }

    for (const sav of readySavings) {
      list.push({
        id: `sav_${sav.id}`,
        title: sav.label || 'Star Saving ready',
        subtitle: `Star Savings · Matured ${formatShortDate(sav.maturesDate)}`,
        figure: `+${sav.principalCoins} ${currencyName}`,
        tone: 'banker',
        targetTab: 'banker',
        actionLabel: 'Open Banker',
        detail: `Your Star Saving of ${sav.principalCoins} ${currencyName} reached maturity on ${formatShortDate(sav.maturesDate)}.`,
        icon: <Coins className="w-5 h-5" />,
      });
    }

    for (const job of todoJobs) {
      const payout = calculateJobPayout({
        baseRewardCoins: job.rewardCoins,
        sweetBoostType: job.sweetBoostType,
        sweetBoostValue: job.sweetBoostValue,
      });
      list.push({
        id: `job_${job.id}`,
        title: job.title,
        subtitle: `${describeRecurrence(job)}${job.dueDate ? ` · Due ${formatShortDate(job.dueDate)}` : ''}`,
        figure: `+${payout.finalRewardCoins} ${currencyName}`,
        tone: 'banker',
        targetTab: 'jobs',
        actionLabel: 'Open Jobs',
        detail:
          job.rejectionReason && job.status === 'returned'
            ? `Try again note: "${job.rejectionReason}"`
            : job.description || 'Complete this job and mark it done for your parent to check.',
        icon: <CheckCircle2 className="w-5 h-5" />,
      });
    }

    for (const c of openCommitments.filter((item) => item.status === 'awaiting_response')) {
      list.push({
        id: `com_${c.id}`,
        title: c.title,
        subtitle: 'Promise · Waiting for you',
        figure: 'Confirm',
        tone: 'judge',
        targetTab: 'judge',
        actionLabel: 'Open Judge',
        detail: c.note || 'Check this family promise in the Gummy Judge.',
        icon: <Scale className="w-5 h-5" />,
      });
    }

    return list;
  }, [openConcerns, weeklyAdventureOffer, child.id, readySavings, todoJobs, openCommitments, currencyName]);

  const visibleNeeds = showAllNeeds ? needsYouItems : needsYouItems.slice(0, 3);
  const visibleComingUp = showAllComingUp ? comingUp : comingUp.slice(0, 3);
  const selectedComing = comingUp.find((item) => item.id === selectedComingId) || null;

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
    <div className="space-y-6">
      {/* 1. Needs you */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h1 className="font-display text-2xl font-semibold text-[#1F2320]">
            Needs you
          </h1>
          <span className="text-xs font-medium text-[#5B615C] tabular-nums">
            {needsYouItems.length === 0 ? 'All caught up' : `${needsYouItems.length} waiting`}
          </span>
        </div>

        {needsYouItems.length === 0 ? (
          <GummyCard
            icon={<CheckCircle2 className="w-5 h-5" />}
            title="You are all caught up"
            subtitle="Nothing waiting for your attention right now"
            tone="banker"
          />
        ) : (
          <div className="space-y-2">
            {visibleNeeds.map((item) => (
              <GummyCard
                key={item.id}
                icon={item.icon}
                title={item.title}
                subtitle={item.subtitle}
                statusOrFigure={item.figure}
                tone={item.tone}
                action={{
                  label: 'View',
                  variant: 'secondary',
                  onClick: () => setSelectedNeed(item),
                }}
              />
            ))}
            {needsYouItems.length > 3 && (
              <button
                type="button"
                onClick={() => setShowAllNeeds((prev) => !prev)}
                className="w-full min-h-[44px] rounded-2xl border border-[#E5E1D8] bg-white text-sm font-semibold text-[#0F5E59] hover:bg-[#F3F1EC] cursor-pointer"
              >
                {showAllNeeds ? 'Show fewer' : `Show all (${needsYouItems.length})`}
              </button>
            )}
          </div>
        )}
      </section>

      {/* 2. Balance + Savings Goal & Hero Score */}
      <section className="grid lg:grid-cols-12 gap-4 items-stretch">
        <div className="lg:col-span-7">
          <GummyCard
            icon={
              <SafeImage
                src={ASSETS.banker}
                alt="The Gummy Banker"
                fallbackTitle="Banker"
                className="w-full h-full object-cover object-top"
              />
            }
            title={`Hello, ${child.name}`}
            subtitle={
              totalSavedInStars > 0
                ? `${totalSavedInStars} in Star Savings`
                : activeAllowances.length > 0
                ? `${activeAllowances[0].amountCoins} ${activeAllowances[0].cadence.toLowerCase()} pocket money`
                : 'Ready to save or spend'
            }
            statusOrFigure={
              <span className="font-display text-2xl sm:text-3xl font-semibold text-[#0F5E59]">
                {child.coinBalance} {currencyName}
              </span>
            }
            tone="banker"
            action={
              !readOnlyPreview && !editingGoal
                ? {
                    label: child.goalTitle ? 'Change goal' : 'Set goal',
                    variant: 'secondary',
                    onClick: openGoalEditor,
                  }
                : undefined
            }
            className="h-full"
            footer={
              !editingGoal ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="inline-flex items-center gap-2 font-semibold text-[#1F2320] min-w-0 truncate">
                      <Target className="w-4 h-4 text-[#B8424D] shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        {child.goalTitle ? `Goal: ${child.goalTitle}` : 'Pick a savings goal'}
                      </span>
                    </span>
                    {child.goalTitle && child.goalTargetCoins > 0 && (
                      <span className="text-xs font-mono text-[#5B615C] tabular-nums shrink-0">
                        {goalPct}%
                      </span>
                    )}
                  </div>
                  {child.goalTitle && child.goalTargetCoins > 0 ? (
                    <>
                      <div className="h-2.5 w-full rounded-full bg-[#F3F1EC] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#0F5E59]"
                          style={{ width: `${Math.max(4, Math.min(100, goalPct))}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-xs text-[#5B615C] tabular-nums">
                        <span>
                          {child.coinBalance} of {child.goalTargetCoins} {currencyName}
                        </span>
                        <span>
                          {coinsLeftForGoal === 0 ? 'Goal reached' : `${coinsLeftForGoal} more to go`}
                        </span>
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-[#5B615C]">
                      Tap Set goal to pick something from the Gummy Shop or type your own idea.
                    </p>
                  )}
                </div>
              ) : (
                <form onSubmit={handleSaveGoal} className="space-y-3">
                  <div className="grid sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      maxLength={80}
                      value={goalTitle}
                      onChange={(e) => setGoalTitle(e.target.value)}
                      placeholder="What are you saving for?"
                      className="sm:col-span-2 min-h-[44px] px-3 py-2 rounded-xl border border-[#D4CEC2] text-sm focus:outline-none focus:border-[#0F5E59]"
                      required
                    />
                    <input
                      type="number"
                      min={1}
                      max={100000}
                      value={goalTarget}
                      onChange={(e) => setGoalTarget(e.target.value)}
                      placeholder="Coins"
                      className="min-h-[44px] px-3 py-2 rounded-xl border border-[#D4CEC2] text-sm tabular-nums focus:outline-none focus:border-[#0F5E59]"
                      required
                    />
                  </div>
                  {shopItems.filter((i) => i.active).length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#5B615C]">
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
                  <div className="flex items-center gap-2 justify-end">
                    <button
                      type="button"
                      onClick={() => setEditingGoal(false)}
                      className="min-h-[44px] px-4 rounded-xl border border-[#D4CEC2] text-xs font-semibold text-[#5B615C] hover:text-[#1F2320] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingGoal}
                      className="min-h-[44px] px-4 rounded-xl bg-[#0F5E59] text-white text-xs font-semibold hover:bg-[#0A433F] cursor-pointer"
                    >
                      Save goal
                    </button>
                  </div>
                </form>
              )
            }
          />
        </div>

        <div className="lg:col-span-5">
          <GummyCard
            icon={
              <SafeImage
                src={ASSETS.goodness}
                alt="Hero Score emblem"
                fallbackTitle="Hero"
                className="w-full h-full object-cover"
              />
            }
            title={`Level ${hero.level} · ${hero.name}`}
            subtitle="Hero Score"
            statusOrFigure={
              shopDiscountCoins > 0 ? `${shopDiscountCoins} off Shop` : 'Level 1 of 5'
            }
            tone="judge"
            action={{
              label: 'Open Judge',
              variant: 'secondary',
              onClick: () => onNavigate('judge'),
            }}
            className="h-full"
            footer={
              <div className="space-y-2">
                <HeroTrack level={hero.level} thumbs={hero.thumbs} size="lg" showLabel={false} />
                <p className="text-xs text-[#5B615C]">
                  {shopDiscountCoins > 0
                    ? `Gummy Shop discount: ${shopDiscountCoins} ${currencyName} off eligible items.`
                    : 'Four green thumbs up move you up a level.'}
                </p>
              </div>
            }
          />
        </div>
      </section>

      {/* 3. Coming up */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-xl font-semibold text-[#1F2320]">Coming up</h2>
          <span className="text-xs text-[#5B615C]">Next 7 days</span>
        </div>

        {comingUp.length === 0 ? (
          <GummyCard
            icon={<CalendarClock className="w-5 h-5" />}
            title="Nothing scheduled this week"
            subtitle="Pocket money, Mini-Bills and adventures appear here"
          />
        ) : (
          <div className="space-y-2">
            {visibleComingUp.map((item) => {
              const tone: GummyTone =
                item.tone === 'shopkeeper' ? 'shop' : item.tone === 'judge' ? 'judge' : 'banker';
              const icon =
                item.tone === 'shopkeeper' ? (
                  <ShoppingBag className="w-5 h-5" />
                ) : item.tone === 'judge' ? (
                  <Scale className="w-5 h-5" />
                ) : (
                  <CalendarClock className="w-5 h-5" />
                );
              return (
                <GummyCard
                  key={item.id}
                  icon={icon}
                  title={item.title}
                  subtitle={`${item.kind} · ${item.detail}`}
                  statusOrFigure={formatShortDate(item.date)}
                  tone={tone}
                  onClick={() => setSelectedComingId(item.id)}
                />
              );
            })}
            {comingUp.length > 3 && (
              <button
                type="button"
                onClick={() => setShowAllComingUp((prev) => !prev)}
                className="w-full min-h-[44px] rounded-2xl border border-[#E5E1D8] bg-white text-sm font-semibold text-[#0F5E59] hover:bg-[#F3F1EC] cursor-pointer"
              >
                {showAllComingUp ? 'Show fewer' : `Show all (${comingUp.length})`}
              </button>
            )}
          </div>
        )}
      </section>

      {/* 4. Quick doorways to Banker, Shop & Judge */}
      <section className="grid md:grid-cols-3 gap-3">
        <GummyCard
          icon={
            <SafeImage
              src={ASSETS.banker}
              alt="The Gummy Banker"
              fallbackTitle="Banker"
              className="w-full h-full object-cover object-top"
            />
          }
          title="Gummy Banker"
          subtitle="Star Savings, Mini-Bills & ledger"
          statusOrFigure={`${childSavings.length} active`}
          tone="banker"
          onClick={() => onNavigate('banker')}
        />
        <GummyCard
          icon={
            <SafeImage
              src={ASSETS.shopkeeper}
              alt="The Gummy Shopkeeper"
              fallbackTitle="Shop"
              className="w-full h-full object-cover object-top"
            />
          }
          title="Gummy Shop"
          subtitle="Rewards, wishes & adventures"
          statusOrFigure={`${pendingRequests.length} pending`}
          tone="shop"
          onClick={() => onNavigate('shopkeeper')}
        />
        <GummyCard
          icon={
            <SafeImage
              src={ASSETS.judge}
              alt="The Gummy Judge"
              fallbackTitle="Judge"
              className="w-full h-full object-cover object-top"
            />
          }
          title="Gummy Judge"
          subtitle="Cases, promises & Hero Score"
          statusOrFigure={`${openConcerns.length + openCommitments.length} open`}
          tone="judge"
          onClick={() => onNavigate('judge')}
        />
      </section>

      {/* BottomSheet for Needs You details */}
      <BottomSheet
        open={selectedNeed !== null}
        onClose={() => setSelectedNeed(null)}
        title={selectedNeed?.title || ''}
        subtitle={selectedNeed?.subtitle}
      >
        {selectedNeed && (
          <>
            <p className="text-sm text-[#1F2320] leading-relaxed">{selectedNeed.detail}</p>
            <div className="flex items-center justify-between pt-2 border-t border-[#E5E1D8] text-sm">
              <span className="text-[#5B615C]">Status</span>
              <span className="font-semibold text-[#1F2320] tabular-nums">{selectedNeed.figure}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                const target = selectedNeed.targetTab;
                setSelectedNeed(null);
                onNavigate(target);
              }}
              className={`w-full min-h-[44px] rounded-2xl text-sm font-semibold text-white cursor-pointer ${
                selectedNeed.tone === 'shop'
                  ? 'bg-[#B8424D] hover:bg-[#8F2D37]'
                  : selectedNeed.tone === 'judge'
                  ? 'bg-[#5B3266] hover:bg-[#41214A]'
                  : 'bg-[#0F5E59] hover:bg-[#0A433F]'
              }`}
            >
              {selectedNeed.actionLabel}
            </button>
          </>
        )}
      </BottomSheet>

      {/* BottomSheet for Coming Up details */}
      <BottomSheet
        open={selectedComing !== null}
        onClose={() => setSelectedComingId(null)}
        title={selectedComing?.title || ''}
        subtitle={selectedComing ? `${selectedComing.kind} · ${formatShortDate(selectedComing.date)}` : undefined}
      >
        {selectedComing && (
          <>
            <p className="text-sm text-[#1F2320]">{selectedComing.detail}</p>
            {selectedComing.awaitingParentProcessing && (
              <p className="text-xs text-[#7B4B0B] bg-[#FBF4DE] rounded-xl px-3 py-2">
                Due today or earlier — will be processed when Parent Mode opens.
              </p>
            )}
            <button
              type="button"
              onClick={() => {
                const target = selectedComing.targetTab;
                setSelectedComingId(null);
                onNavigate(target);
              }}
              className="w-full min-h-[44px] rounded-2xl bg-[#0F5E59] hover:bg-[#0A433F] text-sm font-semibold text-white cursor-pointer"
            >
              Open details
            </button>
          </>
        )}
      </BottomSheet>
    </div>
  );
};
