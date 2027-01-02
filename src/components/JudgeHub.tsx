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
  formatRestrictionDuration,
  getCommitmentStatusLabel,
  getJudgeOutcomeLabel,
  isCommitmentCompleted,
  isParentInitiatedCase,
} from '../lib/stage8Logic';
import {
  ChildProfile,
  Commitment,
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
  const [details, setDetails] = useState('');
  const [showHistory, setShowHistory] = useState(false);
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
  const openParentIssues = useMemo(
    () => childCases.filter((c) => isParentInitiatedCase(c) && c.status !== 'resolved'),
    [childCases]
  );
  const openChildConcerns = useMemo(
    () => childCases.filter((c) => !isParentInitiatedCase(c) && c.status !== 'resolved'),
    [childCases]
  );
  const historyCases = useMemo(
    () =>
      childCases
        .filter((c) => c.status === 'resolved')
        .sort((a, b) =>
          (b.decidedAtIso || b.issueDate || '').localeCompare(a.decidedAtIso || a.issueDate || '')
        ),
    [childCases]
  );
  const childHeroEvents = useMemo(
    () => heroEvents.filter((e) => e.childId === child.id),
    [heroEvents, child.id]
  );

  const openParentIssuesCount = openParentIssues.length;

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
      items.push(`Lose ${c.proposedCoins} ${currencyName}`);
    }
    if (c.proposedThumbDown) items.push('1 thumbs down');
    if (c.proposedPrivilege?.trim()) items.push(`Lose privilege: ${c.proposedPrivilege.trim()}`);
    return items.join(' · ');
  };

  const handleRaiseConcern = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnlyPreview || !details.trim()) return;
    setBusyKey('raise-concern');
    setError(null);
    try {
      await createConcern(familyId, ownerId, {
        childId: child.id,
        details,
        raisedBy: child.name,
      });
      setDetails('');
      onNotice('Shared with the Gummy Judge.');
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

      {/* Simplified Judge Cases & Raise a Concern */}
      {section === 'concerns' && (
        <div className="space-y-6">
          {openParentIssues.length > 0 && (
            <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-4">
              <div>
                <h2 className="font-display text-xl font-semibold text-[#1F2320]">
                  Issues raised by a parent
                </h2>
                <p className="text-xs text-[#5B615C] mt-0.5">
                  Nothing has been applied yet. You can reply calmly below.
                </p>
              </div>
              <ul className="divide-y divide-[#E5E1D8]">
                {openParentIssues.map((c) => {
                  const draft = responseDrafts[c.id] ?? c.childResponse ?? '';
                  const proposalText = formatProposalText(c);
                  return (
                    <li key={c.id} className="py-4 space-y-2.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="text-xs text-[#5B615C] tabular-nums">
                          Raised by {c.raisedBy || 'Parent'}
                          {c.issueDate ? ` · ${formatShortDate(c.issueDate)}` : ''}
                        </p>
                        <span className="text-xs font-medium text-[#9F6313]">
                          {c.status === 'child_responded' ? 'Reply sent' : 'Waiting for reply'}
                        </span>
                      </div>
                      <p className="text-sm text-[#1F2320]">{c.details}</p>
                      {proposalText && (
                        <p className="text-xs text-[#5B615C]">
                          Proposed (not applied yet): <strong>{proposalText}</strong>
                        </p>
                      )}
                      {c.childResponse && (
                        <p className="px-3 py-2 rounded-lg bg-[#F9F8F5] border border-[#E5E1D8] text-xs text-[#1F2320]">
                          <strong>Your reply:</strong> {c.childResponse}
                        </p>
                      )}
                      {!readOnlyPreview && (
                        <div className="space-y-2 pt-1">
                          <textarea
                            rows={2}
                            maxLength={400}
                            value={draft}
                            onChange={(e) =>
                              setResponseDrafts((prev) => ({ ...prev, [c.id]: e.target.value }))
                            }
                            placeholder="Write your reply..."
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
                              ? 'Update reply'
                              : 'Send reply'}
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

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
                  Share calmly if something felt unfair or a promise was missed.
                </p>
              </div>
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
                  placeholder="Write what happened..."
                  className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm focus:outline-none focus:border-[#3C4D7E]"
                />
              </label>
              <button
                type="submit"
                disabled={busyKey === 'raise-concern' || readOnlyPreview || !details.trim()}
                className="w-full px-4 py-2.5 rounded-lg bg-[#3C4D7E] text-white text-sm font-semibold hover:bg-[#2B3860] transition-colors cursor-pointer disabled:opacity-50"
              >
                {readOnlyPreview
                  ? 'Read-only preview'
                  : busyKey === 'raise-concern'
                  ? 'Sharing...'
                  : 'Share with the Judge'}
              </button>
            </form>

            <div className="lg:col-span-7 bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-xl font-semibold text-[#1F2320]">
                  Open concerns ({openChildConcerns.length})
                </h2>
                <button
                  type="button"
                  onClick={() => setShowHistory((v) => !v)}
                  className="px-3 py-1.5 rounded-lg border border-[#D4CEC2] text-xs font-medium text-[#1F2320] hover:bg-[#F9F8F5] cursor-pointer"
                >
                  {showHistory ? `Hide History (${historyCases.length})` : `History (${historyCases.length})`}
                </button>
              </div>

              {openChildConcerns.length === 0 ? (
                <p className="text-sm text-[#5B615C] py-3">
                  No open concerns right now.
                </p>
              ) : (
                <ul className="divide-y divide-[#E5E1D8]">
                  {openChildConcerns.map((c) => (
                    <li key={c.id} className="py-3.5 space-y-1.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="text-xs text-[#5B615C]">
                          {c.issueDate ? formatShortDate(c.issueDate) : 'Open concern'}
                        </p>
                        <span className="text-xs font-medium text-[#9F6313]">
                          {c.status === 'heard' ? 'Listened to' : 'Open'}
                        </span>
                      </div>
                      <p className="text-sm text-[#1F2320]">{c.details}</p>
                    </li>
                  ))}
                </ul>
              )}

              {showHistory && (
                <div className="pt-4 border-t border-[#E5E1D8] space-y-3">
                  <h3 className="text-sm font-semibold text-[#1F2320]">History</h3>
                  {historyCases.length === 0 ? (
                    <p className="text-xs text-[#5B615C]">No past cases yet.</p>
                  ) : (
                    <ul className="divide-y divide-[#E5E1D8]">
                      {historyCases.map((c) => {
                        const parentCase = isParentInitiatedCase(c);
                        const orig = c.originalDecision;
                        const coinDir = c.coinDirection || orig?.coinDirection;
                        const actCoins = c.actualCoins ?? orig?.actualCoins;
                        const reqCoins = c.requestedCoins ?? orig?.requestedCoins;
                        const heroDir = c.heroDirection || orig?.heroDirection;
                        const heroChanged =
                          typeof c.heroChanged === 'boolean'
                            ? c.heroChanged
                            : orig?.heroChanged;
                        const showWarning = Boolean(c.hasWarning || orig?.hasWarning);
                        const privText = c.privilegeDescription || orig?.privilegeDescription || '';
                        const restMins = c.finalRestrictionMinutes || orig?.finalRestrictionMinutes || 0;
                        const corrList = Array.isArray(c.corrections) ? c.corrections : [];
                        return (
                          <li key={c.id} className="py-3.5 space-y-1.5 text-xs">
                            <div className="flex flex-wrap items-baseline justify-between gap-2">
                              <p className="font-semibold text-[#1F2320]">
                                {parentCase ? 'Parent issue' : 'Your concern'}
                                {c.decidedAtIso ? ` · ${formatIsoMoment(c.decidedAtIso)}` : ''}
                              </p>
                              <span className="text-[#1B6F50] font-medium">Confirmed</span>
                            </div>
                            <p className="text-[#5B615C]">{c.details}</p>
                            {c.childResponse && (
                              <p className="text-[#5B615C]">
                                <strong>Your reply:</strong> {c.childResponse}
                              </p>
                            )}
                            <div className="p-3 rounded-lg bg-[#F9F8F5] border border-[#E5E1D8] space-y-1">
                              <p className="text-[#1F2320]">
                                <strong>Reply{c.decidedBy ? ` (${c.decidedBy})` : ''}:</strong>{' '}
                                {c.resolutionNote || c.decisionReason || (c.outcomeType ? getJudgeOutcomeLabel(c.outcomeType) : 'Confirmed')}
                              </p>
                              {showWarning && <p className="text-[#9F6313]">Warning recorded</p>}
                              {coinDir && typeof actCoins === 'number' && (
                                <p className={coinDir === 'award' ? 'text-[#1B6F50]' : 'text-[#B8424D]'}>
                                  {coinDir === 'award' ? '+' : '-'}{actCoins} {currencyName}
                                  {typeof reqCoins === 'number' && actCoins < reqCoins
                                    ? ` (${reqCoins} requested; took only what was available)`
                                    : ''}
                                </p>
                              )}
                              {!coinDir && c.outcomeType === 'coin_deduction' && typeof c.finalFineCoins === 'number' && (
                                <p className="text-[#B8424D]">
                                  -{c.finalFineCoins} {currencyName}
                                </p>
                              )}
                              {!coinDir && c.outcomeType === 'coin_compensation' && typeof c.compensationCoins === 'number' && (
                                <p className="text-[#1B6F50]">
                                  +{c.compensationCoins} {currencyName}
                                </p>
                              )}
                              {heroDir && (
                                <p className={heroDir === 'up' ? 'text-[#1B6F50]' : 'text-[#B8424D]'}>
                                  Hero Score: {heroDir === 'up' ? '1 thumbs up' : '1 thumbs down'}
                                  {heroChanged === false ? ' (at limit — no change)' : ''}
                                </p>
                              )}
                              {(privText || restMins > 0) && (
                                <p className="text-[#9F6313]">
                                  Privilege: {privText || formatRestrictionDuration(restMins)}
                                </p>
                              )}
                              {corrList.length > 0 && (
                                <div className="pt-1.5 mt-1.5 border-t border-[#E5E1D8] space-y-0.5 text-[11px] text-[#5B615C]">
                                  <p className="font-semibold text-[#1F2320]">Changes:</p>
                                  {corrList.map((corr) => (
                                    <p key={corr.id}>
                                      {corr.kind === 'coins' || corr.kind === 'both'
                                        ? `Coins ${corr.coinDirection === 'award' ? '+' : '-'}${corr.actualCoins ?? 0} · `
                                        : ''}
                                      {corr.kind === 'hero' || corr.kind === 'both'
                                        ? corr.heroOutcome === 'note_only'
                                          ? 'No opposite thumb (no change at limit) · '
                                          : `Hero ${corr.heroDirection === 'up' ? 'thumbs up' : 'thumbs down'} · `
                                        : ''}
                                      {corr.reason}
                                    </p>
                                  ))}
                                </div>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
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
