import React, { useState } from 'react';
import { Copy, Trash2 } from 'lucide-react';
import {
  addChild,
  adjustCoins,
  approveJobAndPay,
  createAdventure,
  createBill,
  createCommitment,
  createJob,
  createShopItem,
  decideShopRequest,
  delegateJob,
  deleteAdventure,
  deleteBill,
  deleteChild,
  deleteCommitment,
  deleteJob,
  deleteShopItem,
  duplicateJob,
  payAllowance,
  recordGoodnessEvent,
  setAdventureStatus,
  setJobStatus,
  toggleBillActive,
  toggleShopItemActive,
  updateCommitmentStatus,
  updateConcernStatus,
  updateFamilySettings,
} from '../lib/bankService';
import { addDaysIso, AVATAR_SWATCHES, formatShortDate, todayIso } from '../lib/dates';
import { applyJobBonus, getGoodnessBenefits } from '../lib/goodness';
import {
  Adventure,
  AllowanceDay,
  AvatarColor,
  BillCadence,
  ChildProfile,
  Commitment,
  FairnessConcern,
  Family,
  GoodnessCategory,
  GummyJob,
  MiniBill,
  ShopCategory,
  ShopItem,
  ShopRequest,
} from '../types';

interface ParentConsoleProps {
  family: Family;
  ownerId: string;
  childrenList: ChildProfile[];
  jobs: GummyJob[];
  bills: MiniBill[];
  shopItems: ShopItem[];
  shopRequests: ShopRequest[];
  adventures: Adventure[];
  commitments: Commitment[];
  concerns: FairnessConcern[];
  unlocked: boolean;
  onUnlock: () => void;
  onNotice: (msg: string) => void;
}

type ParentTab = 'decisions' | 'jobs' | 'shop' | 'goodness' | 'family';

const ALLOWANCE_DAYS: AllowanceDay[] = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];
const SHOP_CATEGORIES: ShopCategory[] = ['Toy', 'Treat', 'Experience', 'Family Time'];
const AVATAR_COLORS: AvatarColor[] = ['emerald', 'coral', 'indigo', 'amber', 'teal', 'plum'];
const GOODNESS_CATS: GoodnessCategory[] = [
  'Kindness',
  'Honesty',
  'Helpfulness',
  'Responsibility',
  'Consequence',
];

export const ParentConsole: React.FC<ParentConsoleProps> = ({
  family,
  ownerId,
  childrenList,
  jobs,
  bills,
  shopItems,
  shopRequests,
  adventures,
  commitments,
  concerns,
  unlocked,
  onUnlock,
  onNotice,
}) => {
  const [pinAttempt, setPinAttempt] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [tab, setTab] = useState<ParentTab>('decisions');
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Decisions notes/prices
  const [reqNotes, setReqNotes] = useState<Record<string, string>>({});
  const [reqPrices, setReqPrices] = useState<Record<string, string>>({});
  const [concernNotes, setConcernNotes] = useState<Record<string, string>>({});

  // Jobs form
  const [jobChildId, setJobChildId] = useState(childrenList[0]?.id || '');
  const [jobTitle, setJobTitle] = useState('');
  const [jobDesc, setJobDesc] = useState('');
  const [jobReward, setJobReward] = useState('10');
  const [jobDue, setJobDue] = useState(addDaysIso(todayIso(), 1));

  // Bills form
  const [billChildId, setBillChildId] = useState(childrenList[0]?.id || '');
  const [billTitle, setBillTitle] = useState('');
  const [billAmount, setBillAmount] = useState('5');
  const [billCadence, setBillCadence] = useState<BillCadence>('Weekly');
  const [billDue, setBillDue] = useState(addDaysIso(todayIso(), 7));

  // Shop form
  const [itemTitle, setItemTitle] = useState('');
  const [itemDesc, setItemDesc] = useState('');
  const [itemCat, setItemCat] = useState<ShopCategory>('Treat');
  const [itemPrice, setItemPrice] = useState('25');

  // Adventure form
  const [advTitle, setAdvTitle] = useState('');
  const [advDesc, setAdvDesc] = useState('');
  const [advDate, setAdvDate] = useState(addDaysIso(todayIso(), 3));

  // Goodness form
  const [goodChildId, setGoodChildId] = useState(childrenList[0]?.id || '');
  const [goodCat, setGoodCat] = useState<GoodnessCategory>('Kindness');
  const [goodDelta, setGoodDelta] = useState('5');
  const [goodTitle, setGoodTitle] = useState('');
  const [goodNote, setGoodNote] = useState('');

  // Commitment form
  const [comChildId, setComChildId] = useState(childrenList[0]?.id || '');
  const [comBy, setComBy] = useState<'parent' | 'child'>('parent');
  const [comTitle, setComTitle] = useState('');
  const [comDue, setComDue] = useState(addDaysIso(todayIso(), 3));

  // Coin Adjustment form
  const [adjChildId, setAdjChildId] = useState(childrenList[0]?.id || '');
  const [adjDelta, setAdjDelta] = useState('5');
  const [adjTitle, setAdjTitle] = useState('');

  // Add Child form
  const [newChildName, setNewChildName] = useState('');
  const [newChildAge, setNewChildAge] = useState('8');
  const [newChildColor, setNewChildColor] = useState<AvatarColor>('emerald');
  const [newChildAllowance, setNewChildAllowance] = useState('10');
  const [newChildDay, setNewChildDay] = useState<AllowanceDay>('Sunday');
  const [newChildCoins, setNewChildCoins] = useState('10');

  // Family Settings form
  const [famName, setFamName] = useState(family.name);
  const [famParent, setFamParent] = useState(family.parentDisplayName);
  const [famCurrency, setFamCurrency] = useState(family.currencyName);
  const [famPin, setFamPin] = useState(family.parentPin);

  const childMap = new Map(childrenList.map((c) => [c.id, c]));
  const firstChildId = childrenList[0]?.id || '';

  const needsPin = Boolean(family.parentPin) && !unlocked;
  if (needsPin) {
    return (
      <div className="max-w-md mx-auto bg-white border border-[#E5E1D8] rounded-2xl p-8 text-center">
        <h1 className="font-display text-2xl font-semibold text-[#1F2320] mb-2">
          Parent desk lock
        </h1>
        <p className="text-sm text-[#5B615C] mb-6">
          Enter your family’s parent PIN to manage allowances, jobs, rewards, and Judge decisions.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (pinAttempt === family.parentPin) {
              setPinError(null);
              setPinAttempt('');
              onUnlock();
            } else {
              setPinError('That PIN did not match.');
            }
          }}
          className="space-y-4"
        >
          <input
            type="password"
            inputMode="numeric"
            maxLength={6}
            value={pinAttempt}
            onChange={(e) => setPinAttempt(e.target.value.replace(/\D/g, ''))}
            placeholder="PIN"
            className="w-full px-4 py-2.5 rounded-lg border border-[#D4CEC2] text-center font-mono text-lg tracking-widest focus:outline-none focus:border-[#1B6F50]"
            autoFocus
          />
          {pinError && <p className="text-xs text-[#B8424D]">{pinError}</p>}
          <button
            type="submit"
            className="w-full px-4 py-2.5 rounded-lg bg-[#1B6F50] text-white text-sm font-semibold hover:bg-[#13523B] cursor-pointer"
          >
            Unlock parent desk
          </button>
        </form>
      </div>
    );
  }

  const submittedJobs = jobs.filter((j) => j.status === 'submitted');
  const pendingReqs = shopRequests.filter((r) => r.status === 'pending');
  const openConcerns = concerns.filter((c) => c.status !== 'resolved');
  const decisionCount = submittedJobs.length + pendingReqs.length + openConcerns.length;

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusyKey(key);
    setActionError(null);
    try {
      await fn();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E5E1D8] pb-5">
        <div>
          <p className="text-xs font-medium text-[#5B615C] mb-1">Parent dashboard</p>
          <h1 className="font-display text-3xl font-semibold text-[#1F2320]">
            {family.name}
          </h1>
          <p className="text-sm text-[#5B615C] mt-1">
            Manage allowances, Gummy Jobs, Mini-Bills, Shop rewards, Goodness, and Judge decisions.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F3F1EC] rounded-xl">
          {(
            [
              ['decisions', `Decisions (${decisionCount})`],
              ['jobs', 'Jobs & Bills'],
              ['shop', 'Shop & Adventures'],
              ['goodness', 'Goodness & Judge'],
              ['family', 'Family'],
            ] as [ParentTab, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === key
                  ? 'bg-white text-[#1F2320] shadow-xs'
                  : 'text-[#5B615C] hover:text-[#1F2320]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {actionError && (
        <p className="text-sm text-[#B8424D] bg-[#FCECEE] border border-[#B8424D]/20 rounded-lg px-4 py-2.5" role="alert">
          {actionError}
        </p>
      )}

      {/* DECISIONS QUEUE */}
      {tab === 'decisions' && (
        <div className="space-y-6">
          {/* Jobs awaiting check */}
          <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6">
            <h2 className="font-display text-xl font-semibold text-[#1F2320] mb-4">
              Jobs awaiting check
            </h2>
            {submittedJobs.length === 0 ? (
              <p className="text-sm text-[#5B615C]">All caught up — no submitted jobs waiting.</p>
            ) : (
              <ul className="divide-y divide-[#E5E1D8]">
                {submittedJobs.map((job) => {
                  const ch = childMap.get(job.childId);
                  if (!ch) return null;
                  const calc = applyJobBonus(job.rewardCoins, ch.goodnessScore);
                  return (
                    <li key={job.id} className="py-4 flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <p className="text-sm font-semibold text-[#1F2320]">
                          {job.title}
                        </p>
                        <p className="text-xs text-[#5B615C] mt-0.5 tabular-nums">
                          {ch.name}
                          <span aria-hidden="true"> · </span>
                          Pays {calc.totalReward} coins
                          {calc.bonusCoins > 0 ? ` (${job.rewardCoins} + ${calc.bonusCoins} Goodness)` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busyKey === job.id}
                          onClick={() =>
                            run(job.id, async () => {
                              await setJobStatus(family.id, job.id, 'returned');
                              onNotice(`Asked ${ch.name} to double-check "${job.title}".`);
                            })
                          }
                          className="px-3 py-1.5 rounded-lg border border-[#D4CEC2] text-xs font-medium text-[#5B615C] hover:text-[#1F2320] cursor-pointer"
                        >
                          Return
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === job.id}
                          onClick={() =>
                            run(job.id, async () => {
                              const res = await approveJobAndPay(family.id, ownerId, job, ch);
                              onNotice(`Approved! Paid ${ch.name} ${res.totalReward} ${family.currencyName}.`);
                            })
                          }
                          className="px-3.5 py-1.5 rounded-lg bg-[#1B6F50] text-white text-xs font-semibold hover:bg-[#13523B] cursor-pointer"
                        >
                          Approve & pay
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Shop & Wish requests */}
          <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6">
            <h2 className="font-display text-xl font-semibold text-[#1F2320] mb-4">
              Shop & wish requests
            </h2>
            {pendingReqs.length === 0 ? (
              <p className="text-sm text-[#5B615C]">No pending purchase or wish requests.</p>
            ) : (
              <ul className="divide-y divide-[#E5E1D8]">
                {pendingReqs.map((req) => {
                  const ch = childMap.get(req.childId);
                  if (!ch) return null;
                  const priceInput = reqPrices[req.id] ?? String(req.quotedPriceCoins);
                  const noteInput = reqNotes[req.id] ?? '';
                  return (
                    <li key={req.id} className="py-4 space-y-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-[#1F2320]">{req.title}</p>
                          <p className="text-xs text-[#5B615C] tabular-nums">
                            {ch.name} (has {ch.coinBalance} coins) · {req.category}
                            {req.discountPercent > 0 ? ` · ${req.discountPercent}% Goodness discount` : ''}
                          </p>
                          {req.wishNote && (
                            <p className="text-xs text-[#7A807A] mt-1">“{req.wishNote}”</p>
                          )}
                        </div>
                      </div>
                      <div className="grid sm:grid-cols-12 gap-2.5 items-center">
                        <input
                          type="number"
                          min={0}
                          max={100000}
                          value={priceInput}
                          onChange={(e) =>
                            setReqPrices((p) => ({ ...p, [req.id]: e.target.value }))
                          }
                          placeholder="Coins"
                          className="sm:col-span-2 px-3 py-1.5 rounded-lg border border-[#D4CEC2] text-xs tabular-nums"
                        />
                        <input
                          type="text"
                          maxLength={200}
                          value={noteInput}
                          onChange={(e) =>
                            setReqNotes((p) => ({ ...p, [req.id]: e.target.value }))
                          }
                          placeholder="Short note (optional)"
                          className="sm:col-span-6 px-3 py-1.5 rounded-lg border border-[#D4CEC2] text-xs"
                        />
                        <div className="sm:col-span-4 flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={busyKey === req.id}
                            onClick={() =>
                              run(req.id, async () => {
                                await decideShopRequest(
                                  family.id,
                                  ownerId,
                                  req,
                                  ch,
                                  'declined',
                                  noteInput
                                );
                                onNotice(`Declined "${req.title}".`);
                              })
                            }
                            className="px-3 py-1.5 rounded-lg border border-[#D4CEC2] text-xs font-medium text-[#5B615C] hover:text-[#B8424D] cursor-pointer"
                          >
                            Decline
                          </button>
                          <button
                            type="button"
                            disabled={busyKey === req.id}
                            onClick={() =>
                              run(req.id, async () => {
                                const price = Math.max(0, Math.round(Number(priceInput) || 0));
                                await decideShopRequest(
                                  family.id,
                                  ownerId,
                                  req,
                                  ch,
                                  'approved',
                                  noteInput,
                                  price
                                );
                                onNotice(`Approved "${req.title}" for ${ch.name}.`);
                              })
                            }
                            className="px-3.5 py-1.5 rounded-lg bg-[#B8424D] text-white text-xs font-semibold hover:bg-[#93303A] cursor-pointer"
                          >
                            Approve
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Judge Concerns */}
          <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6">
            <h2 className="font-display text-xl font-semibold text-[#1F2320] mb-4">
              Open fairness concerns
            </h2>
            {openConcerns.length === 0 ? (
              <p className="text-sm text-[#5B615C]">No open concerns with the Gummy Judge.</p>
            ) : (
              <ul className="divide-y divide-[#E5E1D8]">
                {openConcerns.map((c) => {
                  const ch = childMap.get(c.childId);
                  const noteVal = concernNotes[c.id] ?? c.resolutionNote;
                  return (
                    <li key={c.id} className="py-4 space-y-2.5">
                      <div>
                        <p className="text-sm font-semibold text-[#1F2320]">{c.title}</p>
                        <p className="text-xs text-[#3C4D7E] mt-0.5">
                          {ch?.name || 'Child'} · {c.kind} · {c.status}
                        </p>
                        <p className="text-sm text-[#5B615C] mt-1">{c.details}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          maxLength={300}
                          value={noteVal}
                          onChange={(e) =>
                            setConcernNotes((p) => ({ ...p, [c.id]: e.target.value }))
                          }
                          placeholder="Write a thoughtful response..."
                          className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-[#D4CEC2] text-xs"
                        />
                        {c.status === 'open' && (
                          <button
                            type="button"
                            onClick={() =>
                              run(c.id, async () => {
                                await updateConcernStatus(family.id, c, 'heard', noteVal);
                                onNotice('Marked concern as listened to.');
                              })
                            }
                            className="px-3 py-1.5 rounded-lg border border-[#3C4D7E] text-[#3C4D7E] text-xs font-medium cursor-pointer"
                          >
                            Mark heard
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            run(c.id, async () => {
                              await updateConcernStatus(family.id, c, 'resolved', noteVal);
                              onNotice('Concern resolved.');
                            })
                          }
                          className="px-3.5 py-1.5 rounded-lg bg-[#3C4D7E] text-white text-xs font-semibold hover:bg-[#2B3860] cursor-pointer"
                        >
                          Resolve
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}

      {/* JOBS & BILLS */}
      {tab === 'jobs' && (
        <div className="space-y-6">
          {/* Quick Pocket Money Row */}
          <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6">
            <h2 className="font-display text-xl font-semibold text-[#1F2320] mb-4">
              Pocket money
            </h2>
            {childrenList.length === 0 ? (
              <p className="text-sm text-[#5B615C]">Add a child in the Family tab first.</p>
            ) : (
              <ul className="divide-y divide-[#E5E1D8]">
                {childrenList.map((ch) => (
                  <li key={ch.id} className="py-3 flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-semibold text-[#1F2320]">{ch.name}</p>
                      <p className="text-xs text-[#5B615C] tabular-nums">
                        Balance: {ch.coinBalance} · Allowance: {ch.allowanceAmount} every {ch.allowanceDay} · Next {formatShortDate(ch.nextAllowanceDate)}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busyKey === `allow-${ch.id}` || ch.allowanceAmount <= 0}
                      onClick={() =>
                        run(`allow-${ch.id}`, async () => {
                          await payAllowance(family.id, ownerId, ch);
                          onNotice(`Paid ${ch.allowanceAmount} ${family.currencyName} to ${ch.name}.`);
                        })
                      }
                      className="px-3.5 py-1.5 rounded-lg bg-[#1B6F50] text-white text-xs font-semibold hover:bg-[#13523B] disabled:opacity-50 cursor-pointer"
                    >
                      Pay allowance ({ch.allowanceAmount})
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div className="grid lg:grid-cols-12 gap-6 items-start">
            {/* Add Gummy Job */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const targetChild = jobChildId || firstChildId;
                if (!targetChild || !jobTitle.trim()) return;
                void run('add-job', async () => {
                  await createJob(family.id, ownerId, {
                    childId: targetChild,
                    title: jobTitle,
                    description: jobDesc,
                    rewardCoins: Number(jobReward) || 0,
                    dueDate: jobDue,
                  });
                  setJobTitle('');
                  setJobDesc('');
                  onNotice('Created Gummy Job.');
                });
              }}
              className="lg:col-span-5 bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-3.5"
            >
              <h2 className="font-display text-xl font-semibold text-[#1F2320]">Create Gummy Job</h2>
              <select
                value={jobChildId || firstChildId}
                onChange={(e) => setJobChildId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
              >
                {childrenList.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                maxLength={80}
                required
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                placeholder="Job title (e.g. Empty dishwasher)"
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
              />
              <input
                type="text"
                maxLength={240}
                value={jobDesc}
                onChange={(e) => setJobDesc(e.target.value)}
                placeholder="Short helpful note (optional)"
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="number"
                  min={0}
                  max={100000}
                  value={jobReward}
                  onChange={(e) => setJobReward(e.target.value)}
                  placeholder="Reward coins"
                  className="px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm tabular-nums"
                />
                <input
                  type="date"
                  value={jobDue}
                  onChange={(e) => setJobDue(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm tabular-nums"
                />
              </div>
              <button
                type="submit"
                disabled={busyKey === 'add-job' || childrenList.length === 0}
                className="w-full px-4 py-2.5 rounded-lg bg-[#1B6F50] text-white text-sm font-semibold hover:bg-[#13523B] cursor-pointer"
              >
                Add job
              </button>
            </form>

            {/* Jobs List with Duplicate & Delegate */}
            <section className="lg:col-span-7 bg-white border border-[#E5E1D8] rounded-2xl p-6">
              <h2 className="font-display text-xl font-semibold text-[#1F2320] mb-4">
                All Gummy Jobs
              </h2>
              {jobs.length === 0 ? (
                <p className="text-sm text-[#5B615C]">No jobs created yet.</p>
              ) : (
                <ul className="divide-y divide-[#E5E1D8]">
                  {jobs.map((job) => {
                    const owner = childMap.get(job.childId);
                    const others = childrenList.filter((c) => c.id !== job.childId);
                    return (
                      <li key={job.id} className="py-3.5 space-y-2">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="text-sm font-semibold text-[#1F2320]">{job.title}</p>
                            <p className="text-xs text-[#5B615C] tabular-nums">
                              {owner?.name || 'Child'} · {job.rewardCoins} coins · Due {formatShortDate(job.dueDate)} · {job.status}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => deleteJob(family.id, job.id)}
                            aria-label={`Delete ${job.title}`}
                            className="p-1.5 text-[#7A807A] hover:text-[#B8424D] cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        {job.status !== 'approved' && others.length > 0 && (
                          <div className="flex flex-wrap items-center gap-3 text-xs text-[#5B615C]">
                            <button
                              type="button"
                              onClick={() =>
                                run(`dup-${job.id}`, async () => {
                                  await duplicateJob(family.id, ownerId, job, others[0].id);
                                  onNotice(`Duplicated "${job.title}" for ${others[0].name}.`);
                                })
                              }
                              className="inline-flex items-center gap-1 hover:text-[#1F2320] underline underline-offset-2 cursor-pointer"
                            >
                              <Copy className="w-3 h-3" />
                              Duplicate for {others[0].name}
                            </button>
                            <label className="inline-flex items-center gap-1.5">
                              <span>Delegate:</span>
                              <select
                                value={job.childId}
                                onChange={(e) =>
                                  run(`del-${job.id}`, async () => {
                                    await delegateJob(family.id, job, e.target.value);
                                    onNotice(`Reassigned "${job.title}".`);
                                  })
                                }
                                className="px-2 py-0.5 border border-[#D4CEC2] rounded bg-white text-xs"
                              >
                                {childrenList.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>

          {/* Mini-Bills */}
          <div className="grid lg:grid-cols-12 gap-6 items-start">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const targetChild = billChildId || firstChildId;
                if (!targetChild || !billTitle.trim()) return;
                void run('add-bill', async () => {
                  await createBill(family.id, ownerId, {
                    childId: targetChild,
                    title: billTitle,
                    amountCoins: Number(billAmount) || 0,
                    cadence: billCadence,
                    nextDueDate: billDue,
                  });
                  setBillTitle('');
                  onNotice('Added Mini-Bill.');
                });
              }}
              className="lg:col-span-5 bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-3.5"
            >
              <h2 className="font-display text-xl font-semibold text-[#1F2320]">Add Mini-Bill</h2>
              <select
                value={billChildId || firstChildId}
                onChange={(e) => setBillChildId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
              >
                {childrenList.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                maxLength={80}
                required
                value={billTitle}
                onChange={(e) => setBillTitle(e.target.value)}
                placeholder="e.g. Wi-Fi & Screen Share"
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
              />
              <div className="grid grid-cols-3 gap-2.5">
                <input
                  type="number"
                  min={0}
                  max={100000}
                  value={billAmount}
                  onChange={(e) => setBillAmount(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm tabular-nums"
                />
                <select
                  value={billCadence}
                  onChange={(e) => setBillCadence(e.target.value as BillCadence)}
                  className="px-2 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
                >
                  <option value="Weekly">Weekly</option>
                  <option value="Monthly">Monthly</option>
                </select>
                <input
                  type="date"
                  value={billDue}
                  onChange={(e) => setBillDue(e.target.value)}
                  className="px-2 py-2 rounded-lg border border-[#D4CEC2] text-xs tabular-nums"
                />
              </div>
              <button
                type="submit"
                disabled={busyKey === 'add-bill' || childrenList.length === 0}
                className="w-full px-4 py-2.5 rounded-lg border border-[#1B6F50] text-[#1B6F50] text-sm font-semibold hover:bg-[#E7F3EE] cursor-pointer"
              >
                Save Mini-Bill
              </button>
            </form>

            <section className="lg:col-span-7 bg-white border border-[#E5E1D8] rounded-2xl p-6">
              <h2 className="font-display text-xl font-semibold text-[#1F2320] mb-4">
                Mini-Bills list
              </h2>
              {bills.length === 0 ? (
                <p className="text-sm text-[#5B615C]">No Mini-Bills configured yet.</p>
              ) : (
                <ul className="divide-y divide-[#E5E1D8]">
                  {bills.map((bill) => (
                    <li key={bill.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className={`text-sm font-semibold ${bill.active ? 'text-[#1F2320]' : 'text-[#7A807A] line-through'}`}>
                          {bill.title}
                        </p>
                        <p className="text-xs text-[#5B615C] tabular-nums">
                          {childMap.get(bill.childId)?.name || 'Child'} · {bill.amountCoins} coins · {bill.cadence} · Due {formatShortDate(bill.nextDueDate)}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => toggleBillActive(family.id, bill)}
                          className="text-xs text-[#5B615C] underline underline-offset-2 cursor-pointer"
                        >
                          {bill.active ? 'Pause' : 'Resume'}
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteBill(family.id, bill.id)}
                          aria-label={`Delete ${bill.title}`}
                          className="p-1 text-[#7A807A] hover:text-[#B8424D] cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}

      {/* SHOP & ADVENTURES */}
      {tab === 'shop' && (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-6 space-y-6">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!itemTitle.trim()) return;
                void run('add-item', async () => {
                  await createShopItem(family.id, ownerId, {
                    title: itemTitle,
                    description: itemDesc,
                    category: itemCat,
                    basePriceCoins: Number(itemPrice) || 10,
                  });
                  setItemTitle('');
                  setItemDesc('');
                  onNotice('Added reward to the Gummy Shop.');
                });
              }}
              className="bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-3.5"
            >
              <h2 className="font-display text-xl font-semibold text-[#1F2320]">Add Shop reward</h2>
              <input
                type="text"
                maxLength={80}
                required
                value={itemTitle}
                onChange={(e) => setItemTitle(e.target.value)}
                placeholder="Reward title"
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
              />
              <input
                type="text"
                maxLength={200}
                value={itemDesc}
                onChange={(e) => setItemDesc(e.target.value)}
                placeholder="Short description"
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={itemCat}
                  onChange={(e) => setItemCat(e.target.value as ShopCategory)}
                  className="px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
                >
                  {SHOP_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  max={100000}
                  value={itemPrice}
                  onChange={(e) => setItemPrice(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm tabular-nums"
                />
              </div>
              <button
                type="submit"
                className="w-full px-4 py-2.5 rounded-lg bg-[#B8424D] text-white text-sm font-semibold hover:bg-[#93303A] cursor-pointer"
              >
                Add to Shop
              </button>
            </form>

            <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6">
              <h3 className="font-display text-lg font-semibold mb-3">Catalogue</h3>
              <ul className="divide-y divide-[#E5E1D8]">
                {shopItems.map((it) => (
                  <li key={it.id} className="py-3 flex items-center justify-between gap-3">
                    <div>
                      <p className={`text-sm font-semibold ${it.active ? 'text-[#1F2320]' : 'text-[#7A807A] line-through'}`}>
                        {it.title}
                      </p>
                      <p className="text-xs text-[#5B615C] tabular-nums">
                        {it.category} · {it.basePriceCoins} coins
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => toggleShopItemActive(family.id, it)}
                        className="text-xs text-[#5B615C] underline underline-offset-2 cursor-pointer"
                      >
                        {it.active ? 'Hide' : 'Show'}
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteShopItem(family.id, it.id)}
                        className="p-1 text-[#7A807A] hover:text-[#B8424D] cursor-pointer"
                        aria-label={`Delete ${it.title}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <div className="lg:col-span-6 space-y-6">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!advTitle.trim()) return;
                void run('add-adv', async () => {
                  await createAdventure(family.id, ownerId, {
                    title: advTitle,
                    description: advDesc,
                    scheduledDate: advDate,
                  });
                  setAdvTitle('');
                  setAdvDesc('');
                  onNotice('Added free Gummy Adventure.');
                });
              }}
              className="bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-3.5"
            >
              <h2 className="font-display text-xl font-semibold text-[#1F2320]">
                Suggest a free Gummy Adventure
              </h2>
              <input
                type="text"
                maxLength={80}
                required
                value={advTitle}
                onChange={(e) => setAdvTitle(e.target.value)}
                placeholder="e.g. Board game picnic in the living room"
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
              />
              <input
                type="text"
                maxLength={240}
                value={advDesc}
                onChange={(e) => setAdvDesc(e.target.value)}
                placeholder="Short idea description"
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
              />
              <input
                type="date"
                value={advDate}
                onChange={(e) => setAdvDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm tabular-nums"
              />
              <button
                type="submit"
                className="w-full px-4 py-2.5 rounded-lg border border-[#B8424D] text-[#B8424D] text-sm font-semibold hover:bg-[#FCECEE] cursor-pointer"
              >
                Add free adventure
              </button>
            </form>

            <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6">
              <h3 className="font-display text-lg font-semibold mb-3">Family adventures</h3>
              <ul className="divide-y divide-[#E5E1D8]">
                {adventures.map((a) => (
                  <li key={a.id} className="py-3 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-[#1F2320]">{a.title}</p>
                      <p className="text-xs text-[#5B615C] tabular-nums">
                        {formatShortDate(a.scheduledDate)} · {a.status} · {a.favoriteChildIds.length} votes
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() =>
                          setAdventureStatus(family.id, a, a.status === 'done' ? 'upcoming' : 'done')
                        }
                        className="text-xs text-[#1B6F50] underline underline-offset-2 cursor-pointer"
                      >
                        {a.status === 'done' ? 'Reopen' : 'Mark done'}
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteAdventure(family.id, a.id)}
                        className="p-1 text-[#7A807A] hover:text-[#B8424D] cursor-pointer"
                        aria-label={`Delete ${a.title}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      )}

      {/* GOODNESS & JUDGE */}
      {tab === 'goodness' && (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          {/* Goodness Moment */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const ch = childMap.get(goodChildId || firstChildId);
              if (!ch || !goodTitle.trim()) return;
              void run('goodness', async () => {
                const rawDelta = Math.round(Number(goodDelta) || 0);
                const signed = goodCat === 'Consequence' ? -Math.abs(rawDelta || 3) : Math.abs(rawDelta || 5);
                const next = await recordGoodnessEvent(family.id, ownerId, ch, {
                  category: goodCat,
                  delta: signed,
                  title: goodTitle,
                  note: goodNote,
                });
                setGoodTitle('');
                setGoodNote('');
                onNotice(`${ch.name}’s Goodness score is now ${next} / 100.`);
              });
            }}
            className="lg:col-span-6 bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-3.5"
          >
            <div>
              <h2 className="font-display text-xl font-semibold text-[#1F2320]">
                Log a Goodness moment
              </h2>
              <p className="text-xs text-[#5B615C] mt-0.5">
                No Coins given — kindness gently improves Star returns, Shop discounts, and Job bonuses.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <select
                value={goodChildId || firstChildId}
                onChange={(e) => setGoodChildId(e.target.value)}
                className="px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
              >
                {childrenList.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.goodnessScore})
                  </option>
                ))}
              </select>
              <select
                value={goodCat}
                onChange={(e) => {
                  const cat = e.target.value as GoodnessCategory;
                  setGoodCat(cat);
                  setGoodDelta(cat === 'Consequence' ? '4' : '5');
                }}
                className="px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
              >
                {GOODNESS_CATS.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <input
              type="text"
              maxLength={100}
              required
              value={goodTitle}
              onChange={(e) => setGoodTitle(e.target.value)}
              placeholder={goodCat === 'Consequence' ? 'What needed restoring?' : 'What act of kindness stood out?'}
              className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
            />
            <div className="grid grid-cols-3 gap-3">
              <input
                type="number"
                min={1}
                max={20}
                value={goodDelta}
                onChange={(e) => setGoodDelta(e.target.value)}
                className="px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm tabular-nums"
              />
              <input
                type="text"
                maxLength={200}
                value={goodNote}
                onChange={(e) => setGoodNote(e.target.value)}
                placeholder="Note (optional)"
                className="col-span-2 px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={childrenList.length === 0}
              className="w-full px-4 py-2.5 rounded-lg bg-[#9F6313] text-white text-sm font-semibold hover:bg-[#7B4B0B] cursor-pointer"
            >
              {goodCat === 'Consequence' ? 'Record consequence' : 'Record Goodness moment'}
            </button>
          </form>

          {/* Commitments & Coin Adjust */}
          <div className="lg:col-span-6 space-y-6">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const targetChild = comChildId || firstChildId;
                if (!targetChild || !comTitle.trim()) return;
                void run('add-com', async () => {
                  await createCommitment(family.id, ownerId, {
                    childId: targetChild,
                    title: comTitle,
                    promisedBy: comBy,
                    dueDate: comDue,
                    note: '',
                  });
                  setComTitle('');
                  onNotice('Family Commitment added.');
                });
              }}
              className="bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-3.5"
            >
              <h2 className="font-display text-xl font-semibold text-[#1F2320]">
                Add Family Commitment
              </h2>
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={comChildId || firstChildId}
                  onChange={(e) => setComChildId(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
                >
                  {childrenList.map((c) => (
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
                  <option value="parent">Parent promise</option>
                  <option value="child">Child promise</option>
                </select>
              </div>
              <input
                type="text"
                maxLength={100}
                required
                value={comTitle}
                onChange={(e) => setComTitle(e.target.value)}
                placeholder="e.g. Bike ride together on Sunday"
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
              />
              <input
                type="date"
                value={comDue}
                onChange={(e) => setComDue(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm tabular-nums"
              />
              <button
                type="submit"
                disabled={childrenList.length === 0}
                className="w-full px-4 py-2.5 rounded-lg bg-[#3C4D7E] text-white text-sm font-semibold hover:bg-[#2B3860] cursor-pointer"
              >
                Save commitment
              </button>
            </form>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const ch = childMap.get(adjChildId || firstChildId);
                if (!ch || !adjTitle.trim()) return;
                void run('adjust', async () => {
                  const d = Math.round(Number(adjDelta) || 0);
                  await adjustCoins(family.id, ownerId, ch, d, adjTitle, 'Manual parent adjustment');
                  setAdjTitle('');
                  onNotice(`Adjusted ${ch.name}’s coins by ${d >= 0 ? '+' : ''}${d}.`);
                });
              }}
              className="bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-3"
            >
              <h2 className="font-display text-lg font-semibold text-[#1F2320]">
                Adjust Coin balance
              </h2>
              <div className="grid grid-cols-3 gap-2.5">
                <select
                  value={adjChildId || firstChildId}
                  onChange={(e) => setAdjChildId(e.target.value)}
                  className="col-span-2 px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
                >
                  {childrenList.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.coinBalance})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  value={adjDelta}
                  onChange={(e) => setAdjDelta(e.target.value)}
                  placeholder="+/-"
                  className="px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm tabular-nums"
                />
              </div>
              <input
                type="text"
                maxLength={80}
                required
                value={adjTitle}
                onChange={(e) => setAdjTitle(e.target.value)}
                placeholder="Reason (recorded in ledger)"
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
              />
              <button
                type="submit"
                disabled={childrenList.length === 0}
                className="w-full px-4 py-2 rounded-lg border border-[#D4CEC2] text-[#1F2320] text-sm font-medium hover:bg-[#F3F1EC] cursor-pointer"
              >
                Apply adjustment
              </button>
            </form>
          </div>

          {commitments.length > 0 && (
            <section className="lg:col-span-12 bg-white border border-[#E5E1D8] rounded-2xl p-6">
              <h3 className="font-display text-lg font-semibold mb-3">All Commitments</h3>
              <ul className="divide-y divide-[#E5E1D8]">
                {commitments.map((c) => (
                  <li key={c.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-[#1F2320]">{c.title}</p>
                      <p className="text-xs text-[#5B615C] tabular-nums">
                        {childMap.get(c.childId)?.name || 'Child'} · {c.promisedBy === 'parent' ? 'Parent promise' : 'Child promise'} · {formatShortDate(c.dueDate)} · {c.status}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      {c.status !== 'kept' && (
                        <button
                          type="button"
                          onClick={() => updateCommitmentStatus(family.id, c, 'kept')}
                          className="text-xs text-[#1B6F50] underline underline-offset-2 cursor-pointer"
                        >
                          Mark kept
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => deleteCommitment(family.id, c.id)}
                        className="p-1 text-[#7A807A] hover:text-[#B8424D] cursor-pointer"
                        aria-label={`Delete ${c.title}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      {/* FAMILY SETTINGS */}
      {tab === 'family' && (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!newChildName.trim()) return;
              void run('add-child', async () => {
                await addChild(family.id, ownerId, {
                  name: newChildName,
                  age: Number(newChildAge) || 8,
                  avatarColor: newChildColor,
                  allowanceAmount: Number(newChildAllowance) || 0,
                  allowanceDay: newChildDay,
                  startingCoins: Number(newChildCoins) || 0,
                });
                setNewChildName('');
                onNotice(`Added ${newChildName} to the family!`);
              });
            }}
            className="lg:col-span-6 bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-3.5"
          >
            <h2 className="font-display text-xl font-semibold text-[#1F2320]">Add a child</h2>
            <div className="grid grid-cols-3 gap-3">
              <input
                type="text"
                maxLength={40}
                required
                value={newChildName}
                onChange={(e) => setNewChildName(e.target.value)}
                placeholder="Name"
                className="col-span-2 px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
              />
              <input
                type="number"
                min={1}
                max={21}
                value={newChildAge}
                onChange={(e) => setNewChildAge(e.target.value)}
                placeholder="Age"
                className="px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm tabular-nums"
              />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <input
                type="number"
                min={0}
                max={10000}
                value={newChildAllowance}
                onChange={(e) => setNewChildAllowance(e.target.value)}
                placeholder="Weekly allowance"
                className="px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm tabular-nums"
              />
              <select
                value={newChildDay}
                onChange={(e) => setNewChildDay(e.target.value as AllowanceDay)}
                className="px-2 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
              >
                {ALLOWANCE_DAYS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
              <input
                type="number"
                min={0}
                max={100000}
                value={newChildCoins}
                onChange={(e) => setNewChildCoins(e.target.value)}
                placeholder="Start coins"
                className="px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm tabular-nums"
              />
            </div>
            <div>
              <span className="block text-xs text-[#5B615C] mb-1.5">Bear color</span>
              <div className="flex flex-wrap gap-2">
                {AVATAR_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    onClick={() => setNewChildColor(color)}
                    className={`w-8 h-8 rounded-full ${AVATAR_SWATCHES[color].bg} cursor-pointer ${
                      newChildColor === color ? 'ring-2 ring-offset-2 ring-[#1F2320]' : ''
                    }`}
                    aria-label={AVATAR_SWATCHES[color].label}
                  />
                ))}
              </div>
            </div>
            <button
              type="submit"
              className="w-full px-4 py-2.5 rounded-lg bg-[#1B6F50] text-white text-sm font-semibold hover:bg-[#13523B] cursor-pointer"
            >
              Add child
            </button>
          </form>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run('fam-settings', async () => {
                await updateFamilySettings(family.id, {
                  name: famName,
                  parentDisplayName: famParent,
                  currencyName: famCurrency,
                  parentPin: famPin,
                });
                onNotice('Updated family settings.');
              });
            }}
            className="lg:col-span-6 bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-3.5"
          >
            <h2 className="font-display text-xl font-semibold text-[#1F2320]">Family settings</h2>
            <label className="block">
              <span className="block text-xs text-[#5B615C] mb-1">Family name</span>
              <input
                type="text"
                maxLength={60}
                value={famName}
                onChange={(e) => setFamName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="block text-xs text-[#5B615C] mb-1">Parent name</span>
                <input
                  type="text"
                  maxLength={60}
                  value={famParent}
                  onChange={(e) => setFamParent(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
                />
              </label>
              <label className="block">
                <span className="block text-xs text-[#5B615C] mb-1">Coin name</span>
                <input
                  type="text"
                  maxLength={24}
                  value={famCurrency}
                  onChange={(e) => setFamCurrency(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
                />
              </label>
            </div>
            <label className="block">
              <span className="block text-xs text-[#5B615C] mb-1">
                Parent desk PIN (4–6 digits, leave blank for none)
              </span>
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={famPin}
                onChange={(e) => setFamPin(e.target.value.replace(/\D/g, ''))}
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm font-mono"
              />
            </label>
            <button
              type="submit"
              className="w-full px-4 py-2.5 rounded-lg border border-[#D4CEC2] text-[#1F2320] text-sm font-semibold hover:bg-[#F3F1EC] cursor-pointer"
            >
              Save settings
            </button>
          </form>

          <section className="lg:col-span-12 bg-white border border-[#E5E1D8] rounded-2xl p-6">
            <h3 className="font-display text-lg font-semibold mb-3">Children</h3>
            {childrenList.length === 0 ? (
              <p className="text-sm text-[#5B615C]">No children added yet.</p>
            ) : (
              <ul className="divide-y divide-[#E5E1D8]">
                {childrenList.map((ch) => {
                  const swatch = AVATAR_SWATCHES[ch.avatarColor] || AVATAR_SWATCHES.emerald;
                  const g = getGoodnessBenefits(ch.goodnessScore);
                  return (
                    <li key={ch.id} className="py-3 flex flex-wrap items-center justify-between gap-4">
                      <div className="flex items-center gap-3">
                        <span
                          className={`w-9 h-9 rounded-full ${swatch.bg} ${swatch.text} flex items-center justify-center font-semibold text-sm`}
                        >
                          {ch.name.charAt(0).toUpperCase()}
                        </span>
                        <div>
                          <p className="text-sm font-semibold text-[#1F2320]">
                            {ch.name}, age {ch.age}
                          </p>
                          <p className="text-xs text-[#5B615C] tabular-nums">
                            {ch.coinBalance} {family.currencyName} · Goodness {ch.goodnessScore} ({g.tierName}) · {ch.allowanceAmount} every {ch.allowanceDay}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => deleteChild(family.id, ch.id)}
                        className="p-1.5 text-[#7A807A] hover:text-[#B8424D] cursor-pointer"
                        aria-label={`Remove ${ch.name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
