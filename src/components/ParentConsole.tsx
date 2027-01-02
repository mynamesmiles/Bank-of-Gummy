import React, { useEffect, useRef, useState } from 'react';
import { Archive, Copy, Eye, KeyRound, Lock, Pause, Pencil, Play, Plus, RotateCcw, Shield, Trash2 } from 'lucide-react';
import {
  addChild,
  addParentProfile,
  approveJobAndPay,
  archiveChild,
  createAdventure,
  createBill,
  createCommitment,
  createJobsForChildren,
  createShopItem,
  creditTransaction,
  decideShopRequest,
  delegateJob,
  deleteAdventure,
  deleteBill,
  deleteCommitment,
  deleteJob,
  deleteShopItem,
  duplicateJob,
  payAllowance,
  processDueAllowances,
  processDueMiniBills,
  processDueStarMaturities,
  recordGoodnessEvent,
  rejectJobOccurrence,
  restoreChild,
  saveChildAllowances,
  setAdventureStatus,
  setBillStatus,
  setChildPin,
  setJobSeriesState,
  setParentPin,
  syncRecurringJobOccurrences,
  toggleShopItemActive,
  updateBill,
  updateChildProfile,
  updateCommitmentStatus,
  updateConcernStatus,
  updateFamilySettings,
  updateFamilyStarOptions,
  updateJob,
  updateParentProfile,
  updateShopItem,
} from '../lib/bankService';
import { addDaysIso, AVATAR_SWATCHES, formatShortDate, todayIso } from '../lib/dates';
import {
  clearParentDraftKeys,
  COMMON_TIMEZONES,
  DEFAULT_INACTIVITY_MINUTES,
  INACTIVITY_OPTIONS,
  loadParentDrafts,
  saveParentDraft,
} from '../lib/devicePrefs';
import { getGoodnessBenefits } from '../lib/goodness';
import {
  calculateJobPayout,
  describeRecurrence,
  describeSweetBoost,
  WEEKDAY_SHORT_LABELS,
} from '../lib/jobsLogic';
import { isValidPinFormat, MIN_PIN_LENGTH, sanitizePinInput } from '../lib/pinCrypto';
import {
  describeAllowanceSchedule,
  formatMultiplier,
  getBillStatus,
  getEffectiveAllowanceSchedules,
  getFamilyParents,
  getFamilyStarOptions,
  isSafeImageUrl,
  MODERN_SHOP_CATEGORIES,
  nextMonthlyDateOnOrAfter,
  nextWeekdayDateOnOrAfter,
  normalizeShopCategory,
  WEEKDAY_NAMES,
} from '../lib/stage4to7Logic';
import {
  Adventure,
  AllowanceDay,
  AllowanceSchedule,
  AvatarColor,
  BillCadence,
  ChildProfile,
  CoinTransaction,
  Commitment,
  DevicePreferences,
  DeviceRole,
  FairnessConcern,
  Family,
  GoodnessCategory,
  GummyJob,
  JobRecurrenceType,
  MiniBill,
  ModernShopCategory,
  PinCredential,
  ShopItem,
  ShopRequest,
  StarSaving,
  StarSavingOption,
  SweetBoostType,
} from '../types';
import { BackupExportCard } from './BackupExportCard';
import { DeviceSetupCard } from './DeviceSetupCard';
import { ManualAdjustmentCard } from './ManualAdjustmentCard';
import { TransactionLedger } from './TransactionLedger';

interface ParentConsoleProps {
  family: Family;
  ownerId: string;
  activeParentId: string;
  activeParentName: string;
  childrenList: ChildProfile[];
  pinCredentials: PinCredential[];
  transactions: CoinTransaction[];
  hasOlderTransactions: boolean;
  loadingOlderTransactions: boolean;
  onLoadOlderTransactions: () => Promise<void>;
  jobs: GummyJob[];
  bills: MiniBill[];
  savings: StarSaving[];
  shopItems: ShopItem[];
  shopRequests: ShopRequest[];
  adventures: Adventure[];
  commitments: Commitment[];
  concerns: FairnessConcern[];
  devicePrefs: DevicePreferences;
  onSaveDevicePrefs: (prefs: {
    deviceRole: Exclude<DeviceRole, 'unset'>;
    preferredChildId: string | null;
  }) => void;
  onPreviewChild: (childId: string) => void;
  onLockParent: () => void;
  onGoogleReauthForPin: () => Promise<boolean>;
  onNotice: (msg: string) => void;
}

type ParentTab = 'decisions' | 'ledger' | 'jobs' | 'shop' | 'goodness' | 'family';

const ALLOWANCE_DAYS: AllowanceDay[] = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];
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
  activeParentId,
  activeParentName,
  childrenList,
  pinCredentials,
  transactions,
  hasOlderTransactions,
  loadingOlderTransactions,
  onLoadOlderTransactions,
  jobs,
  bills,
  savings,
  shopItems,
  shopRequests,
  adventures,
  commitments,
  concerns,
  devicePrefs,
  onSaveDevicePrefs,
  onPreviewChild,
  onLockParent,
  onGoogleReauthForPin,
  onNotice,
}) => {
  const activeChildren = childrenList.filter((c) => c.status !== 'archived');
  const archivedChildren = childrenList.filter((c) => c.status === 'archived');
  const familyParents = getFamilyParents(family);
  const initialDrafts = loadParentDrafts(family.id);
  const [hasRestoredDraft] = useState(() => Object.keys(initialDrafts).length > 0);

  const [tab, setTab] = useState<ParentTab>('decisions');
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Decisions notes/prices & alternative offers
  const [reqNotes, setReqNotes] = useState<Record<string, string>>({});
  const [reqPrices, setReqPrices] = useState<Record<string, string>>({});
  const [reqAltOpen, setReqAltOpen] = useState<Record<string, boolean>>({});
  const [reqAltTitle, setReqAltTitle] = useState<Record<string, string>>({});
  const [reqAltPrice, setReqAltPrice] = useState<Record<string, string>>({});
  const [reqAltNote, setReqAltNote] = useState<Record<string, string>>({});
  const [concernNotes, setConcernNotes] = useState<Record<string, string>>({});

  // Jobs form (text drafts preserved across lock/mode switches)
  const [jobChildIds, setJobChildIds] = useState<string[]>(
    activeChildren[0]?.id ? [activeChildren[0].id] : []
  );
  const [jobTitle, setJobTitle] = useState(initialDrafts.jobTitle || '');
  const [jobDesc, setJobDesc] = useState(initialDrafts.jobDesc || '');
  const [jobReward, setJobReward] = useState('10');
  const [jobDue, setJobDue] = useState('');
  const [jobRecurrence, setJobRecurrence] = useState<JobRecurrenceType>('one_off');
  const [jobWeekdays, setJobWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [jobMonthDay, setJobMonthDay] = useState(String(Number(todayIso().split('-')[2]) || 1));
  const [jobBoostType, setJobBoostType] = useState<SweetBoostType>('none');
  const [jobBoostValue, setJobBoostValue] = useState('5');

  // Job list filter & inline editing
  const [showArchivedJobs, setShowArchivedJobs] = useState(false);
  const [editingJobId, setEditingJobId] = useState<string | null>(null);
  const [editJobTitle, setEditJobTitle] = useState('');
  const [editJobDesc, setEditJobDesc] = useState('');
  const [editJobReward, setEditJobReward] = useState('10');
  const [editJobDue, setEditJobDue] = useState('');
  const [editJobChildId, setEditJobChildId] = useState('');
  const [editJobRecurrence, setEditJobRecurrence] = useState<JobRecurrenceType>('one_off');
  const [editJobWeekdays, setEditJobWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [editJobMonthDay, setEditJobMonthDay] = useState('1');
  const [editJobBoostType, setEditJobBoostType] = useState<SweetBoostType>('none');
  const [editJobBoostValue, setEditJobBoostValue] = useState('5');

  // Decisions approval overrides & rejection state
  const [approvalBoosts, setApprovalBoosts] = useState<
    Record<string, { type: SweetBoostType; value: string }>
  >({});
  const [approvalOverrides, setApprovalOverrides] = useState<Record<string, string>>({});
  const [rejectingJobId, setRejectingJobId] = useState<string | null>(null);
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});
  const [rejectAllowRetry, setRejectAllowRetry] = useState<Record<string, boolean>>({});
  const catchUpKeyRef = useRef<string>('');

  // Multiple Allowances editor state
  const [managingAllowanceChildId, setManagingAllowanceChildId] = useState<string | null>(null);
  const [alwLabel, setAlwLabel] = useState('Weekly Pocket Money');
  const [alwAmount, setAlwAmount] = useState('10');
  const [alwCadence, setAlwCadence] = useState<'Weekly' | 'Monthly'>('Weekly');
  const [alwWeekday, setAlwWeekday] = useState(0);
  const [alwDayOfMonth, setAlwDayOfMonth] = useState('1');
  const [editingAlwId, setEditingAlwId] = useState<string | null>(null);

  // Bills form & inline edit
  const [billChildId, setBillChildId] = useState(activeChildren[0]?.id || '');
  const [billTitle, setBillTitle] = useState(initialDrafts.billTitle || '');
  const [billDesc, setBillDesc] = useState('');
  const [billAmount, setBillAmount] = useState('5');
  const [billCadence, setBillCadence] = useState<BillCadence>('Monthly');
  const [billDue, setBillDue] = useState(addDaysIso(todayIso(), 7));
  const [editingBillId, setEditingBillId] = useState<string | null>(null);
  const [editBillTitle, setEditBillTitle] = useState('');
  const [editBillDesc, setEditBillDesc] = useState('');
  const [editBillAmount, setEditBillAmount] = useState('5');
  const [editBillCadence, setEditBillCadence] = useState<BillCadence>('Monthly');
  const [editBillDue, setEditBillDue] = useState(todayIso());

  // Star Savings Options config state
  const [starOptionsDraft, setStarOptionsDraft] = useState<StarSavingOption[]>(() =>
    getFamilyStarOptions(family)
  );
  useEffect(() => {
    setStarOptionsDraft(getFamilyStarOptions(family));
  }, [family.id, family.starSavingOptions]);

  // Shop form & inline edit
  const [itemTitle, setItemTitle] = useState(initialDrafts.itemTitle || '');
  const [itemDesc, setItemDesc] = useState(initialDrafts.itemDesc || '');
  const [itemCat, setItemCat] = useState<ModernShopCategory>('Little Treats');
  const [itemPrice, setItemPrice] = useState('25');
  const [itemIsFree, setItemIsFree] = useState(false);
  const [itemImageUrl, setItemImageUrl] = useState('');
  const [itemQtyLimit, setItemQtyLimit] = useState('');
  const [itemEligibleIds, setItemEligibleIds] = useState<string[]>([]);

  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editItemTitle, setEditItemTitle] = useState('');
  const [editItemDesc, setEditItemDesc] = useState('');
  const [editItemCat, setEditItemCat] = useState<ModernShopCategory>('Little Treats');
  const [editItemPrice, setEditItemPrice] = useState('25');
  const [editItemIsFree, setEditItemIsFree] = useState(false);
  const [editItemImageUrl, setEditItemImageUrl] = useState('');
  const [editItemQtyLimit, setEditItemQtyLimit] = useState('');
  const [editItemEligibleIds, setEditItemEligibleIds] = useState<string[]>([]);

  // Adventure form
  const [advTitle, setAdvTitle] = useState(initialDrafts.advTitle || '');
  const [advDesc, setAdvDesc] = useState(initialDrafts.advDesc || '');
  const [advDate, setAdvDate] = useState(addDaysIso(todayIso(), 3));

  // Goodness form
  const [goodChildId, setGoodChildId] = useState(activeChildren[0]?.id || '');
  const [goodCat, setGoodCat] = useState<GoodnessCategory>('Kindness');
  const [goodDelta, setGoodDelta] = useState('5');
  const [goodTitle, setGoodTitle] = useState(initialDrafts.goodTitle || '');
  const [goodNote, setGoodNote] = useState(initialDrafts.goodNote || '');

  // Commitment form
  const [comChildId, setComChildId] = useState(activeChildren[0]?.id || '');
  const [comBy, setComBy] = useState<'parent' | 'child'>('parent');
  const [comTitle, setComTitle] = useState(initialDrafts.comTitle || '');
  const [comDue, setComDue] = useState(addDaysIso(todayIso(), 3));

  // Add Child form (never store PINs in drafts)
  const [newChildName, setNewChildName] = useState(initialDrafts.newChildName || '');
  const [newChildAge, setNewChildAge] = useState('8');
  const [newChildColor, setNewChildColor] = useState<AvatarColor>('emerald');
  const [newChildAllowance, setNewChildAllowance] = useState('10');
  const [newChildDay, setNewChildDay] = useState<AllowanceDay>('Sunday');
  const [newChildCoins, setNewChildCoins] = useState('10');
  const [newChildPin, setNewChildPin] = useState('');

  // Family Settings form
  const [famName, setFamName] = useState(family.name);
  const [famParent, setFamParent] = useState(family.parentDisplayName);
  const [famCurrency, setFamCurrency] = useState(family.currencyName);
  const [famTimezone, setFamTimezone] = useState(family.timezone || 'Europe/London');
  const [famTimeout, setFamTimeout] = useState(
    String(family.inactivityTimeoutMinutes || DEFAULT_INACTIVITY_MINUTES)
  );

  // Multi-Parent management & Parent PIN change (requires fresh Google re-auth)
  const [newParentName, setNewParentName] = useState('');
  const [newParentProfilePin, setNewParentProfilePin] = useState('');
  const [editingParentId, setEditingParentId] = useState<string | null>(null);
  const [editParentName, setEditParentName] = useState('');
  const [pinTargetParentId, setPinTargetParentId] = useState<string>(activeParentId || 'parent');
  const [pinReauthed, setPinReauthed] = useState(false);
  const [newParentPin, setNewParentPin] = useState('');
  const [confirmParentPin, setConfirmParentPin] = useState('');

  // Inline Edit Child & Reset Child PIN
  const [editingChildId, setEditingChildId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editAge, setEditAge] = useState('8');
  const [editColor, setEditColor] = useState<AvatarColor>('emerald');
  const [editAllowance, setEditAllowance] = useState('10');
  const [editDay, setEditDay] = useState<AllowanceDay>('Sunday');
  const [editNextDate, setEditNextDate] = useState(todayIso());

  const [pinResetChildId, setPinResetChildId] = useState<string | null>(null);
  const [childPinInput, setChildPinInput] = useState('');
  const [childPinConfirm, setChildPinConfirm] = useState('');

  useEffect(() => {
    setFamName(family.name);
    setFamParent(family.parentDisplayName);
    setFamCurrency(family.currencyName);
    setFamTimezone(family.timezone || 'Europe/London');
    setFamTimeout(String(family.inactivityTimeoutMinutes || DEFAULT_INACTIVITY_MINUTES));
  }, [family.id, family.name, family.parentDisplayName, family.currencyName, family.timezone, family.inactivityTimeoutMinutes]);

  // Safe client-side catch-up when Parent Console opens (Starter tier: no background scheduler)
  useEffect(() => {
    const today = todayIso();
    const key = `${family.id}:${today}`;
    if (catchUpKeyRef.current === key) return;
    catchUpKeyRef.current = key;

    void (async () => {
      const messages: string[] = [];
      try {
        if (jobs.length > 0) {
          const addedJobs = await syncRecurringJobOccurrences(family.id, ownerId, jobs, today);
          if (addedJobs > 0) {
            messages.push(`${addedJobs} recurring job${addedJobs === 1 ? '' : 's'}`);
          }
        }
      } catch (err) {
        console.error('Recurring job catch-up failed:', err);
      }

      try {
        if (childrenList.length > 0) {
          const alwRes = await processDueAllowances(
            family.id,
            ownerId,
            childrenList,
            today,
            activeParentName
          );
          if (alwRes.paidCount > 0) {
            messages.push(
              `${alwRes.paidCount} allowance${alwRes.paidCount === 1 ? '' : 's'} (+${alwRes.totalCoins} ${family.currencyName})`
            );
          }
        }
      } catch (err) {
        console.error('Allowance catch-up failed:', err);
      }

      try {
        if (bills.length > 0) {
          const billRes = await processDueMiniBills(
            family.id,
            ownerId,
            bills,
            today,
            activeParentName
          );
          if (billRes.processedCount > 0) {
            messages.push(
              `${billRes.processedCount} Mini-Bill${billRes.processedCount === 1 ? '' : 's'} (${billRes.fullCount} full, ${billRes.partialCount} partial, ${billRes.skippedZeroCount} skipped)`
            );
          }
        }
      } catch (err) {
        console.error('Mini-Bill catch-up failed:', err);
      }

      try {
        if (savings.length > 0) {
          const savRes = await processDueStarMaturities(
            family.id,
            ownerId,
            savings,
            today,
            activeParentName
          );
          if (savRes.maturedCount > 0) {
            messages.push(
              `${savRes.maturedCount} matured Star Saving${savRes.maturedCount === 1 ? '' : 's'} (+${savRes.totalCoins} ${family.currencyName})`
            );
          }
        }
      } catch (err) {
        console.error('Star Savings catch-up failed:', err);
      }

      if (messages.length > 0) {
        onNotice(`Catch-up processed: ${messages.join(' · ')}.`);
      }
    })();
  }, [family.id, family.currencyName, ownerId, activeParentName, jobs, bills, childrenList, savings, onNotice]);

  const setDraft = (key: string, val: string, setter: (v: string) => void) => {
    setter(val);
    saveParentDraft(family.id, key, val);
  };

  const toggleWeekday = (list: number[], day: number, setter: (next: number[]) => void) => {
    if (list.includes(day)) {
      setter(list.filter((d) => d !== day));
    } else {
      setter([...list, day].sort((a, b) => a - b));
    }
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

  const childMap = new Map(childrenList.map((c) => [c.id, c]));
  const credMap = new Map(pinCredentials.map((c) => [c.id, c]));
  const firstChildId = activeChildren[0]?.id || '';
  const selectedJobChildIds =
    jobChildIds.length > 0
      ? jobChildIds.filter((id) => activeChildren.some((c) => c.id === id))
      : firstChildId
      ? [firstChildId]
      : [];
  const timezoneChoices = Array.from(new Set([famTimezone || 'Europe/London', ...COMMON_TIMEZONES]));

  const submittedJobs = jobs.filter(
    (j) => j.status === 'submitted' && (j.seriesState || 'active') !== 'archived'
  );
  const pendingReqs = shopRequests.filter((r) => r.status === 'pending');
  const openConcerns = concerns.filter((c) => c.status !== 'resolved');
  const decisionCount = submittedJobs.length + pendingReqs.length + openConcerns.length;

  const visibleJobs = jobs.filter((j) =>
    showArchivedJobs ? true : (j.seriesState || 'active') !== 'archived'
  );
  const archivedJobCount = jobs.filter((j) => j.seriesState === 'archived').length;

  const startEditJob = (job: GummyJob) => {
    setEditingJobId(job.id);
    setEditJobTitle(job.title);
    setEditJobDesc(job.description || '');
    setEditJobReward(String(job.rewardCoins));
    setEditJobDue(job.dueDate || '');
    setEditJobChildId(job.childId);
    setEditJobRecurrence(job.recurrenceType || 'one_off');
    setEditJobWeekdays(
      job.recurrenceWeekdays && job.recurrenceWeekdays.length > 0
        ? job.recurrenceWeekdays
        : [1, 2, 3, 4, 5]
    );
    setEditJobMonthDay(String(job.recurrenceDayOfMonth || Number(todayIso().split('-')[2]) || 1));
    setEditJobBoostType(job.sweetBoostType || 'none');
    setEditJobBoostValue(String(job.sweetBoostValue || 5));
  };

  const getSeriesSiblings = (job: GummyJob) => {
    if (!job.seriesId || (job.recurrenceType || 'one_off') === 'one_off') return [job];
    return jobs.filter(
      (j) => j.seriesId === job.seriesId && j.childId === job.childId && j.status !== 'approved'
    );
  };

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
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F3F1EC] rounded-xl">
            {(
              [
                ['decisions', `Decisions (${decisionCount})`],
                ['ledger', 'Ledger'],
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
          {activeChildren.length > 0 && (
            <button
              type="button"
              onClick={() => onPreviewChild(activeChildren[0].id)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#D4CEC2] bg-white text-xs font-medium text-[#5B615C] hover:text-[#1F2320] hover:border-[#1F2320]/40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
              Preview child
            </button>
          )}
          <button
            type="button"
            onClick={onLockParent}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#D4CEC2] bg-white text-xs font-medium text-[#5B615C] hover:text-[#1F2320] hover:border-[#1F2320]/40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5" aria-hidden="true" />
            Lock
          </button>
        </div>
      </section>

      {hasRestoredDraft && (
        <p className="text-xs text-[#3C5E50] bg-[#E7F3EE]/60 border border-[#1B6F50]/20 rounded-lg px-3.5 py-2">
          Unfinished form drafts were restored for this browser session.
        </p>
      )}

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
                  const boostState = approvalBoosts[job.id] ?? {
                    type: job.sweetBoostType || 'none',
                    value: String(job.sweetBoostValue || 5),
                  };
                  const overrideRaw = approvalOverrides[job.id];
                  const hasOverride =
                    overrideRaw !== undefined && overrideRaw.trim() !== '';
                  const calc = calculateJobPayout({
                    baseRewardCoins: job.rewardCoins,
                    sweetBoostType: boostState.type,
                    sweetBoostValue: Number(boostState.value) || 0,
                    overrideRewardCoins: hasOverride ? Number(overrideRaw) : null,
                  });
                  const isRejecting = rejectingJobId === job.id;
                  const allowRetry = rejectAllowRetry[job.id] ?? true;
                  const rejectReason = rejectReasons[job.id] ?? '';

                  return (
                    <li key={job.id} className="py-4 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#1F2320]">
                            {job.title}
                          </p>
                          {job.description && (
                            <p className="text-xs text-[#5B615C] mt-0.5">{job.description}</p>
                          )}
                          <p className="text-xs text-[#5B615C] mt-1 tabular-nums">
                            {ch.name}
                            <span aria-hidden="true"> · </span>
                            {describeRecurrence(job)}
                            {job.dueDate ? ` · Due ${formatShortDate(job.dueDate)}` : ''}
                            {job.submittedAtIso ? ` · Submitted ${formatIsoMoment(job.submittedAtIso)}` : ''}
                          </p>
                        </div>
                        <p className="text-sm font-semibold text-[#1B6F50] tabular-nums whitespace-nowrap">
                          {calc.overridden ? (
                            <>
                              <span className="text-xs font-normal text-[#7A807A] line-through mr-1.5">
                                {calc.calculatedRewardCoins}
                              </span>
                              {calc.finalRewardCoins} {family.currencyName}
                            </>
                          ) : (
                            `${calc.finalRewardCoins} ${family.currencyName}`
                          )}
                        </p>
                      </div>

                      <div className="grid sm:grid-cols-12 gap-2.5 items-center">
                        <select
                          aria-label={`Sweet Boost for ${job.title}`}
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
                          className="sm:col-span-3 px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                        >
                          <option value="none">No Sweet Boost</option>
                          <option value="double">Double reward (2×)</option>
                          <option value="fixed">Extra bonus (+Coins)</option>
                        </select>

                        {boostState.type === 'fixed' && (
                          <input
                            type="number"
                            min={0}
                            max={100000}
                            aria-label="Sweet Boost bonus coins"
                            value={boostState.value}
                            onChange={(e) =>
                              setApprovalBoosts((prev) => ({
                                ...prev,
                                [job.id]: { type: 'fixed', value: e.target.value },
                              }))
                            }
                            placeholder="+Bonus"
                            className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] text-xs tabular-nums"
                          />
                        )}

                        <input
                          type="number"
                          min={0}
                          max={1000000}
                          aria-label={`Custom final reward for ${job.title}`}
                          value={overrideRaw ?? ''}
                          onChange={(e) =>
                            setApprovalOverrides((prev) => ({
                              ...prev,
                              [job.id]: e.target.value,
                            }))
                          }
                          placeholder={`Final (${calc.calculatedRewardCoins})`}
                          className={`${
                            boostState.type === 'fixed' ? 'sm:col-span-3' : 'sm:col-span-4'
                          } px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] text-xs tabular-nums`}
                        />

                        <div
                          className={`${
                            boostState.type === 'fixed' ? 'sm:col-span-4' : 'sm:col-span-5'
                          } flex items-center justify-end gap-2`}
                        >
                          <button
                            type="button"
                            disabled={busyKey === job.id}
                            onClick={() =>
                              setRejectingJobId(isRejecting ? null : job.id)
                            }
                            className="px-3 py-1.5 rounded-lg border border-[#D4CEC2] text-xs font-medium text-[#5B615C] hover:text-[#B8424D] cursor-pointer"
                          >
                            {isRejecting ? 'Cancel' : 'Reject'}
                          </button>
                          <button
                            type="button"
                            disabled={busyKey === job.id}
                            onClick={() =>
                              run(job.id, async () => {
                                const res = await approveJobAndPay(
                                  family.id,
                                  ownerId,
                                  job,
                                  ch,
                                  {
                                    authorizedBy: activeParentName,
                                    sweetBoostType: boostState.type,
                                    sweetBoostValue:
                                      boostState.type === 'fixed'
                                        ? Number(boostState.value) || 0
                                        : 0,
                                    overrideRewardCoins: hasOverride
                                      ? Number(overrideRaw)
                                      : null,
                                  }
                                );
                                setApprovalOverrides((prev) => {
                                  const next = { ...prev };
                                  delete next[job.id];
                                  return next;
                                });
                                setApprovalBoosts((prev) => {
                                  const next = { ...prev };
                                  delete next[job.id];
                                  return next;
                                });
                                setRejectingJobId((curr) => (curr === job.id ? null : curr));
                                onNotice(
                                  res.totalReward > 0
                                    ? `Approved! Paid ${ch.name} ${res.totalReward} ${family.currencyName}.`
                                    : `Approved "${job.title}" with 0 ${family.currencyName}.`
                                );
                              })
                            }
                            className="px-3.5 py-1.5 rounded-lg bg-[#1B6F50] text-white text-xs font-semibold hover:bg-[#13523B] cursor-pointer disabled:opacity-50"
                          >
                            Approve & pay
                          </button>
                        </div>
                      </div>

                      {calc.overridden && (
                        <p className="text-xs text-[#9F6313] tabular-nums">
                          Original reward: {calc.calculatedRewardCoins} → Final reward: {calc.finalRewardCoins} {family.currencyName}
                        </p>
                      )}

                      {isRejecting && (
                        <div className="bg-[#F9F8F5] border border-[#E5E1D8] rounded-xl p-3 space-y-2.5">
                          <input
                            type="text"
                            maxLength={200}
                            value={rejectReason}
                            onChange={(e) =>
                              setRejectReasons((prev) => ({ ...prev, [job.id]: e.target.value }))
                            }
                            placeholder="Optional short reason (e.g. Please put toys in the basket)"
                            className="w-full px-3 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                          />
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-2 text-xs text-[#5B615C] cursor-pointer">
                              <input
                                type="checkbox"
                                checked={allowRetry}
                                onChange={(e) =>
                                  setRejectAllowRetry((prev) => ({
                                    ...prev,
                                    [job.id]: e.target.checked,
                                  }))
                                }
                                className="rounded border-[#D4CEC2]"
                              />
                              Let {ch.name} try again
                            </label>
                            <button
                              type="button"
                              disabled={busyKey === job.id}
                              onClick={() =>
                                run(job.id, async () => {
                                  await rejectJobOccurrence(
                                    family.id,
                                    job.id,
                                    rejectReason,
                                    allowRetry
                                  );
                                  setRejectingJobId(null);
                                  onNotice(
                                    allowRetry
                                      ? `Sent "${job.title}" back so ${ch.name} can try again.`
                                      : `Marked "${job.title}" not approved (no Coins paid).`
                                  );
                                })
                              }
                              className="px-3.5 py-1.5 rounded-lg bg-[#B8424D] text-white text-xs font-semibold hover:bg-[#93303A] cursor-pointer"
                            >
                              Confirm reject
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
                  const alreadyDeducted = req.deductedCoins ?? 0;
                  const showAlt = Boolean(reqAltOpen[req.id]);
                  const altTitle = reqAltTitle[req.id] ?? '';
                  const altPrice = reqAltPrice[req.id] ?? '';
                  const altNote = reqAltNote[req.id] ?? '';
                  const altPayload =
                    showAlt && altTitle.trim()
                      ? {
                          title: altTitle.trim(),
                          priceCoins: altPrice.trim() !== '' ? Math.max(0, Math.round(Number(altPrice) || 0)) : undefined,
                          note: altNote.trim(),
                        }
                      : undefined;
                  return (
                    <li key={req.id} className="py-4 space-y-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-[#1F2320]">{req.title}</p>
                          <p className="text-xs text-[#5B615C] tabular-nums">
                            {ch.name} (has {ch.coinBalance} {family.currencyName}) · {normalizeShopCategory(req.category)}
                            {alreadyDeducted > 0
                              ? ` · ${alreadyDeducted} ${family.currencyName} already deducted`
                              : req.shopItemId
                              ? ' · Unpaid / free'
                              : ' · Custom wish (0 deducted yet)'}
                          </p>
                          {req.wishNote && (
                            <p className="text-xs text-[#7A807A] mt-1">“{req.wishNote}”</p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setReqAltOpen((p) => ({ ...p, [req.id]: !showAlt }))
                          }
                          className="text-xs text-[#5B615C] underline underline-offset-2 hover:text-[#1F2320] cursor-pointer"
                        >
                          {showAlt ? 'Hide alternative' : 'Offer alternative'}
                        </button>
                      </div>
                      {showAlt && (
                        <div className="grid sm:grid-cols-12 gap-2 p-3 rounded-xl bg-[#F9F8F5] border border-[#E5E1D8]">
                          <input
                            type="text"
                            maxLength={80}
                            value={altTitle}
                            onChange={(e) => setReqAltTitle((p) => ({ ...p, [req.id]: e.target.value }))}
                            placeholder="Alternative reward idea"
                            className="sm:col-span-5 px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                          />
                          <input
                            type="number"
                            min={0}
                            max={100000}
                            value={altPrice}
                            onChange={(e) => setReqAltPrice((p) => ({ ...p, [req.id]: e.target.value }))}
                            placeholder="Coins"
                            className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs tabular-nums"
                          />
                          <input
                            type="text"
                            maxLength={200}
                            value={altNote}
                            onChange={(e) => setReqAltNote((p) => ({ ...p, [req.id]: e.target.value }))}
                            placeholder="Short note about the alternative"
                            className="sm:col-span-5 px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                          />
                        </div>
                      )}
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
                          className="sm:col-span-5 px-3 py-1.5 rounded-lg border border-[#D4CEC2] text-xs"
                        />
                        <div className="sm:col-span-5 flex flex-wrap items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={busyKey === req.id}
                            onClick={() =>
                              run(req.id, async () => {
                                const res = await decideShopRequest(
                                  family.id,
                                  ownerId,
                                  req,
                                  ch,
                                  'cancelled',
                                  noteInput,
                                  undefined,
                                  activeParentName,
                                  altPayload
                                );
                                onNotice(
                                  res.refundedCoins > 0
                                    ? `Cancelled "${req.title}" and refunded +${res.refundedCoins} ${family.currencyName} to ${ch.name}.`
                                    : `Cancelled "${req.title}".`
                                );
                              })
                            }
                            className="px-3 py-1.5 rounded-lg border border-[#D4CEC2] text-xs font-medium text-[#5B615C] hover:text-[#1F2320] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={busyKey === req.id}
                            onClick={() =>
                              run(req.id, async () => {
                                const res = await decideShopRequest(
                                  family.id,
                                  ownerId,
                                  req,
                                  ch,
                                  'declined',
                                  noteInput,
                                  undefined,
                                  activeParentName,
                                  altPayload
                                );
                                onNotice(
                                  res.refundedCoins > 0
                                    ? `Declined "${req.title}" and refunded +${res.refundedCoins} ${family.currencyName} to ${ch.name}.`
                                    : `Declined "${req.title}".`
                                );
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
                                  price,
                                  activeParentName,
                                  altPayload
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

      {/* LEDGER & MANUAL ADJUSTMENTS */}
      {tab === 'ledger' && (
        <div className="space-y-6">
          <ManualAdjustmentCard
            familyId={family.id}
            ownerId={ownerId}
            currencyName={family.currencyName}
            authorizedBy={activeParentName}
            activeChildren={activeChildren}
            onNotice={onNotice}
          />
          <TransactionLedger
            mode="parent"
            currencyName={family.currencyName}
            timezone={family.timezone}
            transactions={transactions}
            childrenList={childrenList}
            hasOlderAvailable={hasOlderTransactions}
            loadingOlder={loadingOlderTransactions}
            onLoadOlder={onLoadOlderTransactions}
            onCreditTransaction={async (tx, input) => {
              const res = await creditTransaction(
                family.id,
                ownerId,
                tx.id,
                {
                  amount: input.amount,
                  reason: input.reason,
                  authorizedBy: activeParentName,
                  actionKey: input.actionKey,
                }
              );
              onNotice(
                res.duplicate
                  ? 'This credit was already recorded — no duplicate created.'
                  : `Credited +${res.amountCoins} ${family.currencyName} for "${tx.title}". Original entry preserved.`
              );
            }}
          />
        </div>
      )}

      {/* JOBS & BILLS */}
      {tab === 'jobs' && (
        <div className="space-y-6">
          {/* Pocket Money & Multiple Allowance Schedules */}
          <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-3">
            <div>
              <h2 className="font-display text-xl font-semibold text-[#1F2320]">
                Pocket money & allowances
              </h2>
              <p className="text-xs text-[#5B615C] mt-0.5">
                Each child can have multiple weekly or monthly schedules. Due allowances catch up automatically when Parent Mode opens (no background scheduler on Starter tier).
              </p>
            </div>
            {activeChildren.length === 0 ? (
              <p className="text-sm text-[#5B615C]">Add a child in the Family tab first.</p>
            ) : (
              <ul className="divide-y divide-[#E5E1D8]">
                {activeChildren.map((ch) => {
                  const schedules = getEffectiveAllowanceSchedules(ch);
                  const isManaging = managingAllowanceChildId === ch.id;
                  return (
                    <li key={ch.id} className="py-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-4">
                        <div>
                          <p className="text-sm font-semibold text-[#1F2320]">{ch.name}</p>
                          <p className="text-xs text-[#5B615C] tabular-nums">
                            Balance: {ch.coinBalance} {family.currencyName} · {schedules.filter((s) => s.status === 'active').length} active schedule{schedules.filter((s) => s.status === 'active').length === 1 ? '' : 's'}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setManagingAllowanceChildId(isManaging ? null : ch.id);
                              setEditingAlwId(null);
                              setAlwLabel('Weekly Pocket Money');
                              setAlwAmount(String(ch.allowanceAmount || 10));
                              setAlwCadence('Weekly');
                              setAlwWeekday(0);
                              setAlwDayOfMonth('1');
                            }}
                            className="px-3 py-1.5 rounded-lg border border-[#D4CEC2] text-xs font-medium text-[#5B615C] hover:text-[#1F2320] cursor-pointer"
                          >
                            {isManaging ? 'Close schedules' : 'Manage schedules'}
                          </button>
                          {!Array.isArray(ch.allowances) && ch.allowanceAmount > 0 && (
                            <button
                              type="button"
                              disabled={busyKey === `allow-${ch.id}`}
                              onClick={() =>
                                run(`allow-${ch.id}`, async () => {
                                  const res = await payAllowance(
                                    family.id,
                                    ownerId,
                                    ch,
                                    activeParentName
                                  );
                                  onNotice(
                                    res.duplicate
                                      ? `Allowance for this period was already paid to ${ch.name}.`
                                      : `Paid ${res.amountCoins} ${family.currencyName} to ${ch.name}.`
                                  );
                                })
                              }
                              className="px-3.5 py-1.5 rounded-lg bg-[#1B6F50] text-white text-xs font-semibold hover:bg-[#13523B] disabled:opacity-50 cursor-pointer"
                            >
                              Pay legacy ({ch.allowanceAmount})
                            </button>
                          )}
                        </div>
                      </div>

                      {schedules.length > 0 && (
                        <ul className="pl-3 border-l-2 border-[#E5E1D8] space-y-2">
                          {schedules.map((s) => (
                            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span className={s.status === 'active' ? 'text-[#1F2320]' : 'text-[#7A807A] line-through'}>
                                <strong>{s.label}</strong> · {s.amountCoins} {family.currencyName} · {describeAllowanceSchedule(s)} · Next {formatShortDate(s.nextDueDate)}
                                {s.status !== 'active' ? ` (${s.status})` : ''}
                                {s.lastPaidDueDate ? ` · Last paid ${formatShortDate(s.lastPaidDueDate)}` : ''}
                              </span>
                              {isManaging && (
                                <span className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingAlwId(s.id);
                                      setAlwLabel(s.label);
                                      setAlwAmount(String(s.amountCoins));
                                      setAlwCadence(s.cadence);
                                      setAlwWeekday(s.weekday ?? 0);
                                      setAlwDayOfMonth(String(s.dayOfMonth ?? 1));
                                    }}
                                    className="text-[#5B615C] underline cursor-pointer"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      run(`alw-status-${ch.id}-${s.id}`, async () => {
                                        const nextStatus: AllowanceSchedule['status'] =
                                          s.status === 'active' ? 'paused' : 'active';
                                        const updated = schedules.map((item) =>
                                          item.id === s.id
                                            ? { ...item, status: nextStatus }
                                            : item
                                        );
                                        await saveChildAllowances(family.id, ch.id, updated);
                                        onNotice(
                                          nextStatus === 'paused'
                                            ? `Paused "${s.label}".`
                                            : `Resumed "${s.label}".`
                                        );
                                      })
                                    }
                                    className="text-[#5B615C] underline cursor-pointer"
                                  >
                                    {s.status === 'active' ? 'Pause' : 'Resume'}
                                  </button>
                                  {s.status !== 'cancelled' && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        run(`alw-cancel-${ch.id}-${s.id}`, async () => {
                                          const updated = schedules.map((item) =>
                                            item.id === s.id
                                              ? { ...item, status: 'cancelled' as const }
                                              : item
                                          );
                                          await saveChildAllowances(family.id, ch.id, updated);
                                          onNotice(`Cancelled "${s.label}".`);
                                        })
                                      }
                                      className="text-[#B8424D] underline cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  )}
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}

                      {isManaging && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (!alwLabel.trim()) return;
                            void run(`alw-save-${ch.id}`, async () => {
                              const today = todayIso();
                              const dom = Math.max(1, Math.min(31, Number(alwDayOfMonth) || 1));
                              const nextDate =
                                alwCadence === 'Weekly'
                                  ? nextWeekdayDateOnOrAfter(today, alwWeekday)
                                  : nextMonthlyDateOnOrAfter(today, dom);
                              const entry: AllowanceSchedule = {
                                id: editingAlwId || `alw_${Date.now().toString(36)}`,
                                label: alwLabel.trim(),
                                amountCoins: Math.max(0, Math.round(Number(alwAmount) || 0)),
                                cadence: alwCadence,
                                nextDueDate: nextDate,
                                status: 'active',
                                ...(alwCadence === 'Weekly'
                                  ? { weekday: alwWeekday }
                                  : { dayOfMonth: dom }),
                              };
                              const nextList = editingAlwId
                                ? schedules.map((item) =>
                                    item.id === editingAlwId
                                      ? { ...item, ...entry, lastPaidDueDate: item.lastPaidDueDate, lastProcessedAtIso: item.lastProcessedAtIso }
                                      : item
                                  )
                                : [...schedules, entry];
                              await saveChildAllowances(family.id, ch.id, nextList);
                              setEditingAlwId(null);
                              setAlwLabel('');
                              onNotice(
                                editingAlwId
                                  ? `Updated allowance "${entry.label}" for ${ch.name}.`
                                  : `Added allowance "${entry.label}" for ${ch.name}.`
                              );
                            });
                          }}
                          className="p-3.5 rounded-xl bg-[#F9F8F5] border border-[#E5E1D8] grid sm:grid-cols-12 gap-2.5 items-end"
                        >
                          <label className="sm:col-span-4 block">
                            <span className="block text-[11px] text-[#5B615C] mb-1">Label</span>
                            <input
                              type="text"
                              maxLength={60}
                              required
                              value={alwLabel}
                              onChange={(e) => setAlwLabel(e.target.value)}
                              placeholder="e.g. Monthly Reading Bonus"
                              className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                            />
                          </label>
                          <label className="sm:col-span-2 block">
                            <span className="block text-[11px] text-[#5B615C] mb-1">Coins</span>
                            <input
                              type="number"
                              min={0}
                              max={10000}
                              value={alwAmount}
                              onChange={(e) => setAlwAmount(e.target.value)}
                              className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs tabular-nums"
                            />
                          </label>
                          <label className="sm:col-span-2 block">
                            <span className="block text-[11px] text-[#5B615C] mb-1">Cadence</span>
                            <select
                              value={alwCadence}
                              onChange={(e) => setAlwCadence(e.target.value as 'Weekly' | 'Monthly')}
                              className="w-full px-2 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                            >
                              <option value="Weekly">Weekly</option>
                              <option value="Monthly">Monthly</option>
                            </select>
                          </label>
                          {alwCadence === 'Weekly' ? (
                            <label className="sm:col-span-2 block">
                              <span className="block text-[11px] text-[#5B615C] mb-1">Day</span>
                              <select
                                value={alwWeekday}
                                onChange={(e) => setAlwWeekday(Number(e.target.value))}
                                className="w-full px-2 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                              >
                                {WEEKDAY_NAMES.map((day, idx) => (
                                  <option key={day} value={idx}>
                                    {day}
                                  </option>
                                ))}
                              </select>
                            </label>
                          ) : (
                            <label className="sm:col-span-2 block">
                              <span className="block text-[11px] text-[#5B615C] mb-1">Day (1–31)</span>
                              <input
                                type="number"
                                min={1}
                                max={31}
                                value={alwDayOfMonth}
                                onChange={(e) => setAlwDayOfMonth(e.target.value)}
                                className="w-full px-2 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs tabular-nums"
                              />
                            </label>
                          )}
                          <div className="sm:col-span-2 flex justify-end gap-1.5">
                            <button
                              type="submit"
                              disabled={busyKey === `alw-save-${ch.id}`}
                              className="w-full px-3 py-1.5 rounded-lg bg-[#1B6F50] text-white text-xs font-semibold cursor-pointer"
                            >
                              {editingAlwId ? 'Save' : 'Add'}
                            </button>
                          </div>
                        </form>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <div className="grid lg:grid-cols-12 gap-6 items-start">
            {/* Add Gummy Job */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (selectedJobChildIds.length === 0 || !jobTitle.trim()) return;
                void run('add-job', async () => {
                  const res = await createJobsForChildren(family.id, ownerId, {
                    childIds: selectedJobChildIds,
                    title: jobTitle,
                    description: jobDesc,
                    rewardCoins: Number(jobReward) || 0,
                    dueDate: jobDue,
                    recurrenceType: jobRecurrence,
                    recurrenceWeekdays: jobRecurrence === 'weekdays' ? jobWeekdays : undefined,
                    recurrenceDayOfMonth:
                      jobRecurrence === 'monthly' ? Number(jobMonthDay) || 1 : undefined,
                    sweetBoostType: jobBoostType,
                    sweetBoostValue: jobBoostType === 'fixed' ? Number(jobBoostValue) || 0 : 0,
                  });
                  setJobTitle('');
                  setJobDesc('');
                  setJobDue('');
                  setJobBoostType('none');
                  clearParentDraftKeys(family.id, ['jobTitle', 'jobDesc']);
                  onNotice(
                    res.createdIds.length > 1
                      ? `Created ${res.createdIds.length} independent Gummy Jobs.`
                      : 'Created Gummy Job.'
                  );
                });
              }}
              className="lg:col-span-5 bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-3.5"
            >
              <h2 className="font-display text-xl font-semibold text-[#1F2320]">Create Gummy Job</h2>

              <div>
                <p className="text-xs font-medium text-[#5B615C] mb-1.5">Assign to</p>
                <div className="flex flex-wrap gap-2">
                  {activeChildren.map((c) => {
                    const checked = selectedJobChildIds.includes(c.id);
                    return (
                      <label
                        key={c.id}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer ${
                          checked
                            ? 'border-[#1B6F50] bg-[#E7F3EE]/60 text-[#1F2320]'
                            : 'border-[#D4CEC2] bg-white text-[#5B615C]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            if (checked) {
                              setJobChildIds(selectedJobChildIds.filter((id) => id !== c.id));
                            } else {
                              setJobChildIds([...selectedJobChildIds, c.id]);
                            }
                          }}
                          className="rounded border-[#D4CEC2]"
                        />
                        {c.name}
                      </label>
                    );
                  })}
                </div>
                {selectedJobChildIds.length > 1 && (
                  <p className="text-[11px] text-[#7A807A] mt-1">
                    Each child gets their own separate job and reward.
                  </p>
                )}
              </div>

              <input
                type="text"
                maxLength={80}
                required
                value={jobTitle}
                onChange={(e) => setDraft('jobTitle', e.target.value, setJobTitle)}
                placeholder="Job title (e.g. Empty dishwasher)"
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
              />
              <input
                type="text"
                maxLength={240}
                value={jobDesc}
                onChange={(e) => setDraft('jobDesc', e.target.value, setJobDesc)}
                placeholder="Short instructions (optional)"
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
              />
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="block text-[11px] text-[#5B615C] mb-1">Reward ({family.currencyName})</span>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    value={jobReward}
                    onChange={(e) => setJobReward(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm tabular-nums"
                  />
                </label>
                <label className="block">
                  <span className="block text-[11px] text-[#5B615C] mb-1">Deadline (optional)</span>
                  <input
                    type="date"
                    value={jobDue}
                    onChange={(e) => setJobDue(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm tabular-nums"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="block text-[11px] text-[#5B615C] mb-1">Schedule</span>
                  <select
                    value={jobRecurrence}
                    onChange={(e) => setJobRecurrence(e.target.value as JobRecurrenceType)}
                    className="w-full px-2.5 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
                  >
                    <option value="one_off">One-off</option>
                    <option value="daily">Daily</option>
                    <option value="weekdays">Selected weekdays</option>
                    <option value="weekly">Weekly</option>
                    <option value="monthly">Monthly</option>
                  </select>
                </label>
                <label className="block">
                  <span className="block text-[11px] text-[#5B615C] mb-1">Sweet Boost</span>
                  <select
                    value={jobBoostType}
                    onChange={(e) => setJobBoostType(e.target.value as SweetBoostType)}
                    className="w-full px-2.5 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
                  >
                    <option value="none">None</option>
                    <option value="double">Double (2×)</option>
                    <option value="fixed">Extra +Coins</option>
                  </select>
                </label>
              </div>

              {jobRecurrence === 'weekdays' && (
                <div>
                  <span className="block text-[11px] text-[#5B615C] mb-1">Choose days</span>
                  <div className="flex flex-wrap gap-1.5">
                    {WEEKDAY_SHORT_LABELS.map((lbl, idx) => {
                      const active = jobWeekdays.includes(idx);
                      return (
                        <button
                          key={lbl}
                          type="button"
                          onClick={() => toggleWeekday(jobWeekdays, idx, setJobWeekdays)}
                          className={`px-2 py-1 rounded-md border text-[11px] font-medium cursor-pointer ${
                            active
                              ? 'border-[#1B6F50] bg-[#E7F3EE] text-[#1B6F50]'
                              : 'border-[#D4CEC2] text-[#5B615C]'
                          }`}
                        >
                          {lbl}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {jobRecurrence === 'monthly' && (
                <label className="block">
                  <span className="block text-[11px] text-[#5B615C] mb-1">
                    Day of month (1–31, shorter months use last day)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={jobMonthDay}
                    onChange={(e) => setJobMonthDay(e.target.value)}
                    className="w-28 px-3 py-1.5 rounded-lg border border-[#D4CEC2] text-sm tabular-nums"
                  />
                </label>
              )}

              {jobBoostType === 'fixed' && (
                <label className="block">
                  <span className="block text-[11px] text-[#5B615C] mb-1">
                    Extra Sweet Boost {family.currencyName}
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={100000}
                    value={jobBoostValue}
                    onChange={(e) => setJobBoostValue(e.target.value)}
                    className="w-32 px-3 py-1.5 rounded-lg border border-[#D4CEC2] text-sm tabular-nums"
                  />
                </label>
              )}

              <button
                type="submit"
                disabled={busyKey === 'add-job' || activeChildren.length === 0 || selectedJobChildIds.length === 0}
                className="w-full px-4 py-2.5 rounded-lg bg-[#1B6F50] text-white text-sm font-semibold hover:bg-[#13523B] cursor-pointer disabled:opacity-50"
              >
                {busyKey === 'add-job' ? 'Saving...' : 'Add job'}
              </button>
            </form>

            {/* Jobs List with Edit, Pause/Reactivate, Archive, Duplicate & Delegate */}
            <section className="lg:col-span-7 bg-white border border-[#E5E1D8] rounded-2xl p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <h2 className="font-display text-xl font-semibold text-[#1F2320]">
                  All Gummy Jobs
                </h2>
                {archivedJobCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowArchivedJobs((v) => !v)}
                    className="text-xs font-medium text-[#5B615C] hover:text-[#1F2320] underline underline-offset-2 cursor-pointer"
                  >
                    {showArchivedJobs ? 'Hide archived' : `Show archived (${archivedJobCount})`}
                  </button>
                )}
              </div>

              {visibleJobs.length === 0 ? (
                <p className="text-sm text-[#5B615C]">No jobs created yet.</p>
              ) : (
                <ul className="divide-y divide-[#E5E1D8]">
                  {visibleJobs.map((job) => {
                    const owner = childMap.get(job.childId);
                    const others = activeChildren.filter((c) => c.id !== job.childId);
                    const state = job.seriesState || 'active';
                    const isEditing = editingJobId === job.id;
                    const boostLabel = describeSweetBoost(job.sweetBoostType, job.sweetBoostValue);
                    const payout = calculateJobPayout({
                      baseRewardCoins: job.rewardCoins,
                      sweetBoostType: job.sweetBoostType,
                      sweetBoostValue: job.sweetBoostValue,
                    });

                    if (isEditing) {
                      return (
                        <li key={job.id} className="py-4 space-y-3 bg-[#F9F8F5] -mx-3 px-3 rounded-xl">
                          <div className="grid sm:grid-cols-2 gap-2.5">
                            <input
                              type="text"
                              maxLength={80}
                              value={editJobTitle}
                              onChange={(e) => setEditJobTitle(e.target.value)}
                              className="px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                              placeholder="Job title"
                            />
                            <select
                              value={editJobChildId}
                              onChange={(e) => setEditJobChildId(e.target.value)}
                              className="px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                            >
                              {childrenList.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name}
                                </option>
                              ))}
                            </select>
                          </div>
                          <input
                            type="text"
                            maxLength={240}
                            value={editJobDesc}
                            onChange={(e) => setEditJobDesc(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                            placeholder="Short instructions (optional)"
                          />
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            <input
                              type="number"
                              min={0}
                              max={100000}
                              value={editJobReward}
                              onChange={(e) => setEditJobReward(e.target.value)}
                              className="px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs tabular-nums"
                              placeholder="Coins"
                            />
                            <input
                              type="date"
                              value={editJobDue}
                              onChange={(e) => setEditJobDue(e.target.value)}
                              className="px-2 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs tabular-nums"
                            />
                            <select
                              value={editJobRecurrence}
                              onChange={(e) => setEditJobRecurrence(e.target.value as JobRecurrenceType)}
                              className="px-2 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                            >
                              <option value="one_off">One-off</option>
                              <option value="daily">Daily</option>
                              <option value="weekdays">Weekdays</option>
                              <option value="weekly">Weekly</option>
                              <option value="monthly">Monthly</option>
                            </select>
                            <select
                              value={editJobBoostType}
                              onChange={(e) => setEditJobBoostType(e.target.value as SweetBoostType)}
                              className="px-2 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                            >
                              <option value="none">No boost</option>
                              <option value="double">2× boost</option>
                              <option value="fixed">+Coins boost</option>
                            </select>
                          </div>
                          {editJobRecurrence === 'weekdays' && (
                            <div className="flex flex-wrap gap-1">
                              {WEEKDAY_SHORT_LABELS.map((lbl, idx) => (
                                <button
                                  key={lbl}
                                  type="button"
                                  onClick={() => toggleWeekday(editJobWeekdays, idx, setEditJobWeekdays)}
                                  className={`px-2 py-0.5 rounded border text-[11px] cursor-pointer ${
                                    editJobWeekdays.includes(idx)
                                      ? 'border-[#1B6F50] bg-[#E7F3EE] text-[#1B6F50]'
                                      : 'border-[#D4CEC2] bg-white text-[#5B615C]'
                                  }`}
                                >
                                  {lbl}
                                </button>
                              ))}
                            </div>
                          )}
                          {editJobRecurrence === 'monthly' && (
                            <input
                              type="number"
                              min={1}
                              max={31}
                              value={editJobMonthDay}
                              onChange={(e) => setEditJobMonthDay(e.target.value)}
                              className="w-24 px-2 py-1 rounded border border-[#D4CEC2] bg-white text-xs tabular-nums"
                            />
                          )}
                          {editJobBoostType === 'fixed' && (
                            <input
                              type="number"
                              min={1}
                              max={100000}
                              value={editJobBoostValue}
                              onChange={(e) => setEditJobBoostValue(e.target.value)}
                              className="w-28 px-2 py-1 rounded border border-[#D4CEC2] bg-white text-xs tabular-nums"
                              placeholder="+Bonus"
                            />
                          )}
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingJobId(null)}
                              className="px-3 py-1 rounded-lg border border-[#D4CEC2] bg-white text-xs text-[#5B615C] cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={busyKey === `edit-${job.id}`}
                              onClick={() =>
                                run(`edit-${job.id}`, async () => {
                                  await updateJob(family.id, job, {
                                    childId: editJobChildId,
                                    title: editJobTitle,
                                    description: editJobDesc,
                                    rewardCoins: Number(editJobReward) || 0,
                                    dueDate: editJobDue,
                                    recurrenceType: editJobRecurrence,
                                    recurrenceWeekdays:
                                      editJobRecurrence === 'weekdays' ? editJobWeekdays : undefined,
                                    recurrenceDayOfMonth:
                                      editJobRecurrence === 'monthly'
                                        ? Number(editJobMonthDay) || 1
                                        : undefined,
                                    sweetBoostType: editJobBoostType,
                                    sweetBoostValue:
                                      editJobBoostType === 'fixed'
                                        ? Number(editJobBoostValue) || 0
                                        : 0,
                                  });
                                  setEditingJobId(null);
                                  onNotice('Updated Gummy Job.');
                                })
                              }
                              className="px-3.5 py-1 rounded-lg bg-[#1B6F50] text-white text-xs font-semibold cursor-pointer"
                            >
                              Save
                            </button>
                          </div>
                        </li>
                      );
                    }

                    return (
                      <li key={job.id} className="py-3.5 space-y-2">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p
                              className={`text-sm font-semibold ${
                                state === 'active'
                                  ? 'text-[#1F2320]'
                                  : 'text-[#7A807A] line-through'
                              }`}
                            >
                              {job.title}
                            </p>
                            <p className="text-xs text-[#5B615C] tabular-nums mt-0.5">
                              {owner?.name || 'Child'} · {describeRecurrence(job)} ·{' '}
                              {job.status === 'approved' && typeof job.approvedAmountCoins === 'number'
                                ? `Paid ${job.approvedAmountCoins}`
                                : payout.boostCoins > 0
                                ? `${payout.baseRewardCoins} (+${payout.boostCoins} boost)`
                                : `${job.rewardCoins}`}{' '}
                              coins
                              {job.dueDate ? ` · Due ${formatShortDate(job.dueDate)}` : ''}
                              {' · '}
                              {state === 'archived'
                                ? 'archived'
                                : state === 'paused'
                                ? 'paused'
                                : job.status}
                            </p>
                            {boostLabel && job.status !== 'approved' && (
                              <p className="text-[11px] text-[#9F6313] mt-0.5">{boostLabel}</p>
                            )}
                            {job.status === 'rejected' && job.rejectionReason && (
                              <p className="text-[11px] text-[#B8424D] mt-0.5">
                                Reason: {job.rejectionReason}
                                {job.allowRetry === false ? ' (no retry)' : ''}
                              </p>
                            )}
                          </div>

                          {job.status !== 'approved' && (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => startEditJob(job)}
                                aria-label={`Edit ${job.title}`}
                                className="p-1.5 text-[#7A807A] hover:text-[#1F2320] cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={busyKey === `state-${job.id}`}
                                onClick={() =>
                                  run(`state-${job.id}`, async () => {
                                    const nextState = state === 'paused' ? 'active' : 'paused';
                                    await setJobSeriesState(
                                      family.id,
                                      getSeriesSiblings(job),
                                      nextState
                                    );
                                    onNotice(
                                      nextState === 'paused'
                                        ? `Paused "${job.title}".`
                                        : `Reactivated "${job.title}".`
                                    );
                                  })
                                }
                                aria-label={state === 'paused' ? `Reactivate ${job.title}` : `Pause ${job.title}`}
                                className="p-1.5 text-[#7A807A] hover:text-[#1B6F50] cursor-pointer"
                              >
                                {state === 'paused' ? (
                                  <Play className="w-3.5 h-3.5" />
                                ) : (
                                  <Pause className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={busyKey === `arch-${job.id}`}
                                onClick={() =>
                                  run(`arch-${job.id}`, async () => {
                                    const nextState = state === 'archived' ? 'active' : 'archived';
                                    await setJobSeriesState(
                                      family.id,
                                      getSeriesSiblings(job),
                                      nextState
                                    );
                                    onNotice(
                                      nextState === 'archived'
                                        ? `Archived "${job.title}".`
                                        : `Restored "${job.title}".`
                                    );
                                  })
                                }
                                aria-label={state === 'archived' ? `Restore ${job.title}` : `Archive ${job.title}`}
                                className="p-1.5 text-[#7A807A] hover:text-[#9F6313] cursor-pointer"
                              >
                                {state === 'archived' ? (
                                  <RotateCcw className="w-3.5 h-3.5" />
                                ) : (
                                  <Archive className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  run(`rm-${job.id}`, async () => {
                                    await deleteJob(family.id, job.id);
                                    onNotice(`Removed "${job.title}".`);
                                  })
                                }
                                aria-label={`Delete ${job.title}`}
                                className="p-1.5 text-[#7A807A] hover:text-[#B8424D] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>

                        {job.status !== 'approved' && state === 'active' && others.length > 0 && (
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
                              <span>Reassign:</span>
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
                    description: billDesc,
                    amountCoins: Number(billAmount) || 0,
                    cadence: billCadence,
                    billingDayOfMonth:
                      billCadence === 'Monthly'
                        ? Number(billDue.split('-')[2]) || 1
                        : undefined,
                    nextDueDate: billDue,
                  });
                  setBillTitle('');
                  setBillDesc('');
                  clearParentDraftKeys(family.id, ['billTitle']);
                  onNotice('Added Mini-Bill.');
                });
              }}
              className="lg:col-span-5 bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-3.5"
            >
              <div>
                <h2 className="font-display text-xl font-semibold text-[#1F2320]">Add Mini-Bill</h2>
                <p className="text-xs text-[#5B615C] mt-0.5">
                  Due bills catch up automatically when Parent Mode opens (no background scheduler). Short balances pay down to 0 with no debt or carryover.
                </p>
              </div>
              <select
                value={billChildId || firstChildId}
                onChange={(e) => setBillChildId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
              >
                {activeChildren.map((c) => (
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
                onChange={(e) => setDraft('billTitle', e.target.value, setBillTitle)}
                placeholder="e.g. Wi-Fi & Screen Share"
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
              />
              <input
                type="text"
                maxLength={240}
                value={billDesc}
                onChange={(e) => setBillDesc(e.target.value)}
                placeholder="Optional description"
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
                  <option value="Monthly">Monthly</option>
                  <option value="Weekly">Weekly</option>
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
                disabled={busyKey === 'add-bill' || activeChildren.length === 0}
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
                  {bills.map((bill) => {
                    const status = getBillStatus(bill);
                    const isEditing = editingBillId === bill.id;
                    if (isEditing) {
                      return (
                        <li key={bill.id} className="py-4 space-y-2.5 bg-[#F9F8F5] -mx-3 px-3 rounded-xl">
                          <input
                            type="text"
                            maxLength={80}
                            value={editBillTitle}
                            onChange={(e) => setEditBillTitle(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                          />
                          <input
                            type="text"
                            maxLength={240}
                            value={editBillDesc}
                            onChange={(e) => setEditBillDesc(e.target.value)}
                            placeholder="Description (optional)"
                            className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                          />
                          <div className="grid grid-cols-3 gap-2">
                            <input
                              type="number"
                              min={0}
                              max={100000}
                              value={editBillAmount}
                              onChange={(e) => setEditBillAmount(e.target.value)}
                              className="px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs tabular-nums"
                            />
                            <select
                              value={editBillCadence}
                              onChange={(e) => setEditBillCadence(e.target.value as BillCadence)}
                              className="px-2 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                            >
                              <option value="Monthly">Monthly</option>
                              <option value="Weekly">Weekly</option>
                            </select>
                            <input
                              type="date"
                              value={editBillDue}
                              onChange={(e) => setEditBillDue(e.target.value)}
                              className="px-2 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs tabular-nums"
                            />
                          </div>
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingBillId(null)}
                              className="px-3 py-1 rounded-lg border border-[#D4CEC2] bg-white text-xs cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                run(`edit-bill-${bill.id}`, async () => {
                                  await updateBill(family.id, bill, {
                                    title: editBillTitle,
                                    description: editBillDesc,
                                    amountCoins: Number(editBillAmount) || 0,
                                    cadence: editBillCadence,
                                    billingDayOfMonth:
                                      editBillCadence === 'Monthly'
                                        ? Number(editBillDue.split('-')[2]) || 1
                                        : undefined,
                                    nextDueDate: editBillDue,
                                  });
                                  setEditingBillId(null);
                                  onNotice(`Updated "${editBillTitle}".`);
                                })
                              }
                              className="px-3.5 py-1 rounded-lg bg-[#1B6F50] text-white text-xs font-semibold cursor-pointer"
                            >
                              Save
                            </button>
                          </div>
                        </li>
                      );
                    }
                    return (
                      <li key={bill.id} className="py-3 flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className={`text-sm font-semibold ${status === 'active' ? 'text-[#1F2320]' : 'text-[#7A807A] line-through'}`}>
                            {bill.title}
                          </p>
                          {bill.description && (
                            <p className="text-xs text-[#5B615C] mt-0.5">{bill.description}</p>
                          )}
                          <p className="text-xs text-[#5B615C] tabular-nums">
                            {childMap.get(bill.childId)?.name || 'Child'} · {bill.amountCoins} {family.currencyName} · {bill.cadence} · Due {formatShortDate(bill.nextDueDate)} · {status}
                          </p>
                          {bill.lastPaymentStatus && (
                            <p className="text-[11px] text-[#7A807A] mt-0.5 tabular-nums">
                              Last ({bill.lastScheduledDueDate ? formatShortDate(bill.lastScheduledDueDate) : '—'}):{' '}
                              {bill.lastPaymentStatus === 'full'
                                ? `Paid ${bill.lastPaidCoins ?? bill.amountCoins}`
                                : bill.lastPaymentStatus === 'partial'
                                ? `Partial ${bill.lastPaidCoins ?? 0} (${bill.lastShortfallCoins ?? 0} waived)`
                                : 'Skipped (0 balance)'}
                              {bill.lastProcessedAtIso ? ` · ${formatIsoMoment(bill.lastProcessedAtIso)}` : ''}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingBillId(bill.id);
                              setEditBillTitle(bill.title);
                              setEditBillDesc(bill.description || '');
                              setEditBillAmount(String(bill.amountCoins));
                              setEditBillCadence(bill.cadence);
                              setEditBillDue(bill.nextDueDate);
                            }}
                            aria-label={`Edit ${bill.title}`}
                            className="p-1 text-[#7A807A] hover:text-[#1F2320] cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          {status !== 'cancelled' && (
                            <button
                              type="button"
                              onClick={() =>
                                run(`bill-status-${bill.id}`, async () => {
                                  const next = status === 'active' ? 'paused' : 'active';
                                  await setBillStatus(family.id, bill, next);
                                  onNotice(
                                    next === 'paused'
                                      ? `Paused "${bill.title}".`
                                      : `Resumed "${bill.title}".`
                                  );
                                })
                              }
                              className="text-xs text-[#5B615C] underline underline-offset-2 cursor-pointer"
                            >
                              {status === 'active' ? 'Pause' : 'Resume'}
                            </button>
                          )}
                          {status !== 'cancelled' && (
                            <button
                              type="button"
                              onClick={() =>
                                run(`bill-cancel-${bill.id}`, async () => {
                                  await setBillStatus(family.id, bill, 'cancelled');
                                  onNotice(`Cancelled "${bill.title}". History preserved.`);
                                })
                              }
                              className="text-xs text-[#B8424D] underline underline-offset-2 cursor-pointer"
                            >
                              Cancel
                            </button>
                          )}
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
                    );
                  })}
                </ul>
              )}
            </section>
          </div>

          {/* Star Savings Options Config */}
          <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-semibold text-[#1F2320]">
                  Star Savings options
                </h2>
                <p className="text-xs text-[#5B615C] mt-0.5">
                  Configure fixed-term multipliers (no compounding). Goodness bonus is prepared for Stage 8 and is not applied yet.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setStarOptionsDraft((prev) => [
                    ...prev,
                    {
                      id: `opt_${Date.now().toString(36)}`,
                      label: 'New plan',
                      termDays: 21,
                      multiplier: 1.12,
                      allowEarlyBreak: true,
                    },
                  ])
                }
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#D4CEC2] text-xs font-medium text-[#1F2320] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add option
              </button>
            </div>
            <div className="space-y-2.5">
              {starOptionsDraft.map((opt, idx) => (
                <div
                  key={opt.id}
                  className="grid sm:grid-cols-12 gap-2.5 items-center p-3 rounded-xl bg-[#F9F8F5] border border-[#E5E1D8]"
                >
                  <input
                    type="text"
                    maxLength={60}
                    value={opt.label}
                    onChange={(e) =>
                      setStarOptionsDraft((prev) =>
                        prev.map((o, i) => (i === idx ? { ...o, label: e.target.value } : o))
                      )
                    }
                    className="sm:col-span-4 px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                    placeholder="Plan name"
                  />
                  <label className="sm:col-span-2 flex items-center gap-1 text-xs text-[#5B615C]">
                    <input
                      type="number"
                      min={1}
                      max={365}
                      value={opt.termDays}
                      onChange={(e) =>
                        setStarOptionsDraft((prev) =>
                          prev.map((o, i) =>
                            i === idx ? { ...o, termDays: Math.max(1, Number(e.target.value) || 1) } : o
                          )
                        )
                      }
                      className="w-full px-2 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs tabular-nums"
                    />
                    <span className="shrink-0">d</span>
                  </label>
                  <label className="sm:col-span-2 flex items-center gap-1 text-xs text-[#5B615C]">
                    <input
                      type="number"
                      min={1}
                      max={5}
                      step={0.01}
                      value={opt.multiplier}
                      onChange={(e) =>
                        setStarOptionsDraft((prev) =>
                          prev.map((o, i) =>
                            i === idx ? { ...o, multiplier: Math.max(1, Number(e.target.value) || 1) } : o
                          )
                        )
                      }
                      className="w-full px-2 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs tabular-nums"
                    />
                    <span className="shrink-0">{formatMultiplier(opt.multiplier)}</span>
                  </label>
                  <label className="sm:col-span-3 inline-flex items-center gap-1.5 text-xs text-[#5B615C] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={opt.allowEarlyBreak}
                      onChange={(e) =>
                        setStarOptionsDraft((prev) =>
                          prev.map((o, i) =>
                            i === idx ? { ...o, allowEarlyBreak: e.target.checked } : o
                          )
                        )
                      }
                    />
                    Allow early break
                  </label>
                  <div className="sm:col-span-1 flex justify-end">
                    <button
                      type="button"
                      disabled={starOptionsDraft.length <= 1}
                      onClick={() =>
                        setStarOptionsDraft((prev) => prev.filter((_, i) => i !== idx))
                      }
                      aria-label={`Remove ${opt.label}`}
                      className="p-1 text-[#7A807A] hover:text-[#B8424D] disabled:opacity-30 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <button
              type="button"
              disabled={busyKey === 'save-star-opts'}
              onClick={() =>
                run('save-star-opts', async () => {
                  await updateFamilyStarOptions(family.id, starOptionsDraft);
                  onNotice('Saved Star Savings options.');
                })
              }
              className="px-4 py-2 rounded-lg bg-[#1B6F50] text-white text-xs font-semibold hover:bg-[#13523B] cursor-pointer disabled:opacity-50"
            >
              Save Star options
            </button>
          </section>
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
                if (!isSafeImageUrl(itemImageUrl)) {
                  setActionError('Image URL must start with https://, http://, or /.');
                  return;
                }
                void run('add-item', async () => {
                  await createShopItem(family.id, ownerId, {
                    title: itemTitle,
                    description: itemDesc,
                    category: itemCat,
                    basePriceCoins: itemIsFree ? 0 : Math.max(0, Number(itemPrice) || 0),
                    isFree: itemIsFree,
                    imageUrl: itemImageUrl.trim() || undefined,
                    quantityLimit:
                      itemQtyLimit.trim() !== ''
                        ? Math.max(0, Math.round(Number(itemQtyLimit) || 0))
                        : null,
                    eligibleChildIds: itemEligibleIds,
                  });
                  setItemTitle('');
                  setItemDesc('');
                  setItemImageUrl('');
                  setItemQtyLimit('');
                  setItemIsFree(false);
                  setItemEligibleIds([]);
                  clearParentDraftKeys(family.id, ['itemTitle', 'itemDesc']);
                  onNotice('Added reward to the Gummy Shop.');
                });
              }}
              className="bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-3.5"
            >
              <div>
                <h2 className="font-display text-xl font-semibold text-[#1F2320]">Add Shop reward</h2>
                <p className="text-xs text-[#5B615C] mt-0.5">
                  Hide rewards instead of deleting them if you want to keep past purchase history clean.
                </p>
              </div>
              <input
                type="text"
                maxLength={80}
                required
                value={itemTitle}
                onChange={(e) => setDraft('itemTitle', e.target.value, setItemTitle)}
                placeholder="Reward title"
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
              />
              <input
                type="text"
                maxLength={200}
                value={itemDesc}
                onChange={(e) => setDraft('itemDesc', e.target.value, setItemDesc)}
                placeholder="Short description"
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={itemCat}
                  onChange={(e) => setItemCat(e.target.value as ModernShopCategory)}
                  className="px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
                >
                  {MODERN_SHOP_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={0}
                  max={100000}
                  disabled={itemIsFree}
                  value={itemIsFree ? '0' : itemPrice}
                  onChange={(e) => setItemPrice(e.target.value)}
                  placeholder="Price in Coins"
                  className="px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm tabular-nums disabled:bg-[#F3F1EC]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3 items-center">
                <label className="inline-flex items-center gap-2 text-xs text-[#5B615C] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={itemIsFree}
                    onChange={(e) => setItemIsFree(e.target.checked)}
                  />
                  Free reward (0 Coins)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100000}
                  value={itemQtyLimit}
                  onChange={(e) => setItemQtyLimit(e.target.value)}
                  placeholder="Stock limit (optional)"
                  className="px-3 py-1.5 rounded-lg border border-[#D4CEC2] text-xs tabular-nums"
                />
              </div>
              <input
                type="url"
                maxLength={400}
                value={itemImageUrl}
                onChange={(e) => setItemImageUrl(e.target.value)}
                placeholder="Image URL (optional, https://...)"
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-xs"
              />
              {activeChildren.length > 0 && (
                <div>
                  <span className="block text-[11px] text-[#5B615C] mb-1">
                    Who can see this reward? (leave unchecked for everyone)
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {activeChildren.map((c) => {
                      const checked = itemEligibleIds.includes(c.id);
                      return (
                        <label
                          key={c.id}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs cursor-pointer ${
                            checked
                              ? 'border-[#B8424D] bg-[#FCECEE] text-[#1F2320]'
                              : 'border-[#D4CEC2] text-[#5B615C]'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setItemEligibleIds((prev) =>
                                checked ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                              )
                            }
                          />
                          {c.name}
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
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
                {shopItems.map((it) => {
                  const isEditing = editingItemId === it.id;
                  if (isEditing) {
                    return (
                      <li key={it.id} className="py-4 space-y-2.5 bg-[#F9F8F5] -mx-3 px-3 rounded-xl">
                        <input
                          type="text"
                          maxLength={80}
                          value={editItemTitle}
                          onChange={(e) => setEditItemTitle(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                        />
                        <input
                          type="text"
                          maxLength={200}
                          value={editItemDesc}
                          onChange={(e) => setEditItemDesc(e.target.value)}
                          placeholder="Description"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <select
                            value={editItemCat}
                            onChange={(e) => setEditItemCat(e.target.value as ModernShopCategory)}
                            className="px-2 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                          >
                            {MODERN_SHOP_CATEGORIES.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                          <input
                            type="number"
                            min={0}
                            max={100000}
                            disabled={editItemIsFree}
                            value={editItemIsFree ? '0' : editItemPrice}
                            onChange={(e) => setEditItemPrice(e.target.value)}
                            className="px-2 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs tabular-nums disabled:bg-[#F3F1EC]"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2 items-center">
                          <label className="inline-flex items-center gap-1.5 text-xs text-[#5B615C] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={editItemIsFree}
                              onChange={(e) => setEditItemIsFree(e.target.checked)}
                            />
                            Free (0 Coins)
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={100000}
                            value={editItemQtyLimit}
                            onChange={(e) => setEditItemQtyLimit(e.target.value)}
                            placeholder="Stock limit"
                            className="px-2 py-1 rounded-lg border border-[#D4CEC2] bg-white text-xs tabular-nums"
                          />
                        </div>
                        <input
                          type="url"
                          maxLength={400}
                          value={editItemImageUrl}
                          onChange={(e) => setEditItemImageUrl(e.target.value)}
                          placeholder="Image URL (optional)"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs"
                        />
                        {activeChildren.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {activeChildren.map((c) => {
                              const checked = editItemEligibleIds.includes(c.id);
                              return (
                                <label
                                  key={c.id}
                                  className="inline-flex items-center gap-1 text-[11px] text-[#5B615C] cursor-pointer"
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      setEditItemEligibleIds((prev) =>
                                        checked ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                                      )
                                    }
                                  />
                                  {c.name}
                                </label>
                              );
                            })}
                          </div>
                        )}
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingItemId(null)}
                            className="px-3 py-1 rounded-lg border border-[#D4CEC2] bg-white text-xs cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              run(`edit-item-${it.id}`, async () => {
                                await updateShopItem(family.id, it, {
                                  title: editItemTitle,
                                  description: editItemDesc,
                                  category: editItemCat,
                                  basePriceCoins: editItemIsFree ? 0 : Math.max(0, Number(editItemPrice) || 0),
                                  isFree: editItemIsFree,
                                  imageUrl: editItemImageUrl.trim(),
                                  quantityLimit:
                                    editItemQtyLimit.trim() !== ''
                                      ? Math.max(0, Math.round(Number(editItemQtyLimit) || 0))
                                      : null,
                                  eligibleChildIds: editItemEligibleIds,
                                });
                                setEditingItemId(null);
                                onNotice(`Updated "${editItemTitle}".`);
                              })
                            }
                            className="px-3.5 py-1 rounded-lg bg-[#B8424D] text-white text-xs font-semibold cursor-pointer"
                          >
                            Save
                          </button>
                        </div>
                      </li>
                    );
                  }
                  const hasLimit = it.quantityLimit !== null && it.quantityLimit !== undefined;
                  return (
                    <li key={it.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className={`text-sm font-semibold ${it.active ? 'text-[#1F2320]' : 'text-[#7A807A] line-through'}`}>
                          {it.title}
                        </p>
                        <p className="text-xs text-[#5B615C] tabular-nums">
                          {normalizeShopCategory(it.category)} ·{' '}
                          {it.isFree || it.basePriceCoins === 0
                            ? 'Free'
                            : `${it.basePriceCoins} ${family.currencyName}`}
                          {hasLimit ? ` · ${it.quantityRemaining ?? it.quantityLimit}/${it.quantityLimit} left` : ''}
                          {Array.isArray(it.eligibleChildIds) && it.eligibleChildIds.length > 0
                            ? ` · ${it.eligibleChildIds.map((id) => childMap.get(id)?.name || id).join(', ')}`
                            : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingItemId(it.id);
                            setEditItemTitle(it.title);
                            setEditItemDesc(it.description || '');
                            setEditItemCat(normalizeShopCategory(it.category));
                            setEditItemPrice(String(it.basePriceCoins));
                            setEditItemIsFree(Boolean(it.isFree) || it.basePriceCoins === 0);
                            setEditItemImageUrl(it.imageUrl || '');
                            setEditItemQtyLimit(
                              it.quantityLimit !== null && it.quantityLimit !== undefined
                                ? String(it.quantityLimit)
                                : ''
                            );
                            setEditItemEligibleIds(it.eligibleChildIds || []);
                          }}
                          aria-label={`Edit ${it.title}`}
                          className="p-1 text-[#7A807A] hover:text-[#1F2320] cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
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
                  );
                })}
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
                  clearParentDraftKeys(family.id, ['advTitle', 'advDesc']);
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
                onChange={(e) => setDraft('advTitle', e.target.value, setAdvTitle)}
                placeholder="e.g. Board game picnic in the living room"
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm"
              />
              <input
                type="text"
                maxLength={240}
                value={advDesc}
                onChange={(e) => setDraft('advDesc', e.target.value, setAdvDesc)}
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
                clearParentDraftKeys(family.id, ['goodTitle', 'goodNote']);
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
                {activeChildren.map((c) => (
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
              onChange={(e) => setDraft('goodTitle', e.target.value, setGoodTitle)}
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
                onChange={(e) => setDraft('goodNote', e.target.value, setGoodNote)}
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
                  clearParentDraftKeys(family.id, ['comTitle']);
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
                  <option value="parent">Parent promise</option>
                  <option value="child">Child promise</option>
                </select>
              </div>
              <input
                type="text"
                maxLength={100}
                required
                value={comTitle}
                onChange={(e) => setDraft('comTitle', e.target.value, setComTitle)}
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
                disabled={activeChildren.length === 0}
                className="w-full px-4 py-2.5 rounded-lg bg-[#3C4D7E] text-white text-sm font-semibold hover:bg-[#2B3860] cursor-pointer"
              >
                Save commitment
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
          {/* Add Child */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!newChildName.trim()) return;
              if (newChildPin && !isValidPinFormat(newChildPin)) {
                setActionError(`Child PIN must be ${MIN_PIN_LENGTH} to 12 digits, or left blank.`);
                return;
              }
              void run('add-child', async () => {
                await addChild(family.id, ownerId, {
                  name: newChildName,
                  age: Number(newChildAge) || 8,
                  avatarColor: newChildColor,
                  allowanceAmount: Number(newChildAllowance) || 0,
                  allowanceDay: newChildDay,
                  startingCoins: Number(newChildCoins) || 0,
                  initialPin: newChildPin,
                  authorizedBy: activeParentName,
                });
                const addedName = newChildName;
                setNewChildName('');
                setNewChildPin('');
                clearParentDraftKeys(family.id, ['newChildName']);
                onNotice(`Added ${addedName} to the family!`);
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
                onChange={(e) => setDraft('newChildName', e.target.value, setNewChildName)}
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
            <label className="block">
              <span className="block text-xs text-[#5B615C] mb-1">
                Child PIN (6–12 digits, optional — can be set later)
              </span>
              <input
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                value={newChildPin}
                onChange={(e) => setNewChildPin(sanitizePinInput(e.target.value))}
                placeholder="e.g. 123456"
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm font-mono tracking-widest"
              />
            </label>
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
              disabled={busyKey === 'add-child'}
              className="w-full px-4 py-2.5 rounded-lg bg-[#1B6F50] text-white text-sm font-semibold hover:bg-[#13523B] disabled:opacity-60 cursor-pointer"
            >
              Add child
            </button>
          </form>

          {/* Family Settings */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run('fam-settings', async () => {
                await updateFamilySettings(family.id, {
                  name: famName,
                  parentDisplayName: famParent,
                  currencyName: famCurrency,
                  timezone: famTimezone,
                  inactivityTimeoutMinutes: Number(famTimeout) || DEFAULT_INACTIVITY_MINUTES,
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
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="block text-xs text-[#5B615C] mb-1">Family timezone</span>
                <select
                  value={famTimezone}
                  onChange={(e) => setFamTimezone(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
                >
                  {timezoneChoices.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="block text-xs text-[#5B615C] mb-1">Auto-lock Parent Mode</span>
                <select
                  value={famTimeout}
                  onChange={(e) => setFamTimeout(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white"
                >
                  {INACTIVITY_OPTIONS.map((mins) => (
                    <option key={mins} value={mins}>
                      After {mins} min idle
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <button
              type="submit"
              disabled={busyKey === 'fam-settings'}
              className="w-full px-4 py-2.5 rounded-lg border border-[#D4CEC2] text-[#1F2320] text-sm font-semibold hover:bg-[#F3F1EC] disabled:opacity-60 cursor-pointer"
            >
              Save settings
            </button>
          </form>

          {/* Children List with Edit, Reset PIN, Archive/Restore */}
          <section className="lg:col-span-12 bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-4">
            <h3 className="font-display text-lg font-semibold">Children</h3>
            {activeChildren.length === 0 ? (
              <p className="text-sm text-[#5B615C]">No active children added yet.</p>
            ) : (
              <ul className="divide-y divide-[#E5E1D8]">
                {activeChildren.map((ch) => {
                  const swatch = AVATAR_SWATCHES[ch.avatarColor] || AVATAR_SWATCHES.emerald;
                  const g = getGoodnessBenefits(ch.goodnessScore);
                  const hasPin = credMap.has(ch.id);
                  const isEditing = editingChildId === ch.id;
                  const isResettingPin = pinResetChildId === ch.id;

                  return (
                    <li key={ch.id} className="py-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-4">
                        <div className="flex items-center gap-3">
                          <span
                            className={`w-9 h-9 rounded-full ${swatch.bg} ${swatch.text} flex items-center justify-center font-semibold text-sm`}
                          >
                            {ch.name.charAt(0).toUpperCase()}
                          </span>
                          <div>
                            <p className="text-sm font-semibold text-[#1F2320]">
                              {ch.name}, age {ch.age}{' '}
                              <span className="text-xs font-normal text-[#7A807A]">
                                · {hasPin ? 'PIN set' : 'No PIN set'}
                              </span>
                            </p>
                            <p className="text-xs text-[#5B615C] tabular-nums">
                              {ch.coinBalance} {family.currencyName} · Goodness {ch.goodnessScore} ({g.tierName}) · {ch.allowanceAmount} every {ch.allowanceDay}
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onPreviewChild(ch.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] text-xs font-medium text-[#5B615C] hover:text-[#1F2320] cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                            Preview
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (isEditing) {
                                setEditingChildId(null);
                              } else {
                                setPinResetChildId(null);
                                setEditingChildId(ch.id);
                                setEditName(ch.name);
                                setEditAge(String(ch.age));
                                setEditColor(ch.avatarColor);
                                setEditAllowance(String(ch.allowanceAmount));
                                setEditDay(ch.allowanceDay);
                                setEditNextDate(ch.nextAllowanceDate || todayIso());
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] text-xs font-medium text-[#5B615C] hover:text-[#1F2320] cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (isResettingPin) {
                                setPinResetChildId(null);
                              } else {
                                setEditingChildId(null);
                                setPinResetChildId(ch.id);
                                setChildPinInput('');
                                setChildPinConfirm('');
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] text-xs font-medium text-[#1B6F50] hover:bg-[#E7F3EE]/60 cursor-pointer"
                          >
                            <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                            {hasPin ? 'Reset PIN' : 'Set PIN'}
                          </button>
                          <button
                            type="button"
                            disabled={busyKey === `archive-${ch.id}`}
                            onClick={() =>
                              run(`archive-${ch.id}`, async () => {
                                await archiveChild(family.id, ch.id);
                                onNotice(`Archived ${ch.name}. All history was preserved.`);
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] text-xs font-medium text-[#7A807A] hover:text-[#B8424D] cursor-pointer"
                          >
                            <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                            Archive
                          </button>
                        </div>
                      </div>

                      {isEditing && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void run(`edit-${ch.id}`, async () => {
                              await updateChildProfile(family.id, ch.id, {
                                name: editName,
                                age: Number(editAge) || ch.age,
                                avatarColor: editColor,
                                allowanceAmount: Number(editAllowance) || 0,
                                allowanceDay: editDay,
                                nextAllowanceDate: editNextDate,
                              });
                              setEditingChildId(null);
                              onNotice(`Updated ${editName}’s profile.`);
                            });
                          }}
                          className="p-4 rounded-xl bg-[#F9F8F5] border border-[#E5E1D8] grid sm:grid-cols-6 gap-3 items-end"
                        >
                          <label className="sm:col-span-2 block">
                            <span className="block text-xs text-[#5B615C] mb-1">Name</span>
                            <input
                              type="text"
                              maxLength={40}
                              required
                              value={editName}
                              onChange={(e) => setEditName(e.target.value)}
                              className="w-full px-3 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-sm"
                            />
                          </label>
                          <label className="block">
                            <span className="block text-xs text-[#5B615C] mb-1">Age</span>
                            <input
                              type="number"
                              min={1}
                              max={21}
                              value={editAge}
                              onChange={(e) => setEditAge(e.target.value)}
                              className="w-full px-3 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-sm tabular-nums"
                            />
                          </label>
                          <label className="block">
                            <span className="block text-xs text-[#5B615C] mb-1">Allowance</span>
                            <input
                              type="number"
                              min={0}
                              max={10000}
                              value={editAllowance}
                              onChange={(e) => setEditAllowance(e.target.value)}
                              className="w-full px-3 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-sm tabular-nums"
                            />
                          </label>
                          <label className="block">
                            <span className="block text-xs text-[#5B615C] mb-1">Payday</span>
                            <select
                              value={editDay}
                              onChange={(e) => setEditDay(e.target.value as AllowanceDay)}
                              className="w-full px-2 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-sm"
                            >
                              {ALLOWANCE_DAYS.map((d) => (
                                <option key={d} value={d}>
                                  {d}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="block">
                            <span className="block text-xs text-[#5B615C] mb-1">Next payday</span>
                            <input
                              type="date"
                              value={editNextDate}
                              onChange={(e) => setEditNextDate(e.target.value)}
                              className="w-full px-2 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-xs tabular-nums"
                            />
                          </label>
                          <div className="sm:col-span-6 flex flex-wrap items-center justify-between gap-3 pt-1">
                            <div className="flex items-center gap-2">
                              {AVATAR_COLORS.map((color) => (
                                <button
                                  key={color}
                                  type="button"
                                  onClick={() => setEditColor(color)}
                                  className={`w-6 h-6 rounded-full ${AVATAR_SWATCHES[color].bg} cursor-pointer ${
                                    editColor === color ? 'ring-2 ring-offset-1 ring-[#1F2320]' : ''
                                  }`}
                                  aria-label={AVATAR_SWATCHES[color].label}
                                />
                              ))}
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingChildId(null)}
                                className="px-3 py-1.5 rounded-lg border border-[#D4CEC2] text-xs font-medium text-[#5B615C] cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                className="px-3.5 py-1.5 rounded-lg bg-[#1B6F50] text-white text-xs font-semibold hover:bg-[#13523B] cursor-pointer"
                              >
                                Save profile
                              </button>
                            </div>
                          </div>
                        </form>
                      )}

                      {isResettingPin && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (!isValidPinFormat(childPinInput)) {
                              setActionError(`Child PIN must be ${MIN_PIN_LENGTH} to 12 digits.`);
                              return;
                            }
                            if (childPinInput !== childPinConfirm) {
                              setActionError('The two child PIN entries do not match.');
                              return;
                            }
                            void run(`pin-${ch.id}`, async () => {
                              await setChildPin(family.id, ownerId, ch.id, childPinInput);
                              setChildPinInput('');
                              setChildPinConfirm('');
                              setPinResetChildId(null);
                              onNotice(`Updated PIN for ${ch.name}.`);
                            });
                          }}
                          className="p-4 rounded-xl bg-[#F9F8F5] border border-[#E5E1D8] flex flex-wrap items-end gap-3"
                        >
                          <label className="flex-1 min-w-[140px]">
                            <span className="block text-xs text-[#5B615C] mb-1">
                              New PIN for {ch.name} (6–12 digits)
                            </span>
                            <input
                              type="password"
                              inputMode="numeric"
                              autoComplete="new-password"
                              value={childPinInput}
                              onChange={(e) => setChildPinInput(sanitizePinInput(e.target.value))}
                              className="w-full px-3 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-sm font-mono tracking-widest"
                            />
                          </label>
                          <label className="flex-1 min-w-[140px]">
                            <span className="block text-xs text-[#5B615C] mb-1">Confirm PIN</span>
                            <input
                              type="password"
                              inputMode="numeric"
                              autoComplete="new-password"
                              value={childPinConfirm}
                              onChange={(e) => setChildPinConfirm(sanitizePinInput(e.target.value))}
                              className="w-full px-3 py-1.5 rounded-lg border border-[#D4CEC2] bg-white text-sm font-mono tracking-widest"
                            />
                          </label>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setPinResetChildId(null)}
                              className="px-3 py-1.5 rounded-lg border border-[#D4CEC2] text-xs font-medium text-[#5B615C] cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              className="px-3.5 py-1.5 rounded-lg bg-[#1B6F50] text-white text-xs font-semibold hover:bg-[#13523B] cursor-pointer"
                            >
                              Save PIN
                            </button>
                          </div>
                        </form>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {archivedChildren.length > 0 && (
              <div className="pt-4 border-t border-[#E5E1D8]">
                <h4 className="text-xs font-semibold text-[#7A807A] mb-2">
                  Archived children (history preserved)
                </h4>
                <ul className="divide-y divide-[#E5E1D8]">
                  {archivedChildren.map((ch) => (
                    <li key={ch.id} className="py-2.5 flex items-center justify-between gap-4">
                      <div>
                        <p className="text-sm font-medium text-[#5B615C]">{ch.name}</p>
                        <p className="text-xs text-[#7A807A] tabular-nums">
                          {ch.coinBalance} {family.currencyName} · Goodness {ch.goodnessScore}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busyKey === `restore-${ch.id}`}
                        onClick={() =>
                          run(`restore-${ch.id}`, async () => {
                            await restoreChild(family.id, ch.id);
                            onNotice(`Restored ${ch.name} to the active family list.`);
                          })
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#D4CEC2] text-xs font-medium text-[#1B6F50] hover:bg-[#E7F3EE]/60 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        Restore
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* Multi-Parent Access & PIN Security */}
          <section className="lg:col-span-6 bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-5">
            <div>
              <h2 className="font-display text-xl font-semibold text-[#1F2320]">
                Parents & PIN security
              </h2>
              <p className="text-sm text-[#5B615C] mt-1">
                Each parent can have their own PIN under the shared family Google account. Changing any Parent PIN requires fresh Google verification.
              </p>
            </div>

            <ul className="divide-y divide-[#E5E1D8]">
              {familyParents.map((p) => {
                const isEditingP = editingParentId === p.id;
                const isArchivedP = p.status === 'archived';
                const hasPinP = credMap.has(p.id);
                return (
                  <li key={p.id} className="py-3 flex flex-wrap items-center justify-between gap-2">
                    {isEditingP ? (
                      <div className="flex flex-wrap items-center gap-2 w-full">
                        <input
                          type="text"
                          maxLength={60}
                          value={editParentName}
                          onChange={(e) => setEditParentName(e.target.value)}
                          className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => setEditingParentId(null)}
                          className="px-2.5 py-1 rounded-lg border border-[#D4CEC2] text-xs cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            run(`edit-parent-${p.id}`, async () => {
                              await updateParentProfile(family, p.id, { displayName: editParentName });
                              setEditingParentId(null);
                              onNotice(`Renamed parent profile to ${editParentName}.`);
                            })
                          }
                          className="px-3 py-1 rounded-lg bg-[#1B6F50] text-white text-xs font-semibold cursor-pointer"
                        >
                          Save
                        </button>
                      </div>
                    ) : (
                      <>
                        <div>
                          <p className={`text-sm font-semibold ${isArchivedP ? 'text-[#7A807A] line-through' : 'text-[#1F2320]'}`}>
                            {p.displayName}
                            {p.id === activeParentId ? ' (You)' : ''}
                          </p>
                          <p className="text-xs text-[#7A807A]">
                            {isArchivedP ? 'Archived' : 'Active'} · {hasPinP ? 'PIN set' : 'No PIN set'}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingParentId(p.id);
                              setEditParentName(p.displayName);
                            }}
                            className="text-xs text-[#5B615C] underline cursor-pointer"
                          >
                            Rename
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              run(`archive-parent-${p.id}`, async () => {
                                await updateParentProfile(family, p.id, {
                                  status: isArchivedP ? 'active' : 'archived',
                                });
                                onNotice(
                                  isArchivedP
                                    ? `Restored ${p.displayName}.`
                                    : `Archived ${p.displayName}.`
                                );
                              })
                            }
                            className="text-xs text-[#7A807A] underline cursor-pointer"
                          >
                            {isArchivedP ? 'Restore' : 'Archive'}
                          </button>
                        </div>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newParentName.trim()) return;
                if (!isValidPinFormat(newParentProfilePin)) {
                  setActionError(`New parent PIN must be ${MIN_PIN_LENGTH} to 12 digits.`);
                  return;
                }
                void run('add-parent', async () => {
                  const created = await addParentProfile(
                    family,
                    ownerId,
                    newParentName,
                    newParentProfilePin
                  );
                  setNewParentName('');
                  setNewParentProfilePin('');
                  onNotice(`Added parent profile "${created.displayName}".`);
                });
              }}
              className="grid sm:grid-cols-12 gap-2 items-end pt-3 border-t border-[#E5E1D8]"
            >
              <label className="sm:col-span-5 block">
                <span className="block text-[11px] text-[#5B615C] mb-1">Add parent name</span>
                <input
                  type="text"
                  maxLength={60}
                  value={newParentName}
                  onChange={(e) => setNewParentName(e.target.value)}
                  placeholder="e.g. Sarah"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] text-xs"
                />
              </label>
              <label className="sm:col-span-4 block">
                <span className="block text-[11px] text-[#5B615C] mb-1">PIN (6–12 digits)</span>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  value={newParentProfilePin}
                  onChange={(e) => setNewParentProfilePin(sanitizePinInput(e.target.value))}
                  placeholder="123456"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-[#D4CEC2] text-xs font-mono tracking-widest"
                />
              </label>
              <button
                type="submit"
                disabled={busyKey === 'add-parent'}
                className="sm:col-span-3 px-3 py-1.5 rounded-lg border border-[#1B6F50] text-[#1B6F50] text-xs font-semibold hover:bg-[#E7F3EE] cursor-pointer"
              >
                Add parent
              </button>
            </form>

            {family.parentPin ? (
              <p className="text-xs text-[#7B4B0B] bg-[#FDF4E7] border border-[#C98A2B]/30 rounded-lg px-3.5 py-2">
                A legacy plaintext PIN field is still present on this older family record. Saving a new PIN below clears it safely without deleting any history.
              </p>
            ) : null}

            <div className="pt-3 border-t border-[#E5E1D8] space-y-3">
              <p className="text-xs font-semibold text-[#1F2320]">Reset a Parent PIN</p>
              {familyParents.length > 1 && (
                <select
                  value={pinTargetParentId}
                  onChange={(e) => setPinTargetParentId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-xs bg-white"
                >
                  {familyParents.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.displayName}
                    </option>
                  ))}
                </select>
              )}
              {!pinReauthed ? (
                <button
                  type="button"
                  disabled={busyKey === 'reauth-parent-pin'}
                  onClick={() =>
                    run('reauth-parent-pin', async () => {
                      const ok = await onGoogleReauthForPin();
                      if (ok) {
                        setPinReauthed(true);
                        onNotice('Google verification confirmed. You can now set a new Parent PIN.');
                      }
                    })
                  }
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-[#D4CEC2] text-[#1F2320] text-sm font-semibold hover:bg-[#F3F1EC] disabled:opacity-60 cursor-pointer"
                >
                  <KeyRound className="w-4 h-4 text-[#1B6F50]" aria-hidden="true" />
                  {busyKey === 'reauth-parent-pin'
                    ? 'Verifying with Google...'
                    : 'Verify with Google to change PIN'}
                </button>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!isValidPinFormat(newParentPin)) {
                      setActionError(`Parent PIN must be ${MIN_PIN_LENGTH} to 12 digits.`);
                      return;
                    }
                    if (newParentPin !== confirmParentPin) {
                      setActionError('The two Parent PIN entries do not match.');
                      return;
                    }
                    void run('save-parent-pin', async () => {
                      await setParentPin(
                        family.id,
                        ownerId,
                        newParentPin,
                        Boolean(family.parentPin && pinTargetParentId === 'parent'),
                        pinTargetParentId
                      );
                      setNewParentPin('');
                      setConfirmParentPin('');
                      setPinReauthed(false);
                      onNotice('Parent PIN updated and stored as a salted hash.');
                    });
                  }}
                  className="space-y-3"
                >
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block">
                      <span className="block text-xs text-[#5B615C] mb-1">New PIN (6–12 digits)</span>
                      <input
                        type="password"
                        inputMode="numeric"
                        autoComplete="new-password"
                        value={newParentPin}
                        onChange={(e) => setNewParentPin(sanitizePinInput(e.target.value))}
                        className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm font-mono tracking-widest"
                      />
                    </label>
                    <label className="block">
                      <span className="block text-xs text-[#5B615C] mb-1">Confirm PIN</span>
                      <input
                        type="password"
                        inputMode="numeric"
                        autoComplete="new-password"
                        value={confirmParentPin}
                        onChange={(e) => setConfirmParentPin(sanitizePinInput(e.target.value))}
                        className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm font-mono tracking-widest"
                      />
                    </label>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPinReauthed(false);
                        setNewParentPin('');
                        setConfirmParentPin('');
                      }}
                      className="px-3.5 py-2 rounded-lg border border-[#D4CEC2] text-xs font-medium text-[#5B615C] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={busyKey === 'save-parent-pin'}
                      className="px-4 py-2 rounded-lg bg-[#1B6F50] text-white text-xs font-semibold hover:bg-[#13523B] cursor-pointer"
                    >
                      Save new Parent PIN
                    </button>
                  </div>
                </form>
              )}
            </div>
            <p className="flex items-start gap-2 text-xs text-[#7A807A] pt-2 border-t border-[#E5E1D8]">
              <Shield className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#1B6F50]" aria-hidden="true" />
              <span>
                PINs are hashed client-side (PBKDF2-SHA-256) as household safeguards for shared devices. All family records remain owned by one Google account.
              </span>
            </p>
          </section>

          {/* Device Role Setup */}
          <div className="lg:col-span-6">
            <DeviceSetupCard
              childrenList={childrenList}
              initialPrefs={devicePrefs}
              mode="settings"
              onSave={(prefs) => {
                onSaveDevicePrefs(prefs);
                onNotice(`This device is now set as a ${prefs.deviceRole === 'parent' ? 'Parent' : 'Child'} device.`);
              }}
            />
          </div>

          {/* Verified Backup */}
          <div className="lg:col-span-12">
            <BackupExportCard familyId={family.id} ownerId={ownerId} onNotice={onNotice} />
          </div>
        </div>
      )}
    </div>
  );
};
