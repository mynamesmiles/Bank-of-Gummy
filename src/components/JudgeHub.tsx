import React, { useMemo, useState } from 'react';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { ASSETS } from '../lib/assets';
import {
  confirmCommitmentFulfilled,
  createConcern,
  disputeCommitmentToJudge,
  submitChildJudgeResponse,
} from '../lib/bankService';
import { formatShortDate } from '../lib/dates';
import { getHeroShopDiscountCoins, getHeroState, HERO_LEVEL_NAMES } from '../lib/heroScore';
import {
  canChildDisputeCommitment,
  CHILD_CONCERN_KINDS,
  formatRestrictionDuration,
  getCommitmentStatusLabel,
  getJudgeAdjustmentModeLabel,
  getJudgeOutcomeLabel,
  isCommitmentCompleted,
  isParentInitiatedCase,
} from '../lib/stage8Logic';
import {
  ChildProfile,
  Commitment,
  ConcernKind,
  FairnessConcern,
  HeroEvent,
  HeroShopDiscounts,
} from '../types';
import { HeroTrack } from './HeroTrack';
import { SafeImage } from './SafeImage';

interface JudgeHubProps {
  familyId: string;
  ownerId: string;
  currencyName?: string;
  heroShopDiscounts?: HeroShopDiscounts;
  child: ChildProfile;
  commitments: Commitment[];
  concerns: FairnessConcern[];
  heroEvents: HeroEvent[];
  readOnlyPreview?: boolean;
  onNotice: (msg: string) => void;
}

type JudgeSection = 'commitments' | 'concerns' | 'hero';

export const JudgeHub: React.FC<JudgeHubProps> = ({
  familyId,
  ownerId,
  currencyName = 'Gummy Coins',
  heroShopDiscounts,
  child,
  commitments,
  concerns,
  heroEvents,
  readOnlyPreview = false,
  onNotice,
}) => {
  const [section, setSection] = useState<JudgeSection>('commitments');
  const [kind, setKind] = useState<ConcernKind>('Broken Family Promise');
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Child response to parent-raised Judge issues
  const [responseDrafts, setResponseDrafts] = useState<Record<string, string>>({});

  // Child dispute of a commitment (even if parent marked it completed)
  const [disputingCommId, setDisputingCommId] = useState<string | null>(null);
  const [disputeReason, setDisputeReason] = useState('');

  const hero = getHeroState(child);
  const shopDiscountCoins = getHeroShopDiscountCoins(hero.level, heroShopDiscounts);

  const childCommitments = useMemo(
    () => commitments.filter((c) => c.childId === child.id),
    [commitments, child.id]
  );
  const childCases = useMemo(
    () => concerns.filter((c) => c.childId === child.id),
    [concerns, child.id]
  );
  const parentRaisedIssues = useMemo(
    () => childCases.filter((c) => isParentInitiatedCase(c)),
    [childCases]
  );
  const childRaisedConcerns = useMemo(
    () => childCases.filter((c) => !isParentInitiatedCase(c)),
    [childCases]
  );
  const childHeroEvents = useMemo(
    () => heroEvents.filter((e) => e.childId === child.id),
    [heroEvents, child.id]
  );

  const openParentIssuesCount = parentRaisedIssues.filter((c) => c.status !== 'resolved').length;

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

  const handleRaiseConcern = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnlyPreview || !title.trim() || !details.trim()) return;
    setBusyKey('raise-concern');
    setError(null);
    try {
      await createConcern(familyId, ownerId, {
        childId: child.id,
        kind,
        title,
        details,
        raisedBy: child.name,
      });
      setTitle('');
      setDetails('');
      onNotice('The Gummy Judge recorded your concern respectfully.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record concern.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSubmitChildResponse = async (c: FairnessConcern) => {
    if (readOnlyPreview) return;
    const text = (responseDrafts[c.id] || '').trim();
    if (!text) return;
    setBusyKey(`resp-${c.id}`);
    setError(null);
    try {
      await submitChildJudgeResponse(familyId, c.id, child.name, text);
      setResponseDrafts((prev) => {
        const next = { ...prev };
        delete next[c.id];
        return next;
      });
      onNotice('Your response has been shared with the Gummy Judge.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit response.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmCommitment = async (c: Commitment) => {
    if (readOnlyPreview) return;
    setBusyKey(`confirm-${c.id}`);
    setError(null);
    try {
      await confirmCommitmentFulfilled(familyId, c, 'child', child.name);
      onNotice(`Confirmed "${c.title}" was completed.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not confirm commitment.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDisputeCommitment = async (c: Commitment) => {
    if (readOnlyPreview || !disputeReason.trim()) return;
    setBusyKey(`dispute-${c.id}`);
    setError(null);
    try {
      const res = await disputeCommitmentToJudge(familyId, ownerId, c, child, disputeReason);
      setDisputingCommId(null);
      setDisputeReason('');
      onNotice(
        res.duplicate
          ? 'This commitment already has an open Gummy Judge case.'
          : 'Sent your commitment dispute to the Gummy Judge so you can talk it through fairly.'
      );
      setSection('concerns');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open dispute.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Character Header */}
      <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center gap-6">
        <div className="w-24 h-24 rounded-2xl overflow-hidden border border-[#E5E1D8] bg-[#F9F8F5] shrink-0">
          <SafeImage
            src={ASSETS.judge}
            alt="The Gummy Judge"
            fallbackTitle="The Gummy Judge"
            className="w-full h-full object-cover object-top"
          />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-xs font-medium text-[#3C4D7E] mb-1">Consequences and Fairness</p>
          <h1 className="font-display text-3xl font-semibold text-[#1F2320] mb-1">
            The Gummy Judge
          </h1>
          <p className="text-sm text-[#5B615C] max-w-xl">
            Helps everyone keep Family Commitments, share both sides of a story calmly, and speak up if a promise was broken or something felt unfair.
          </p>
        </div>
      </section>

      {/* Segmented Navigation */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F3F1EC] rounded-xl w-fit">
        {(
          [
            ['commitments', 'Family Commitments'],
            [
              'concerns',
              openParentIssuesCount > 0
                ? `Judge & Concerns (${openParentIssuesCount})`
                : 'Judge & Concerns',
            ],
            ['hero', 'Hero Score'],
          ] as [JudgeSection, string][]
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
        <p
          className="text-sm text-[#B8424D] bg-[#FCECEE] border border-[#B8424D]/20 rounded-lg px-4 py-2.5"
          role="alert"
        >
          {error}
        </p>
      )}

      {/* Family Commitments */}
      {section === 'commitments' && (
        <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6">
          <h2 className="font-display text-xl font-semibold text-[#1F2320] mb-1">
            Family Commitments
          </h2>
          <p className="text-sm text-[#5B615C] mb-5">
            Promises count equally whether they are made by a child or by a parent. Both sides can confirm when a commitment happened, or ask the Gummy Judge if you disagree.
          </p>
          {childCommitments.length === 0 ? (
            <p className="text-sm text-[#5B615C] py-6">
              No commitments recorded yet. Confirmed weekly Gummy Adventures and family promises appear here.
            </p>
          ) : (
            <ul className="divide-y divide-[#E5E1D8]">
              {childCommitments.map((c) => {
                const statusLabel = getCommitmentStatusLabel(c.status);
                const completed = isCommitmentCompleted(c.status);
                const canDispute = canChildDisputeCommitment(c);
                const isDisputing = disputingCommId === c.id;
                const promiser =
                  c.promisedByName ||
                  (c.promisedBy === 'parent' ? 'Parent' : child.name);

                return (
                  <li key={c.id} className="py-4 space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0 space-y-1">
                        <p className="text-sm font-semibold text-[#1F2320]">{c.title}</p>
                        <p className="text-xs text-[#5B615C] tabular-nums">
                          Promised by {promiser} ({c.promisedBy === 'parent' ? 'parent' : 'child'})
                          <span aria-hidden="true"> · </span>
                          {formatShortDate(c.dueDate)}
                          <span aria-hidden="true"> · </span>
                          <span
                            className={
                              completed
                                ? 'text-[#1B6F50] font-medium'
                                : c.status === 'cancelled'
                                ? 'text-[#7A807A]'
                                : c.status === 'needs_talk' || c.disputed
                                ? 'text-[#B8424D] font-medium'
                                : 'text-[#3C4D7E] font-medium'
                            }
                          >
                            {statusLabel}
                          </span>
                        </p>
                        {c.note && <p className="text-xs text-[#7A807A]">{c.note}</p>}
                        {c.explanation && (
                          <p className="text-xs text-[#5B615C] bg-[#F9F8F5] border border-[#E5E1D8] rounded-lg px-2.5 py-1.5">
                            Note / explanation: {c.explanation}
                          </p>
                        )}
                        <p className="text-[11px] text-[#7A807A]">
                          Confirmations: Parent {c.parentConfirmed ? 'confirmed' : 'not yet'} ·{' '}
                          {child.name} {c.childConfirmed ? 'confirmed' : 'not yet'}
                        </p>
                        {c.disputed && (
                          <p className="text-xs text-[#B8424D]">
                            Disputed with the Gummy Judge
                            {c.disputeReason ? `: “${c.disputeReason}”` : ''}
                          </p>
                        )}
                      </div>

                      {!readOnlyPreview && c.status !== 'cancelled' && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {!c.childConfirmed && !c.disputed && (
                            <button
                              type="button"
                              disabled={busyKey === `confirm-${c.id}`}
                              onClick={() => handleConfirmCommitment(c)}
                              className="px-3 py-1.5 rounded-lg border border-[#1B6F50] text-[#1B6F50] text-xs font-medium hover:bg-[#E7F3EE] cursor-pointer disabled:opacity-50"
                            >
                              {busyKey === `confirm-${c.id}` ? 'Saving...' : 'Confirm we did it'}
                            </button>
                          )}
                          {canDispute && (
                            <button
                              type="button"
                              onClick={() => {
                                setDisputingCommId(isDisputing ? null : c.id);
                                setDisputeReason('');
                              }}
                              className="px-3 py-1.5 rounded-lg border border-[#D4CEC2] text-[#5B615C] text-xs font-medium hover:border-[#B8424D] hover:text-[#B8424D] cursor-pointer"
                            >
                              {isDisputing ? 'Cancel' : 'Dispute with Judge'}
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {isDisputing && (
                      <div className="bg-[#F9F8F5] border border-[#E5E1D8] rounded-xl p-3.5 space-y-2.5">
                        <p className="text-xs text-[#5B615C]">
                          Even if this was marked completed, you can calmly explain why you think it did not happen or felt unfinished. This sends a case to the Gummy Judge.
                        </p>
                        <textarea
                          rows={2}
                          maxLength={360}
                          value={disputeReason}
                          onChange={(e) => setDisputeReason(e.target.value)}
                          placeholder="Explain what happened from your point of view..."
                          className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setDisputingCommId(null)}
                            className="px-3 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs text-[#5B615C] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={busyKey === `dispute-${c.id}` || !disputeReason.trim()}
                            onClick={() => handleDisputeCommitment(c)}
                            className="px-3.5 py-1.5 rounded-lg bg-[#3C4D7E] text-white text-xs font-semibold hover:bg-[#2B3860] cursor-pointer disabled:opacity-50"
                          >
                            {busyKey === `dispute-${c.id}` ? 'Sending...' : 'Send to Gummy Judge'}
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
      )}

      {/* Judge Cases & Raise a Concern */}
      {section === 'concerns' && (
        <div className="space-y-6">
          {/* Issues raised by parents where child can read and respond */}
          {parentRaisedIssues.length > 0 && (
            <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-4">
              <div>
                <h2 className="font-display text-xl font-semibold text-[#1F2320]">
                  Issues raised by a parent
                </h2>
                <p className="text-xs text-[#5B615C] mt-0.5">
                  Read what happened and share your side of the story before a parent records the final decision.
                </p>
              </div>
              <ul className="divide-y divide-[#E5E1D8]">
                {parentRaisedIssues.map((c) => {
                  const draft = responseDrafts[c.id] ?? c.childResponse ?? '';
                  return (
                    <li key={c.id} className="py-4 space-y-2.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="text-sm font-semibold text-[#1F2320]">{c.title}</p>
                        <span
                          className={`text-xs font-medium ${
                            c.status === 'resolved'
                              ? 'text-[#1B6F50]'
                              : c.status === 'child_responded'
                              ? 'text-[#3C4D7E]'
                              : 'text-[#9F6313]'
                          }`}
                        >
                          {c.status === 'resolved'
                            ? 'Decided'
                            : c.status === 'child_responded'
                            ? 'Response shared'
                            : 'Waiting for your response'}
                        </span>
                      </div>
                      <p className="text-xs text-[#5B615C] tabular-nums">
                        Raised by {c.raisedBy || 'Parent'}
                        {c.issueDate ? ` · ${formatShortDate(c.issueDate)}` : ''}
                      </p>
                      <p className="text-sm text-[#1F2320]">{c.details}</p>

                      {c.childResponse && (
                        <div className="px-3 py-2 rounded-lg bg-[#F9F8F5] border border-[#E5E1D8] text-xs text-[#1F2320]">
                          <span className="font-semibold">Your response:</span> {c.childResponse}
                        </div>
                      )}

                      {c.status !== 'resolved' && !readOnlyPreview && (
                        <div className="space-y-2 pt-1">
                          <textarea
                            rows={2}
                            maxLength={400}
                            value={draft}
                            onChange={(e) =>
                              setResponseDrafts((prev) => ({ ...prev, [c.id]: e.target.value }))
                            }
                            placeholder="Share your side of the story calmly..."
                            className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-xs focus:outline-none focus:border-[#3C4D7E]"
                          />
                          <button
                            type="button"
                            disabled={busyKey === `resp-${c.id}` || !draft.trim()}
                            onClick={() => handleSubmitChildResponse(c)}
                            className="px-3.5 py-1.5 rounded-lg bg-[#3C4D7E] text-white text-xs font-semibold hover:bg-[#2B3860] cursor-pointer disabled:opacity-50"
                          >
                            {busyKey === `resp-${c.id}`
                              ? 'Sending...'
                              : c.childResponse
                              ? 'Update my response'
                              : 'Submit my response'}
                          </button>
                        </div>
                      )}

                      {c.status === 'resolved' && (() => {
                        const orig = c.originalDecision;
                        const coinDir = orig?.coinDirection || c.coinDirection;
                        const reqCoins = orig?.requestedCoins ?? c.requestedCoins;
                        const actCoins = orig?.actualCoins ?? c.actualCoins;
                        const isPartial = Boolean(orig?.coinPartial ?? c.coinPartial);
                        const heroDir = orig?.heroDirection || c.heroDirection;
                        const showWarning = Boolean(c.hasWarning || orig?.hasWarning);
                        const showRest = Boolean(
                          c.hasPrivilegeRestriction ||
                          orig?.hasPrivilegeRestriction ||
                          (c.finalRestrictionMinutes || 0) > 0
                        );
                        const corrList = Array.isArray(c.corrections) ? c.corrections : [];
                        return (
                          <div className="p-3.5 rounded-xl bg-[#F9F8F5] border border-[#E5E1D8] space-y-1 text-xs">
                            <p className="font-semibold text-[#1F2320]">
                              Decision: {getJudgeOutcomeLabel(c.outcomeType)}
                              {c.adjustmentMode ? ` · ${getJudgeAdjustmentModeLabel(c.adjustmentMode)}` : ''}
                              {c.decidedBy ? ` (by ${c.decidedBy})` : ''}
                            </p>
                            {coinDir && typeof actCoins === 'number' && (
                              <p
                                className={`tabular-nums ${
                                  coinDir === 'award' ? 'text-[#1B6F50]' : 'text-[#B8424D]'
                                }`}
                              >
                                {coinDir === 'award' ? 'Awarded' : 'Deducted'} {actCoins} {currencyName}
                                {isPartial && typeof reqCoins === 'number'
                                  ? ` (requested ${reqCoins}; took only what was available)`
                                  : ''}
                                {(orig?.coinReason || c.coinReason)
                                  ? ` — ${orig?.coinReason || c.coinReason}`
                                  : ''}
                              </p>
                            )}
                            {!coinDir && c.outcomeType === 'coin_deduction' && typeof c.finalFineCoins === 'number' && (
                              <p className="text-[#B8424D] tabular-nums">
                                Deducted {c.finalFineCoins} {currencyName}
                                {typeof c.suggestedFineCoins === 'number' &&
                                typeof c.originalFineCoins === 'number' &&
                                c.originalFineCoins !== c.finalFineCoins
                                  ? ` (originally proposed ${c.originalFineCoins}; previous suggestion was ${c.suggestedFineCoins})`
                                  : ''}
                              </p>
                            )}
                            {heroDir && (
                              <p className={heroDir === 'up' ? 'text-[#1B6F50]' : 'text-[#B8424D]'}>
                                Hero Score: {heroDir === 'up' ? 'Thumbs up' : 'Thumbs down'}
                                {(orig?.heroChanged ?? c.heroChanged) === false
                                  ? ' (already at your track limit — unchanged)'
                                  : ''}
                                {(orig?.heroReason || c.heroReason)
                                  ? ` — ${orig?.heroReason || c.heroReason}`
                                  : ''}
                              </p>
                            )}
                            {showWarning && (
                              <p className="text-[#9F6313]">
                                Warning: {c.warningText || orig?.warningText || 'Reminder recorded'}
                              </p>
                            )}
                            {showRest && (
                              <p className="text-[#9F6313]">
                                Privilege record: {formatRestrictionDuration(c.finalRestrictionMinutes || orig?.finalRestrictionMinutes)}
                                {(c.privilegeDescription || orig?.privilegeDescription)
                                  ? ` — ${c.privilegeDescription || orig?.privilegeDescription}`
                                  : ''}{' '}
                                (record only; does not lock devices)
                              </p>
                            )}
                            {(c.decisionReason || c.resolutionNote) && (
                              <p className="text-[#5B615C]">
                                Reason: {c.decisionReason || c.resolutionNote}
                              </p>
                            )}
                            {corrList.length > 0 && (
                              <div className="pt-1.5 mt-1.5 border-t border-[#E5E1D8] space-y-0.5 text-[11px] text-[#5B615C]">
                                <p className="font-semibold text-[#1F2320]">Corrections:</p>
                                {corrList.map((corr) => (
                                  <p key={corr.id}>
                                    {corr.kind === 'coins' || corr.kind === 'both'
                                      ? `Coins ${corr.coinDirection === 'award' ? '+' : '-'}${corr.actualCoins ?? 0}${
                                          corr.coinPartial ? ` (requested ${corr.requestedCoins})` : ''
                                        }${corr.kind === 'both' ? ' · ' : ''}`
                                      : ''}
                                    {corr.kind === 'hero' || corr.kind === 'both'
                                      ? corr.heroOutcome === 'note_only'
                                        ? 'Hero note recorded (no change at limit)'
                                        : `Hero ${corr.heroDirection === 'up' ? 'thumbs up' : 'thumbs down'}`
                                      : ''}{' '}
                                    — {corr.reason}
                                  </p>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {Array.isArray(c.auditTrail) && c.auditTrail.length > 0 && (
                        <details className="text-[11px] text-[#7A807A]">
                          <summary className="cursor-pointer hover:text-[#1F2320]">
                            Case history ({c.auditTrail.length})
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
            </section>
          )}

          {/* Child Raise a Concern + History */}
          <section className="grid lg:grid-cols-12 gap-6 items-start">
            <form
              onSubmit={handleRaiseConcern}
              className="lg:col-span-5 bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-4"
            >
              <div>
                <h2 className="font-display text-xl font-semibold text-[#1F2320] mb-1">
                  Raise a concern
                </h2>
                <p className="text-xs text-[#5B615C]">
                  Fairness goes both ways. Speak up calmly about a broken family promise, missed activity, unfairness, or a parent losing their temper.
                </p>
              </div>
              <label className="block">
                <span className="block text-xs font-medium text-[#5B615C] mb-1">
                  What is it about?
                </span>
                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value as ConcernKind)}
                  className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white focus:outline-none focus:border-[#3C4D7E]"
                >
                  {CHILD_CONCERN_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="block text-xs font-medium text-[#5B615C] mb-1">
                  Short summary
                </span>
                <input
                  type="text"
                  maxLength={100}
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. We missed our promised park visit"
                  className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm focus:outline-none focus:border-[#3C4D7E]"
                />
              </label>
              <label className="block">
                <span className="block text-xs font-medium text-[#5B615C] mb-1">
                  What happened?
                </span>
                <textarea
                  rows={4}
                  maxLength={400}
                  required
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  placeholder="Share how it felt and what would help make it right..."
                  className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm focus:outline-none focus:border-[#3C4D7E]"
                />
              </label>
              <button
                type="submit"
                disabled={busyKey === 'raise-concern' || readOnlyPreview}
                className="w-full px-4 py-2.5 rounded-lg bg-[#3C4D7E] text-white text-sm font-semibold hover:bg-[#2B3860] transition-colors cursor-pointer disabled:opacity-50"
              >
                {readOnlyPreview
                  ? 'Read-only preview'
                  : busyKey === 'raise-concern'
                  ? 'Sharing...'
                  : 'Share with the Judge'}
              </button>
            </form>

            <div className="lg:col-span-7 bg-white border border-[#E5E1D8] rounded-2xl p-6">
              <h2 className="font-display text-xl font-semibold text-[#1F2320] mb-4">
                Your raised concerns
              </h2>
              {childRaisedConcerns.length === 0 ? (
                <p className="text-sm text-[#5B615C] py-6">
                  No concerns raised. Everything feels calm and fair right now.
                </p>
              ) : (
                <ul className="divide-y divide-[#E5E1D8]">
                  {childRaisedConcerns.map((c) => (
                    <li key={c.id} className="py-4 space-y-1.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="text-sm font-semibold text-[#1F2320]">{c.title}</p>
                        <span
                          className={`text-xs font-medium ${
                            c.status === 'resolved'
                              ? 'text-[#1B6F50]'
                              : c.status === 'heard'
                              ? 'text-[#3C4D7E]'
                              : 'text-[#9F6313]'
                          }`}
                        >
                          {c.status === 'open'
                            ? 'Open'
                            : c.status === 'heard'
                            ? 'Listened to'
                            : 'Resolved'}
                        </span>
                      </div>
                      <p className="text-xs text-[#3C4D7E]">
                        {c.kind}
                        {c.issueDate ? ` · ${formatShortDate(c.issueDate)}` : ''}
                      </p>
                      <p className="text-sm text-[#5B615C]">{c.details}</p>
                      {(c.outcomeType || c.adjustmentMode) && (() => {
                        const orig = c.originalDecision;
                        const coinDir = orig?.coinDirection || c.coinDirection;
                        const actCoins = orig?.actualCoins ?? c.actualCoins;
                        const reqCoins = orig?.requestedCoins ?? c.requestedCoins;
                        const isPartial = Boolean(orig?.coinPartial ?? c.coinPartial);
                        const heroDir = orig?.heroDirection || c.heroDirection;
                        const showWarning = Boolean(c.hasWarning || orig?.hasWarning);
                        const showRest = Boolean(
                          c.hasPrivilegeRestriction ||
                          orig?.hasPrivilegeRestriction ||
                          (c.finalRestrictionMinutes || 0) > 0
                        );
                        return (
                          <div className="mt-1.5 px-3 py-2 rounded-lg bg-[#F9F8F5] border border-[#E5E1D8] text-xs space-y-0.5">
                            <p className="font-semibold text-[#1F2320]">
                              Parent response: {getJudgeOutcomeLabel(c.outcomeType)}
                              {c.adjustmentMode ? ` · ${getJudgeAdjustmentModeLabel(c.adjustmentMode)}` : ''}
                              {c.decidedBy ? ` (${c.decidedBy})` : ''}
                            </p>
                            {coinDir && typeof actCoins === 'number' && (
                              <p
                                className={`tabular-nums ${
                                  coinDir === 'award' ? 'text-[#1B6F50]' : 'text-[#B8424D]'
                                }`}
                              >
                                {coinDir === 'award' ? '+' : '-'}{actCoins} {currencyName}
                                {isPartial && typeof reqCoins === 'number'
                                  ? ` (requested ${reqCoins}; took only what was available)`
                                  : ''}
                              </p>
                            )}
                            {!coinDir &&
                              c.outcomeType === 'coin_compensation' &&
                              typeof c.compensationCoins === 'number' &&
                              c.compensationCoins > 0 && (
                                <p className="text-[#1B6F50] tabular-nums">
                                  +{c.compensationCoins} {currencyName} added to your ledger
                                </p>
                              )}
                            {heroDir && (
                              <p className={heroDir === 'up' ? 'text-[#1B6F50]' : 'text-[#B8424D]'}>
                                Hero Score: {heroDir === 'up' ? 'Thumbs up' : 'Thumbs down'}
                                {(orig?.heroChanged ?? c.heroChanged) === false
                                  ? ' (at limit — unchanged)'
                                  : ''}
                              </p>
                            )}
                            {showWarning && (
                              <p className="text-[#9F6313]">
                                Warning: {c.warningText || orig?.warningText || 'Reminder recorded'}
                              </p>
                            )}
                            {showRest && (
                              <p className="text-[#9F6313]">
                                Privilege record: {formatRestrictionDuration(c.finalRestrictionMinutes || orig?.finalRestrictionMinutes)}
                                {(c.privilegeDescription || orig?.privilegeDescription)
                                  ? ` — ${c.privilegeDescription || orig?.privilegeDescription}`
                                  : ''}{' '}
                                (record only; does not lock devices)
                              </p>
                            )}
                            {(c.decisionReason || c.resolutionNote) && (
                              <p className="text-[#5B615C]">
                                {c.decisionReason || c.resolutionNote}
                              </p>
                            )}
                          </div>
                        );
                      })()}
                      {!c.outcomeType && c.resolutionNote && (
                        <p className="text-xs text-[#1F2320] pt-1">
                          Resolution: {c.resolutionNote}
                        </p>
                      )}
                      {Array.isArray(c.auditTrail) && c.auditTrail.length > 0 && (
                        <details className="text-[11px] text-[#7A807A] pt-1">
                          <summary className="cursor-pointer hover:text-[#1F2320]">
                            Case history ({c.auditTrail.length})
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
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>
      )}

      {/* Hero Score */}
      {section === 'hero' && (
        <section className="grid lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 bg-white border border-[#E5E1D8] rounded-2xl p-6 text-center space-y-4">
            <div className="w-24 h-24 mx-auto rounded-2xl overflow-hidden border border-[#E5E1D8] bg-[#F9F8F5]">
              <SafeImage
                src={ASSETS.goodness}
                alt="Hero Score badge"
                fallbackTitle="Hero Score"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="space-y-1">
              <p className="text-xs font-medium text-[#1B6F50]">Hero Score</p>
              <h2 className="font-display text-2xl font-semibold text-[#1F2320]">
                {hero.label}
              </h2>
            </div>
            <div className="flex justify-center py-1">
              <HeroTrack level={hero.level} thumbs={hero.thumbs} size="lg" showLabel={false} />
            </div>
            <p className="text-xs text-[#5B615C] leading-relaxed">
              Four green thumbs up fill a level and move you up to the next Hero level. Hero Score unlocks Gummy Shop discounts only — it is not currency and never gives automatic Coins.
            </p>
            <div className="pt-3 border-t border-[#E5E1D8] text-center text-xs">
              <p className="font-semibold text-[#B8424D] tabular-nums">
                {shopDiscountCoins > 0
                  ? `${shopDiscountCoins} ${currencyName} off eligible paid Shop items`
                  : 'No Shop discount yet at Normal level'}
              </p>
              <p className="text-[#7A807A] mt-0.5">
                Paid items always cost at least 1 {currencyName}. Free items stay free.
              </p>
            </div>
          </div>

          <div className="lg:col-span-7 bg-white border border-[#E5E1D8] rounded-2xl p-6">
            <h2 className="font-display text-xl font-semibold text-[#1F2320] mb-4">
              Hero Score history
            </h2>
            {childHeroEvents.length === 0 ? (
              <p className="text-sm text-[#5B615C] py-6">
                No thumbs recorded yet. Everyone starts at Level 1 · Normal with four empty spaces.
              </p>
            ) : (
              <ul className="divide-y divide-[#E5E1D8]">
                {childHeroEvents.map((ev) => {
                  const isUp = ev.direction === 'up';
                  let changeText = '';
                  if (!ev.changed) {
                    changeText = isUp
                      ? 'Already at the top level (unchanged)'
                      : 'Already at the starting level (unchanged)';
                  } else if (ev.levelAfter > ev.levelBefore) {
                    changeText = `Moved up to Level ${ev.levelAfter} · ${HERO_LEVEL_NAMES[ev.levelAfter]}`;
                  } else if (ev.levelAfter < ev.levelBefore) {
                    changeText = `Moved down to Level ${ev.levelAfter} · ${HERO_LEVEL_NAMES[ev.levelAfter]}`;
                  } else {
                    changeText = isUp ? 'Filled one green thumb' : 'Removed one green thumb';
                  }

                  return (
                    <li key={ev.id} className="py-3.5 flex items-start justify-between gap-4">
                      <div className="flex items-start gap-3 min-w-0">
                        <span
                          className={`mt-0.5 w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                            isUp
                              ? 'bg-[#E7F3EE] text-[#1B6F50]'
                              : 'bg-[#FCECEE] text-[#B8424D]'
                          }`}
                          aria-hidden="true"
                        >
                          {isUp ? (
                            <ThumbsUp className="w-4 h-4" />
                          ) : (
                            <ThumbsDown className="w-4 h-4" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#1F2320]">{ev.reason}</p>
                          <p className="text-xs text-[#5B615C] mt-0.5">
                            {changeText}
                            {ev.relatedConcernId ? ' · From Gummy Judge' : ''}
                            {ev.isCorrection ? ' · Correction' : ''}
                            {ev.recordedDate ? ` · ${formatShortDate(ev.recordedDate)}` : ''}
                            {ev.recordedBy ? ` · Recorded by ${ev.recordedBy}` : ''}
                          </p>
                          {ev.note && <p className="text-xs text-[#7A807A] mt-0.5">{ev.note}</p>}
                        </div>
                      </div>
                      <span
                        className={`text-xs font-medium whitespace-nowrap shrink-0 ${
                          isUp ? 'text-[#1B6F50]' : 'text-[#B8424D]'
                        }`}
                      >
                        {isUp ? 'Thumbs up' : 'Thumbs down'}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      )}
    </div>
  );
};
