import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import {
  amendJudgeCase,
  confirmCommitmentFulfilled,
  createCommitment,
  createParentJudgeIssue,
  decideJudgeCase,
  deleteCommitment,
  recordGoodnessEvent,
  rescheduleOrCancelCommitment,
} from '../lib/bankService';
import { addDaysIso, formatShortDate, todayIso } from '../lib/dates';
import {
  clampGoodnessScore,
  getGoodnessBenefits,
  suggestJudgeConsequenceReduction,
} from '../lib/goodness';
import { createActionKey } from '../lib/ledgerLogic';
import {
  CHILD_COMPLAINT_OUTCOMES,
  formatRestrictionDuration,
  getCommitmentStatusLabel,
  getJudgeOutcomeLabel,
  GOODNESS_ALL_CATEGORIES,
  isCommitmentCompleted,
  isParentInitiatedCase,
  PARENT_ISSUE_OUTCOMES,
} from '../lib/stage8Logic';
import {
  ChildProfile,
  Commitment,
  CommitmentStatus,
  FairnessConcern,
  Family,
  GoodnessCategory,
  GoodnessEvent,
  JudgeOutcomeType,
} from '../types';

interface ParentGoodnessJudgeSectionProps {
  family: Family;
  ownerId: string;
  activeParentName: string;
  activeChildren: ChildProfile[];
  childrenList: ChildProfile[];
  commitments: Commitment[];
  concerns: FairnessConcern[];
  goodnessEvents: GoodnessEvent[];
  busyKey: string | null;
  run: (key: string, fn: () => Promise<void>) => Promise<void>;
  onNotice: (msg: string) => void;
}

interface DecisionDraft {
  outcomeType: JudgeOutcomeType;
  reason: string;
  originalFine: string;
  finalFine: string;
  originalMinutes: string;
  finalMinutes: string;
  privilegeDescription: string;
  compensationCoins: string;
}

export const ParentGoodnessJudgeSection: React.FC<ParentGoodnessJudgeSectionProps> = ({
  family,
  ownerId,
  activeParentName,
  activeChildren,
  childrenList,
  commitments,
  concerns,
  goodnessEvents,
  busyKey,
  run,
  onNotice,
}) => {
  const firstChildId = activeChildren[0]?.id || '';
  const childMap = new Map(childrenList.map((c) => [c.id, c]));

  // Part 1: Goodness Award / Deduct form
  const [goodChildId, setGoodChildId] = useState(firstChildId);
  const [goodDirection, setGoodDirection] = useState<'award' | 'deduct'>('award');
  const [goodCat, setGoodCat] = useState<GoodnessCategory>('Kindness');
  const [goodDelta, setGoodDelta] = useState('5');
  const [goodDate, setGoodDate] = useState(todayIso());
  const [goodTitle, setGoodTitle] = useState('');
  const [goodNote, setGoodNote] = useState('');

  // Part 2: Parent-raised Judge Issue form
  const [issueChildId, setIssueChildId] = useState(firstChildId);
  const [issueDate, setIssueDate] = useState(todayIso());
  const [issueTitle, setIssueTitle] = useState('');
  const [issueDetails, setIssueDetails] = useState('');

  // Judge Decision / Amendment UI state
  const [activeDecisionId, setActiveDecisionId] = useState<string | null>(null);
  const [isAmending, setIsAmending] = useState(false);
  const [draft, setDraft] = useState<DecisionDraft>({
    outcomeType: 'warning',
    reason: '',
    originalFine: '10',
    finalFine: '10',
    originalMinutes: '30',
    finalMinutes: '30',
    privilegeDescription: '',
    compensationCoins: '5',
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

  const openDecisionEditor = (c: FairnessConcern, amendMode: boolean) => {
    const parentCase = isParentInitiatedCase(c);
    setActiveDecisionId(c.id);
    setIsAmending(amendMode);
    setDraft({
      outcomeType:
        c.outcomeType || (parentCase ? 'warning' : 'apology'),
      reason: c.decisionReason || c.resolutionNote || '',
      originalFine: String(c.originalFineCoins || c.finalFineCoins || 10),
      finalFine: String(c.finalFineCoins || c.originalFineCoins || 10),
      originalMinutes: String(c.originalRestrictionMinutes || c.finalRestrictionMinutes || 30),
      finalMinutes: String(c.finalRestrictionMinutes || c.originalRestrictionMinutes || 30),
      privilegeDescription: c.privilegeDescription || '',
      compensationCoins: String(c.compensationCoins || 5),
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
      {/* PART 1 — GOODNESS MANAGER & HISTORY */}
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const ch = childMap.get(goodChildId || firstChildId);
            if (!ch || !goodTitle.trim()) return;
            void run('goodness-save', async () => {
              const mag = Math.max(1, Math.min(25, Math.round(Number(goodDelta) || 0)));
              const signed = goodDirection === 'deduct' ? -mag : mag;
              const res = await recordGoodnessEvent(family.id, ownerId, ch, {
                category: goodCat,
                delta: signed,
                title: goodTitle,
                note: goodNote,
                recordedBy: activeParentName,
                recordedDate: goodDate,
              });
              setGoodTitle('');
              setGoodNote('');
              onNotice(
                `${ch.name}’s Goodness updated (${res.scoreBefore} → ${res.scoreAfter} / 100). No Coins were created.`
              );
            });
          }}
          className="lg:col-span-5 bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-3.5"
        >
          <div>
            <h2 className="font-display text-xl font-semibold text-[#1F2320]">
              Award or deduct Goodness
            </h2>
            <p className="text-xs text-[#5B615C] mt-0.5">
              Goodness runs from 50 to 100, is not currency, cannot be spent, and never gives automatic Coins. Always record a reason.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="block">
              <span className="block text-[11px] text-[#5B615C] mb-1">Child</span>
              <select
                value={goodChildId || firstChildId}
                onChange={(e) => setGoodChildId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
              >
                {activeChildren.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({clampGoodnessScore(c.goodnessScore)}/100)
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="block text-[11px] text-[#5B615C] mb-1">Change type</span>
              <select
                value={goodDirection}
                onChange={(e) => {
                  const dir = e.target.value as 'award' | 'deduct';
                  setGoodDirection(dir);
                  if (dir === 'deduct') setGoodCat('Consequence');
                  else if (goodCat === 'Consequence') setGoodCat('Kindness');
                }}
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
              >
                <option value="award">Award Goodness (+)</option>
                <option value="deduct">Deduct Goodness (-)</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <label className="col-span-2 block">
              <span className="block text-[11px] text-[#5B615C] mb-1">Category</span>
              <select
                value={goodCat}
                onChange={(e) => setGoodCat(e.target.value as GoodnessCategory)}
                className="w-full px-2.5 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
              >
                {GOODNESS_ALL_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="block text-[11px] text-[#5B615C] mb-1">Points (1–25)</span>
              <input
                type="number"
                min={1}
                max={25}
                value={goodDelta}
                onChange={(e) => setGoodDelta(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm tabular-nums"
              />
            </label>
          </div>

          <label className="block">
            <span className="block text-[11px] text-[#5B615C] mb-1">Reason (required)</span>
            <input
              type="text"
              maxLength={100}
              required
              value={goodTitle}
              onChange={(e) => setGoodTitle(e.target.value)}
              placeholder={
                goodDirection === 'deduct'
                  ? 'e.g. Broke agreement after reminder'
                  : 'e.g. Helped sibling without being asked'
              }
              className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
            />
          </label>

          <div className="grid grid-cols-3 gap-2.5">
            <label className="block">
              <span className="block text-[11px] text-[#5B615C] mb-1">Date</span>
              <input
                type="date"
                value={goodDate}
                onChange={(e) => setGoodDate(e.target.value)}
                className="w-full px-2 py-2 rounded-lg border border-[#D4CEC2] text-xs tabular-nums"
              />
            </label>
            <label className="col-span-2 block">
              <span className="block text-[11px] text-[#5B615C] mb-1">Extra note (optional)</span>
              <input
                type="text"
                maxLength={200}
                value={goodNote}
                onChange={(e) => setGoodNote(e.target.value)}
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
            disabled={busyKey === 'goodness-save' || activeChildren.length === 0}
            className="w-full px-4 py-2.5 rounded-lg bg-[#9F6313] text-white text-sm font-semibold hover:bg-[#7B4B0B] cursor-pointer disabled:opacity-50"
          >
            {busyKey === 'goodness-save'
              ? 'Saving...'
              : goodDirection === 'deduct'
              ? 'Record Goodness deduction'
              : 'Record Goodness award'}
          </button>
        </form>

        <section className="lg:col-span-7 bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h3 className="font-display text-lg font-semibold text-[#1F2320]">
                Goodness scores & history
              </h3>
              <p className="text-xs text-[#5B615C]">
                Current modest capped benefits per child (Star maturity profit bonus 0–10%, Shop discount 0–10%, Job bonus 0–10%).
              </p>
            </div>
          </div>

          {activeChildren.length > 0 && (
            <div className="grid sm:grid-cols-2 gap-3">
              {activeChildren.map((ch) => {
                const g = getGoodnessBenefits(ch.goodnessScore);
                return (
                  <div
                    key={ch.id}
                    className="p-3 rounded-xl bg-[#F9F8F5] border border-[#E5E1D8] text-xs space-y-1"
                  >
                    <div className="flex items-baseline justify-between">
                      <span className="font-semibold text-[#1F2320]">{ch.name}</span>
                      <span className="font-mono font-semibold text-[#9F6313] tabular-nums">
                        {g.score} / 100
                      </span>
                    </div>
                    <p className="text-[11px] text-[#5B615C] tabular-nums">
                      Star profit +{g.starBonusPercent}% · Shop -{g.shopDiscountPercent}% · Jobs +{g.jobBonusPercent}% · Judge sug. -{g.judgeReductionPercent}%
                    </p>
                  </div>
                );
              })}
            </div>
          )}

          {goodnessEvents.length === 0 ? (
            <p className="text-sm text-[#5B615C] py-3">No Goodness changes logged yet.</p>
          ) : (
            <ul className="divide-y divide-[#E5E1D8] max-h-72 overflow-y-auto">
              {goodnessEvents.slice(0, 25).map((ev) => (
                <li key={ev.id} className="py-2.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#1F2320]">
                      {childMap.get(ev.childId)?.name || 'Child'}: {ev.title}
                    </p>
                    <p className="text-[11px] text-[#5B615C]">
                      {ev.category}
                      {ev.recordedDate ? ` · ${formatShortDate(ev.recordedDate)}` : ''}
                      {ev.recordedBy ? ` · by ${ev.recordedBy}` : ''}
                      {ev.note ? ` · ${ev.note}` : ''}
                    </p>
                  </div>
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                      ev.delta >= 0 ? 'text-[#1B6F50]' : 'text-[#B8424D]'
                    }`}
                  >
                    {ev.delta >= 0 ? `+${ev.delta}` : ev.delta} → {ev.scoreAfter}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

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
              Handle both parent-raised issues and child concerns. Goodness suggestions are shown alongside the original amount for your explicit confirmation. Resolved decisions can be amended with a full audit trail.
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
                const suggestion = ch
                  ? suggestJudgeConsequenceReduction({
                      goodnessScore: ch.goodnessScore,
                      proposedFineCoins: Number(draft.originalFine) || 0,
                      proposedRestrictionMinutes: Number(draft.originalMinutes) || 0,
                    })
                  : null;

                return (
                  <li key={c.id} className="py-4 space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-[#1F2320]">{c.title}</p>
                        <p className="text-xs text-[#3C4D7E] mt-0.5">
                          {parentCase ? 'Parent issue' : `Child concern (${c.kind})`} ·{' '}
                          {ch?.name || 'Child'}
                          {ch ? ` (Balance ${ch.coinBalance}, Goodness ${clampGoodnessScore(ch.goodnessScore)})` : ''}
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

                    {c.status === 'resolved' && !isEditingThis && (
                      <div className="px-3.5 py-2.5 rounded-xl bg-[#F9F8F5] border border-[#E5E1D8] text-xs space-y-1">
                        <p className="font-semibold text-[#1F2320]">
                          Outcome: {getJudgeOutcomeLabel(c.outcomeType)}
                          {c.decidedBy ? ` · Decided by ${c.decidedBy}` : ''}
                        </p>
                        {c.outcomeType === 'coin_deduction' && (
                          <p className="text-[#B8424D] tabular-nums">
                            Final deduction: {c.finalFineCoins ?? 0} {family.currencyName} (proposed{' '}
                            {c.originalFineCoins ?? c.finalFineCoins ?? 0}, Goodness-suggested{' '}
                            {c.suggestedFineCoins ?? c.finalFineCoins ?? 0})
                          </p>
                        )}
                        {c.outcomeType === 'privilege_restriction' && (
                          <p className="text-[#9F6313]">
                            Privilege record: {formatRestrictionDuration(c.finalRestrictionMinutes)}
                            {c.privilegeDescription ? ` — ${c.privilegeDescription}` : ''} (record only; no device lock)
                          </p>
                        )}
                        {c.outcomeType === 'coin_compensation' && (
                          <p className="text-[#1B6F50] tabular-nums">
                            Coin compensation paid: +{c.compensationCoins ?? 0} {family.currencyName}
                          </p>
                        )}
                        {(c.decisionReason || c.resolutionNote) && (
                          <p className="text-[#5B615C]">
                            Reason: {c.decisionReason || c.resolutionNote}
                          </p>
                        )}
                      </div>
                    )}

                    {!isEditingThis && ch && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => openDecisionEditor(c, c.status === 'resolved')}
                          className="px-3 py-1.5 rounded-lg border border-[#3C4D7E] text-[#3C4D7E] text-xs font-medium hover:bg-[#3C4D7E]/5 cursor-pointer"
                        >
                          {c.status === 'resolved' ? 'Edit / Amend decision' : 'Make final decision'}
                        </button>
                      </div>
                    )}

                    {isEditingThis && ch && (
                      <div className="p-4 rounded-xl bg-[#F9F8F5] border border-[#3C4D7E]/30 space-y-3">
                        <p className="text-xs font-semibold text-[#1F2320]">
                          {isAmending
                            ? 'Amend Judge decision (linked ledger adjustment + audit trail preserved)'
                            : parentCase
                            ? 'Confirm final parent decision'
                            : 'Respond to child concern'}
                        </p>

                        <label className="block">
                          <span className="block text-[11px] text-[#5B615C] mb-1">Outcome</span>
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

                        {parentCase && draft.outcomeType === 'coin_deduction' && suggestion && (
                          <div className="space-y-2 p-3 rounded-lg bg-white border border-[#E5E1D8]">
                            <div className="grid grid-cols-2 gap-2.5">
                              <label className="block">
                                <span className="block text-[11px] text-[#5B615C] mb-1">
                                  Original proposed fine ({family.currencyName})
                                </span>
                                <input
                                  type="number"
                                  min={1}
                                  max={100000}
                                  value={draft.originalFine}
                                  onChange={(e) =>
                                    setDraft((d) => ({
                                      ...d,
                                      originalFine: e.target.value,
                                      finalFine: e.target.value,
                                    }))
                                  }
                                  className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] text-xs tabular-nums"
                                />
                              </label>
                              <label className="block">
                                <span className="block text-[11px] text-[#5B615C] mb-1">
                                  Final confirmed fine (max {ch.coinBalance})
                                </span>
                                <input
                                  type="number"
                                  min={1}
                                  max={100000}
                                  value={draft.finalFine}
                                  onChange={(e) =>
                                    setDraft((d) => ({ ...d, finalFine: e.target.value }))
                                  }
                                  className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] text-xs tabular-nums font-semibold"
                                />
                              </label>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5B615C] tabular-nums">
                              <span>
                                Original: <strong>{suggestion.originalFineCoins}</strong> · Goodness ({suggestion.goodnessScore}) suggests:{' '}
                                <strong>{suggestion.suggestedFineCoins}</strong>{' '}
                                {suggestion.hasSuggestion
                                  ? `(-${suggestion.reductionPercent}%)`
                                  : '(no reduction at score 50)'}
                              </span>
                              {suggestion.hasSuggestion && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDraft((d) => ({
                                      ...d,
                                      finalFine: String(suggestion.suggestedFineCoins),
                                    }))
                                  }
                                  className="text-[#1B6F50] font-semibold underline cursor-pointer"
                                >
                                  Use suggested ({suggestion.suggestedFineCoins})
                                </button>
                              )}
                            </div>
                          </div>
                        )}

                        {parentCase && draft.outcomeType === 'privilege_restriction' && suggestion && (
                          <div className="space-y-2 p-3 rounded-lg bg-white border border-[#E5E1D8]">
                            <p className="text-[11px] text-[#9F6313]">
                              Record only — this tracks an agreed family pause and does not technically lock any device or app.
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
                            <div className="grid grid-cols-2 gap-2.5">
                              <label className="block">
                                <span className="block text-[11px] text-[#5B615C] mb-1">
                                  Original duration (minutes)
                                </span>
                                <input
                                  type="number"
                                  min={1}
                                  max={43200}
                                  value={draft.originalMinutes}
                                  onChange={(e) =>
                                    setDraft((d) => ({
                                      ...d,
                                      originalMinutes: e.target.value,
                                      finalMinutes: e.target.value,
                                    }))
                                  }
                                  className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] text-xs tabular-nums"
                                />
                              </label>
                              <label className="block">
                                <span className="block text-[11px] text-[#5B615C] mb-1">
                                  Final confirmed duration (min)
                                </span>
                                <input
                                  type="number"
                                  min={1}
                                  max={43200}
                                  value={draft.finalMinutes}
                                  onChange={(e) =>
                                    setDraft((d) => ({ ...d, finalMinutes: e.target.value }))
                                  }
                                  className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] text-xs tabular-nums font-semibold"
                                />
                              </label>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5B615C] tabular-nums">
                              <span>
                                Original: <strong>{formatRestrictionDuration(suggestion.originalRestrictionMinutes)}</strong> · Goodness suggests:{' '}
                                <strong>{formatRestrictionDuration(suggestion.suggestedRestrictionMinutes)}</strong>
                              </span>
                              {suggestion.hasSuggestion && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDraft((d) => ({
                                      ...d,
                                      finalMinutes: String(suggestion.suggestedRestrictionMinutes),
                                    }))
                                  }
                                  className="text-[#1B6F50] font-semibold underline cursor-pointer"
                                >
                                  Use suggested ({suggestion.suggestedRestrictionMinutes} min)
                                </button>
                              )}
                            </div>
                          </div>
                        )}

                        {!parentCase && draft.outcomeType === 'coin_compensation' && (
                          <label className="block">
                            <span className="block text-[11px] text-[#5B615C] mb-1">
                              Small Coin compensation ({family.currencyName})
                            </span>
                            <input
                              type="number"
                              min={1}
                              max={100000}
                              value={draft.compensationCoins}
                              onChange={(e) =>
                                setDraft((d) => ({ ...d, compensationCoins: e.target.value }))
                              }
                              className="w-36 px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs tabular-nums"
                            />
                          </label>
                        )}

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
                            disabled={busyKey === `judge-${c.id}` || !draft.reason.trim()}
                            onClick={() =>
                              run(`judge-${c.id}`, async () => {
                                const payload = {
                                  outcomeType: draft.outcomeType,
                                  decisionReason: draft.reason,
                                  decidedBy: activeParentName,
                                  actionKey: createActionKey(isAmending ? 'amd' : 'jdg'),
                                  originalFineCoins: Number(draft.originalFine) || 0,
                                  finalFineCoins: Number(draft.finalFine) || 0,
                                  originalRestrictionMinutes: Number(draft.originalMinutes) || 0,
                                  finalRestrictionMinutes: Number(draft.finalMinutes) || 0,
                                  privilegeDescription: draft.privilegeDescription,
                                  compensationCoins: Number(draft.compensationCoins) || 0,
                                };
                                if (isAmending) {
                                  const res = await amendJudgeCase(
                                    family.id,
                                    ownerId,
                                    c,
                                    ch,
                                    payload
                                  );
                                  onNotice(
                                    res.deltaCoins !== 0
                                      ? `Amended Judge decision and recorded linked ledger adjustment (${
                                          res.deltaCoins > 0 ? '+' : ''
                                        }${res.deltaCoins} ${family.currencyName}).`
                                      : 'Amended Judge decision and updated audit trail.'
                                  );
                                } else {
                                  await decideJudgeCase(family.id, ownerId, c, ch, payload);
                                  onNotice('Final Judge decision confirmed and recorded.');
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
                    )}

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
