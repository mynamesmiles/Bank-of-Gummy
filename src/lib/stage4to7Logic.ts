import {
  ActiveTab,
  Adventure,
  AllowanceDay,
  AllowanceSchedule,
  ChildProfile,
  Family,
  FamilyParent,
  MiniBill,
  ModernShopCategory,
  ShopCategory,
  ShopItem,
  StarSaving,
  StarSavingOption,
} from '../types';
import { addDaysIso, advanceBillDate, advanceMonthlyClamped } from './dates';

// --- Stage 1: Multi-Parent Helpers ---
export function getFamilyParents(family: Pick<Family, 'parentDisplayName' | 'parents'>): FamilyParent[] {
  if (Array.isArray(family.parents) && family.parents.length > 0) {
    return family.parents.filter((p) => p && p.id && p.displayName);
  }
  return [
    {
      id: 'parent',
      displayName: family.parentDisplayName || 'Parent',
      status: 'active',
    },
  ];
}

export function getActiveFamilyParents(family: Pick<Family, 'parentDisplayName' | 'parents'>): FamilyParent[] {
  const all = getFamilyParents(family);
  const active = all.filter((p) => p.status !== 'archived');
  return active.length > 0 ? active : all.slice(0, 1);
}

// --- Stage 4: Mini-Bills Logic ---
export function getBillStatus(bill: Pick<MiniBill, 'active' | 'status'>): 'active' | 'paused' | 'cancelled' {
  if (bill.status === 'cancelled') return 'cancelled';
  if (bill.status === 'paused') return 'paused';
  if (bill.status === 'active') return 'active';
  return bill.active ? 'active' : 'paused';
}

export interface MiniBillPaymentPlan {
  status: 'full' | 'partial' | 'skipped_zero';
  dueAmount: number;
  deductedCoins: number;
  shortfallCoins: number;
  balanceAfter: number;
}

/**
 * Pure Mini-Bill payment rule:
 * - Full payment when child can afford it.
 * - Partial payment down to 0 when child has fewer Coins (no debt, no negative balance, no carryover/retry).
 * - Zero deducted (marked skipped_zero) when child balance is 0.
 */
export function computeMiniBillPayment(
  currentBalance: number,
  billAmount: number
): MiniBillPaymentPlan {
  const bal = Math.max(0, Math.round(Number.isFinite(currentBalance) ? currentBalance : 0));
  const due = Math.max(0, Math.round(Number.isFinite(billAmount) ? billAmount : 0));

  if (due === 0) {
    return { status: 'full', dueAmount: 0, deductedCoins: 0, shortfallCoins: 0, balanceAfter: bal };
  }
  if (bal <= 0) {
    return {
      status: 'skipped_zero',
      dueAmount: due,
      deductedCoins: 0,
      shortfallCoins: due,
      balanceAfter: 0,
    };
  }
  if (bal >= due) {
    return {
      status: 'full',
      dueAmount: due,
      deductedCoins: due,
      shortfallCoins: 0,
      balanceAfter: bal - due,
    };
  }
  return {
    status: 'partial',
    dueAmount: due,
    deductedCoins: bal,
    shortfallCoins: due - bal,
    balanceAfter: 0,
  };
}

export function computeDueBillDates(
  nextDueDate: string,
  cadence: 'Weekly' | 'Monthly',
  asOfIso: string,
  anchorDayOfMonth?: number,
  maxOccurrences = 12
): { dueDates: string[]; nextAfter: string } {
  const dueDates: string[] = [];
  let cursor = nextDueDate;
  const anchor = anchorDayOfMonth ?? (Number(nextDueDate.split('-')[2]) || 1);

  while (cursor && cursor <= asOfIso && dueDates.length < maxOccurrences) {
    dueDates.push(cursor);
    cursor = advanceBillDate(cursor, cadence, anchor);
  }
  return { dueDates, nextAfter: cursor };
}

// --- Stage 5: Multiple Allowances Logic ---
export const DAY_NAME_TO_INDEX: Record<AllowanceDay, number> = {
  Sunday: 0,
  Monday: 1,
  Tuesday: 2,
  Wednesday: 3,
  Thursday: 4,
  Friday: 5,
  Saturday: 6,
};

export const WEEKDAY_NAMES: readonly AllowanceDay[] = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export function nextWeekdayDateOnOrAfter(baseIso: string, weekday: number): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(y || 2026, (m || 1) - 1, d || 1);
  const target = ((Math.round(weekday) % 7) + 7) % 7;
  const diff = (target - dt.getDay() + 7) % 7;
  return addDaysIso(baseIso, diff);
}

export function nextMonthlyDateOnOrAfter(baseIso: string, dayOfMonth: number): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const year = y || 2026;
  const month = m || 1;
  const day = d || 1;
  const anchor = Math.max(1, Math.min(31, Math.round(dayOfMonth)));
  const daysThisMonth = new Date(year, month, 0).getDate();
  const targetThisMonth = Math.min(anchor, daysThisMonth);
  if (targetThisMonth >= day) {
    return `${year}-${String(month).padStart(2, '0')}-${String(targetThisMonth).padStart(2, '0')}`;
  }
  return advanceMonthlyClamped(
    `${year}-${String(month).padStart(2, '0')}-${String(targetThisMonth).padStart(2, '0')}`,
    anchor
  );
}

export function advanceAllowanceScheduleDate(
  currentIso: string,
  cadence: 'Weekly' | 'Monthly',
  dayOfMonth?: number
): string {
  return cadence === 'Weekly'
    ? addDaysIso(currentIso, 7)
    : advanceMonthlyClamped(currentIso, dayOfMonth);
}

export function computeDueAllowanceDates(
  nextDueDate: string,
  cadence: 'Weekly' | 'Monthly',
  asOfIso: string,
  dayOfMonth?: number,
  maxOccurrences = 12
): { dueDates: string[]; nextAfter: string } {
  const dueDates: string[] = [];
  let cursor = nextDueDate;
  const anchor = dayOfMonth ?? (Number(nextDueDate.split('-')[2]) || 1);

  while (cursor && cursor <= asOfIso && dueDates.length < maxOccurrences) {
    dueDates.push(cursor);
    cursor = advanceAllowanceScheduleDate(cursor, cadence, anchor);
  }
  return { dueDates, nextAfter: cursor };
}

/**
 * Returns a child's effective allowance schedules without losing legacy single weekly allowance.
 * If child.allowances is present (even empty after explicit migration/removal), use it directly.
 * Otherwise adapt the legacy single allowance fields cleanly.
 */
export function getEffectiveAllowanceSchedules(
  child: Pick<
    ChildProfile,
    'id' | 'allowanceAmount' | 'allowanceDay' | 'nextAllowanceDate' | 'allowances'
  >
): Array<AllowanceSchedule & { isLegacyAdapter?: boolean }> {
  if (Array.isArray(child.allowances)) {
    return child.allowances;
  }
  if (child.allowanceAmount > 0 && child.nextAllowanceDate) {
    return [
      {
        id: 'legacy_weekly',
        label: `${child.allowanceDay} Pocket Money`,
        amountCoins: child.allowanceAmount,
        cadence: 'Weekly',
        weekday: DAY_NAME_TO_INDEX[child.allowanceDay] ?? 0,
        nextDueDate: child.nextAllowanceDate,
        status: 'active',
        isLegacyAdapter: true,
      },
    ];
  }
  return [];
}

export function describeAllowanceSchedule(schedule: AllowanceSchedule): string {
  if (schedule.cadence === 'Monthly') {
    const dom = schedule.dayOfMonth ?? (Number(schedule.nextDueDate.split('-')[2]) || 1);
    return `Monthly on day ${dom}`;
  }
  const dayIdx = schedule.weekday ?? 0;
  return `Weekly every ${WEEKDAY_NAMES[dayIdx] || 'Sunday'}`;
}

// --- Stage 6: Star Savings Logic ---
export const DEFAULT_STAR_OPTIONS: StarSavingOption[] = [
  { id: 'star_7', label: '7-day Mini Star', termDays: 7, multiplier: 1.06, allowEarlyBreak: true },
  { id: 'star_14', label: '14-day Steady Star', termDays: 14, multiplier: 1.1, allowEarlyBreak: true },
  { id: 'star_30', label: '30-day Big Star', termDays: 30, multiplier: 1.16, allowEarlyBreak: false },
];

export function getFamilyStarOptions(
  family: Pick<Family, 'starSavingOptions'>
): StarSavingOption[] {
  if (Array.isArray(family.starSavingOptions) && family.starSavingOptions.length > 0) {
    return family.starSavingOptions;
  }
  return DEFAULT_STAR_OPTIONS;
}

export function formatMultiplier(multiplier: number): string {
  return `${Number(multiplier || 1).toFixed(2).replace(/\.?0+$/, '')}×`;
}

export function multiplierFromBaseRate(baseRatePercent: number): number {
  return Math.round((1 + Math.max(0, baseRatePercent) / 100) * 1000) / 1000;
}

export function baseRateFromMultiplier(multiplier: number): number {
  return Math.max(0, Math.min(50, Math.round((Math.max(1, multiplier) - 1) * 100)));
}

/**
 * Prepared Stage 8 hook for Goodness bonus on Star Savings PROFIT ONLY (evaluated at maturity).
 * Scale: 50 = 0%, 60 = 2%, 70 = 4%, 80 = 6%, 90 = 8%, 100 = 10%.
 * Stage 6 does NOT automatically invoke this; it remains null/disabled until Stage 8.
 */
export function calculateStarGoodnessBonusPercent(goodnessScoreAtMaturity: number | null): number {
  if (goodnessScoreAtMaturity === null || !Number.isFinite(goodnessScoreAtMaturity)) {
    return 0;
  }
  const clamped = Math.max(0, Math.min(100, goodnessScoreAtMaturity));
  if (clamped <= 50) return 0;
  return Math.round((clamped - 50) * 0.2 * 10) / 10;
}

export interface StarContractPayoutResult {
  principalCoins: number;
  multiplier: number;
  baseProfitCoins: number;
  goodnessBonusPercent: number;
  goodnessBonusOnProfitCoins: number;
  totalProfitCoins: number;
  totalPayoutCoins: number;
}

/**
 * Non-compounding fixed-term Star Savings calculation.
 * - Uses contract multiplier (or legacy baseRatePercent when multiplier is absent).
 * - Never forces a minimum 1-Coin profit when multiplier is 1.0×.
 * - If goodnessScoreAtMaturity is omitted/null (Stage 6 default), no Goodness bonus is applied.
 */
export function calculateStarContractPayout(params: {
  principalCoins: number;
  multiplier?: number;
  baseRatePercent?: number;
  goodnessScoreAtMaturity?: number | null;
  legacyLockedGoodnessBonusPercent?: number;
}): StarContractPayoutResult {
  const principal = Math.max(0, Math.round(params.principalCoins));
  const multiplier =
    typeof params.multiplier === 'number' && Number.isFinite(params.multiplier) && params.multiplier >= 1
      ? params.multiplier
      : multiplierFromBaseRate(params.baseRatePercent ?? 0);

  const baseProfitCoins = Math.max(0, Math.round(principal * (multiplier - 1)));
  const bonusPct =
    params.goodnessScoreAtMaturity !== undefined
      ? calculateStarGoodnessBonusPercent(params.goodnessScoreAtMaturity)
      : 0;

  // Legacy pre-Stage-6 contracts only keep their stored rate if multiplier is absent
  const legacyBonusCoins =
    params.multiplier === undefined && (params.legacyLockedGoodnessBonusPercent ?? 0) > 0
      ? Math.max(0, Math.round((principal * (params.legacyLockedGoodnessBonusPercent ?? 0)) / 100))
      : 0;

  const goodnessBonusOnProfitCoins =
    bonusPct > 0 ? Math.round((baseProfitCoins * bonusPct) / 100) : legacyBonusCoins;

  const totalProfitCoins = baseProfitCoins + goodnessBonusOnProfitCoins;
  return {
    principalCoins: principal,
    multiplier,
    baseProfitCoins,
    goodnessBonusPercent: bonusPct,
    goodnessBonusOnProfitCoins,
    totalProfitCoins,
    totalPayoutCoins: principal + totalProfitCoins,
  };
}

export function getSavingDisplayMultiplier(saving: Pick<StarSaving, 'multiplier' | 'baseRatePercent'>): number {
  if (typeof saving.multiplier === 'number' && saving.multiplier >= 1) {
    return saving.multiplier;
  }
  return multiplierFromBaseRate(saving.baseRatePercent || 0);
}

// --- Stage 7: Gummy Shop Helpers ---
export const MODERN_SHOP_CATEGORIES: readonly ModernShopCategory[] = [
  'Little Treats',
  'Fun Stuff',
  'Big Adventures',
  'Dream Rewards',
] as const;

const LEGACY_TO_MODERN_CATEGORY: Record<ShopCategory, ModernShopCategory> = {
  'Little Treats': 'Little Treats',
  'Fun Stuff': 'Fun Stuff',
  'Big Adventures': 'Big Adventures',
  'Dream Rewards': 'Dream Rewards',
  Treat: 'Little Treats',
  Toy: 'Fun Stuff',
  Experience: 'Big Adventures',
  'Family Time': 'Dream Rewards',
};

export function normalizeShopCategory(category: ShopCategory): ModernShopCategory {
  return LEGACY_TO_MODERN_CATEGORY[category] || 'Fun Stuff';
}

export function isChildEligibleForShopItem(
  item: Pick<ShopItem, 'eligibleChildIds'>,
  childId: string
): boolean {
  if (!Array.isArray(item.eligibleChildIds) || item.eligibleChildIds.length === 0) {
    return true;
  }
  return item.eligibleChildIds.includes(childId);
}

export function isShopItemInStock(
  item: Pick<ShopItem, 'quantityLimit' | 'quantityRemaining'>
): boolean {
  if (item.quantityLimit === null || item.quantityLimit === undefined) return true;
  const remaining = item.quantityRemaining ?? item.quantityLimit;
  return remaining > 0;
}

export function calculateGoalProgressPercent(coinBalance: number, targetCoins: number): number {
  if (!Number.isFinite(targetCoins) || targetCoins <= 0) return 0;
  const bal = Math.max(0, Number.isFinite(coinBalance) ? coinBalance : 0);
  return Math.min(100, Math.round((bal / targetCoins) * 100));
}

export function isSafeImageUrl(url: string | undefined): boolean {
  if (!url || !url.trim()) return true;
  const trimmed = url.trim();
  return /^https?:\/\/.+/i.test(trimmed) || trimmed.startsWith('/');
}

// --- Coming Up Cross-Feature Integration ---
export interface ComingUpEvent {
  id: string;
  date: string;
  kind: string;
  title: string;
  detail: string;
  tone: 'banker' | 'shopkeeper' | 'judge';
  targetTab: ActiveTab;
  awaitingParentProcessing?: boolean;
}

function daysDiffFromIso(baseIso: string, targetIso: string): number {
  const [y1, m1, d1] = baseIso.split('-').map(Number);
  const [y2, m2, d2] = targetIso.split('-').map(Number);
  const a = Date.UTC(y1 || 2026, (m1 || 1) - 1, d1 || 1);
  const b = Date.UTC(y2 || 2026, (m2 || 1) - 1, d2 || 1);
  return Math.round((b - a) / 86400000);
}

/**
 * Builds the calm date-ordered "Coming Up" list:
 * - Allowances & Mini-Bills only appear within the preceding week (<= 7 days away) OR if due/overdue
 *   (clearly marked as awaiting parent check — never claiming overdue items were already paid).
 * - Star Savings maturities and upcoming Gummy Adventures appear by date.
 * - No full calendar and no projected future Coin balance.
 */
export function buildComingUpEvents(params: {
  child: ChildProfile;
  currencyName: string;
  bills: MiniBill[];
  savings: StarSaving[];
  adventures: Adventure[];
  commitments?: import('../types').Commitment[];
  today: string;
}): ComingUpEvent[] {
  const { child, currencyName, bills, savings, adventures, commitments = [], today } = params;
  const items: ComingUpEvent[] = [];

  // Allowances (within 7 days or overdue awaiting Parent Mode processing)
  const schedules = getEffectiveAllowanceSchedules(child).filter(
    (s) => s.status === 'active' && s.amountCoins > 0 && s.nextDueDate
  );
  schedules.forEach((s) => {
    const diff = daysDiffFromIso(today, s.nextDueDate);
    if (diff <= 7) {
      const overdue = diff <= 0;
      items.push({
        id: `allow-${s.id}`,
        date: s.nextDueDate,
        kind: 'Pocket money',
        title: s.label,
        detail: overdue
          ? `+${s.amountCoins} ${currencyName} · Awaiting parent check`
          : `+${s.amountCoins} ${currencyName}`,
        tone: 'banker',
        targetTab: 'banker',
        awaitingParentProcessing: overdue,
      });
    }
  });

  // Mini-Bills (within 7 days or overdue awaiting Parent Mode processing)
  bills
    .filter((b) => b.childId === child.id && getBillStatus(b) === 'active' && b.nextDueDate)
    .forEach((b) => {
      const diff = daysDiffFromIso(today, b.nextDueDate);
      if (diff <= 7) {
        const overdue = diff <= 0;
        items.push({
          id: `bill-${b.id}`,
          date: b.nextDueDate,
          kind: 'Mini-Bill',
          title: b.title,
          detail: overdue
            ? `${b.amountCoins} ${currencyName} · Due — awaiting parent check`
            : `${b.amountCoins} ${currencyName} · ${b.cadence}`,
          tone: 'banker',
          targetTab: 'banker',
          awaitingParentProcessing: overdue,
        });
      }
    });

  // Active Star Savings maturities (with estimated Goodness profit bonus at maturity)
  savings
    .filter((s) => s.childId === child.id && s.status === 'active' && s.maturesDate)
    .forEach((s) => {
      const diff = daysDiffFromIso(today, s.maturesDate);
      const calc = calculateStarContractPayout({
        principalCoins: s.principalCoins,
        multiplier: s.multiplier,
        baseRatePercent: s.baseRatePercent,
        goodnessScoreAtMaturity: child.goodnessScore,
        legacyLockedGoodnessBonusPercent: s.goodnessBonusPercent,
      });
      const overdue = diff <= 0;
      items.push({
        id: `sav-${s.id}`,
        date: s.maturesDate,
        kind: 'Star matures',
        title: s.label,
        detail: overdue
          ? `${calc.totalPayoutCoins} ${currencyName} · Ready on next parent check`
          : `${calc.totalPayoutCoins} ${currencyName} expected`,
        tone: 'banker',
        targetTab: 'banker',
        awaitingParentProcessing: overdue,
      });
    });

  // Upcoming Family Commitments (scheduled / active / postponed)
  commitments
    .filter(
      (c) =>
        c.childId === child.id &&
        c.dueDate &&
        (c.status === 'scheduled' || c.status === 'active' || c.status === 'postponed')
    )
    .forEach((c) => {
      items.push({
        id: `com-${c.id}`,
        date: c.dueDate,
        kind: c.adventureId ? 'Gummy Adventure' : 'Family Commitment',
        title: c.title,
        detail: c.status === 'postponed' ? 'Postponed · check updated date' : 'Family promise',
        tone: 'judge',
        targetTab: 'judge',
      });
    });

  // Upcoming free Gummy Adventures not already represented by a linked commitment
  const linkedAdvIds = new Set(commitments.map((c) => c.adventureId).filter(Boolean));
  adventures
    .filter((a) => a.status === 'upcoming' && a.scheduledDate && !linkedAdvIds.has(a.id) && a.inPool === undefined)
    .forEach((a) => {
      items.push({
        id: `adv-${a.id}`,
        date: a.scheduledDate,
        kind: 'Gummy Adventure',
        title: a.title,
        detail: 'Free family time',
        tone: 'shopkeeper',
        targetTab: 'shopkeeper',
      });
    });

  return items.sort((a, b) => a.date.localeCompare(b.date));
}
