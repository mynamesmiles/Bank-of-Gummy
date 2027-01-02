import React, { useMemo, useState } from 'react';
import { Briefcase, CheckCircle2, Scale, ShoppingBag, Sparkles, UserCheck } from 'lucide-react';
import { approveJobAndPay, decideShopRequest, rejectJobOccurrence, updateConcernStatus } from '../lib/bankService';
import { formatShortDate } from '../lib/dates';
import { getHeroState } from '../lib/heroScore';
import { calculateJobPayout, describeRecurrence } from '../lib/jobsLogic';
import { normalizeShopCategory } from '../lib/stage4to7Logic';
import {
  Adventure,
  ChildProfile,
  FairnessConcern,
  Family,
  GummyJob,
  ParentSection,
  ShopRequest,
  SweetBoostType,
} from '../types';
import { BottomSheet, GummyCard, GummyTone } from './ui';

interface ParentHomeProps {
  family: Family;
  ownerId: string;
  activeParentName: string;
  activeChildren: ChildProfile[];
  submittedJobs: GummyJob[];
  pendingReqs: ShopRequest[];
  openConcerns: FairnessConcern[];
  adventures: Adventure[];
  weeklyAdventureWaiting: boolean;
  childMap: Map<string, ChildProfile>;
  busyKey: string | null;
  run: (key: string, fn: () => Promise<void>) => Promise<void>;
  onOpenTab: (tab: ParentSection) => void;
  onPreviewChild: (childId: string) => void;
  onNotice: (msg: string) => void;
}

type NeedItem =
  | {
      id: string;
      kind: 'job';
      title: string;
      subtitle: string;
      figure: string;
      tone: GummyTone;
      job: GummyJob;
      child: ChildProfile;
    }
  | {
      id: string;
      kind: 'shop';
      title: string;
      subtitle: string;
      figure: string;
      tone: GummyTone;
      req: ShopRequest;
      child: ChildProfile;
    }
  | {
      id: string;
      kind: 'concern';
      title: string;
      subtitle: string;
      figure: string;
      tone: GummyTone;
      concern: FairnessConcern;
      child?: ChildProfile;
    }
  | {
      id: string;
      kind: 'adventure';
      title: string;
      subtitle: string;
      figure: string;
      tone: GummyTone;
    };

export const ParentHome: React.FC<ParentHomeProps> = ({
  family,
  ownerId,
  activeParentName,
  activeChildren,
  submittedJobs,
  pendingReqs,
  openConcerns,
  adventures,
  weeklyAdventureWaiting,
  childMap,
  busyKey,
  run,
  onOpenTab,
  onPreviewChild,
  onNotice,
}) => {
  const [showAllNeeds, setShowAllNeeds] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Job review sheet state
  const [approvalBoosts, setApprovalBoosts] = useState<Record<string, { type: SweetBoostType; value: string }>>({});
  const [approvalOverrides, setApprovalOverrides] = useState<Record<string, string>>({});
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [allowRetry, setAllowRetry] = useState(true);

  // Shop review sheet state
  const [reqNotes, setReqNotes] = useState<Record<string, string>>({});
  const [reqPrices, setReqPrices] = useState<Record<string, string>>({});
  const [reqAltOpen, setReqAltOpen] = useState(false);
  const [altTitle, setAltTitle] = useState('');
  const [altPrice, setAltPrice] = useState('');
  const [altNote, setAltNote] = useState('');

  // Judge quick note state
  const [concernNotes, setConcernNotes] = useState<Record<string, string>>({});

  const needItems = useMemo<NeedItem[]>(() => {
    const items: NeedItem[] = [];

    for (const c of openConcerns) {
      const ch = childMap.get(c.childId);
      items.push({
        id: `concern_${c.id}`,
        kind: 'concern',
        title: c.title,
        subtitle: `${ch?.name || 'Child'} · ${c.initiatedBy === 'parent' ? 'Parent issue' : 'Child concern'}`,
        figure: c.status === 'child_responded' ? 'Replied' : 'Open',
        tone: 'judge',
        concern: c,
        child: ch,
      });
    }

    for (const job of submittedJobs) {
      const ch = childMap.get(job.childId);
      if (!ch) continue;
      const calc = calculateJobPayout({
        baseRewardCoins: job.rewardCoins,
        sweetBoostType: job.sweetBoostType || 'none',
        sweetBoostValue: Number(job.sweetBoostValue) || 0,
      });
      items.push({
        id: `job_${job.id}`,
        kind: 'job',
        title: job.title,
        subtitle: `${ch.name} · Job submitted`,
        figure: `+${calc.finalRewardCoins} ${family.currencyName}`,
        tone: 'banker',
        job,
        child: ch,
      });
    }

    for (const req of pendingReqs) {
      const ch = childMap.get(req.childId);
      if (!ch) continue;
      const price = req.deductedCoins ?? req.finalPriceCoins ?? req.quotedPriceCoins;
      items.push({
        id: `shop_${req.id}`,
        kind: 'shop',
        title: req.title,
        subtitle: `${ch.name} · ${req.shopItemId ? 'Shop purchase' : 'Custom wish'}`,
        figure: price > 0 ? `${price} ${family.currencyName}` : 'Free',
        tone: 'shop',
        req,
        child: ch,
      });
    }

    if (weeklyAdventureWaiting && family.weeklyAdventureOffer) {
      const offer = family.weeklyAdventureOffer;
      const ch = childMap.get(offer.childId);
      const chosenTitle =
        adventures.find((a) => a.id === offer.chosenAdventureId)?.title || 'Weekly Gummy Adventure';
      items.push({
        id: `adv_${offer.weekKey}`,
        kind: 'adventure',
        title: chosenTitle,
        subtitle: `${ch?.name || 'Child'} · Adventure chosen`,
        figure: 'Pick day',
        tone: 'shop',
      });
    }

    return items;
  }, [openConcerns, submittedJobs, pendingReqs, weeklyAdventureWaiting, family, childMap, adventures]);

  const visibleNeeds = showAllNeeds ? needItems : needItems.slice(0, 3);
  const selectedItem = needItems.find((i) => i.id === selectedId) || null;

  const openSheet = (id: string) => {
    setRejectOpen(false);
    setRejectReason('');
    setAllowRetry(true);
    setReqAltOpen(false);
    setAltTitle('');
    setAltPrice('');
    setAltNote('');
    setSelectedId(id);
  };

  const renderNeedIcon = (kind: NeedItem['kind']) => {
    if (kind === 'job') return <Briefcase className="w-5 h-5" />;
    if (kind === 'shop') return <ShoppingBag className="w-5 h-5" />;
    if (kind === 'concern') return <Scale className="w-5 h-5" />;
    return <Sparkles className="w-5 h-5" />;
  };

  return (
    <div className="space-y-6">
      {/* 1. Needs you */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-2xl font-semibold text-[#1F2320]">Needs you</h2>
          <span className="text-xs font-medium text-[#5B615C] tabular-nums">
            {needItems.length === 0 ? 'All caught up' : `${needItems.length} waiting`}
          </span>
        </div>

        {needItems.length === 0 ? (
          <GummyCard
            icon={<CheckCircle2 className="w-5 h-5" />}
            title="All caught up"
            subtitle="No jobs, shop requests, adventures or Judge cases waiting"
            tone="banker"
          />
        ) : (
          <div className="space-y-2">
            {visibleNeeds.map((item) => (
              <GummyCard
                key={item.id}
                icon={renderNeedIcon(item.kind)}
                title={item.title}
                subtitle={item.subtitle}
                statusOrFigure={item.figure}
                tone={item.tone}
                action={{
                  label: 'Review',
                  onClick: () => openSheet(item.id),
                }}
              />
            ))}

            {needItems.length > 3 && (
              <button
                type="button"
                onClick={() => setShowAllNeeds((prev) => !prev)}
                className="w-full min-h-[44px] rounded-2xl border border-[#E5E1D8] bg-white text-sm font-semibold text-[#0F5E59] hover:bg-[#F3F1EC] cursor-pointer"
              >
                {showAllNeeds ? 'Show fewer' : `Show all (${needItems.length})`}
              </button>
            )}
          </div>
        )}
      </section>

      {/* 2. Children summary */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-xl font-semibold text-[#1F2320]">Children</h2>
          {activeChildren.length === 0 && (
            <button
              type="button"
              onClick={() => onOpenTab('family')}
              className="text-xs font-semibold text-[#0F5E59] underline underline-offset-2 cursor-pointer"
            >
              Add child in Family
            </button>
          )}
        </div>

        {activeChildren.length === 0 ? (
          <GummyCard
            icon={<UserCheck className="w-5 h-5" />}
            title="Add your first child"
            subtitle="Open Family settings to add a child profile and PIN"
            tone="banker"
            action={{
              label: 'Family settings',
              onClick: () => onOpenTab('family'),
            }}
          />
        ) : (
          <div className="grid sm:grid-cols-2 gap-3">
            {activeChildren.map((ch) => {
              const hero = getHeroState(ch);
              return (
                <GummyCard
                  key={ch.id}
                  icon={
                    <span className="text-base font-bold">
                      {ch.name.charAt(0).toUpperCase()}
                    </span>
                  }
                  title={ch.name}
                  subtitle={`Level ${hero.level} ${hero.name}`}
                  statusOrFigure={`${ch.coinBalance} ${family.currencyName}`}
                  tone="banker"
                  action={{
                    label: 'Preview',
                    variant: 'secondary',
                    onClick: () => onPreviewChild(ch.id),
                  }}
                />
              );
            })}
          </div>
        )}
      </section>

      {/* Review Bottom Sheet */}
      <BottomSheet
        open={selectedItem !== null}
        onClose={() => setSelectedId(null)}
        title={selectedItem?.title || ''}
        subtitle={selectedItem?.subtitle}
      >
        {selectedItem?.kind === 'job' && (() => {
          const { job, child } = selectedItem;
          const boostState = approvalBoosts[job.id] ?? {
            type: job.sweetBoostType || 'none',
            value: String(job.sweetBoostValue || 5),
          };
          const overrideRaw = approvalOverrides[job.id];
          const hasOverride = overrideRaw !== undefined && overrideRaw.trim() !== '';
          const calc = calculateJobPayout({
            baseRewardCoins: job.rewardCoins,
            sweetBoostType: boostState.type,
            sweetBoostValue: Number(boostState.value) || 0,
            overrideRewardCoins: hasOverride ? Number(overrideRaw) : null,
          });

          return (
            <div className="space-y-4">
              <div className="space-y-1 text-sm text-[#5B615C]">
                {job.description && <p className="text-[#1F2320]">{job.description}</p>}
                <p className="text-xs tabular-nums">
                  {describeRecurrence(job)}
                  {job.dueDate ? ` · Due ${formatShortDate(job.dueDate)}` : ''}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="block">
                  <span className="block text-xs font-medium text-[#5B615C] mb-1">Sweet Boost</span>
                  <select
                    value={boostState.type}
                    onChange={(e) =>
                      setApprovalBoosts((prev) => ({
                        ...prev,
                        [job.id]: {
                          type: e.target.value as SweetBoostType,
                          value: boostState.value,
                        },
                      }))
                    }
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-[#D4CEC2] bg-white text-sm"
                  >
                    <option value="none">No Sweet Boost</option>
                    <option value="double">Double reward (2×)</option>
                    <option value="fixed">Extra bonus (+Coins)</option>
                  </select>
                </label>

                {boostState.type === 'fixed' ? (
                  <label className="block">
                    <span className="block text-xs font-medium text-[#5B615C] mb-1">Bonus Coins</span>
                    <input
                      type="number"
                      min={0}
                      max={100000}
                      value={boostState.value}
                      onChange={(e) =>
                        setApprovalBoosts((prev) => ({
                          ...prev,
                          [job.id]: { type: 'fixed', value: e.target.value },
                        }))
                      }
                      className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-[#D4CEC2] text-sm tabular-nums"
                    />
                  </label>
                ) : (
                  <label className="block">
                    <span className="block text-xs font-medium text-[#5B615C] mb-1">
                      Final Coins ({calc.calculatedRewardCoins})
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={1000000}
                      value={overrideRaw ?? ''}
                      onChange={(e) =>
                        setApprovalOverrides((prev) => ({ ...prev, [job.id]: e.target.value }))
                      }
                      placeholder={String(calc.calculatedRewardCoins)}
                      className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-[#D4CEC2] text-sm tabular-nums"
                    />
                  </label>
                )}
              </div>

              {rejectOpen && (
                <div className="space-y-2 pt-2 border-t border-[#E5E1D8]">
                  <input
                    type="text"
                    maxLength={200}
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder="Optional short reason"
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-[#D4CEC2] text-sm"
                  />
                  <label className="inline-flex items-center gap-2 text-xs text-[#5B615C] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowRetry}
                      onChange={(e) => setAllowRetry(e.target.checked)}
                      className="rounded border-[#D4CEC2]"
                    />
                    Let {child.name} try again
                  </label>
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-2 border-t border-[#E5E1D8]">
                {!rejectOpen ? (
                  <>
                    <button
                      type="button"
                      disabled={busyKey === job.id}
                      onClick={() => setRejectOpen(true)}
                      className="flex-1 min-h-[44px] px-4 rounded-2xl border border-[#D4CEC2] text-sm font-semibold text-[#5B615C] hover:text-[#B8424D] cursor-pointer"
                    >
                      Reject
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === job.id}
                      onClick={() =>
                        void run(job.id, async () => {
                          const res = await approveJobAndPay(family.id, ownerId, job, child, {
                            authorizedBy: activeParentName,
                            sweetBoostType: boostState.type,
                            sweetBoostValue:
                              boostState.type === 'fixed' ? Number(boostState.value) || 0 : 0,
                            overrideRewardCoins: hasOverride ? Number(overrideRaw) : null,
                          });
                          setSelectedId(null);
                          onNotice(
                            res.totalReward > 0
                              ? `Approved! Paid ${child.name} ${res.totalReward} ${family.currencyName}.`
                              : `Approved "${job.title}" with 0 ${family.currencyName}.`
                          );
                        })
                      }
                      className="flex-1 min-h-[44px] px-4 rounded-2xl bg-[#0F5E59] hover:bg-[#0A433F] text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
                    >
                      Approve (+{calc.finalRewardCoins})
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={busyKey === job.id}
                      onClick={() => setRejectOpen(false)}
                      className="flex-1 min-h-[44px] px-4 rounded-2xl border border-[#D4CEC2] text-sm font-semibold text-[#5B615C] cursor-pointer"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === job.id}
                      onClick={() =>
                        void run(job.id, async () => {
                          await rejectJobOccurrence(family.id, job.id, rejectReason, allowRetry);
                          setSelectedId(null);
                          onNotice(
                            allowRetry
                              ? `Sent "${job.title}" back so ${child.name} can try again.`
                              : `Marked "${job.title}" not approved (no Coins paid).`
                          );
                        })
                      }
                      className="flex-1 min-h-[44px] px-4 rounded-2xl bg-[#B8424D] hover:bg-[#8F2D37] text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
                    >
                      Confirm reject
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })()}

        {selectedItem?.kind === 'shop' && (() => {
          const { req, child } = selectedItem;
          const priceInput = reqPrices[req.id] ?? String(req.quotedPriceCoins);
          const noteInput = reqNotes[req.id] ?? '';
          const alreadyDeducted = req.deductedCoins ?? 0;
          const altPayload =
            reqAltOpen && altTitle.trim()
              ? {
                  title: altTitle.trim(),
                  priceCoins:
                    altPrice.trim() !== '' ? Math.max(0, Math.round(Number(altPrice) || 0)) : undefined,
                  note: altNote.trim(),
                }
              : undefined;

          return (
            <div className="space-y-4">
              <div className="text-sm text-[#5B615C] space-y-1">
                <p className="tabular-nums">
                  {child.name} has {child.coinBalance} {family.currencyName} ·{' '}
                  {normalizeShopCategory(req.category)}
                </p>
                {typeof req.originalPriceCoins === 'number' &&
                  req.shopItemId &&
                  req.originalPriceCoins > 0 && (
                    <p className="tabular-nums text-xs">
                      Original {req.originalPriceCoins} · Discount -{req.discountCoins ?? 0} · Final{' '}
                      <strong className="text-[#1F2320]">
                        {req.finalPriceCoins ?? alreadyDeducted}
                      </strong>{' '}
                      {family.currencyName}
                    </p>
                  )}
                {req.wishNote && <p className="text-[#1F2320] pt-1">“{req.wishNote}”</p>}
              </div>

              <div className="grid sm:grid-cols-3 gap-2">
                <input
                  type="number"
                  min={0}
                  max={100000}
                  disabled={alreadyDeducted > 0}
                  value={alreadyDeducted > 0 ? String(alreadyDeducted) : priceInput}
                  onChange={(e) => setReqPrices((p) => ({ ...p, [req.id]: e.target.value }))}
                  placeholder="Coins"
                  className="min-h-[44px] px-3 py-2 rounded-xl border border-[#D4CEC2] text-sm tabular-nums disabled:bg-[#F3F1EC]"
                />
                <input
                  type="text"
                  maxLength={200}
                  value={noteInput}
                  onChange={(e) => setReqNotes((p) => ({ ...p, [req.id]: e.target.value }))}
                  placeholder="Optional note"
                  className="sm:col-span-2 min-h-[44px] px-3 py-2 rounded-xl border border-[#D4CEC2] text-sm"
                />
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setReqAltOpen((v) => !v)}
                  className="text-xs font-medium text-[#5B615C] underline underline-offset-2 cursor-pointer"
                >
                  {reqAltOpen ? 'Hide alternative' : 'Offer alternative instead'}
                </button>
                {reqAltOpen && (
                  <div className="grid sm:grid-cols-3 gap-2 mt-2 pt-2 border-t border-[#E5E1D8]">
                    <input
                      type="text"
                      maxLength={80}
                      value={altTitle}
                      onChange={(e) => setAltTitle(e.target.value)}
                      placeholder="Alternative reward"
                      className="sm:col-span-2 min-h-[44px] px-3 py-2 rounded-xl border border-[#D4CEC2] text-sm"
                    />
                    <input
                      type="number"
                      min={0}
                      max={100000}
                      value={altPrice}
                      onChange={(e) => setAltPrice(e.target.value)}
                      placeholder="Coins"
                      className="min-h-[44px] px-3 py-2 rounded-xl border border-[#D4CEC2] text-sm tabular-nums"
                    />
                    <input
                      type="text"
                      maxLength={200}
                      value={altNote}
                      onChange={(e) => setAltNote(e.target.value)}
                      placeholder="Note about alternative"
                      className="sm:col-span-3 min-h-[44px] px-3 py-2 rounded-xl border border-[#D4CEC2] text-sm"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#E5E1D8]">
                <button
                  type="button"
                  disabled={busyKey === req.id}
                  onClick={() =>
                    void run(req.id, async () => {
                      const res = await decideShopRequest(
                        family.id,
                        ownerId,
                        req,
                        child,
                        'cancelled',
                        noteInput,
                        undefined,
                        activeParentName,
                        altPayload
                      );
                      setSelectedId(null);
                      onNotice(
                        res.refundedCoins > 0
                          ? `Cancelled "${req.title}" and refunded +${res.refundedCoins} ${family.currencyName} to ${child.name}.`
                          : `Cancelled "${req.title}".`
                      );
                    })
                  }
                  className="min-h-[44px] px-3 rounded-2xl border border-[#D4CEC2] text-xs sm:text-sm font-semibold text-[#5B615C] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busyKey === req.id}
                  onClick={() =>
                    void run(req.id, async () => {
                      const res = await decideShopRequest(
                        family.id,
                        ownerId,
                        req,
                        child,
                        'declined',
                        noteInput,
                        undefined,
                        activeParentName,
                        altPayload
                      );
                      setSelectedId(null);
                      onNotice(
                        res.refundedCoins > 0
                          ? `Declined "${req.title}" and refunded +${res.refundedCoins} ${family.currencyName} to ${child.name}.`
                          : `Declined "${req.title}".`
                      );
                    })
                  }
                  className="min-h-[44px] px-3 rounded-2xl border border-[#D4CEC2] text-xs sm:text-sm font-semibold text-[#B8424D] cursor-pointer"
                >
                  Decline
                </button>
                <button
                  type="button"
                  disabled={busyKey === req.id}
                  onClick={() =>
                    void run(req.id, async () => {
                      const price = Math.max(0, Math.round(Number(priceInput) || 0));
                      await decideShopRequest(
                        family.id,
                        ownerId,
                        req,
                        child,
                        'approved',
                        noteInput,
                        price,
                        activeParentName,
                        altPayload
                      );
                      setSelectedId(null);
                      onNotice(`Approved "${req.title}" for ${child.name}.`);
                    })
                  }
                  className="min-h-[44px] px-3 rounded-2xl bg-[#B8424D] hover:bg-[#8F2D37] text-white text-xs sm:text-sm font-semibold cursor-pointer"
                >
                  Approve
                </button>
              </div>
            </div>
          );
        })()}

        {selectedItem?.kind === 'concern' && (() => {
          const { concern } = selectedItem;
          const noteVal = concernNotes[concern.id] ?? concern.resolutionNote;
          return (
            <div className="space-y-4">
              <p className="text-sm text-[#1F2320]">{concern.details}</p>
              {concern.childResponse && (
                <p className="text-xs text-[#1F2320] bg-[#F3F1EC] rounded-xl px-3 py-2">
                  Child’s reply: “{concern.childResponse}”
                </p>
              )}
              <input
                type="text"
                maxLength={300}
                value={noteVal}
                onChange={(e) => setConcernNotes((p) => ({ ...p, [concern.id]: e.target.value }))}
                placeholder="Optional note or decide in Judge"
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-[#D4CEC2] text-sm"
              />
              <div className="flex flex-wrap gap-2 pt-2 border-t border-[#E5E1D8]">
                {concern.status === 'open' && (
                  <button
                    type="button"
                    disabled={busyKey === concern.id}
                    onClick={() =>
                      void run(concern.id, async () => {
                        await updateConcernStatus(
                          family.id,
                          concern,
                          'heard',
                          noteVal,
                          activeParentName
                        );
                        setSelectedId(null);
                        onNotice('Marked case as listened to.');
                      })
                    }
                    className="flex-1 min-h-[44px] px-4 rounded-2xl border border-[#5B3266] text-sm font-semibold text-[#5B3266] cursor-pointer"
                  >
                    Mark heard
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId(null);
                    onOpenTab('goodness');
                  }}
                  className="flex-1 min-h-[44px] px-4 rounded-2xl bg-[#5B3266] hover:bg-[#41214A] text-white text-sm font-semibold cursor-pointer"
                >
                  Open in Judge
                </button>
              </div>
            </div>
          );
        })()}

        {selectedItem?.kind === 'adventure' && (
          <div className="space-y-4">
            <p className="text-sm text-[#1F2320]">
              Confirm a suitable day for this weekly Gummy Adventure to add it as a Family Promise.
            </p>
            <button
              type="button"
              onClick={() => {
                setSelectedId(null);
                onOpenTab('shop');
              }}
              className="w-full min-h-[44px] rounded-2xl bg-[#B8424D] hover:bg-[#8F2D37] text-white text-sm font-semibold cursor-pointer"
            >
              Confirm day in Shop
            </button>
          </div>
        )}
      </BottomSheet>
    </div>
  );
};
