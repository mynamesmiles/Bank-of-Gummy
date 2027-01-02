import { GummyJob, JobRecurrenceType, SweetBoostType } from '../types';
import { addDaysIso, todayIso } from './dates';
import { sanitizeIdSegment } from './ledgerLogic';

export const RECURRENCE_LABELS: Record<JobRecurrenceType, string> = {
  one_off: 'One-off',
  daily: 'Daily',
  weekdays: 'Selected weekdays',
  weekly: 'Weekly',
  monthly: 'Monthly',
};

export const WEEKDAY_SHORT_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export const MAX_CATCHUP_OCCURRENCES = 7;

export function jobOccurrenceId(seriesId: string, childId: string, occurrenceDate: string): string {
  const s = sanitizeIdSegment(seriesId, 32);
  const c = sanitizeIdSegment(childId, 32);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(occurrenceDate) ? occurrenceDate : todayIso();
  return `occ_${s}_${c}_${d}`;
}

export function isValidIsoDate(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function daysInMonth(year: number, month1To12: number): number {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

export function weekdayOfIso(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * Clamps a requested day-of-month (1..31) to the final available day of the target month.
 * e.g. day 31 in Feb 2027 -> 2027-02-28; day 31 in Feb 2028 (leap year) -> 2028-02-29.
 */
export function clampMonthlyDate(year: number, month1To12: number, targetDay: number): string {
  const safeDay = Math.max(1, Math.min(31, Math.round(targetDay)));
  const maxDay = daysInMonth(year, month1To12);
  const actualDay = Math.min(safeDay, maxDay);
  return `${String(year).padStart(4, '0')}-${String(month1To12).padStart(2, '0')}-${String(actualDay).padStart(2, '0')}`;
}

export interface RecurrenceRuleInput {
  recurrenceType: JobRecurrenceType;
  recurrenceWeekdays?: number[];
  recurrenceDayOfMonth?: number;
}

export function normalizeWeekdays(days?: number[]): number[] {
  if (!Array.isArray(days)) return [];
  const valid = Array.from(
    new Set(
      days
        .map((d) => Math.round(Number(d)))
        .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    )
  ).sort((a, b) => a - b);
  return valid.slice(0, 7);
}

export function describeRecurrence(job: Pick<GummyJob, 'recurrenceType' | 'recurrenceWeekdays' | 'recurrenceDayOfMonth'>): string {
  const type = job.recurrenceType || 'one_off';
  if (type === 'one_off') return 'One-off';
  if (type === 'daily') return 'Every day';
  if (type === 'weekly') {
    const wd = normalizeWeekdays(job.recurrenceWeekdays);
    return wd.length > 0 ? `Weekly (${WEEKDAY_SHORT_LABELS[wd[0]]})` : 'Weekly';
  }
  if (type === 'weekdays') {
    const wd = normalizeWeekdays(job.recurrenceWeekdays);
    if (wd.length === 0) return 'Selected days';
    if (wd.length === 5 && wd.join(',') === '1,2,3,4,5') return 'Mon–Fri';
    return wd.map((d) => WEEKDAY_SHORT_LABELS[d]).join(', ');
  }
  if (type === 'monthly') {
    const dom = job.recurrenceDayOfMonth;
    return dom ? `Monthly (day ${dom})` : 'Monthly';
  }
  return 'One-off';
}

/**
 * Computes the next scheduled ISO date strictly after `afterIso`.
 * Returns null for one_off jobs or malformed dates.
 */
export function nextOccurrenceAfter(afterIso: string, rule: RecurrenceRuleInput): string | null {
  if (!isValidIsoDate(afterIso)) return null;
  const type = rule.recurrenceType || 'one_off';
  if (type === 'one_off') return null;

  if (type === 'daily') {
    return addDaysIso(afterIso, 1);
  }

  if (type === 'weekly') {
    return addDaysIso(afterIso, 7);
  }

  if (type === 'weekdays') {
    const selected = normalizeWeekdays(rule.recurrenceWeekdays);
    if (selected.length === 0) return null;
    for (let offset = 1; offset <= 7; offset += 1) {
      const candidate = addDaysIso(afterIso, offset);
      if (selected.includes(weekdayOfIso(candidate))) {
        return candidate;
      }
    }
    return null;
  }

  if (type === 'monthly') {
    const [y, m, d] = afterIso.split('-').map(Number);
    const targetDay =
      typeof rule.recurrenceDayOfMonth === 'number' &&
      rule.recurrenceDayOfMonth >= 1 &&
      rule.recurrenceDayOfMonth <= 31
        ? rule.recurrenceDayOfMonth
        : d;
    const nextMonth = m === 12 ? 1 : m + 1;
    const nextYear = m === 12 ? y + 1 : y;
    return clampMonthlyDate(nextYear, nextMonth, targetDay);
  }

  return null;
}

/**
 * Computes missed/due occurrence dates strictly after `lastOccurrenceDate` up to `upToIso` (inclusive).
 * Capped at `maxCount` (default 7) to keep catch-up calm and quota-friendly.
 */
export function computeDueOccurrenceDates(
  lastOccurrenceDate: string,
  rule: RecurrenceRuleInput,
  upToIso: string,
  maxCount = MAX_CATCHUP_OCCURRENCES
): string[] {
  if (rule.recurrenceType === 'one_off') return [];
  if (!isValidIsoDate(lastOccurrenceDate) || !isValidIsoDate(upToIso)) return [];
  if (lastOccurrenceDate >= upToIso) return [];

  const dates: string[] = [];
  let cursor = lastOccurrenceDate;
  while (dates.length < maxCount) {
    const next = nextOccurrenceAfter(cursor, rule);
    if (!next || next > upToIso) break;
    dates.push(next);
    cursor = next;
  }
  return dates;
}

/**
 * Computes the first occurrence date on or after `startIso` for a newly created recurring job.
 */
export function firstOccurrenceOnOrAfter(startIso: string, rule: RecurrenceRuleInput): string {
  const safeStart = isValidIsoDate(startIso) ? startIso : todayIso();
  if (rule.recurrenceType === 'weekdays') {
    const selected = normalizeWeekdays(rule.recurrenceWeekdays);
    if (selected.length === 0) return safeStart;
    if (selected.includes(weekdayOfIso(safeStart))) return safeStart;
    for (let offset = 1; offset <= 7; offset += 1) {
      const candidate = addDaysIso(safeStart, offset);
      if (selected.includes(weekdayOfIso(candidate))) return candidate;
    }
  }
  if (rule.recurrenceType === 'monthly') {
    const [y, m, d] = safeStart.split('-').map(Number);
    const targetDay = rule.recurrenceDayOfMonth || d;
    const candidate = clampMonthlyDate(y, m, targetDay);
    if (candidate >= safeStart) return candidate;
    const nextMonth = m === 12 ? 1 : m + 1;
    const nextYear = m === 12 ? y + 1 : y;
    return clampMonthlyDate(nextYear, nextMonth, targetDay);
  }
  return safeStart;
}

export interface JobPayoutCalculation {
  baseRewardCoins: number;
  sweetBoostType: SweetBoostType;
  sweetBoostValue: number;
  boostCoins: number;
  /** Pre-override reward (base + Sweet Boost, with optional future Goodness multiplier hook). */
  calculatedRewardCoins: number;
  /** Final payout written to the ledger (override if parent changed it, otherwise calculated). */
  finalRewardCoins: number;
  overridden: boolean;
}

/**
 * Single source of truth for Stage 3 job payouts.
 * Automatic Goodness bonuses are intentionally NOT applied here yet (`goodnessMultiplier` defaults to 1),
 * keeping a clean extension point for a future Goodness stage without rewriting Gummy Jobs.
 */
export function calculateJobPayout(params: {
  baseRewardCoins: number;
  sweetBoostType?: SweetBoostType;
  sweetBoostValue?: number;
  overrideRewardCoins?: number | null;
  /** Reserved for future Goodness integration. Defaults to 1 (no automatic bonus). */
  goodnessMultiplier?: number;
}): JobPayoutCalculation {
  const base = Math.max(0, Math.min(1000000, Math.round(params.baseRewardCoins || 0)));
  const boostType: SweetBoostType = params.sweetBoostType || 'none';
  const rawBoostVal = Math.max(0, Math.min(100000, Math.round(params.sweetBoostValue || 0)));

  let boostCoins = 0;
  let storedBoostVal = 0;
  if (boostType === 'double') {
    boostCoins = base;
    storedBoostVal = 0;
  } else if (boostType === 'fixed') {
    boostCoins = rawBoostVal;
    storedBoostVal = rawBoostVal;
  }

  const multiplier =
    typeof params.goodnessMultiplier === 'number' && Number.isFinite(params.goodnessMultiplier) && params.goodnessMultiplier > 0
      ? params.goodnessMultiplier
      : 1;

  const calculatedRewardCoins = Math.max(
    0,
    Math.min(1000000, Math.round((base + boostCoins) * multiplier))
  );

  const hasOverride =
    params.overrideRewardCoins !== undefined && params.overrideRewardCoins !== null;
  const finalRewardCoins = hasOverride
    ? Math.max(0, Math.min(1000000, Math.round(params.overrideRewardCoins as number)))
    : calculatedRewardCoins;

  return {
    baseRewardCoins: base,
    sweetBoostType: boostType,
    sweetBoostValue: storedBoostVal,
    boostCoins,
    calculatedRewardCoins,
    finalRewardCoins,
    overridden: hasOverride && finalRewardCoins !== calculatedRewardCoins,
  };
}

export function describeSweetBoost(
  sweetBoostType?: SweetBoostType,
  sweetBoostValue?: number
): string | null {
  if (!sweetBoostType || sweetBoostType === 'none') return null;
  if (sweetBoostType === 'double') return 'Double reward Sweet Boost';
  if (sweetBoostType === 'fixed' && (sweetBoostValue || 0) > 0) {
    return `+${Math.round(sweetBoostValue || 0)} bonus Sweet Boost`;
  }
  return null;
}

export interface PlannedRecurringOccurrence {
  id: string;
  seriesId: string;
  childId: string;
  occurrenceDate: string;
  template: GummyJob;
}

/**
 * Pure catch-up planner that inspects existing jobs and determines which missing recurring
 * occurrences should be created up to `upToIso` (defaults to todayIso()).
 * Never creates duplicates and skips paused/archived series.
 */
export function planRecurringCatchUp(
  jobs: GummyJob[],
  upToIso = todayIso()
): PlannedRecurringOccurrence[] {
  const existingIds = new Set(jobs.map((j) => j.id));
  const latestBySeriesChild = new Map<string, GummyJob>();

  for (const job of jobs) {
    if (!job.seriesId || !job.recurrenceType || job.recurrenceType === 'one_off') continue;
    const key = `${job.seriesId}::${job.childId}`;
    const prev = latestBySeriesChild.get(key);
    const jobDate = job.occurrenceDate || job.dueDate || '';
    const prevDate = prev ? prev.occurrenceDate || prev.dueDate || '' : '';
    if (!prev || jobDate > prevDate) {
      latestBySeriesChild.set(key, job);
    }
  }

  const planned: PlannedRecurringOccurrence[] = [];
  for (const latest of latestBySeriesChild.values()) {
    const state = latest.seriesState || 'active';
    if (state !== 'active') continue;
    const lastDate = latest.occurrenceDate || latest.dueDate || '';
    if (!lastDate) continue;

    const dueDates = computeDueOccurrenceDates(
      lastDate,
      {
        recurrenceType: latest.recurrenceType || 'one_off',
        recurrenceWeekdays: latest.recurrenceWeekdays,
        recurrenceDayOfMonth: latest.recurrenceDayOfMonth,
      },
      upToIso
    );
    for (const occDate of dueDates) {
      const id = jobOccurrenceId(latest.seriesId!, latest.childId, occDate);
      if (existingIds.has(id)) continue;
      planned.push({
        id,
        seriesId: latest.seriesId!,
        childId: latest.childId,
        occurrenceDate: occDate,
        template: latest,
      });
    }
  }
  return planned;
}

export function isJobOccurrenceActive(job: Pick<GummyJob, 'seriesState'>): boolean {
  return (job.seriesState || 'active') === 'active';
}

export function canChildSubmitJob(job: Pick<GummyJob, 'status' | 'seriesState' | 'allowRetry'>): boolean {
  if (!isJobOccurrenceActive(job)) return false;
  if (job.status === 'open') return true;
  if (job.status === 'returned') return job.allowRetry !== false;
  if (job.status === 'rejected') return job.allowRetry !== false;
  return false;
}
