import React, { useMemo, useState } from 'react';
import { ASSETS } from '../lib/assets';
import { createConcern, updateCommitmentStatus } from '../lib/bankService';
import { formatShortDate } from '../lib/dates';
import { getGoodnessBenefits } from '../lib/goodness';
import {
  ChildProfile,
  Commitment,
  ConcernKind,
  FairnessConcern,
  GoodnessEvent,
} from '../types';
import { SafeImage } from './SafeImage';

interface JudgeHubProps {
  familyId: string;
  ownerId: string;
  child: ChildProfile;
  commitments: Commitment[];
  concerns: FairnessConcern[];
  goodnessEvents: GoodnessEvent[];
  readOnlyPreview?: boolean;
  onNotice: (msg: string) => void;
}

type JudgeSection = 'commitments' | 'concerns' | 'goodness';

const CONCERN_KINDS: ConcernKind[] = [
  'Unfairness',
  'Broken Promise',
  'Accountability',
  'Consequence',
];

export const JudgeHub: React.FC<JudgeHubProps> = ({
  familyId,
  ownerId,
  child,
  commitments,
  concerns,
  goodnessEvents,
  readOnlyPreview = false,
  onNotice,
}) => {
  const [section, setSection] = useState<JudgeSection>('commitments');
  const [kind, setKind] = useState<ConcernKind>('Unfairness');
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);

  const goodness = getGoodnessBenefits(child.goodnessScore);
  const childCommitments = useMemo(
    () => commitments.filter((c) => c.childId === child.id),
    [commitments, child.id]
  );
  const childConcerns = useMemo(
    () => concerns.filter((c) => c.childId === child.id),
    [concerns, child.id]
  );
  const childEvents = useMemo(
    () => goodnessEvents.filter((e) => e.childId === child.id),
    [goodnessEvents, child.id]
  );

  const handleRaiseConcern = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnlyPreview || !title.trim() || !details.trim()) return;
    setBusy(true);
    try {
      await createConcern(familyId, ownerId, {
        childId: child.id,
        kind,
        title,
        details,
      });
      setTitle('');
      setDetails('');
      onNotice('The Gummy Judge recorded your concern respectfully.');
    } finally {
      setBusy(false);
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
            Helps everyone understand responsibility, keep Family Commitments, and speak up calmly if something feels unfair — including broken parent promises.
          </p>
        </div>
      </section>

      {/* Segmented Navigation */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F3F1EC] rounded-xl w-fit">
        {(
          [
            ['commitments', 'Family Commitments'],
            ['concerns', 'Raise a Concern'],
            ['goodness', 'Gummy Goodness'],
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

      {/* Commitments */}
      {section === 'commitments' && (
        <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6">
          <h2 className="font-display text-xl font-semibold text-[#1F2320] mb-1">
            Family Commitments
          </h2>
          <p className="text-sm text-[#5B615C] mb-5">
            Promises count equally whether they are made by a child or by a parent.
          </p>
          {childCommitments.length === 0 ? (
            <p className="text-sm text-[#5B615C] py-6">
              No commitments recorded yet. Parents can add promises for either side in the Parents tab.
            </p>
          ) : (
            <ul className="divide-y divide-[#E5E1D8]">
              {childCommitments.map((c) => (
                <li key={c.id} className="py-4 flex flex-wrap items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#1F2320]">{c.title}</p>
                    <p className="text-xs text-[#5B615C] mt-0.5 tabular-nums">
                      {c.promisedBy === 'parent' ? 'Parent promise' : `${child.name}’s promise`}
                      <span aria-hidden="true"> · </span>
                      By {formatShortDate(c.dueDate)}
                      <span aria-hidden="true"> · </span>
                      <span
                        className={
                          c.status === 'kept'
                            ? 'text-[#1B6F50]'
                            : c.status === 'needs_talk'
                            ? 'text-[#B8424D]'
                            : 'text-[#3C4D7E]'
                        }
                      >
                        {c.status === 'kept'
                          ? 'Kept'
                          : c.status === 'needs_talk'
                          ? 'Needs a talk'
                          : 'Active'}
                      </span>
                    </p>
                    {c.note && <p className="text-xs text-[#7A807A] mt-1">{c.note}</p>}
                  </div>
                  {!readOnlyPreview && c.status !== 'kept' && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateCommitmentStatus(familyId, c, 'kept')}
                        className="px-3 py-1.5 rounded-lg border border-[#1B6F50] text-[#1B6F50] text-xs font-medium hover:bg-[#E7F3EE] cursor-pointer"
                      >
                        Mark kept
                      </button>
                      {c.status === 'active' && (
                        <button
                          type="button"
                          onClick={() => updateCommitmentStatus(familyId, c, 'needs_talk')}
                          className="px-3 py-1.5 rounded-lg border border-[#E5E1D8] text-[#5B615C] text-xs font-medium hover:border-[#B8424D] hover:text-[#B8424D] cursor-pointer"
                        >
                          Needs a talk
                        </button>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Raise a Concern */}
      {section === 'concerns' && (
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
                Fairness goes both ways. Speak up calmly if a promise was broken or something feels unfair.
              </p>
            </div>
            <label className="block">
              <span className="block text-xs font-medium text-[#5B615C] mb-1">What is it about?</span>
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as ConcernKind)}
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white focus:outline-none focus:border-[#3C4D7E]"
              >
                {CONCERN_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-[#5B615C] mb-1">Short summary</span>
              <input
                type="text"
                maxLength={100}
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. We skipped promised park time"
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm focus:outline-none focus:border-[#3C4D7E]"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-[#5B615C] mb-1">What happened?</span>
              <textarea
                rows={4}
                maxLength={400}
                required
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                placeholder="Share how it felt and what would feel fair..."
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm focus:outline-none focus:border-[#3C4D7E]"
              />
            </label>
            <button
              type="submit"
              disabled={busy || readOnlyPreview}
              className="w-full px-4 py-2.5 rounded-lg bg-[#3C4D7E] text-white text-sm font-semibold hover:bg-[#2B3860] transition-colors cursor-pointer disabled:opacity-50"
            >
              {readOnlyPreview ? 'Read-only preview' : busy ? 'Sharing...' : 'Share with the Judge'}
            </button>
          </form>

          <div className="lg:col-span-7 bg-white border border-[#E5E1D8] rounded-2xl p-6">
            <h2 className="font-display text-xl font-semibold text-[#1F2320] mb-4">
              Heard & open concerns
            </h2>
            {childConcerns.length === 0 ? (
              <p className="text-sm text-[#5B615C] py-6">
                No concerns raised. Everything feels calm and fair right now.
              </p>
            ) : (
              <ul className="divide-y divide-[#E5E1D8]">
                {childConcerns.map((c) => (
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
                    <p className="text-xs text-[#3C4D7E]">{c.kind}</p>
                    <p className="text-sm text-[#5B615C]">{c.details}</p>
                    {c.resolutionNote && (
                      <p className="text-xs text-[#1F2320] pt-1">
                        Resolution: {c.resolutionNote}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {/* Gummy Goodness */}
      {section === 'goodness' && (
        <section className="grid lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 bg-white border border-[#E5E1D8] rounded-2xl p-6 text-center">
            <div className="w-32 h-32 mx-auto rounded-2xl overflow-hidden border border-[#E5E1D8] mb-4 bg-[#F9F8F5]">
              <SafeImage
                src={ASSETS.goodness}
                alt="Gummy Goodness heart badge"
                fallbackTitle="Goodness"
                className="w-full h-full object-cover"
              />
            </div>
            <p className="text-xs font-medium text-[#9F6313] mb-1">Gummy Goodness</p>
            <h2 className="font-display text-2xl font-semibold text-[#1F2320]">
              {goodness.tierName}
            </h2>
            <p className="font-mono text-base text-[#5B615C] tabular-nums mt-1">
              {child.goodnessScore} / 100
            </p>
            <p className="text-xs text-[#5B615C] leading-relaxed mt-3 mb-5">
              Kindness isn’t bought with Coins. Instead, being thoughtful, honest, and helpful gradually improves this score and lifts your whole bank.
            </p>
            {goodness.nextTierScore !== null && (
              <p className="text-xs text-[#9F6313] tabular-nums">
                {goodness.nextTierScore - child.goodnessScore} points to {goodness.nextTierName}
              </p>
            )}
          </div>

          <div className="lg:col-span-7 bg-white border border-[#E5E1D8] rounded-2xl p-6">
            <h2 className="font-display text-xl font-semibold text-[#1F2320] mb-4">
              Recent Goodness moments
            </h2>
            {childEvents.length === 0 ? (
              <p className="text-sm text-[#5B615C] py-6">
                No Goodness moments logged yet. Parents can record acts of kindness, honesty, helpfulness, or restorative consequences from the Parents tab.
              </p>
            ) : (
              <ul className="divide-y divide-[#E5E1D8]">
                {childEvents.map((ev) => (
                  <li key={ev.id} className="py-3.5 flex items-start justify-between gap-4">
                    <div>
                      <p className="text-sm font-semibold text-[#1F2320]">{ev.title}</p>
                      <p className="text-xs text-[#5B615C] mt-0.5">
                        {ev.category}
                        {ev.note ? ` · ${ev.note}` : ''}
                      </p>
                    </div>
                    <span
                      className={`font-mono text-sm font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                        ev.delta >= 0 ? 'text-[#1B6F50]' : 'text-[#B8424D]'
                      }`}
                    >
                      {ev.delta >= 0 ? `+${ev.delta}` : ev.delta} → {ev.scoreAfter}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}
    </div>
  );
};
