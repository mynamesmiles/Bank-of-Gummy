import React, { useEffect, useState } from 'react';
import { ThumbsDown, ThumbsUp, Trash2 } from 'lucide-react';
import {
  amendJudgeCase,
  confirmCommitmentFulfilled,
  correctJudgeDecision,
  createCommitment,
  createParentJudgeIssue,
  decideJudgeCase,
  deleteCommitment,
  recordHeroThumb,
  rescheduleOrCancelCommitment,
  updateFamilyHeroShopDiscounts,
} from '../lib/bankService';
import { addDaysIso, formatShortDate, todayIso } from '../lib/dates';
import {
  applyHeroThumb,
  getHeroShopDiscountCoins,
  getHeroState,
  HERO_LEVEL_LIST,
  HERO_LEVEL_NAMES,
  normalizeHeroShopDiscounts,
} from '../lib/heroScore';
import { createActionKey } from '../lib/ledgerLogic';
import {
  adjustmentModeIncludesCoins,
  adjustmentModeIncludesHero,
  CHILD_COMPLAINT_OUTCOMES,
  computeJudgeCoinMovement,
  formatRestrictionDuration,
  getCommitmentStatusLabel,
  getJudgeAdjustmentModeLabel,
  getJudgeOutcomeLabel,
  isCommitmentCompleted,
  isParentInitiatedCase,
  JUDGE_ADJUSTMENT_MODES,
  PARENT_ISSUE_OUTCOMES,
  planJudgeHeroCorrection,
} from '../lib/stage8Logic';
import {
  ChildProfile,
  Commitment,
  CommitmentStatus,
  FairnessConcern,
  Family,
  GoodnessEvent,
  HeroEvent,
  HeroLevel,
  HeroShopDiscounts,
  HeroThumbDirection,
  JudgeAdjustmentMode,
  JudgeCoinDirection,
  JudgeOutcomeType,
} from '../types';
import { HeroTrack } from './HeroTrack';

interface ParentGoodnessJudgeSectionProps {
  family: Family;
  ownerId: string;
  activeParentName: string;
  activeChildren: ChildProfile[];
  childrenList: ChildProfile[];
  commitments: Commitment[];
  concerns: FairnessConcern[];
  heroEvents: HeroEvent[];
  goodnessEvents?: GoodnessEvent[];
  busyKey: string | null;
  run: (key: string, fn: () => Promise<void>) => Promise<void>;
  onNotice: (msg: string) => void;
}

interface DecisionDraft {
  outcomeType: JudgeOutcomeType;
  adjustmentMode: JudgeAdjustmentMode;
  reason: string;
  hasWarning: boolean;
  warningText: string;
  hasPrivilegeRestriction: boolean;
  originalMinutes: string;
  finalMinutes: string;
  privilegeDescription: string;
  coinDirection: JudgeCoinDirection;
  coinAmount: string;
  coinReason: string;
  heroDirection: HeroThumbDirection;
  heroReason: string;
  originalFine: string;
  finalFine: string;
  compensationCoins: string;
}

interface CorrectionDraft {
  correctCoins: boolean;
  targetTxId: string;
  requestedCoins: string;
  correctHero: boolean;
  targetHeroEventId: string;
  reason: string;
}

export const ParentGoodnessJudgeSection: React.FC<ParentGoodnessJudgeSectionProps> = ({
  family,
  ownerId,
  activeParentName,
  activeChildren,
  childrenList,
  commitments,
  concerns,
  heroEvents,
  goodnessEvents = [],
  busyKey,
  run,
  onNotice,
}) => {
  const firstChildId = activeChildren[0]?.id || '';
  const childMap = new Map(childrenList.map((c) => [c.id, c]));

  // Part 1: Hero Score single-thumb form
  const [heroChildId, setHeroChildId] = useState(firstChildId);
  const [heroDirection, setHeroDirection] = useState<HeroThumbDirection>('up');
  const [heroDate, setHeroDate] = useState(todayIso());
  const [heroReason, setHeroReason] = useState('');
  const [heroNote, setHeroNote] = useState('');

  // Independent Hero Score Shop discounts per level
  const familyDiscountsKey = JSON.stringify(normalizeHeroShopDiscounts(family.heroShopDiscounts));
  const [discountDraft, setDiscountDraft] = useState<Record<HeroLevel, string>>(() => {
    const norm = normalizeHeroShopDiscounts(family.heroShopDiscounts);
    return {
      1: String(norm[1]),
      2: String(norm[2]),
      3: String(norm[3]),
      4: String(norm[4]),
      5: String(norm[5]),
    };
  });

  useEffect(() => {
    const norm = normalizeHeroShopDiscounts(family.heroShopDiscounts);
    setDiscountDraft({
      1: String(norm[1]),
      2: String(norm[2]),
      3: String(norm[3]),
      4: String(norm[4]),
      5: String(norm[5]),
    });
  }, [familyDiscountsKey]);

  const selectedHeroChild = childMap.get(heroChildId || firstChildId);
  const selectedHeroState = selectedHeroChild ? getHeroState(selectedHeroChild) : null;
  const heroPreview = selectedHeroState
    ? applyHeroThumb(selectedHeroState, heroDirection)
    : null;

  // Part 2: Parent-raised Judge Issue form
  const [issueChildId, setIssueChildId] = useState(firstChildId);
  const [issueDate, setIssueDate] = useState(todayIso());
  const [issueTitle, setIssueTitle] = useState('');
  const [issueDetails, setIssueDetails] = useState('');

  // Judge Decision / Amendment / Correction UI state
  const [activeDecisionId, setActiveDecisionId] = useState<string | null>(null);
  const [isAmending, setIsAmending] = useState(false);
  const [draft, setDraft] = useState<DecisionDraft>({
    outcomeType: 'warning',
    adjustmentMode: 'neither',
    reason: '',
    hasWarning: false,
    warningText: '',
    hasPrivilegeRestriction: false,
    originalMinutes: '30',
    finalMinutes: '30',
    privilegeDescription: '',
    coinDirection: 'deduct',
    coinAmount: '5',
    coinReason: '',
    heroDirection: 'down',
    heroReason: '',
    originalFine: '10',
    finalFine: '10',
    compensationCoins: '5',
  });
  const [activeCorrectionId, setActiveCorrectionId] = useState<string | null>(null);
  const [corrDraft, setCorrDraft] = useState<CorrectionDraft>({
    correctCoins: false,
    targetTxId: '',
    requestedCoins: '',
    correctHero: false,
    targetHeroEventId: '',
    reason: '',
  });

  // Part 3: Family Commitments form & reschedule/cancel state
  const [comChildId, setComChildId] = useState(firstChildId);
  const [comBy, setComBy] = useState<'parent' | 'child'>('parent');
  const [comTitle, setComTitle] = useState('');
  const [comDue, setComDue] = useState(addDaysIso(todayIso(), 3));
  const [comStatus, setComStatus] = useState<CommitmentStatus>('scheduled');
  const [comNote, setComNote] = useState('');

  const [editingCommId, setEditingCommId] = useState<string | null>(null);
  const [editCommMode, setEditCommMode] = useState<'postponed' | 'cancelled' | 'scheduled'>('postponed');
  const [editCommDate, setEditCommDate] = useState(todayIso());
  const [editCommExplanation, setEditCommExplanation] = useState('');

  const heroEventMap = new Map(heroEvents.map((ev) => [ev.id, ev]));

  const openDecisionEditor = (c: FairnessConcern, amendMode: boolean) => {
    const parentCase = isParentInitiatedCase(c);
    setActiveCorrectionId(null);
    setActiveDecisionId(c.id);
    setIsAmending(amendMode);
    setDraft({
      outcomeType: c.outcomeType || (parentCase ? 'warning' : 'apology'),
      adjustmentMode: c.adjustmentMode || 'neither',
      reason: amendMode ? '' : c.decisionReason || c.resolutionNote || '',
      hasWarning: Boolean(c.hasWarning || c.outcomeType === 'warning'),
      warningText: c.warningText || '',
      hasPrivilegeRestriction: Boolean(
        c.hasPrivilegeRestriction || (c.finalRestrictionMinutes || 0) > 0
      ),
      originalMinutes: String(c.originalRestrictionMinutes || c.finalRestrictionMinutes || 30),
      finalMinutes: String(c.finalRestrictionMinutes || c.originalRestrictionMinutes || 30),
      privilegeDescription: c.privilegeDescription || '',
      coinDirection: c.coinDirection || (parentCase ? 'deduct' : 'award'),
      coinAmount: String(
        c.requestedCoins || (parentCase ? c.finalFineCoins || 5 : c.compensationCoins || 5)
      ),
      coinReason: c.coinReason || '',
      heroDirection: c.heroDirection || (parentCase ? 'down' : 'up'),
      heroReason: c.heroReason || '',
      originalFine: String(c.originalFineCoins || c.finalFineCoins || 10),
      finalFine: String(c.finalFineCoins || c.originalFineCoins || 10),
      compensationCoins: String(c.compensationCoins || 5),
    });
  };

  const openCorrectionEditor = (c: FairnessConcern) => {
    const correctedTxs = new Set(c.correctedTxIds || []);
    const correctedHeroes = new Set(c.correctedHeroEventIds || []);
    const coinTxId =
      c.originalDecision?.coinTxId && !correctedTxs.has(c.originalDecision.coinTxId)
        ? c.originalDecision.coinTxId
        : (c.linkedTxIds || []).find(
            (id) =>
              !id.startsWith('rev_') &&
              !id.startsWith('cred_') &&
              !id.includes('_corr_') &&
              !correctedTxs.has(id)
          ) || '';
    const heroEvId =
      c.originalDecision?.heroEventId && !correctedHeroes.has(c.originalDecision.heroEventId)
        ? c.originalDecision.heroEventId
        : (c.linkedHeroEventIds || []).find(
            (id) => !id.startsWith('he_jcorr_') && !correctedHeroes.has(id)
          ) || '';
    const defaultCoinAmt =
      c.originalDecision?.actualCoins && c.originalDecision.actualCoins > 0
        ? String(c.originalDecision.actualCoins)
        : '';

    setActiveDecisionId(null);
    setActiveCorrectionId(c.id);
    setCorrDraft({
      correctCoins: Boolean(coinTxId),
      targetTxId: coinTxId,
      requestedCoins: defaultCoinAmt,
      correctHero: Boolean(heroEvId && !coinTxId),
      targetHeroEventId: heroEvId,
      reason: '',
    });
  };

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

  const sortedConcerns = [...concerns].sort((a, b) => {
    const openA = a.status === 'resolved' ? 1 : 0;
    const openB = b.status === 'resolved' ? 1 : 0;
    if (openA !== openB) return openA - openB;
    return (b.issueDate || '').localeCompare(a.issueDate || '');
  });

  return (
    <div className="space-y-6">
      {/* PART 1 — HERO SCORE MANAGER & HISTORY */}
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const ch = childMap.get(heroChildId || firstChildId);
            if (!ch || !heroReason.trim()) return;
            void run('hero-save', async () => {
              const res = await recordHeroThumb(family.id, ownerId, ch, {
                direction: heroDirection,
                reason: heroReason,
                note: heroNote,
                recordedBy: activeParentName,
                recordedDate: heroDate,
              });
              setHeroReason('');
              setHeroNote('');
              onNotice(
                res.changed
                  ? `${ch.name}: ${heroDirection === 'up' ? 'Thumbs up' : 'Thumbs down'} recorded (${HERO_LEVEL_NAMES[res.levelBefore]} ${res.thumbsBefore}/4 → ${HERO_LEVEL_NAMES[res.levelAfter]} ${res.thumbsAfter}/4).`
                  : `${ch.name}: Recorded in history (already at ${HERO_LEVEL_NAMES[res.levelAfter]} ${res.thumbsAfter}/4 — unchanged).`
              );
            });
          }}
          className="lg:col-span-5 bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-3.5"
        >
          <div>
            <h2 className="font-display text-xl font-semibold text-[#1F2320]">
              Record Hero Score thumb
            </h2>
            <p className="text-xs text-[#5B615C] mt-0.5">
              One thumb at a time, always with a reason. Four green thumbs fill a level and move up. Hero Score only sets Shop discounts — never Coins.
            </p>
          </div>

          <label className="block">
            <span className="block text-[11px] text-[#5B615C] mb-1">Child</span>
            <select
              value={heroChildId || firstChildId}
              onChange={(e) => setHeroChildId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
            >
              {activeChildren.map((c) => {
                const h = getHeroState(c);
                return (
                  <option key={c.id} value={c.id}>
                    {c.name} ({h.label} · {h.thumbs}/4)
                  </option>
                );
              })}
            </select>
          </label>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setHeroDirection('up')}
              className={`inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border text-sm font-medium transition-colors cursor-pointer ${
                heroDirection === 'up'
                  ? 'border-[#1B6F50] bg-[#E7F3EE] text-[#1B6F50]'
                  : 'border-[#D4CEC2] bg-white text-[#5B615C] hover:text-[#1F2320]'
              }`}
            >
              <ThumbsUp className="w-4 h-4" aria-hidden="true" />
              Thumbs up
            </button>
            <button
              type="button"
              onClick={() => setHeroDirection('down')}
              className={`inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border text-sm font-medium transition-colors cursor-pointer ${
                heroDirection === 'down'
                  ? 'border-[#B8424D] bg-[#FCECEE] text-[#B8424D]'
                  : 'border-[#D4CEC2] bg-white text-[#5B615C] hover:text-[#1F2320]'
              }`}
            >
              <ThumbsDown className="w-4 h-4" aria-hidden="true" />
              Thumbs down
            </button>
          </div>

          {selectedHeroState && heroPreview && (
            <p className="text-[11px] text-[#5B615C] bg-[#F9F8F5] border border-[#E5E1D8] rounded-lg px-3 py-2 tabular-nums">
              {heroPreview.changed ? (
                <>
                  Will update: <strong>{selectedHeroState.label} ({selectedHeroState.thumbs}/4)</strong> →{' '}
                  <strong>
                    Level {heroPreview.levelAfter} · {HERO_LEVEL_NAMES[heroPreview.levelAfter]} ({heroPreview.thumbsAfter}/4)
                  </strong>
                </>
              ) : (
                <>
                  Already at <strong>{selectedHeroState.label} ({selectedHeroState.thumbs}/4)</strong> — this thumb will be saved in history without changing the track.
                </>
              )}
            </p>
          )}

          <label className="block">
            <span className="block text-[11px] text-[#5B615C] mb-1">Reason (required)</span>
            <input
              type="text"
              maxLength={120}
              required
              value={heroReason}
              onChange={(e) => setHeroReason(e.target.value)}
              placeholder={
                heroDirection === 'down'
                  ? 'e.g. Ignored bedtime agreement after reminder'
                  : 'e.g. Helped sibling tidy up without being asked'
              }
              className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
            />
          </label>

          <div className="grid grid-cols-3 gap-2.5">
            <label className="block">
              <span className="block text-[11px] text-[#5B615C] mb-1">Date</span>
              <input
                type="date"
                value={heroDate}
                onChange={(e) => setHeroDate(e.target.value)}
                className="w-full px-2 py-2 rounded-lg border border-[#D4CEC2] text-xs tabular-nums"
              />
            </label>
            <label className="col-span-2 block">
              <span className="block text-[11px] text-[#5B615C] mb-1">Extra note (optional)</span>
              <input
                type="text"
                maxLength={200}
                value={heroNote}
                onChange={(e) => setHeroNote(e.target.value)}
                placeholder="Context for family history"
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
              />
            </label>
          </div>

          <p className="text-[11px] text-[#7A807A]">
            Recorded by: <strong>{activeParentName}</strong>
          </p>

          <button
            type="submit"
            disabled={busyKey === 'hero-save' || activeChildren.length === 0 || !heroReason.trim()}
            className={`w-full px-4 py-2.5 rounded-lg text-white text-sm font-semibold cursor-pointer disabled:opacity-50 ${
              heroDirection === 'down'
                ? 'bg-[#B8424D] hover:bg-[#93303A]'
                : 'bg-[#1B6F50] hover:bg-[#13523B]'
            }`}
          >
            {busyKey === 'hero-save'
              ? 'Saving...'
              : heroDirection === 'down'
              ? 'Record thumbs down'
              : 'Record thumbs up'}
          </button>
        </form>

        <section className="lg:col-span-7 bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-4">
          <div>
            <h3 className="font-display text-lg font-semibold text-[#1F2320]">
              Hero Score tracks & history
            </h3>
            <p className="text-xs text-[#5B615C]">
              Every child starts at Level 1 · Normal with 0 thumbs. Old numerical Goodness scores are not carried over.
            </p>
          </div>

          {activeChildren.length > 0 && (
            <div className="grid sm:grid-cols-2 gap-3">
              {activeChildren.map((ch) => {
                const h = getHeroState(ch);
                const discount = getHeroShopDiscountCoins(h.level, family.heroShopDiscounts);
                return (
                  <div
                    key={ch.id}
                    className="p-3.5 rounded-xl bg-[#F9F8F5] border border-[#E5E1D8] space-y-2"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-semibold text-[#1F2320]">{ch.name}</span>
                      <span className="text-[11px] font-medium text-[#B8424D] tabular-nums">
                        {discount > 0 ? `Shop -${discount} ${family.currencyName}` : 'No discount'}
                      </span>
                    </div>
                    <HeroTrack level={h.level} thumbs={h.thumbs} size="md" showLabel />
                  </div>
                );
              })}
            </div>
          )}

          {heroEvents.length === 0 ? (
            <p className="text-sm text-[#5B615C] py-3">No Hero Score thumbs recorded yet.</p>
          ) : (
            <ul className="divide-y divide-[#E5E1D8] max-h-72 overflow-y-auto">
              {heroEvents.slice(0, 40).map((ev) => {
                const isUp = ev.direction === 'up';
                return (
                  <li key={ev.id} className="py-2.5 flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span
                        className={`mt-0.5 w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${
                          isUp
                            ? 'bg-[#E7F3EE] text-[#1B6F50]'
                            : 'bg-[#FCECEE] text-[#B8424D]'
                        }`}
                        aria-hidden="true"
                      >
                        {isUp ? (
                          <ThumbsUp className="w-3.5 h-3.5" />
                        ) : (
                          <ThumbsDown className="w-3.5 h-3.5" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#1F2320]">
                          {childMap.get(ev.childId)?.name || 'Child'}: {ev.reason}
                        </p>
                        <p className="text-[11px] text-[#5B615C]">
                          {ev.recordedDate ? formatShortDate(ev.recordedDate) : ''}
                          {ev.recordedBy ? ` · by ${ev.recordedBy}` : ''}
                          {ev.relatedConcernId ? ' · Judge case' : ''}
                          {ev.isCorrection ? ' · Correction' : ''}
                          {ev.note ? ` · ${ev.note}` : ''}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`font-mono text-[11px] font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                        !ev.changed
                          ? 'text-[#7A807A]'
                          : isUp
                          ? 'text-[#1B6F50]'
                          : 'text-[#B8424D]'
                      }`}
                    >
                      {ev.changed
                        ? `L${ev.levelBefore} (${ev.thumbsBefore}) → L${ev.levelAfter} (${ev.thumbsAfter})`
                        : `Unchanged L${ev.levelAfter} (${ev.thumbsAfter})`}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}

          {goodnessEvents.length > 0 && (
            <details className="pt-3 border-t border-[#E5E1D8] text-[11px] text-[#7A807A]">
              <summary className="cursor-pointer hover:text-[#1F2320]">
                Archived legacy Goodness history ({goodnessEvents.length}) — read-only
              </summary>
              <ul className="mt-2 divide-y divide-[#E5E1D8]/70 max-h-40 overflow-y-auto">
                {goodnessEvents.slice(0, 20).map((ev) => (
                  <li key={ev.id} className="py-1.5 flex items-baseline justify-between gap-2">
                    <span className="min-w-0">
                      {childMap.get(ev.childId)?.name || 'Child'}: {ev.title} ({ev.category}
                      {ev.recordedDate ? ` · ${formatShortDate(ev.recordedDate)}` : ''})
                    </span>
                    <span className="font-mono tabular-nums shrink-0">
                      {ev.delta >= 0 ? `+${ev.delta}` : ev.delta} → {ev.scoreAfter}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      </div>

      {/* HERO SCORE SHOP DISCOUNTS EDITOR */}
      <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#1F2320]">
              Gummy Shop Hero Discounts ({family.currencyName})
            </h2>
            <p className="text-xs text-[#5B615C] mt-0.5">
              Edit each Hero level’s fixed discount independently. Paid items always cost at least 1 {family.currencyName} after discount. Existing purchase requests keep their locked prices.
            </p>
          </div>
          <button
            type="button"
            disabled={busyKey === 'hero-discounts'}
            onClick={() =>
              run('hero-discounts', async () => {
                const payload: HeroShopDiscounts = {
                  1: Math.max(0, Math.round(Number(discountDraft[1]) || 0)),
                  2: Math.max(0, Math.round(Number(discountDraft[2]) || 0)),
                  3: Math.max(0, Math.round(Number(discountDraft[3]) || 0)),
                  4: Math.max(0, Math.round(Number(discountDraft[4]) || 0)),
                  5: Math.max(0, Math.round(Number(discountDraft[5]) || 0)),
                };
                await updateFamilyHeroShopDiscounts(family.id, payload);
                onNotice('Updated Hero Score Shop discounts.');
              })
            }
            className="px-4 py-2 rounded-lg bg-[#B8424D] text-white text-xs font-semibold hover:bg-[#93303A] cursor-pointer disabled:opacity-50"
          >
            {busyKey === 'hero-discounts' ? 'Saving...' : 'Save discounts'}
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {HERO_LEVEL_LIST.map(({ level, name }) => (
            <label key={level} className="block p-3 rounded-xl bg-[#F9F8F5] border border-[#E5E1D8]">
              <span className="block text-[11px] font-medium text-[#5B615C] mb-1">
                Level {level} · {name}
              </span>
              <input
                type="number"
                min={0}
                max={100000}
                value={discountDraft[level]}
                onChange={(e) =>
                  setDiscountDraft((prev) => ({ ...prev, [level]: e.target.value }))
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-sm font-mono tabular-nums"
              />
            </label>
          ))}
        </div>
      </section>

      {/* PART 2 — GUMMY JUDGE (PARENT ISSUES, CHILD CONCERNS & AMENDMENTS) */}
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const targetChild = issueChildId || firstChildId;
            if (!targetChild || !issueTitle.trim() || !issueDetails.trim()) return;
            void run('raise-parent-issue', async () => {
              await createParentJudgeIssue(family.id, ownerId, {
                childId: targetChild,
                title: issueTitle,
                details: issueDetails,
                raisedBy: activeParentName,
                issueDate,
              });
              setIssueTitle('');
              setIssueDetails('');
              onNotice(
                'Parent issue recorded with the Gummy Judge. Your child can now read it and submit their response.'
              );
            });
          }}
          className="lg:col-span-5 bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-3.5"
        >
          <div>
            <h2 className="font-display text-xl font-semibold text-[#1F2320]">
              Raise a Gummy Judge issue
            </h2>
            <p className="text-xs text-[#5B615C] mt-0.5">
              Explain what happened calmly. Your child can read the issue and submit their response before you confirm the final decision.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <label className="block">
              <span className="block text-[11px] text-[#5B615C] mb-1">Child</span>
              <select
                value={issueChildId || firstChildId}
                onChange={(e) => setIssueChildId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
              >
                {activeChildren.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="block text-[11px] text-[#5B615C] mb-1">Date</span>
              <input
                type="date"
                value={issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-[#D4CEC2] text-xs tabular-nums"
              />
            </label>
          </div>
          <input
            type="text"
            maxLength={100}
            required
            value={issueTitle}
            onChange={(e) => setIssueTitle(e.target.value)}
            placeholder="Short issue summary (e.g. Tablet used after bedtime)"
            className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
          />
          <textarea
            rows={3}
            maxLength={400}
            required
            value={issueDetails}
            onChange={(e) => setIssueDetails(e.target.value)}
            placeholder="Explain clearly what happened..."
            className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
          />
          <button
            type="submit"
            disabled={busyKey === 'raise-parent-issue' || activeChildren.length === 0}
            className="w-full px-4 py-2.5 rounded-lg bg-[#3C4D7E] text-white text-sm font-semibold hover:bg-[#2B3860] cursor-pointer disabled:opacity-50"
          >
            {busyKey === 'raise-parent-issue' ? 'Saving...' : 'Open Judge issue'}
          </button>
        </form>

        <section className="lg:col-span-7 bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="font-display text-xl font-semibold text-[#1F2320]">
              Gummy Judge cases & decisions
            </h2>
            <p className="text-xs text-[#5B615C] mt-0.5">
              Handle both parent-raised issues and child concerns. Resolved decisions can be amended with a linked ledger adjustment and full audit trail.
            </p>
          </div>

          {sortedConcerns.length === 0 ? (
            <p className="text-sm text-[#5B615C] py-4">No Gummy Judge cases recorded yet.</p>
          ) : (
            <ul className="divide-y divide-[#E5E1D8]">
              {sortedConcerns.map((c) => {
                const ch = childMap.get(c.childId);
                const parentCase = isParentInitiatedCase(c);
                const isEditingThis = activeDecisionId === c.id;
                const outcomes = parentCase ? PARENT_ISSUE_OUTCOMES : CHILD_COMPLAINT_OUTCOMES;

                return (
                  <li key={c.id} className="py-4 space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-[#1F2320]">{c.title}</p>
                        <p className="text-xs text-[#3C4D7E] mt-0.5">
                          {parentCase ? 'Parent issue' : `Child concern (${c.kind})`} ·{' '}
                          {ch?.name || 'Child'}
                          {ch ? ` (Balance ${ch.coinBalance} ${family.currencyName})` : ''}
                          {c.issueDate ? ` · ${formatShortDate(c.issueDate)}` : ''}
                        </p>
                      </div>
                      <span
                        className={`text-xs font-medium ${
                          c.status === 'resolved' ? 'text-[#1B6F50]' : 'text-[#9F6313]'
                        }`}
                      >
                        {c.status === 'resolved'
                          ? 'Decided'
                          : c.status === 'child_responded'
                          ? 'Child responded'
                          : 'Open'}
                      </span>
                    </div>

                    <p className="text-xs text-[#5B615C]">{c.details}</p>

                    {c.childResponse && (
                      <div className="px-3 py-2 rounded-lg bg-[#F9F8F5] border border-[#E5E1D8] text-xs text-[#1F2320]">
                        <strong>{ch?.name || 'Child'}’s response:</strong> {c.childResponse}
                      </div>
                    )}

                    {c.status === 'resolved' && !isEditingThis && (() => {
                      const orig = c.originalDecision;
                      const showWarning = Boolean(c.hasWarning || orig?.hasWarning);
                      const showRest = Boolean(
                        c.hasPrivilegeRestriction ||
                        orig?.hasPrivilegeRestriction ||
                        (c.finalRestrictionMinutes || 0) > 0
                      );
                      const origHeroEv = orig?.heroEventId ? heroEventMap.get(orig.heroEventId) : undefined;
                      const corrList = Array.isArray(c.corrections) ? c.corrections : [];
                      return (
                        <div className="px-3.5 py-3 rounded-xl bg-[#F9F8F5] border border-[#E5E1D8] text-xs space-y-1.5">
                          <p className="font-semibold text-[#1F2320]">
                            Outcome: {getJudgeOutcomeLabel(c.outcomeType)}
                            {c.adjustmentMode ? ` · ${getJudgeAdjustmentModeLabel(c.adjustmentMode)}` : ''}
                            {c.decidedBy ? ` · Decided by ${c.decidedBy}` : ''}
                          </p>
                          {orig && (
                            <p className="text-[11px] text-[#7A807A]">
                              Original decision preserved ({formatIsoMoment(orig.decidedAtIso)} by {orig.decidedBy}) — never edited or deleted.
                            </p>
                          )}
                          {(orig?.coinDirection || c.coinDirection) && typeof (orig?.requestedCoins ?? c.requestedCoins) === 'number' && (
                            <p
                              className={`tabular-nums ${
                                (orig?.coinDirection || c.coinDirection) === 'award'
                                  ? 'text-[#1B6F50]'
                                  : 'text-[#B8424D]'
                              }`}
                            >
                              Original Coins:{' '}
                              {(orig?.coinDirection || c.coinDirection) === 'award' ? '+' : '-'}
                              {orig?.actualCoins ?? c.actualCoins ?? 0} {family.currencyName}
                              {(orig?.coinPartial ?? c.coinPartial)
                                ? ` (requested ${orig?.requestedCoins ?? c.requestedCoins}, capped at available balance)`
                                : ''}
                              {(orig?.coinReason || c.coinReason)
                                ? ` — ${orig?.coinReason || c.coinReason}`
                                : ''}
                            </p>
                          )}
                          {!orig && c.outcomeType === 'coin_deduction' && (
                            <p className="text-[#B8424D] tabular-nums">
                              Final deduction: {c.finalFineCoins ?? 0} {family.currencyName}
                              {typeof c.suggestedFineCoins === 'number' &&
                              typeof c.originalFineCoins === 'number' &&
                              c.originalFineCoins !== c.finalFineCoins
                                ? ` (legacy proposed ${c.originalFineCoins}, previous suggestion ${c.suggestedFineCoins})`
                                : ''}
                            </p>
                          )}
                          {!orig && c.outcomeType === 'coin_compensation' && (
                            <p className="text-[#1B6F50] tabular-nums">
                              Coin compensation paid: +{c.compensationCoins ?? 0} {family.currencyName}
                            </p>
                          )}
                          {(orig?.heroDirection || c.heroDirection) && (
                            <p className="text-[#1F2320]">
                              Original Hero thumb:{' '}
                              <strong>
                                {(orig?.heroDirection || c.heroDirection) === 'up' ? 'Thumbs up' : 'Thumbs down'}
                              </strong>
                              {orig?.heroChanged === false
                                ? ' (already at limit — unchanged)'
                                : orig && typeof orig.heroLevelBefore === 'number' && typeof orig.heroLevelAfter === 'number'
                                ? ` (L${orig.heroLevelBefore} ${orig.heroThumbsBefore}/4 → L${orig.heroLevelAfter} ${orig.heroThumbsAfter}/4)`
                                : origHeroEv
                                ? origHeroEv.changed
                                  ? ` (L${origHeroEv.levelBefore} ${origHeroEv.thumbsBefore}/4 → L${origHeroEv.levelAfter} ${origHeroEv.thumbsAfter}/4)`
                                  : ' (already at limit — unchanged)'
                                : ''}
                              {(orig?.heroReason || c.heroReason)
                                ? ` — ${orig?.heroReason || c.heroReason}`
                                : ''}
                            </p>
                          )}
                          {showWarning && (
                            <p className="text-[#9F6313]">
                              Warning recorded{(c.warningText || orig?.warningText) ? `: ${c.warningText || orig?.warningText}` : ''}
                            </p>
                          )}
                          {showRest && (
                            <p className="text-[#9F6313]">
                              Privilege record: {formatRestrictionDuration(c.finalRestrictionMinutes || orig?.finalRestrictionMinutes)}
                              {(c.privilegeDescription || orig?.privilegeDescription)
                                ? ` — ${c.privilegeDescription || orig?.privilegeDescription}`
                                : ''}{' '}
                              (record only; no device lock)
                            </p>
                          )}
                          {(c.decisionReason || c.resolutionNote) && (
                            <p className="text-[#5B615C]">
                              Reason: {c.decisionReason || c.resolutionNote}
                            </p>
                          )}
                          {corrList.length > 0 && (
                            <div className="pt-2 mt-2 border-t border-[#E5E1D8] space-y-1">
                              <p className="text-[11px] font-semibold text-[#1F2320]">
                                Linked corrections ({corrList.length})
                              </p>
                              {corrList.map((corr) => (
                                <p key={corr.id} className="text-[11px] text-[#5B615C]">
                                  <strong>{corr.actor}</strong> ({formatIsoMoment(corr.atIso)}):{' '}
                                  {corr.kind === 'coins' || corr.kind === 'both'
                                    ? `Coins ${corr.coinDirection === 'award' ? '+' : '-'}${corr.actualCoins ?? 0}${
                                        corr.coinPartial ? ` (requested ${corr.requestedCoins}, capped)` : ''
                                      }${corr.kind === 'both' ? ' · ' : ''}`
                                    : ''}
                                  {corr.kind === 'hero' || corr.kind === 'both'
                                    ? corr.heroOutcome === 'note_only'
                                      ? 'Hero note only (original had no effect at limit)'
                                      : `Hero opposite ${corr.heroDirection === 'up' ? 'thumbs up' : 'thumbs down'}${
                                          corr.heroChanged === false ? ' (at limit unchanged)' : ''
                                        }`
                                    : ''}{' '}
                                  — {corr.reason}
                                </p>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {!isEditingThis && activeCorrectionId !== c.id && ch && (() => {
                      const correctedTxs = new Set(c.correctedTxIds || []);
                      const correctedHeroes = new Set(c.correctedHeroEventIds || []);
                      const hasUncorrectedCoin = Boolean(
                        (c.originalDecision?.coinTxId && !correctedTxs.has(c.originalDecision.coinTxId)) ||
                        (c.linkedTxIds || []).some((id) => !id.startsWith('rev_') && !correctedTxs.has(id))
                      );
                      const hasUncorrectedHero = Boolean(
                        (c.originalDecision?.heroEventId && !correctedHeroes.has(c.originalDecision.heroEventId)) ||
                        (c.linkedHeroEventIds || []).some((id) => !correctedHeroes.has(id))
                      );
                      return (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => openDecisionEditor(c, c.status === 'resolved')}
                            className="px-3 py-1.5 rounded-lg border border-[#3C4D7E] text-[#3C4D7E] text-xs font-medium hover:bg-[#3C4D7E]/5 cursor-pointer"
                          >
                            {c.status === 'resolved'
                              ? 'Amend warning / restriction / note'
                              : 'Make final decision'}
                          </button>
                          {c.status === 'resolved' && (hasUncorrectedCoin || hasUncorrectedHero) && (
                            <button
                              type="button"
                              onClick={() => openCorrectionEditor(c)}
                              className="px-3 py-1.5 rounded-lg border border-[#B8424D] text-[#B8424D] text-xs font-medium hover:bg-[#FCECEE] cursor-pointer"
                            >
                              Record correction
                            </button>
                          )}
                        </div>
                      );
                    })()}

                    {activeCorrectionId === c.id && ch && (() => {
                      const correctedTxs = new Set(c.correctedTxIds || []);
                      const correctedHeroes = new Set(c.correctedHeroEventIds || []);
                      const eligibleTxIds = (c.linkedTxIds || []).filter(
                        (id) =>
                          !id.startsWith('rev_') &&
                          !id.startsWith('cred_') &&
                          !id.includes('_corr_') &&
                          !correctedTxs.has(id)
                      );
                      if (
                        c.originalDecision?.coinTxId &&
                        !correctedTxs.has(c.originalDecision.coinTxId) &&
                        !eligibleTxIds.includes(c.originalDecision.coinTxId)
                      ) {
                        eligibleTxIds.unshift(c.originalDecision.coinTxId);
                      }
                      const eligibleHeroIds = (c.linkedHeroEventIds || []).filter(
                        (id) => !id.startsWith('he_jcorr_') && !correctedHeroes.has(id)
                      );
                      if (
                        c.originalDecision?.heroEventId &&
                        !correctedHeroes.has(c.originalDecision.heroEventId) &&
                        !eligibleHeroIds.includes(c.originalDecision.heroEventId)
                      ) {
                        eligibleHeroIds.unshift(c.originalDecision.heroEventId);
                      }
                      const selectedHeroOrig = corrDraft.targetHeroEventId
                        ? heroEventMap.get(corrDraft.targetHeroEventId)
                        : undefined;
                      const heroCorrPreview = selectedHeroOrig
                        ? planJudgeHeroCorrection(selectedHeroOrig, getHeroState(ch))
                        : null;
                      return (
                        <div className="p-4 rounded-xl bg-[#FCECEE]/40 border border-[#B8424D]/30 space-y-3">
                          <div>
                            <p className="text-xs font-semibold text-[#1F2320]">
                              Record one-time correction (original decision, Coins & thumbs stay unchanged)
                            </p>
                            <p className="text-[11px] text-[#5B615C] mt-0.5">
                              Past Shop purchases and locked prices are never recalculated. Each original Coin entry and Hero thumb can only be corrected once.
                            </p>
                          </div>

                          {eligibleTxIds.length > 0 && (
                            <div className="p-3 rounded-lg bg-white border border-[#E5E1D8] space-y-2">
                              <label className="flex items-center gap-2 text-xs font-medium text-[#1F2320]">
                                <input
                                  type="checkbox"
                                  checked={corrDraft.correctCoins}
                                  onChange={(e) =>
                                    setCorrDraft((d) => ({ ...d, correctCoins: e.target.checked }))
                                  }
                                />
                                Correct Coins (linked ledger transaction)
                              </label>
                              {corrDraft.correctCoins && (
                                <div className="grid sm:grid-cols-2 gap-2.5 pt-1">
                                  <label className="block">
                                    <span className="block text-[11px] text-[#5B615C] mb-1">
                                      Original Coin transaction
                                    </span>
                                    <select
                                      value={corrDraft.targetTxId}
                                      onChange={(e) =>
                                        setCorrDraft((d) => ({ ...d, targetTxId: e.target.value }))
                                      }
                                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-[11px] font-mono"
                                    >
                                      {eligibleTxIds.map((id) => (
                                        <option key={id} value={id}>
                                          {id}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                  <label className="block">
                                    <span className="block text-[11px] text-[#5B615C] mb-1">
                                      Amount (optional; blank = full reversal)
                                    </span>
                                    <input
                                      type="number"
                                      min={1}
                                      max={100000}
                                      step={1}
                                      value={corrDraft.requestedCoins}
                                      onChange={(e) =>
                                        setCorrDraft((d) => ({ ...d, requestedCoins: e.target.value }))
                                      }
                                      placeholder="Full reversal"
                                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] text-xs tabular-nums"
                                    />
                                  </label>
                                </div>
                              )}
                            </div>
                          )}

                          {eligibleHeroIds.length > 0 && (
                            <div className="p-3 rounded-lg bg-white border border-[#E5E1D8] space-y-2">
                              <label className="flex items-center gap-2 text-xs font-medium text-[#1F2320]">
                                <input
                                  type="checkbox"
                                  checked={corrDraft.correctHero}
                                  onChange={(e) =>
                                    setCorrDraft((d) => ({ ...d, correctHero: e.target.checked }))
                                  }
                                />
                                Correct Hero Score thumb (opposite thumb or note if at limit)
                              </label>
                              {corrDraft.correctHero && (
                                <div className="space-y-2 pt-1">
                                  <select
                                    value={corrDraft.targetHeroEventId}
                                    onChange={(e) =>
                                      setCorrDraft((d) => ({ ...d, targetHeroEventId: e.target.value }))
                                    }
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-[11px] font-mono"
                                  >
                                    {eligibleHeroIds.map((id) => {
                                      const ev = heroEventMap.get(id);
                                      return (
                                        <option key={id} value={id}>
                                          {ev
                                            ? `${ev.direction === 'up' ? 'Thumbs up' : 'Thumbs down'} · ${ev.reason} (${ev.changed ? `L${ev.levelBefore}→L${ev.levelAfter}` : 'at limit'})`
                                            : id}
                                        </option>
                                      );
                                    })}
                                  </select>
                                  {heroCorrPreview && (
                                    <p className="text-[11px] text-[#5B615C] bg-[#F9F8F5] border border-[#E5E1D8] rounded-lg px-2.5 py-1.5">
                                      {heroCorrPreview.outcome === 'note_only' ? (
                                        heroCorrPreview.reasonNote
                                      ) : (
                                        <>
                                          Preview: will add opposite{' '}
                                          <strong>
                                            {heroCorrPreview.direction === 'up' ? 'thumbs up' : 'thumbs down'}
                                          </strong>{' '}
                                          using current rules (
                                          {heroCorrPreview.transition.changed
                                            ? `L${heroCorrPreview.transition.levelBefore} ${heroCorrPreview.transition.thumbsBefore}/4 → L${heroCorrPreview.transition.levelAfter} ${heroCorrPreview.transition.thumbsAfter}/4`
                                            : `already at limit L${heroCorrPreview.transition.levelAfter} ${heroCorrPreview.transition.thumbsAfter}/4`}
                                          ). This may not exactly reverse an earlier level change.
                                        </>
                                      )}
                                    </p>
                                  )}
                                </div>
                              )}
                            </div>
                          )}

                          <label className="block">
                            <span className="block text-[11px] text-[#5B615C] mb-1">
                              Correction reason (required)
                            </span>
                            <textarea
                              rows={2}
                              maxLength={240}
                              value={corrDraft.reason}
                              onChange={(e) =>
                                setCorrDraft((d) => ({ ...d, reason: e.target.value }))
                              }
                              placeholder="Explain why this correction is being recorded..."
                              className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                            />
                          </label>

                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setActiveCorrectionId(null)}
                              className="px-3 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs text-[#5B615C] cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={
                                busyKey === `corr-${c.id}` ||
                                !corrDraft.reason.trim() ||
                                (!corrDraft.correctCoins && !corrDraft.correctHero)
                              }
                              onClick={() =>
                                run(`corr-${c.id}`, async () => {
                                  const rawAmt = corrDraft.requestedCoins.trim();
                                  const parsedAmt = rawAmt ? Number(rawAmt) : undefined;
                                  const res = await correctJudgeDecision(
                                    family.id,
                                    ownerId,
                                    c,
                                    ch,
                                    {
                                      reason: corrDraft.reason,
                                      decidedBy: activeParentName,
                                      correctCoins: corrDraft.correctCoins,
                                      targetTxId: corrDraft.correctCoins ? corrDraft.targetTxId : undefined,
                                      requestedCoins: parsedAmt,
                                      correctHero: corrDraft.correctHero,
                                      targetHeroEventId: corrDraft.correctHero
                                        ? corrDraft.targetHeroEventId
                                        : undefined,
                                    }
                                  );
                                  setActiveCorrectionId(null);
                                  onNotice(
                                    res.heroOutcome === 'note_only'
                                      ? 'Correction note saved (original thumb had no effect at a limit).'
                                      : res.coinPartial
                                      ? `Correction saved — ${res.actualCoins} ${family.currencyName} adjusted (requested ${res.requestedCoins}, capped at available balance).`
                                      : 'Linked Judge correction saved without changing original records.'
                                  );
                                })
                              }
                              className="px-3.5 py-1.5 rounded-lg bg-[#B8424D] text-white text-xs font-semibold hover:bg-[#93303A] cursor-pointer disabled:opacity-50"
                            >
                              {busyKey === `corr-${c.id}` ? 'Saving...' : 'Confirm correction'}
                            </button>
                          </div>
                        </div>
                      );
                    })()}

                    {isEditingThis && ch && (() => {
                      const includeCoins = !isAmending && adjustmentModeIncludesCoins(draft.adjustmentMode);
                      const includeHero = !isAmending && adjustmentModeIncludesHero(draft.adjustmentMode);
                      const parsedCoinNum = Number(draft.coinAmount);
                      const coinValid =
                        includeCoins &&
                        /^\d+$/.test(draft.coinAmount.trim()) &&
                        parsedCoinNum >= 1 &&
                        parsedCoinNum <= 100000;
                      const coinPreview = coinValid
                        ? computeJudgeCoinMovement({
                            direction: draft.coinDirection,
                            requestedCoins: parsedCoinNum,
                            currentBalance: ch.coinBalance,
                          })
                        : null;
                      const chHero = getHeroState(ch);
                      const judgeHeroPreview = includeHero
                        ? applyHeroThumb(chHero, draft.heroDirection)
                        : null;
                      const missingCoinInput =
                        includeCoins && (!coinValid || !draft.coinReason.trim());
                      const missingHeroInput = includeHero && !draft.heroReason.trim();
                      const missingRestInput =
                        draft.hasPrivilegeRestriction &&
                        (!(Number(draft.finalMinutes) >= 1) || !Number.isInteger(Number(draft.finalMinutes)));

                      return (
                        <div className="p-4 rounded-xl bg-[#F9F8F5] border border-[#3C4D7E]/30 space-y-3">
                          <div>
                            <p className="text-xs font-semibold text-[#1F2320]">
                              {isAmending
                                ? 'Amend warning, privilege restriction or note (original decision stays unchanged)'
                                : parentCase
                                ? 'Confirm final parent decision'
                                : 'Respond to child concern'}
                            </p>
                            {!isAmending && (
                              <p className="text-[11px] text-[#5B615C] mt-0.5">
                                Preview only — nothing changes until you confirm. Decision, Coins, and Hero Score save together in one atomic transaction.
                              </p>
                            )}
                          </div>

                          <label className="block">
                            <span className="block text-[11px] text-[#5B615C] mb-1">
                              Decision summary
                            </span>
                            <select
                              value={draft.outcomeType}
                              onChange={(e) =>
                                setDraft((d) => ({
                                  ...d,
                                  outcomeType: e.target.value as JudgeOutcomeType,
                                }))
                              }
                              className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                            >
                              {outcomes.map((o) => (
                                <option key={o.value} value={o.value}>
                                  {o.label}
                                </option>
                              ))}
                            </select>
                          </label>

                          {!isAmending && (
                            <div className="space-y-2">
                              <span className="block text-[11px] font-medium text-[#5B615C]">
                                Adjustment outcome (Coins and Hero Score are independently selectable)
                              </span>
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                {JUDGE_ADJUSTMENT_MODES.map((m) => (
                                  <button
                                    key={m.value}
                                    type="button"
                                    onClick={() =>
                                      setDraft((d) => ({ ...d, adjustmentMode: m.value }))
                                    }
                                    className={`px-2.5 py-2 rounded-lg border text-xs font-medium text-center cursor-pointer transition-colors ${
                                      draft.adjustmentMode === m.value
                                        ? 'border-[#3C4D7E] bg-[#3C4D7E] text-white'
                                        : 'border-[#D4CEC2] bg-white text-[#5B615C] hover:text-[#1F2320]'
                                    }`}
                                  >
                                    {m.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          {includeCoins && (
                            <div className="space-y-2.5 p-3 rounded-lg bg-white border border-[#E5E1D8]">
                              <p className="text-[11px] font-semibold text-[#1F2320]">
                                Coin adjustment ({ch.name} balance: {ch.coinBalance} {family.currencyName})
                              </p>
                              <div className="grid grid-cols-2 gap-2">
                                <button
                                  type="button"
                                  onClick={() => setDraft((d) => ({ ...d, coinDirection: 'award' }))}
                                  className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                                    draft.coinDirection === 'award'
                                      ? 'border-[#1B6F50] bg-[#E7F3EE] text-[#1B6F50]'
                                      : 'border-[#D4CEC2] text-[#5B615C]'
                                  }`}
                                >
                                  Award (+)
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDraft((d) => ({ ...d, coinDirection: 'deduct' }))}
                                  className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                                    draft.coinDirection === 'deduct'
                                      ? 'border-[#B8424D] bg-[#FCECEE] text-[#B8424D]'
                                      : 'border-[#D4CEC2] text-[#5B615C]'
                                  }`}
                                >
                                  Deduct (-)
                                </button>
                              </div>
                              <div className="grid sm:grid-cols-3 gap-2.5">
                                <label className="block">
                                  <span className="block text-[11px] text-[#5B615C] mb-1">
                                    Whole Coins
                                  </span>
                                  <input
                                    type="number"
                                    min={1}
                                    max={100000}
                                    step={1}
                                    value={draft.coinAmount}
                                    onChange={(e) =>
                                      setDraft((d) => ({ ...d, coinAmount: e.target.value }))
                                    }
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] text-xs tabular-nums font-semibold"
                                  />
                                </label>
                                <label className="sm:col-span-2 block">
                                  <span className="block text-[11px] text-[#5B615C] mb-1">
                                    Reason for Coins (required)
                                  </span>
                                  <input
                                    type="text"
                                    maxLength={200}
                                    value={draft.coinReason}
                                    onChange={(e) =>
                                      setDraft((d) => ({ ...d, coinReason: e.target.value }))
                                    }
                                    placeholder="Explain this Coin award or deduction"
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] text-xs"
                                  />
                                </label>
                              </div>
                              {coinPreview && (
                                <p
                                  className={`text-[11px] px-2.5 py-1.5 rounded-lg border tabular-nums ${
                                    coinPreview.partial
                                      ? 'bg-[#FCECEE] border-[#B8424D]/30 text-[#B8424D]'
                                      : 'bg-[#F9F8F5] border-[#E5E1D8] text-[#5B615C]'
                                  }`}
                                >
                                  {coinPreview.direction === 'award'
                                    ? `Preview: will award +${coinPreview.actualCoins} ${family.currencyName} (${ch.coinBalance} → ${ch.coinBalance + coinPreview.actualCoins}).`
                                    : coinPreview.partial
                                    ? `Partial deduction preview: requested ${coinPreview.requestedCoins} ${family.currencyName}, but only ${ch.coinBalance} available — will deduct ${coinPreview.actualCoins} and record both amounts (never below 0).`
                                    : `Preview: will deduct -${coinPreview.actualCoins} ${family.currencyName} (${ch.coinBalance} → ${ch.coinBalance - coinPreview.actualCoins}).`}
                                </p>
                              )}
                            </div>
                          )}

                          {includeHero && (
                            <div className="space-y-2.5 p-3 rounded-lg bg-white border border-[#E5E1D8]">
                              <p className="text-[11px] font-semibold text-[#1F2320]">
                                Hero Score thumb (linked to this Judge case)
                              </p>
                              <div className="grid grid-cols-2 gap-2">
                                <button
                                  type="button"
                                  onClick={() => setDraft((d) => ({ ...d, heroDirection: 'up' }))}
                                  className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                                    draft.heroDirection === 'up'
                                      ? 'border-[#1B6F50] bg-[#E7F3EE] text-[#1B6F50]'
                                      : 'border-[#D4CEC2] text-[#5B615C]'
                                  }`}
                                >
                                  <ThumbsUp className="w-3.5 h-3.5" aria-hidden="true" />
                                  Thumbs up
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDraft((d) => ({ ...d, heroDirection: 'down' }))}
                                  className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                                    draft.heroDirection === 'down'
                                      ? 'border-[#B8424D] bg-[#FCECEE] text-[#B8424D]'
                                      : 'border-[#D4CEC2] text-[#5B615C]'
                                  }`}
                                >
                                  <ThumbsDown className="w-3.5 h-3.5" aria-hidden="true" />
                                  Thumbs down
                                </button>
                              </div>
                              <label className="block">
                                <span className="block text-[11px] text-[#5B615C] mb-1">
                                  Reason for Hero thumb (required)
                                </span>
                                <input
                                  type="text"
                                  maxLength={120}
                                  value={draft.heroReason}
                                  onChange={(e) =>
                                    setDraft((d) => ({ ...d, heroReason: e.target.value }))
                                  }
                                  placeholder="Explain why this thumb is recorded"
                                  className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] text-xs"
                                />
                              </label>
                              {judgeHeroPreview && (
                                <p className="text-[11px] text-[#5B615C] bg-[#F9F8F5] border border-[#E5E1D8] rounded-lg px-2.5 py-1.5 tabular-nums">
                                  {judgeHeroPreview.changed
                                    ? `Preview: Level ${judgeHeroPreview.levelBefore} (${judgeHeroPreview.thumbsBefore}/4) → Level ${judgeHeroPreview.levelAfter} · ${HERO_LEVEL_NAMES[judgeHeroPreview.levelAfter]} (${judgeHeroPreview.thumbsAfter}/4).`
                                    : `Already at Level ${judgeHeroPreview.levelAfter} (${judgeHeroPreview.thumbsAfter}/4) — thumb will be saved in history without changing the track.`}
                                </p>
                              )}
                            </div>
                          )}

                          {/* Independent Warning & Privilege Restriction (available with ANY outcome mode) */}
                          <div className="p-3 rounded-lg bg-white border border-[#E5E1D8] space-y-2.5">
                            <p className="text-[11px] font-semibold text-[#1F2320]">
                              Optional accompanying records (can accompany any outcome)
                            </p>
                            <label className="flex items-center gap-2 text-xs text-[#1F2320]">
                              <input
                                type="checkbox"
                                checked={draft.hasWarning}
                                onChange={(e) =>
                                  setDraft((d) => ({ ...d, hasWarning: e.target.checked }))
                                }
                              />
                              Include warning
                            </label>
                            {draft.hasWarning && (
                              <input
                                type="text"
                                maxLength={200}
                                value={draft.warningText}
                                onChange={(e) =>
                                  setDraft((d) => ({ ...d, warningText: e.target.value }))
                                }
                                placeholder="Warning reminder (optional; defaults to decision reason)"
                                className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] text-xs"
                              />
                            )}
                            <label className="flex items-center gap-2 text-xs text-[#1F2320]">
                              <input
                                type="checkbox"
                                checked={draft.hasPrivilegeRestriction}
                                onChange={(e) =>
                                  setDraft((d) => ({
                                    ...d,
                                    hasPrivilegeRestriction: e.target.checked,
                                  }))
                                }
                              />
                              Include time-based privilege restriction (record only)
                            </label>
                            {draft.hasPrivilegeRestriction && (
                              <div className="space-y-2 pl-5">
                                <p className="text-[11px] text-[#9F6313]">
                                  Record only — does not technically lock any device or app.
                                </p>
                                <input
                                  type="text"
                                  maxLength={160}
                                  value={draft.privilegeDescription}
                                  onChange={(e) =>
                                    setDraft((d) => ({ ...d, privilegeDescription: e.target.value }))
                                  }
                                  placeholder="Which privilege? (e.g. No console games after dinner)"
                                  className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] text-xs"
                                />
                                <label className="block">
                                  <span className="block text-[11px] text-[#5B615C] mb-1">
                                    Duration (minutes)
                                  </span>
                                  <input
                                    type="number"
                                    min={1}
                                    max={43200}
                                    step={1}
                                    value={draft.finalMinutes}
                                    onChange={(e) =>
                                      setDraft((d) => ({
                                        ...d,
                                        originalMinutes: e.target.value,
                                        finalMinutes: e.target.value,
                                      }))
                                    }
                                    className="w-40 px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] text-xs tabular-nums"
                                  />
                                </label>
                              </div>
                            )}
                          </div>

                          <label className="block">
                            <span className="block text-[11px] text-[#5B615C] mb-1">
                              Decision reason / explanation (required)
                            </span>
                            <textarea
                              rows={2}
                              maxLength={300}
                              value={draft.reason}
                              onChange={(e) => setDraft((d) => ({ ...d, reason: e.target.value }))}
                              placeholder="Explain the decision clearly..."
                              className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                            />
                          </label>

                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setActiveDecisionId(null)}
                              className="px-3 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs text-[#5B615C] cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={
                                busyKey === `judge-${c.id}` ||
                                !draft.reason.trim() ||
                                missingCoinInput ||
                                missingHeroInput ||
                                missingRestInput
                              }
                              onClick={() =>
                                run(`judge-${c.id}`, async () => {
                                  if (isAmending) {
                                    const res = await amendJudgeCase(family.id, ownerId, c, ch, {
                                      outcomeType: draft.outcomeType,
                                      decisionReason: draft.reason,
                                      decidedBy: activeParentName,
                                      actionKey: createActionKey('amd'),
                                      hasWarning: draft.hasWarning,
                                      warningText: draft.warningText,
                                      hasPrivilegeRestriction: draft.hasPrivilegeRestriction,
                                      originalRestrictionMinutes: Number(draft.originalMinutes) || 0,
                                      finalRestrictionMinutes: Number(draft.finalMinutes) || 0,
                                      privilegeDescription: draft.privilegeDescription,
                                      originalFineCoins: c.originalFineCoins || 0,
                                      finalFineCoins: c.finalFineCoins || 0,
                                      compensationCoins: c.compensationCoins || 0,
                                    });
                                    onNotice(
                                      res.deltaCoins !== 0
                                        ? `Amended Judge decision and recorded linked ledger adjustment (${
                                            res.deltaCoins > 0 ? '+' : ''
                                          }${res.deltaCoins} ${family.currencyName}).`
                                        : 'Amended Judge decision and updated audit trail.'
                                    );
                                  } else {
                                    const res = await decideJudgeCase(family.id, ownerId, c, ch, {
                                      outcomeType: draft.outcomeType,
                                      adjustmentMode: draft.adjustmentMode,
                                      decisionReason: draft.reason,
                                      decidedBy: activeParentName,
                                      actionKey: 'initial',
                                      hasWarning: draft.hasWarning,
                                      warningText: draft.warningText,
                                      hasPrivilegeRestriction: draft.hasPrivilegeRestriction,
                                      originalRestrictionMinutes: Number(draft.originalMinutes) || 0,
                                      finalRestrictionMinutes: Number(draft.finalMinutes) || 0,
                                      privilegeDescription: draft.privilegeDescription,
                                      coinDirection: includeCoins ? draft.coinDirection : undefined,
                                      requestedCoins: includeCoins ? parsedCoinNum : undefined,
                                      coinReason: includeCoins ? draft.coinReason : undefined,
                                      heroDirection: includeHero ? draft.heroDirection : undefined,
                                      heroReason: includeHero ? draft.heroReason : undefined,
                                      heroDate: todayIso(),
                                    });
                                    onNotice(
                                      res.coinPartial
                                        ? `Decision saved — deducted ${res.actualCoins} ${family.currencyName} (requested ${res.requestedCoins}, capped at available balance).`
                                        : 'Final Judge decision confirmed and saved atomically.'
                                    );
                                  }
                                  setActiveDecisionId(null);
                                })
                              }
                              className="px-3.5 py-1.5 rounded-lg bg-[#3C4D7E] text-white text-xs font-semibold hover:bg-[#2B3860] cursor-pointer disabled:opacity-50"
                            >
                              {busyKey === `judge-${c.id}`
                                ? 'Saving...'
                                : isAmending
                                ? 'Confirm amendment'
                                : 'Confirm final decision'}
                            </button>
                          </div>
                        </div>
                      );
                    })()}

                    {Array.isArray(c.auditTrail) && c.auditTrail.length > 0 && (
                      <details className="text-[11px] text-[#7A807A]">
                        <summary className="cursor-pointer hover:text-[#1F2320]">
                          Audit trail ({c.auditTrail.length})
                        </summary>
                        <ul className="mt-1.5 pl-3 border-l border-[#E5E1D8] space-y-1">
                          {c.auditTrail.map((entry, idx) => (
                            <li key={`${entry.atIso}-${idx}`}>
                              <span className="font-medium text-[#5B615C]">{entry.actor}</span> (
                              {formatIsoMoment(entry.atIso)}): {entry.summary}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {/* PART 3 — FAMILY COMMITMENTS MANAGER */}
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const targetChild = comChildId || firstChildId;
            const ch = childMap.get(targetChild);
            if (!targetChild || !comTitle.trim()) return;
            void run('add-com', async () => {
              await createCommitment(family.id, ownerId, {
                childId: targetChild,
                title: comTitle,
                promisedBy: comBy,
                promisedByName: comBy === 'parent' ? activeParentName : ch?.name || 'Child',
                dueDate: comDue,
                status: comStatus,
                note: comNote,
              });
              setComTitle('');
              setComNote('');
              onNotice('Family Commitment saved.');
            });
          }}
          className="lg:col-span-5 bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-3.5"
        >
          <div>
            <h2 className="font-display text-xl font-semibold text-[#1F2320]">
              Add Family Commitment
            </h2>
            <p className="text-xs text-[#5B615C] mt-0.5">
              Track family promises clearly. Genuine changes like weather or illness should be rescheduled or cancelled with an explanation, never punished.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <select
              value={comChildId || firstChildId}
              onChange={(e) => setComChildId(e.target.value)}
              className="px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
            >
              {activeChildren.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              value={comBy}
              onChange={(e) => setComBy(e.target.value as 'parent' | 'child')}
              className="px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
            >
              <option value="parent">Parent promise ({activeParentName})</option>
              <option value="child">Child promise</option>
            </select>
          </div>
          <input
            type="text"
            maxLength={100}
            required
            value={comTitle}
            onChange={(e) => setComTitle(e.target.value)}
            placeholder="What was promised? (e.g. Bike ride together on Sunday)"
            className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
          />
          <div className="grid grid-cols-2 gap-2.5">
            <input
              type="date"
              value={comDue}
              onChange={(e) => setComDue(e.target.value)}
              className="px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm tabular-nums"
            />
            <select
              value={comStatus}
              onChange={(e) => setComStatus(e.target.value as CommitmentStatus)}
              className="px-2.5 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
            >
              <option value="scheduled">Accepted / Scheduled</option>
              <option value="awaiting_response">Awaiting response</option>
            </select>
          </div>
          <input
            type="text"
            maxLength={220}
            value={comNote}
            onChange={(e) => setComNote(e.target.value)}
            placeholder="Optional details or plan"
            className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
          />
          <button
            type="submit"
            disabled={busyKey === 'add-com' || activeChildren.length === 0}
            className="w-full px-4 py-2.5 rounded-lg bg-[#3C4D7E] text-white text-sm font-semibold hover:bg-[#2B3860] cursor-pointer disabled:opacity-50"
          >
            Save commitment
          </button>
        </form>

        <section className="lg:col-span-7 bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-3">
          <h3 className="font-display text-lg font-semibold text-[#1F2320]">
            All Family Commitments
          </h3>
          {commitments.length === 0 ? (
            <p className="text-sm text-[#5B615C]">No commitments recorded yet.</p>
          ) : (
            <ul className="divide-y divide-[#E5E1D8]">
              {commitments.map((c) => {
                const ch = childMap.get(c.childId);
                const isEditing = editingCommId === c.id;
                const completed = isCommitmentCompleted(c.status);
                return (
                  <li key={c.id} className="py-3.5 space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#1F2320]">{c.title}</p>
                        <p className="text-xs text-[#5B615C] tabular-nums">
                          {ch?.name || 'Child'} · Promised by{' '}
                          {c.promisedByName || (c.promisedBy === 'parent' ? 'Parent' : ch?.name || 'Child')} ·{' '}
                          {formatShortDate(c.dueDate)} · <strong>{getCommitmentStatusLabel(c.status)}</strong>
                        </p>
                        {c.explanation && (
                          <p className="text-xs text-[#7A807A] mt-0.5">Explanation: {c.explanation}</p>
                        )}
                        <p className="text-[11px] text-[#7A807A] mt-0.5">
                          Parent {c.parentConfirmed ? 'confirmed' : 'unconfirmed'} · Child{' '}
                          {c.childConfirmed ? 'confirmed' : 'unconfirmed'}
                          {c.disputed ? ' · Disputed (see Gummy Judge above)' : ''}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {!c.parentConfirmed && c.status !== 'cancelled' && (
                          <button
                            type="button"
                            disabled={busyKey === `pconf-${c.id}`}
                            onClick={() =>
                              run(`pconf-${c.id}`, async () => {
                                await confirmCommitmentFulfilled(
                                  family.id,
                                  c,
                                  'parent',
                                  activeParentName
                                );
                                onNotice(`Marked "${c.title}" completed.`);
                              })
                            }
                            className="text-xs text-[#1B6F50] underline underline-offset-2 cursor-pointer"
                          >
                            Confirm fulfilled
                          </button>
                        )}
                        {!completed && c.status !== 'cancelled' && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCommId(isEditing ? null : c.id);
                              setEditCommMode('postponed');
                              setEditCommDate(addDaysIso(c.dueDate || todayIso(), 2));
                              setEditCommExplanation(c.explanation || '');
                            }}
                            className="text-xs text-[#5B615C] underline underline-offset-2 cursor-pointer"
                          >
                            {isEditing ? 'Close' : 'Reschedule / Cancel'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            run(`del-com-${c.id}`, async () => {
                              await deleteCommitment(family.id, c.id);
                              onNotice(`Removed commitment "${c.title}".`);
                            })
                          }
                          className="p-1 text-[#7A807A] hover:text-[#B8424D] cursor-pointer"
                          aria-label={`Delete ${c.title}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {isEditing && (
                      <div className="p-3 rounded-xl bg-[#F9F8F5] border border-[#E5E1D8] space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <select
                            value={editCommMode}
                            onChange={(e) =>
                              setEditCommMode(
                                e.target.value as 'postponed' | 'cancelled' | 'scheduled'
                              )
                            }
                            className="px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                          >
                            <option value="postponed">Postpone / Reschedule</option>
                            <option value="scheduled">Confirm new day (Scheduled)</option>
                            <option value="cancelled">Cancel with explanation</option>
                          </select>
                          {editCommMode !== 'cancelled' && (
                            <input
                              type="date"
                              value={editCommDate}
                              onChange={(e) => setEditCommDate(e.target.value)}
                              className="px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs tabular-nums"
                            />
                          )}
                        </div>
                        <input
                          type="text"
                          maxLength={240}
                          value={editCommExplanation}
                          onChange={(e) => setEditCommExplanation(e.target.value)}
                          placeholder="Explain why (e.g. Heavy rain today, moving to Saturday)"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingCommId(null)}
                            className="px-3 py-1 rounded-lg border border-[#D4CEC2] bg-white text-xs cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={!editCommExplanation.trim() || busyKey === `resch-${c.id}`}
                            onClick={() =>
                              run(`resch-${c.id}`, async () => {
                                await rescheduleOrCancelCommitment(family.id, c, {
                                  status: editCommMode,
                                  newDueDate:
                                    editCommMode !== 'cancelled' ? editCommDate : undefined,
                                  explanation: editCommExplanation,
                                  actorName: activeParentName,
                                });
                                setEditingCommId(null);
                                onNotice(`Updated commitment "${c.title}" with explanation.`);
                              })
                            }
                            className="px-3.5 py-1 rounded-lg bg-[#3C4D7E] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            Save change
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
};
