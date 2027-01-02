import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import {
  confirmWeeklyAdventureCommitment,
  createAdventure,
  deleteAdventure,
  offerWeeklyAdventures,
  seedStarterAdventures,
  skipWeeklyAdventure,
  updateAdventurePoolItem,
} from '../lib/bankService';
import { addDaysIso, formatShortDate, todayIso } from '../lib/dates';
import { getAdventurePool } from '../lib/stage8Logic';
import { Adventure, ChildProfile, Family } from '../types';

interface ParentAdventuresSectionProps {
  family: Family;
  ownerId: string;
  activeParentName: string;
  activeChildren: ChildProfile[];
  adventures: Adventure[];
  advTitle: string;
  advDesc: string;
  advDate: string;
  setAdvTitle: (v: string) => void;
  setAdvDesc: (v: string) => void;
  setAdvDate: (v: string) => void;
  onClearAdvDrafts: () => void;
  busyKey: string | null;
  run: (key: string, fn: () => Promise<void>) => Promise<void>;
  onNotice: (msg: string) => void;
}

export const ParentAdventuresSection: React.FC<ParentAdventuresSectionProps> = ({
  family,
  ownerId,
  activeParentName,
  activeChildren,
  adventures,
  advTitle,
  advDesc,
  advDate,
  setAdvTitle,
  setAdvDesc,
  setAdvDate,
  onClearAdvDrafts,
  busyKey,
  run,
  onNotice,
}) => {
  const firstChildId = activeChildren[0]?.id || '';
  const childMap = new Map(activeChildren.map((c) => [c.id, c]));
  const advMap = new Map(adventures.map((a) => [a.id, a]));

  const [weeklyChildId, setWeeklyChildId] = useState(firstChildId);
  const [confirmDay, setConfirmDay] = useState(addDaysIso(todayIso(), 2));
  const [confirmNote, setConfirmNote] = useState('');
  const [skipOpen, setSkipOpen] = useState(false);
  const [skipReason, setSkipReason] = useState('');

  const offer = family.weeklyAdventureOffer || null;
  const poolCount = getAdventurePool(adventures).length;
  const chosenAdv = offer?.chosenAdventureId ? advMap.get(offer.chosenAdventureId) || null : null;

  return (
    <div className="space-y-6">
      {/* Weekly 2-Option Adventure Selection */}
      <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-4">
        <div>
          <h2 className="font-display text-xl font-semibold text-[#1F2320]">
            Weekly Gummy Adventure
          </h2>
          <p className="text-xs text-[#5B615C] mt-0.5">
            Offer 2 free suggestions from your pool (avoiding repetition). Your child chooses 1, the other returns to the pool, and you confirm a suitable day to create a Family Commitment.
          </p>
        </div>

        {offer && (
          <div className="p-4 rounded-xl bg-[#F9F8F5] border border-[#E5E1D8] space-y-2.5 text-xs">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-semibold text-[#1F2320]">
                Status:{' '}
                {offer.status === 'offered'
                  ? 'Waiting for child to choose 1 of 2'
                  : offer.status === 'child_chosen'
                  ? 'Child chose — confirm a suitable day'
                  : offer.status === 'confirmed'
                  ? `Confirmed for ${offer.confirmedDate ? formatShortDate(offer.confirmedDate) : 'this week'}`
                  : 'Skipped this week'}
              </p>
              {offer.childId && (
                <span className="text-[#5B615C]">
                  For {childMap.get(offer.childId)?.name || 'Child'}
                </span>
              )}
            </div>

            {offer.optionIds.length > 0 && offer.status !== 'skipped' && (
              <p className="text-[#5B615C]">
                Offered:{' '}
                {offer.optionIds.map((id) => advMap.get(id)?.title || id).join(' or ')}
              </p>
            )}

            {offer.status === 'skipped' && offer.skipReason && (
              <p className="text-[#5B615C]">Explanation: {offer.skipReason}</p>
            )}

            {offer.status === 'child_chosen' && chosenAdv && (
              <div className="pt-2 border-t border-[#E5E1D8] space-y-2.5">
                <p className="text-[#1B6F50] font-semibold">
                  Selected: {chosenAdv.title}
                </p>
                <div className="grid sm:grid-cols-2 gap-2">
                  <label className="block">
                    <span className="block text-[11px] text-[#5B615C] mb-1">
                      Confirm suitable day
                    </span>
                    <input
                      type="date"
                      value={confirmDay}
                      onChange={(e) => setConfirmDay(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs tabular-nums"
                    />
                  </label>
                  <label className="block">
                    <span className="block text-[11px] text-[#5B615C] mb-1">
                      Note (optional)
                    </span>
                    <input
                      type="text"
                      maxLength={240}
                      value={confirmNote}
                      onChange={(e) => setConfirmNote(e.target.value)}
                      placeholder="e.g. Saturday morning after breakfast"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                    />
                  </label>
                </div>
                <button
                  type="button"
                  disabled={busyKey === 'confirm-adv'}
                  onClick={() =>
                    run('confirm-adv', async () => {
                      const res = await confirmWeeklyAdventureCommitment(
                        family.id,
                        ownerId,
                        chosenAdv,
                        offer.chosenByChildId || offer.childId || firstChildId,
                        confirmDay,
                        activeParentName,
                        confirmNote
                      );
                      setConfirmNote('');
                      onNotice(
                        res.duplicate
                          ? 'This weekly adventure commitment was already created.'
                          : `Confirmed "${chosenAdv.title}" for ${formatShortDate(confirmDay)} and added it to Family Commitments.`
                      );
                    })
                  }
                  className="px-3.5 py-1.5 rounded-lg bg-[#1B6F50] text-white text-xs font-semibold hover:bg-[#13523B] cursor-pointer disabled:opacity-50"
                >
                  {busyKey === 'confirm-adv'
                    ? 'Confirming...'
                    : 'Confirm day & create commitment'}
                </button>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          {activeChildren.length > 0 && (
            <select
              value={weeklyChildId || firstChildId}
              onChange={(e) => setWeeklyChildId(e.target.value)}
              aria-label="Child choosing this week's adventure"
              className="px-3 py-2 rounded-lg border border-[#D4CEC2] text-xs bg-white"
            >
              {activeChildren.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            disabled={busyKey === 'offer-adv' || poolCount < 2 || activeChildren.length === 0}
            onClick={() =>
              run('offer-adv', async () => {
                const targetChild = weeklyChildId || firstChildId;
                const exclude = offer?.optionIds || [];
                const nextOffer = await offerWeeklyAdventures(
                  family.id,
                  targetChild,
                  adventures,
                  activeParentName,
                  exclude
                );
                const names = nextOffer.optionIds
                  .map((id) => advMap.get(id)?.title || id)
                  .join(' and ');
                onNotice(`Offered two free ideas to choose from: ${names}.`);
              })
            }
            className="px-3.5 py-2 rounded-lg bg-[#1B6F50] text-white text-xs font-semibold hover:bg-[#13523B] cursor-pointer disabled:opacity-50"
          >
            {busyKey === 'offer-adv' ? 'Picking...' : 'Offer 2 ideas this week'}
          </button>
          <button
            type="button"
            onClick={() => setSkipOpen((v) => !v)}
            className="px-3 py-2 rounded-lg border border-[#D4CEC2] text-xs font-medium text-[#5B615C] hover:text-[#1F2320] cursor-pointer"
          >
            {skipOpen ? 'Close' : 'Skip this week'}
          </button>
        </div>

        {poolCount < 2 && (
          <p className="text-[11px] text-[#9F6313]">
            Add at least 2 free suggestions below (or load the 10 starter ideas) to offer a weekly choice.
          </p>
        )}

        {skipOpen && (
          <div className="p-3 rounded-xl bg-[#F9F8F5] border border-[#E5E1D8] space-y-2">
            <p className="text-[11px] text-[#5B615C]">
              Illness, weather, or a busy week should always come with a calm explanation — never punishment.
            </p>
            <input
              type="text"
              maxLength={220}
              value={skipReason}
              onChange={(e) => setSkipReason(e.target.value)}
              placeholder="e.g. Everyone has colds this week — we’ll pick again next week"
              className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
            />
            <div className="flex justify-end">
              <button
                type="button"
                disabled={!skipReason.trim() || busyKey === 'skip-adv'}
                onClick={() =>
                  run('skip-adv', async () => {
                    await skipWeeklyAdventure(family.id, skipReason, activeParentName);
                    setSkipReason('');
                    setSkipOpen(false);
                    onNotice('Skipped this week’s adventure with an explanation.');
                  })
                }
                className="px-3.5 py-1.5 rounded-lg border border-[#5B615C] text-[#1F2320] text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Save skip explanation
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Add Free Adventure Suggestion */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!advTitle.trim()) return;
          void run('add-adv', async () => {
            await createAdventure(family.id, ownerId, {
              title: advTitle,
              description: advDesc,
              scheduledDate: advDate,
              inPool: true,
            });
            setAdvTitle('');
            setAdvDesc('');
            onClearAdvDrafts();
            onNotice('Added free Gummy Adventure suggestion to pool.');
          });
        }}
        className="bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-3.5"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-xl font-semibold text-[#1F2320]">
            Free activity suggestions
          </h2>
          <button
            type="button"
            disabled={busyKey === 'seed-adv'}
            onClick={() =>
              run('seed-adv', async () => {
                const added = await seedStarterAdventures(family.id, ownerId, adventures);
                onNotice(
                  added > 0
                    ? `Added ${added} starter free adventure suggestions to the pool.`
                    : 'All 10 starter suggestions are already in your pool.'
                );
              })
            }
            className="text-xs font-medium text-[#1B6F50] underline underline-offset-2 cursor-pointer disabled:opacity-50"
          >
            {busyKey === 'seed-adv' ? 'Loading...' : 'Load 10 starter free ideas'}
          </button>
        </div>

        <input
          type="text"
          maxLength={80}
          required
          value={advTitle}
          onChange={(e) => setAdvTitle(e.target.value)}
          placeholder="e.g. Feeding ducks, Park visits, Baking, Picnics"
          className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
        />
        <input
          type="text"
          maxLength={240}
          value={advDesc}
          onChange={(e) => setAdvDesc(e.target.value)}
          placeholder="Short description (optional)"
          className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
        />
        <button
          type="submit"
          disabled={busyKey === 'add-adv'}
          className="w-full px-4 py-2.5 rounded-lg border border-[#B8424D] text-[#B8424D] text-sm font-semibold hover:bg-[#FCECEE] cursor-pointer disabled:opacity-50"
        >
          Add to suggestion pool
        </button>
      </form>

      {/* Suggestion Pool List */}
      <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6">
        <h3 className="font-display text-lg font-semibold mb-3">
          Suggestion pool ({poolCount} available)
        </h3>
        {adventures.length === 0 ? (
          <p className="text-sm text-[#5B615C]">
            No ideas yet. Tap “Load 10 starter free ideas” above or add your own family favourites.
          </p>
        ) : (
          <ul className="divide-y divide-[#E5E1D8]">
            {adventures.map((a) => {
              const inPool = a.inPool !== false;
              return (
                <li key={a.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p
                      className={`text-sm font-semibold ${
                        inPool ? 'text-[#1F2320]' : 'text-[#7A807A] line-through'
                      }`}
                    >
                      {a.title}
                    </p>
                    <p className="text-xs text-[#5B615C] tabular-nums">
                      {inPool ? 'In weekly pool' : 'Paused'} · Chosen {a.timesChosen || 0}× ·{' '}
                      {a.favoriteChildIds.length} heart{a.favoriteChildIds.length === 1 ? '' : 's'}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        run(`pool-${a.id}`, async () => {
                          await updateAdventurePoolItem(family.id, a, { inPool: !inPool });
                          onNotice(
                            inPool
                              ? `Paused "${a.title}" from weekly pool.`
                              : `Returned "${a.title}" to weekly pool.`
                          );
                        })
                      }
                      className="text-xs text-[#1B6F50] underline underline-offset-2 cursor-pointer"
                    >
                      {inPool ? 'Pause' : 'Return to pool'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        run(`del-adv-${a.id}`, async () => {
                          await deleteAdventure(family.id, a.id);
                          onNotice(`Removed "${a.title}".`);
                        })
                      }
                      className="p-1 text-[#7A807A] hover:text-[#B8424D] cursor-pointer"
                      aria-label={`Delete ${a.title}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
};
