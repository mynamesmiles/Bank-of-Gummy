import React, { useEffect, useState } from 'react';
import { ThumbsDown, ThumbsUp, Trash2 } from 'lucide-react';
import {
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
import {
  buildJudgeSummarySentence,
  formatRestrictionDuration,
  getCommitmentStatusLabel,
  getJudgeOutcomeLabel,
  isCommitmentCompleted,
  isParentInitiatedCase,
  resolveJudgeAdjustmentMode,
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
  reply: string;
  warningOnly: boolean;
  includeCoins: boolean;
  coinAmount: string;
  includeThumb: boolean;
  includePrivilege: boolean;
  privilegeText: string;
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

  // Part 2: Simplified parent-raised Judge Issue form (nothing applied until Confirm)
  const [issueChildId, setIssueChildId] = useState(firstChildId);
  const [issueDetails, setIssueDetails] = useState('');
  const [propWarningOnly, setPropWarningOnly] = useState(true);
  const [propIncludeCoins, setPropIncludeCoins] = useState(false);
  const [propCoins, setPropCoins] = useState('5');
  const [propThumbDown, setPropThumbDown] = useState(false);
  const [propIncludePriv, setPropIncludePriv] = useState(false);
  const [propPrivilege, setPropPrivilege] = useState('');

  // Simplified Judge Decision & Change decision state
  const [activeDecisionId, setActiveDecisionId] = useState<string | null>(null);
  const [draft, setDraft] = useState<DecisionDraft>({
    reply: '',
    warningOnly: false,
    includeCoins: false,
    coinAmount: '5',
    includeThumb: false,
    includePrivilege: false,
    privilegeText: '',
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
  const [showHistory, setShowHistory] = useState(false);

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

  const getEligibleCoinTxId = (c: FairnessConcern): string => {
    const correctedTxs = new Set(c.correctedTxIds || []);
    if (c.coinTxId && !correctedTxs.has(c.coinTxId)) return c.coinTxId;
    if (c.originalDecision?.coinTxId && !correctedTxs.has(c.originalDecision.coinTxId)) {
      return c.originalDecision.coinTxId;
    }
    return (
      (c.linkedTxIds || []).find(
        (id) =>
          !id.startsWith('rev_') &&
          !id.startsWith('cred_') &&
          !id.includes('_corr_') &&
          !correctedTxs.has(id)
      ) || ''
    );
  };

  const getEligibleHeroInfo = (c: FairnessConcern): { id: string; hadEffect: boolean | null } => {
    const correctedHeroes = new Set(c.correctedHeroEventIds || []);
    const candidateId =
      c.heroEventId && !correctedHeroes.has(c.heroEventId)
        ? c.heroEventId
        : c.originalDecision?.heroEventId && !correctedHeroes.has(c.originalDecision.heroEventId)
        ? c.originalDecision.heroEventId
        : (c.linkedHeroEventIds || []).find(
            (id) => !id.startsWith('he_jcorr_') && !correctedHeroes.has(id)
          ) || '';
    if (!candidateId) return { id: '', hadEffect: null };
    const ev = heroEventMap.get(candidateId);
    const hadEffect =
      typeof c.heroChanged === 'boolean'
        ? c.heroChanged
        : typeof c.originalDecision?.heroChanged === 'boolean'
        ? c.originalDecision.heroChanged
        : ev
        ? ev.changed
        : null;
    return { id: candidateId, hadEffect };
  };

  const openDecisionEditor = (c: FairnessConcern) => {
    const parentCase = isParentInitiatedCase(c);
    setActiveCorrectionId(null);
    setActiveDecisionId(c.id);
    if (parentCase) {
      const hasCoins = typeof c.proposedCoins === 'number' && c.proposedCoins > 0;
      const hasPriv = Boolean(c.proposedPrivilege && c.proposedPrivilege.trim());
      setDraft({
        reply: '',
        warningOnly: Boolean(c.proposedWarning && !hasCoins && !c.proposedThumbDown && !hasPriv),
        includeCoins: hasCoins,
        coinAmount: hasCoins ? String(c.proposedCoins) : '5',
        includeThumb: Boolean(c.proposedThumbDown),
        includePrivilege: hasPriv,
        privilegeText: c.proposedPrivilege || '',
      });
    } else {
      setDraft({
        reply: '',
        warningOnly: false,
        includeCoins: false,
        coinAmount: '5',
        includeThumb: false,
        includePrivilege: false,
        privilegeText: '',
      });
    }
  };

  const openCorrectionEditor = (c: FairnessConcern) => {
    const coinTxId = getEligibleCoinTxId(c);
    const heroInfo = getEligibleHeroInfo(c);
    const canCorrectHero = Boolean(heroInfo.id && heroInfo.hadEffect !== false);
    const defaultCoinAmt =
      typeof c.actualCoins === 'number' && c.actualCoins > 0
        ? String(c.actualCoins)
        : c.originalDecision?.actualCoins && c.originalDecision.actualCoins > 0
        ? String(c.originalDecision.actualCoins)
        : '';

    setActiveDecisionId(null);
    setActiveCorrectionId(c.id);
    setCorrDraft({
      correctCoins: false,
      targetTxId: coinTxId,
      requestedCoins: defaultCoinAmt,
      correctHero: false,
      targetHeroEventId: canCorrectHero ? heroInfo.id : '',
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

  const formatProposalText = (c: FairnessConcern): string => {
    if (c.proposedWarning) return 'Warning only';
    const items: string[] = [];
    if (typeof c.proposedCoins === 'number' && c.proposedCoins > 0) {
      items.push(`Lose ${c.proposedCoins} ${family.currencyName}`);
    }
    if (c.proposedThumbDown) items.push('1 thumbs down');
    if (c.proposedPrivilege?.trim()) items.push(`Lose privilege: ${c.proposedPrivilege.trim()}`);
    return items.join(' · ');
  };

  const openConcerns = [...concerns]
    .filter((c) => c.status !== 'resolved')
    .sort((a, b) => (b.issueDate || '').localeCompare(a.issueDate || ''));
  const historyConcerns = [...concerns]
    .filter((c) => c.status === 'resolved')
    .sort((a, b) =>
      (b.decidedAtIso || b.issueDate || '').localeCompare(a.decidedAtIso || a.issueDate || '')
    );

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

      {/* PART 2 — SIMPLIFIED GUMMY JUDGE */}
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const targetChild = issueChildId || firstChildId;
            if (!targetChild || !issueDetails.trim()) return;
            const parsedCoins = propWarningOnly || !propIncludeCoins
              ? 0
              : Math.floor(Number(propCoins));
            if (!propWarningOnly && propIncludeCoins && (!Number.isInteger(parsedCoins) || parsedCoins < 1)) {
              onNotice("Enter a whole-number Coin amount of at least 1.");
              return;
            }
            const privText = propWarningOnly || !propIncludePriv ? "" : propPrivilege.trim();
            void run("raise-parent-issue", async () => {
              await createParentJudgeIssue(family.id, ownerId, {
                childId: targetChild,
                details: issueDetails,
                raisedBy: activeParentName,
                proposedWarning: propWarningOnly,
                proposedCoins: !propWarningOnly && propIncludeCoins ? parsedCoins : undefined,
                proposedThumbDown: !propWarningOnly && propThumbDown ? true : undefined,
                proposedPrivilege: privText || undefined,
              });
              setIssueDetails("");
              setPropWarningOnly(true);
              setPropIncludeCoins(false);
              setPropCoins("5");
              setPropThumbDown(false);
              setPropIncludePriv(false);
              setPropPrivilege("");
              onNotice("Judge issue saved. Nothing has been applied yet.");
            });
          }}
          className="lg:col-span-5 bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-3.5"
        >
          <div>
            <h2 className="font-display text-xl font-semibold text-[#1F2320]">
              Raise a Judge issue
            </h2>
            <p className="text-xs text-[#5B615C] mt-0.5">
              Nothing is applied until you confirm the final decision.
            </p>
          </div>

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
            <span className="block text-[11px] text-[#5B615C] mb-1">What happened?</span>
            <textarea
              rows={3}
              maxLength={400}
              required
              value={issueDetails}
              onChange={(e) => setIssueDetails(e.target.value)}
              placeholder="What happened?"
              className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
            />
          </label>

          <div className="space-y-2 pt-1">
            <p className="text-[11px] font-medium text-[#5B615C]">
              Proposed consequence (not applied yet)
            </p>

            <label className="flex items-center gap-2 text-xs text-[#1F2320]">
              <input
                type="checkbox"
                checked={propWarningOnly}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setPropWarningOnly(checked);
                  if (checked) {
                    setPropIncludeCoins(false);
                    setPropThumbDown(false);
                    setPropIncludePriv(false);
                  }
                }}
              />
              Warning only
            </label>

            <div className="flex items-center gap-2">
              <label className="flex items-center gap-2 text-xs text-[#1F2320]">
                <input
                  type="checkbox"
                  checked={propIncludeCoins}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setPropIncludeCoins(checked);
                    if (checked) setPropWarningOnly(false);
                  }}
                />
                Lose {family.currencyName}
              </label>
              {propIncludeCoins && (
                <input
                  type="number"
                  min={1}
                  max={100000}
                  step={1}
                  value={propCoins}
                  onChange={(e) => setPropCoins(e.target.value)}
                  aria-label={`Proposed ${family.currencyName} to lose`}
                  className="w-24 px-2 py-1 rounded-lg border border-[#D4CEC2] text-xs font-mono tabular-nums"
                />
              )}
            </div>

            <label className="flex items-center gap-2 text-xs text-[#1F2320]">
              <input
                type="checkbox"
                checked={propThumbDown}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setPropThumbDown(checked);
                  if (checked) setPropWarningOnly(false);
                }}
              />
              One thumbs down
            </label>

            <div className="space-y-1.5">
              <label className="flex items-center gap-2 text-xs text-[#1F2320]">
                <input
                  type="checkbox"
                  checked={propIncludePriv}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setPropIncludePriv(checked);
                    if (checked) setPropWarningOnly(false);
                  }}
                />
                Lose a privilege
              </label>
              {propIncludePriv && (
                <input
                  type="text"
                  maxLength={160}
                  value={propPrivilege}
                  onChange={(e) => setPropPrivilege(e.target.value)}
                  placeholder="Which privilege and for how long?"
                  className="w-full px-3 py-1.5 rounded-lg border border-[#D4CEC2] text-xs"
                />
              )}
            </div>
          </div>

          <button
            type="submit"
            disabled={busyKey === "raise-parent-issue" || activeChildren.length === 0 || !issueDetails.trim()}
            className="w-full px-4 py-2.5 rounded-lg bg-[#3C4D7E] text-white text-sm font-semibold hover:bg-[#2B3860] cursor-pointer disabled:opacity-50"
          >
            {busyKey === "raise-parent-issue" ? "Saving..." : "Save issue"}
          </button>
        </form>

        <section className="lg:col-span-7 bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-xl font-semibold text-[#1F2320]">
              Open Judge cases ({openConcerns.length})
            </h2>
            <button
              type="button"
              onClick={() => setShowHistory((prev) => !prev)}
              className="px-3 py-1.5 rounded-lg border border-[#D4CEC2] text-xs font-medium text-[#1F2320] hover:bg-[#F9F8F5] cursor-pointer"
            >
              {showHistory ? "Hide History" : `History (${historyConcerns.length})`}
            </button>
          </div>

          {openConcerns.length === 0 ? (
            <p className="text-sm text-[#5B615C] py-2">No open cases right now.</p>
          ) : (
            <ul className="divide-y divide-[#E5E1D8]">
              {openConcerns.map((c) => {
                const ch = childMap.get(c.childId);
                const parentCase = isParentInitiatedCase(c);
                const isEditingThis = activeDecisionId === c.id;
                const proposalText = parentCase ? formatProposalText(c) : "";

                const parsedDraftCoins = draft.includeCoins ? Math.floor(Number(draft.coinAmount)) : 0;
                const validDraftCoins =
                  !draft.includeCoins || (Number.isInteger(parsedDraftCoins) && parsedDraftCoins >= 1);
                const thumbSim =
                  ch && draft.includeThumb
                    ? applyHeroThumb(getHeroState(ch), parentCase ? "down" : "up")
                    : null;
                const summaryText = ch
                  ? buildJudgeSummarySentence({
                      childName: ch.name,
                      currencyName: family.currencyName,
                      parentCase,
                      warningOnly: parentCase && draft.warningOnly,
                      hasWarning: parentCase && draft.warningOnly,
                      coinAmount:
                        (!parentCase || !draft.warningOnly) && draft.includeCoins && validDraftCoins
                          ? parsedDraftCoins
                          : 0,
                      coinBalance: ch.coinBalance,
                      includeThumb: (!parentCase || !draft.warningOnly) && draft.includeThumb,
                      thumbChanged: thumbSim?.changed,
                      thumbLimitLabel: thumbSim
                        ? `Level ${thumbSim.levelAfter} (${thumbSim.thumbsAfter}/4)`
                        : undefined,
                      privilegeText:
                        parentCase && !draft.warningOnly && draft.includePrivilege
                          ? draft.privilegeText
                          : "",
                    })
                  : "";

                return (
                  <li key={c.id} className="py-4 space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#3C4D7E]">
                          {parentCase ? "Parent issue" : "Child concern"} · {ch?.name || "Child"}
                          {ch ? ` (${ch.coinBalance} ${family.currencyName})` : ""}
                          {c.issueDate ? ` · ${formatShortDate(c.issueDate)}` : ""}
                        </p>
                        <p className="text-sm text-[#1F2320] mt-1">{c.details}</p>
                      </div>
                      {!isEditingThis && ch && (
                        <button
                          type="button"
                          onClick={() => openDecisionEditor(c)}
                          className="px-3 py-1.5 rounded-lg bg-[#3C4D7E] text-white text-xs font-semibold hover:bg-[#2B3860] cursor-pointer shrink-0"
                        >
                          Decide
                        </button>
                      )}
                    </div>

                    {proposalText && (
                      <p className="text-xs text-[#9F6313]">
                        Proposed (not applied yet): {proposalText}
                      </p>
                    )}

                    {c.childResponse && (
                      <div className="px-3 py-2 rounded-lg bg-[#F9F8F5] border border-[#E5E1D8] text-xs text-[#1F2320]">
                        <strong>{ch?.name || "Child"} replied:</strong> {c.childResponse}
                      </div>
                    )}

                    {isEditingThis && ch && (
                      <div className="p-4 rounded-xl bg-[#F9F8F5] border border-[#D4CEC2] space-y-3">
                        <label className="block">
                          <span className="block text-[11px] text-[#5B615C] mb-1">
                            Your reply (required)
                          </span>
                          <textarea
                            rows={2}
                            maxLength={300}
                            required
                            value={draft.reply}
                            onChange={(e) => setDraft((d) => ({ ...d, reply: e.target.value }))}
                            placeholder="Write your reply..."
                            className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] bg-white text-sm"
                          />
                        </label>

                        {parentCase ? (
                          <div className="space-y-2">
                            <label className="flex items-center gap-2 text-xs text-[#1F2320]">
                              <input
                                type="checkbox"
                                checked={draft.warningOnly}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  setDraft((d) => ({
                                    ...d,
                                    warningOnly: checked,
                                    includeCoins: checked ? false : d.includeCoins,
                                    includeThumb: checked ? false : d.includeThumb,
                                    includePrivilege: checked ? false : d.includePrivilege,
                                  }));
                                }}
                              />
                              Warning only
                            </label>

                            <div className="flex items-center gap-2">
                              <label className="flex items-center gap-2 text-xs text-[#1F2320]">
                                <input
                                  type="checkbox"
                                  checked={draft.includeCoins}
                                  onChange={(e) =>
                                    setDraft((d) => ({
                                      ...d,
                                      includeCoins: e.target.checked,
                                      warningOnly: e.target.checked ? false : d.warningOnly,
                                    }))
                                  }
                                />
                                Lose {family.currencyName}
                              </label>
                              {draft.includeCoins && (
                                <input
                                  type="number"
                                  min={1}
                                  max={100000}
                                  step={1}
                                  value={draft.coinAmount}
                                  onChange={(e) =>
                                    setDraft((d) => ({ ...d, coinAmount: e.target.value }))
                                  }
                                  className="w-24 px-2 py-1 rounded-lg border border-[#D4CEC2] bg-white text-xs font-mono tabular-nums"
                                />
                              )}
                            </div>

                            <label className="flex items-center gap-2 text-xs text-[#1F2320]">
                              <input
                                type="checkbox"
                                checked={draft.includeThumb}
                                onChange={(e) =>
                                  setDraft((d) => ({
                                    ...d,
                                    includeThumb: e.target.checked,
                                    warningOnly: e.target.checked ? false : d.warningOnly,
                                  }))
                                }
                              />
                              One thumbs down
                            </label>

                            <div className="space-y-1.5">
                              <label className="flex items-center gap-2 text-xs text-[#1F2320]">
                                <input
                                  type="checkbox"
                                  checked={draft.includePrivilege}
                                  onChange={(e) =>
                                    setDraft((d) => ({
                                      ...d,
                                      includePrivilege: e.target.checked,
                                      warningOnly: e.target.checked ? false : d.warningOnly,
                                    }))
                                  }
                                />
                                Lose a privilege
                              </label>
                              {draft.includePrivilege && (
                                <input
                                  type="text"
                                  maxLength={160}
                                  value={draft.privilegeText}
                                  onChange={(e) =>
                                    setDraft((d) => ({ ...d, privilegeText: e.target.value }))
                                  }
                                  placeholder="Which privilege and for how long?"
                                  className="w-full px-3 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                                />
                              )}
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-2">
                            <div className="flex items-center gap-2">
                              <label className="flex items-center gap-2 text-xs text-[#1F2320]">
                                <input
                                  type="checkbox"
                                  checked={draft.includeCoins}
                                  onChange={(e) =>
                                    setDraft((d) => ({ ...d, includeCoins: e.target.checked }))
                                  }
                                />
                                Award {family.currencyName}
                              </label>
                              {draft.includeCoins && (
                                <input
                                  type="number"
                                  min={1}
                                  max={100000}
                                  step={1}
                                  value={draft.coinAmount}
                                  onChange={(e) =>
                                    setDraft((d) => ({ ...d, coinAmount: e.target.value }))
                                  }
                                  className="w-24 px-2 py-1 rounded-lg border border-[#D4CEC2] bg-white text-xs font-mono tabular-nums"
                                />
                              )}
                            </div>
                            <label className="flex items-center gap-2 text-xs text-[#1F2320]">
                              <input
                                type="checkbox"
                                checked={draft.includeThumb}
                                onChange={(e) =>
                                  setDraft((d) => ({ ...d, includeThumb: e.target.checked }))
                                }
                              />
                              One thumbs up
                            </label>
                          </div>
                        )}

                        <p className="text-xs font-medium text-[#1F2320] bg-white border border-[#E5E1D8] rounded-lg px-3 py-2">
                          {summaryText}
                        </p>

                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setActiveDecisionId(null)}
                            className="px-3 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={
                              !draft.reply.trim() ||
                              !validDraftCoins ||
                              busyKey === `decide-${c.id}`
                            }
                            onClick={() => {
                              const useCoins = (!parentCase || !draft.warningOnly) && draft.includeCoins;
                              const useThumb = (!parentCase || !draft.warningOnly) && draft.includeThumb;
                              const usePriv =
                                parentCase && !draft.warningOnly && draft.includePrivilege
                                  ? draft.privilegeText.trim()
                                  : "";
                              const mode = resolveJudgeAdjustmentMode(useCoins, useThumb);
                              const outcomeType = parentCase
                                ? useCoins
                                  ? "coin_deduction"
                                  : usePriv
                                  ? "privilege_restriction"
                                  : draft.warningOnly
                                  ? "warning"
                                  : "no_consequence"
                                : useCoins
                                ? "coin_compensation"
                                : "explanation";

                              void run(`decide-${c.id}`, async () => {
                                await decideJudgeCase(family.id, ownerId, c, ch, {
                                  outcomeType,
                                  adjustmentMode: mode,
                                  decisionReason: draft.reply.trim(),
                                  decidedBy: activeParentName,
                                  actionKey: "initial",
                                  hasWarning: parentCase && draft.warningOnly,
                                  privilegeDescription: usePriv || undefined,
                                  coinDirection: useCoins
                                    ? parentCase
                                      ? "deduct"
                                      : "award"
                                    : undefined,
                                  requestedCoins: useCoins ? parsedDraftCoins : undefined,
                                  heroDirection: useThumb
                                    ? parentCase
                                      ? "down"
                                      : "up"
                                    : undefined,
                                });
                                setActiveDecisionId(null);
                                onNotice("Decision confirmed.");
                              });
                            }}
                            className="px-4 py-1.5 rounded-lg bg-[#1B6F50] text-white text-xs font-semibold hover:bg-[#13523B] cursor-pointer disabled:opacity-50"
                          >
                            {busyKey === `decide-${c.id}` ? "Saving..." : "Confirm"}
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {showHistory && (
            <div className="pt-4 border-t border-[#E5E1D8] space-y-3">
              <h3 className="text-sm font-semibold text-[#1F2320]">
                History ({historyConcerns.length})
              </h3>
              {historyConcerns.length === 0 ? (
                <p className="text-xs text-[#5B615C]">No past decisions yet.</p>
              ) : (
                <ul className="divide-y divide-[#E5E1D8]">
                  {historyConcerns.map((c) => {
                    const ch = childMap.get(c.childId);
                    const parentCase = isParentInitiatedCase(c);
                    const orig = c.originalDecision;
                    const coinDir = c.coinDirection || orig?.coinDirection;
                    const reqCoins = c.requestedCoins ?? orig?.requestedCoins;
                    const actCoins = c.actualCoins ?? orig?.actualCoins;
                    const heroDir = c.heroDirection || orig?.heroDirection;
                    const heroChanged =
                      typeof c.heroChanged === "boolean"
                        ? c.heroChanged
                        : orig?.heroChanged;
                    const privText = c.privilegeDescription || orig?.privilegeDescription;
                    const hasWarning = Boolean(c.hasWarning || orig?.hasWarning);
                    const legacyOutcome = !coinDir && !heroDir && !hasWarning && !privText && c.outcomeType;
                    const corrList = Array.isArray(c.corrections) ? c.corrections : [];
                    const coinTxId = getEligibleCoinTxId(c);
                    const heroInfo = getEligibleHeroInfo(c);
                    const heroAtLimit = Boolean(heroInfo.id && heroInfo.hadEffect === false);
                    const canCorrectHero = Boolean(heroInfo.id && heroInfo.hadEffect !== false);
                    const isCorrecting = activeCorrectionId === c.id;

                    return (
                      <li key={c.id} className="py-3.5 space-y-2">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-[#3C4D7E]">
                              {parentCase ? "Parent issue" : "Child concern"} · {ch?.name || "Child"}
                              {c.decidedBy ? ` · Decided by ${c.decidedBy}` : ""}
                              {c.decidedAtIso ? ` · ${formatIsoMoment(c.decidedAtIso)}` : ""}
                            </p>
                            <p className="text-xs text-[#1F2320] mt-0.5">{c.details}</p>
                          </div>
                          {ch && !isCorrecting && (
                            <button
                              type="button"
                              onClick={() => openCorrectionEditor(c)}
                              className="px-2.5 py-1 rounded-lg border border-[#B8424D] text-[#B8424D] text-xs font-medium hover:bg-[#FCECEE] cursor-pointer shrink-0"
                            >
                              Change decision
                            </button>
                          )}
                        </div>

                        {c.childResponse && (
                          <p className="text-[11px] text-[#5B615C]">
                            <strong>{ch?.name || "Child"}:</strong> {c.childResponse}
                          </p>
                        )}

                        <div className="px-3 py-2 rounded-lg bg-[#F9F8F5] border border-[#E5E1D8] text-xs text-[#1F2320] space-y-1">
                          {(c.resolutionNote || c.decisionReason) && (
                            <p>
                              <strong>Reply:</strong> {c.resolutionNote || c.decisionReason}
                            </p>
                          )}
                          {hasWarning && <p className="text-[#9F6313]">Warning recorded</p>}
                          {coinDir && typeof actCoins === "number" && (
                            <p className={coinDir === "award" ? "text-[#1B6F50]" : "text-[#B8424D]"}>
                              {coinDir === "award" ? "+" : "-"}{actCoins} {family.currencyName}
                              {typeof reqCoins === "number" && reqCoins !== actCoins
                                ? ` (${reqCoins} requested, capped at balance)`
                                : ""}
                            </p>
                          )}
                          {!coinDir && c.outcomeType === "coin_deduction" && typeof c.finalFineCoins === "number" && (
                            <p className="text-[#B8424D]">
                              -{c.finalFineCoins} {family.currencyName}
                            </p>
                          )}
                          {!coinDir && c.outcomeType === "coin_compensation" && typeof c.compensationCoins === "number" && (
                            <p className="text-[#1B6F50]">
                              +{c.compensationCoins} {family.currencyName}
                            </p>
                          )}
                          {heroDir && (
                            <p>
                              {heroDir === "up" ? "1 thumbs up" : "1 thumbs down"}
                              {heroChanged === false ? " (at limit — no change)" : ""}
                            </p>
                          )}
                          {privText && (
                            <p className="text-[#9F6313]">
                              Privilege: {privText}
                              {c.finalRestrictionMinutes ? ` (${formatRestrictionDuration(c.finalRestrictionMinutes)})` : ""}
                            </p>
                          )}
                          {legacyOutcome && (
                            <p className="text-[#5B615C]">{getJudgeOutcomeLabel(c.outcomeType)}</p>
                          )}
                          {corrList.length > 0 && (
                            <div className="pt-1.5 mt-1.5 border-t border-[#E5E1D8] space-y-1">
                              {corrList.map((corr) => (
                                <p key={corr.id} className="text-[11px] text-[#5B615C]">
                                  <strong>{corr.actor}</strong> ({formatIsoMoment(corr.atIso)}):{" "}
                                  {corr.kind === "coins" || corr.kind === "both"
                                    ? `${corr.coinDirection === "award" ? "+" : "-"}${corr.actualCoins ?? 0} ${family.currencyName}${corr.kind === "both" ? " · " : ""}`
                                    : ""}
                                  {corr.kind === "hero" || corr.kind === "both"
                                    ? corr.heroOutcome === "note_only"
                                      ? "Note only (original thumb had no effect) · "
                                      : `Opposite ${corr.heroDirection === "up" ? "thumbs up" : "thumbs down"} · `
                                    : ""}
                                  {corr.reason}
                                </p>
                              ))}
                            </div>
                          )}
                        </div>

                        {isCorrecting && ch && (
                          <div className="p-3.5 rounded-xl bg-[#FCECEE]/40 border border-[#B8424D]/30 space-y-2.5">
                            <p className="text-xs text-[#5B615C]">
                              Adds a linked correction without editing past records.
                            </p>
                            <label className="block">
                              <span className="block text-[11px] text-[#5B615C] mb-1">
                                What changed? (required)
                              </span>
                              <textarea
                                rows={2}
                                maxLength={240}
                                required
                                value={corrDraft.reason}
                                onChange={(e) =>
                                  setCorrDraft((d) => ({ ...d, reason: e.target.value }))
                                }
                                placeholder="Explain what changed..."
                                className="w-full px-3 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                              />
                            </label>

                            {coinTxId && (
                              <div className="flex flex-wrap items-center gap-2">
                                <label className="flex items-center gap-2 text-xs text-[#1F2320]">
                                  <input
                                    type="checkbox"
                                    checked={corrDraft.correctCoins}
                                    onChange={(e) =>
                                      setCorrDraft((d) => ({
                                        ...d,
                                        correctCoins: e.target.checked,
                                        targetTxId: coinTxId,
                                      }))
                                    }
                                  />
                                  Reverse / adjust {family.currencyName}
                                </label>
                                {corrDraft.correctCoins && (
                                  <input
                                    type="number"
                                    min={1}
                                    max={100000}
                                    step={1}
                                    value={corrDraft.requestedCoins}
                                    onChange={(e) =>
                                      setCorrDraft((d) => ({ ...d, requestedCoins: e.target.value }))
                                    }
                                    placeholder="Full amount"
                                    className="w-24 px-2 py-1 rounded-lg border border-[#D4CEC2] bg-white text-xs font-mono tabular-nums"
                                  />
                                )}
                              </div>
                            )}

                            {canCorrectHero && (
                              <label className="flex items-center gap-2 text-xs text-[#1F2320]">
                                <input
                                  type="checkbox"
                                  checked={corrDraft.correctHero}
                                  onChange={(e) =>
                                    setCorrDraft((d) => ({
                                      ...d,
                                      correctHero: e.target.checked,
                                      targetHeroEventId: heroInfo.id,
                                    }))
                                  }
                                />
                                Add opposite thumb
                              </label>
                            )}

                            {heroAtLimit && (
                              <p className="text-[11px] text-[#5B615C]">
                                Original thumb had no effect at a level limit, so no opposite thumb is added.
                              </p>
                            )}

                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setActiveCorrectionId(null)}
                                className="px-3 py-1 rounded-lg border border-[#D4CEC2] bg-white text-xs cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                disabled={!corrDraft.reason.trim() || busyKey === `corr-${c.id}`}
                                onClick={() => {
                                  const rawAmt = corrDraft.requestedCoins.trim();
                                  const parsedAmt = rawAmt ? Math.floor(Number(rawAmt)) : undefined;
                                  if (
                                    corrDraft.correctCoins &&
                                    parsedAmt !== undefined &&
                                    (!Number.isInteger(parsedAmt) || parsedAmt < 1)
                                  ) {
                                    onNotice("Enter a whole-number Coin amount of at least 1.");
                                    return;
                                  }
                                  void run(`corr-${c.id}`, async () => {
                                    await correctJudgeDecision(family.id, ownerId, c, ch, {
                                      reason: corrDraft.reason.trim(),
                                      decidedBy: activeParentName,
                                      correctCoins: Boolean(corrDraft.correctCoins && coinTxId),
                                      targetTxId: coinTxId || undefined,
                                      requestedCoins: parsedAmt,
                                      correctHero: Boolean(corrDraft.correctHero && canCorrectHero),
                                      targetHeroEventId: canCorrectHero ? heroInfo.id : undefined,
                                    });
                                    setActiveCorrectionId(null);
                                    onNotice("Correction saved.");
                                  });
                                }}
                                className="px-3.5 py-1 rounded-lg bg-[#B8424D] text-white text-xs font-semibold hover:bg-[#93303A] cursor-pointer disabled:opacity-50"
                              >
                                {busyKey === `corr-${c.id}` ? "Saving..." : "Save change"}
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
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
