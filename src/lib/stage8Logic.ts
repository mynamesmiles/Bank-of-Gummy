import {
  Adventure,
  Commitment,
  CommitmentStatus,
  ConcernKind,
  FairnessConcern,
  GoodnessCategory,
  HeroEvent,
  HeroThumbDirection,
  JudgeAdjustmentMode,
  JudgeAuditEntry,
  JudgeCoinDirection,
  JudgeCorrectionEntry,
  JudgeOutcomeType,
} from '../types';
import { applyHeroThumb, HeroState, HeroTransitionResult } from './heroScore';
import { sanitizeIdSegment } from './ledgerLogic';

// --- Part 1: Goodness Categories ---
export const GOODNESS_POSITIVE_CATEGORIES: readonly GoodnessCategory[] = [
  'Kindness',
  'Honesty',
  'Helpfulness',
  'Responsibility',
  'Trust',
  'Contribution',
  'Keeping Promises',
] as const;

export const GOODNESS_ALL_CATEGORIES: readonly GoodnessCategory[] = [
  ...GOODNESS_POSITIVE_CATEGORIES,
  'Consequence',
] as const;

// --- Part 2: Gummy Judge Constants & Pure Helpers ---
export const CHILD_CONCERN_KINDS: readonly ConcernKind[] = [
  'Broken Family Promise',
  'Missed Activity',
  'Unfairness',
  'Parent Lost Temper',
] as const;

export const PARENT_ISSUE_OUTCOMES: ReadonlyArray<{
  value: JudgeOutcomeType;
  label: string;
  description: string;
}> = [
  {
    value: 'warning',
    label: 'Warning',
    description: 'Record a calm reminder with no Coin or privilege penalty.',
  },
  {
    value: 'coin_deduction',
    label: 'Coin deduction',
    description: 'Deduct whole Coins via the ledger (cannot go below 0).',
  },
  {
    value: 'privilege_restriction',
    label: 'Time-based privilege restriction (record only)',
    description: 'Record a temporary privilege pause — does not lock devices or apps.',
  },
  {
    value: 'no_consequence',
    label: 'No consequence / close',
    description: 'Close the issue after talking it through together.',
  },
] as const;

export const CHILD_COMPLAINT_OUTCOMES: ReadonlyArray<{
  value: JudgeOutcomeType;
  label: string;
  description: string;
}> = [
  { value: 'apology', label: 'Apology', description: 'Acknowledge what happened and apologise.' },
  { value: 'explanation', label: 'Explanation', description: 'Explain clearly why it happened.' },
  { value: 'makeup_activity', label: 'Make-up activity', description: 'Plan a make-up family activity.' },
  { value: 'reschedule', label: 'Rescheduling', description: 'Agree a new day for the missed plan.' },
  {
    value: 'coin_compensation',
    label: 'Small Coin compensation',
    description: 'Award small Coin compensation via the atomic ledger.',
  },
  {
    value: 'privilege_treat',
    label: 'Privilege or special treat',
    description: 'Offer a thoughtful privilege or treat.',
  },
  { value: 'family_time', label: 'Family time', description: 'Set aside dedicated family time.' },
  {
    value: 'declined_with_explanation',
    label: 'Decline with explanation',
    description: 'Explain calmly why the request is declined.',
  },
] as const;

const OUTCOME_LABELS: Record<JudgeOutcomeType, string> = {
  warning: 'Warning',
  coin_deduction: 'Coin deduction',
  privilege_restriction: 'Privilege restriction (record only)',
  no_consequence: 'No consequence / closed',
  apology: 'Apology',
  explanation: 'Explanation',
  makeup_activity: 'Make-up activity',
  reschedule: 'Rescheduling',
  coin_compensation: 'Small Coin compensation',
  privilege_treat: 'Privilege or special treat',
  family_time: 'Family time',
  declined_with_explanation: 'Declined with explanation',
};

export function getJudgeOutcomeLabel(outcome?: JudgeOutcomeType): string {
  if (!outcome) return 'Pending decision';
  return OUTCOME_LABELS[outcome] || outcome;
}

export function isParentInitiatedCase(c: Pick<FairnessConcern, 'initiatedBy' | 'kind'>): boolean {
  return c.initiatedBy === 'parent' || c.kind === 'Parent Issue';
}

export function formatRestrictionDuration(minutes?: number): string {
  const m = Math.max(0, Math.round(minutes || 0));
  if (m === 0) return '0 min';
  if (m % 1440 === 0) {
    const days = m / 1440;
    return `${days} day${days === 1 ? '' : 's'}`;
  }
  if (m % 60 === 0) {
    const hrs = m / 60;
    return `${hrs} hour${hrs === 1 ? '' : 's'}`;
  }
  return `${m} min`;
}

/**
 * Computes the net Coin delta required when amending an existing Judge consequence or compensation.
 * Positive returned delta means add Coins to child (e.g. reducing a fine or increasing compensation).
 * Negative returned delta means deduct Coins from child (e.g. increasing a fine or reducing compensation).
 */
export function computeJudgeAmendmentCoinDelta(params: {
  initiatedBy: 'parent' | 'child';
  previousFineCoins: number;
  nextFineCoins: number;
  previousCompensationCoins: number;
  nextCompensationCoins: number;
}): {
  deltaCoins: number;
  txType: 'fine' | 'compensation' | 'adjustment' | null;
} {
  if (params.initiatedBy === 'parent') {
    const prevFine = Math.max(0, Math.round(params.previousFineCoins || 0));
    const nextFine = Math.max(0, Math.round(params.nextFineCoins || 0));
    // If fine reduced (e.g. 10 -> 6), refund +4 Coins; if increased (6 -> 10), deduct -4 Coins
    const delta = prevFine - nextFine;
    if (delta === 0) return { deltaCoins: 0, txType: null };
    return {
      deltaCoins: delta,
      txType: delta > 0 ? 'compensation' : 'fine',
    };
  }
  const prevComp = Math.max(0, Math.round(params.previousCompensationCoins || 0));
  const nextComp = Math.max(0, Math.round(params.nextCompensationCoins || 0));
  const delta = nextComp - prevComp;
  if (delta === 0) return { deltaCoins: 0, txType: null };
  return {
    deltaCoins: delta,
    txType: delta > 0 ? 'compensation' : 'adjustment',
  };
}

export function appendJudgeAudit(
  existing: JudgeAuditEntry[] | undefined,
  entry: JudgeAuditEntry,
  maxEntries = 20
): JudgeAuditEntry[] {
  const list = Array.isArray(existing) ? existing : [];
  const cleanEntry: JudgeAuditEntry = {
    atIso: entry.atIso,
    actor: entry.actor,
    action: entry.action,
    summary: entry.summary,
  };
  if (entry.outcomeType) cleanEntry.outcomeType = entry.outcomeType;
  if (entry.txId) cleanEntry.txId = entry.txId;
  return [...list, cleanEntry].slice(-maxEntries);
}

// --- Part 2 (Outcomes): Independent Coins & Hero Score Adjustments + Corrections ---
export const JUDGE_ADJUSTMENT_MODES: ReadonlyArray<{
  value: JudgeAdjustmentMode;
  label: string;
  description: string;
}> = [
  {
    value: 'coins_only',
    label: 'Coins only',
    description: 'Award or deduct whole Coins with a reason.',
  },
  {
    value: 'hero_only',
    label: 'Hero Score only',
    description: 'Record one thumbs up or one thumbs down linked to this case.',
  },
  {
    value: 'both',
    label: 'Both',
    description: 'Apply both a Coin adjustment and one Hero Score thumb atomically.',
  },
  {
    value: 'neither',
    label: 'Neither',
    description: 'Record a warning, explanation, apology, restriction, or resolved talk with no Coin or Hero change.',
  },
] as const;

const ADJUSTMENT_MODE_LABELS: Record<JudgeAdjustmentMode, string> = {
  coins_only: 'Coins only',
  hero_only: 'Hero Score only',
  both: 'Coins & Hero Score',
  neither: 'Neither (no Coin or Hero change)',
};

export function getJudgeAdjustmentModeLabel(mode?: JudgeAdjustmentMode): string {
  if (!mode) return 'Legacy decision';
  return ADJUSTMENT_MODE_LABELS[mode] || mode;
}

export function adjustmentModeIncludesCoins(mode: JudgeAdjustmentMode): boolean {
  return mode === 'coins_only' || mode === 'both';
}

export function adjustmentModeIncludesHero(mode: JudgeAdjustmentMode): boolean {
  return mode === 'hero_only' || mode === 'both';
}

export function resolveJudgeAdjustmentMode(
  includeCoins: boolean,
  includeHero: boolean
): JudgeAdjustmentMode {
  if (includeCoins && includeHero) return 'both';
  if (includeCoins) return 'coins_only';
  if (includeHero) return 'hero_only';
  return 'neither';
}

export interface JudgeCoinMovementPlan {
  direction: JudgeCoinDirection;
  requestedCoins: number;
  actualCoins: number;
  deltaCoins: number;
  partial: boolean;
  shortfallCoins: number;
}

/**
 * Computes a whole-number Judge Coin award or deduction against the child's current balance.
 * - Never allows a negative balance: if a deduction exceeds available Coins, takes only what's available.
 * - Preserves both requested and actual amounts so partial deductions are recorded transparently.
 */
export function computeJudgeCoinMovement(params: {
  direction: JudgeCoinDirection;
  requestedCoins: number;
  currentBalance: number;
}): JudgeCoinMovementPlan {
  const { direction, requestedCoins, currentBalance } = params;
  if (!Number.isInteger(requestedCoins) || requestedCoins < 1 || requestedCoins > 100000) {
    throw new Error('Enter a whole-number Coin amount of at least 1.');
  }
  const safeBalance = Math.max(0, Math.floor(Number.isFinite(currentBalance) ? currentBalance : 0));

  if (direction === 'award') {
    return {
      direction,
      requestedCoins,
      actualCoins: requestedCoins,
      deltaCoins: requestedCoins,
      partial: false,
      shortfallCoins: 0,
    };
  }

  const actualCoins = Math.min(requestedCoins, safeBalance);
  const shortfallCoins = requestedCoins - actualCoins;
  return {
    direction,
    requestedCoins,
    actualCoins,
    deltaCoins: actualCoins > 0 ? -actualCoins : 0,
    partial: shortfallCoins > 0,
    shortfallCoins,
  };
}

export type JudgeHeroCorrectionPlan =
  | {
      outcome: 'note_only';
      reasonNote: string;
    }
  | {
      outcome: 'opposite_thumb';
      direction: HeroThumbDirection;
      transition: HeroTransitionResult;
    };

/**
 * Plans a correction for an earlier Judge Hero Score thumb without rewriting history:
 * - If the original thumb had no effect at Level 1 (0 thumbs) or Level 5 (4 thumbs), records a correction note instead.
 * - Otherwise applies one opposite thumb using current Hero Score track rules (may not exactly reverse an earlier level change).
 */
export function planJudgeHeroCorrection(
  originalEvent: Pick<HeroEvent, 'direction' | 'changed' | 'levelAfter' | 'thumbsAfter'>,
  currentHeroState: Pick<HeroState, 'level' | 'thumbs'>
): JudgeHeroCorrectionPlan {
  if (!originalEvent.changed) {
    const limitLabel =
      originalEvent.direction === 'up'
        ? 'Level 5 (4 thumbs)'
        : 'Level 1 (0 thumbs)';
    return {
      outcome: 'note_only',
      reasonNote: `Original thumb had no effect at ${limitLabel}, so no opposite thumb was added — correction note recorded instead.`,
    };
  }
  const oppositeDirection: HeroThumbDirection = originalEvent.direction === 'up' ? 'down' : 'up';
  const transition = applyHeroThumb(currentHeroState, oppositeDirection);
  return {
    outcome: 'opposite_thumb',
    direction: oppositeDirection,
    transition,
  };
}

export function appendJudgeCorrection(
  existing: JudgeCorrectionEntry[] | undefined,
  entry: JudgeCorrectionEntry,
  maxEntries = 20
): JudgeCorrectionEntry[] {
  const list = Array.isArray(existing) ? existing : [];
  const clean: JudgeCorrectionEntry = {
    id: entry.id,
    atIso: entry.atIso,
    actor: entry.actor,
    reason: entry.reason,
    kind: entry.kind,
  };
  if (entry.targetTxId) clean.targetTxId = entry.targetTxId;
  if (entry.coinTxId) clean.coinTxId = entry.coinTxId;
  if (entry.coinDirection) clean.coinDirection = entry.coinDirection;
  if (typeof entry.requestedCoins === 'number') clean.requestedCoins = entry.requestedCoins;
  if (typeof entry.actualCoins === 'number') clean.actualCoins = entry.actualCoins;
  if (typeof entry.coinPartial === 'boolean') clean.coinPartial = entry.coinPartial;
  if (entry.targetHeroEventId) clean.targetHeroEventId = entry.targetHeroEventId;
  if (entry.heroOutcome) clean.heroOutcome = entry.heroOutcome;
  if (entry.heroDirection) clean.heroDirection = entry.heroDirection;
  if (entry.heroEventId) clean.heroEventId = entry.heroEventId;
  if (typeof entry.heroLevelBefore === 'number') clean.heroLevelBefore = entry.heroLevelBefore;
  if (typeof entry.heroThumbsBefore === 'number') clean.heroThumbsBefore = entry.heroThumbsBefore;
  if (typeof entry.heroLevelAfter === 'number') clean.heroLevelAfter = entry.heroLevelAfter;
  if (typeof entry.heroThumbsAfter === 'number') clean.heroThumbsAfter = entry.heroThumbsAfter;
  if (typeof entry.heroChanged === 'boolean') clean.heroChanged = entry.heroChanged;
  if (entry.note) clean.note = entry.note;
  return [...list, clean].slice(-maxEntries);
}

/**
 * Derives a compact display title (1..100 chars) from the single "What happened?" text box.
 */
export function deriveConcernTitle(details: string, fallback = 'Gummy Judge case'): string {
  const normalized = String(details || '').replace(/\s+/g, ' ').trim();
  if (!normalized) return fallback;
  const firstSentence = normalized.split(/(?<=[.!?])\s+/)[0] || normalized;
  if (firstSentence.length <= 80) return firstSentence;
  return `${firstSentence.slice(0, 77).trimEnd()}...`;
}

/**
 * Builds the single plain-language summary sentence shown before tapping Confirm.
 */
export function buildJudgeSummarySentence(params: {
  childName: string;
  currencyName: string;
  parentCase: boolean;
  warningOnly?: boolean;
  hasWarning?: boolean;
  coinAmount?: number;
  coinBalance?: number;
  includeThumb?: boolean;
  thumbChanged?: boolean;
  thumbLimitLabel?: string;
  privilegeText?: string;
}): string {
  const name = params.childName || 'Child';
  if (params.parentCase && params.warningOnly) {
    return `${name} will receive a warning only (no Coins, thumb, or privilege change).`;
  }

  const parts: string[] = [];
  const requested =
    typeof params.coinAmount === 'number' && Number.isInteger(params.coinAmount) && params.coinAmount > 0
      ? params.coinAmount
      : 0;

  if (requested > 0) {
    if (params.parentCase) {
      const safeBal = Math.max(0, Math.floor(params.coinBalance ?? requested));
      const actual = Math.min(requested, safeBal);
      if (actual < requested) {
        parts.push(`lose ${actual} ${params.currencyName} (${requested} requested, capped at balance)`);
      } else {
        parts.push(`lose ${actual} ${params.currencyName}`);
      }
    } else {
      parts.push(`receive ${requested} ${params.currencyName}`);
    }
  }

  if (params.includeThumb) {
    const dir = params.parentCase ? '1 thumbs down' : '1 thumbs up';
    if (params.thumbChanged === false) {
      parts.push(`get ${dir} (already at ${params.thumbLimitLabel || 'limit'}, no track change)`);
    } else {
      parts.push(`get ${dir}`);
    }
  }

  const cleanPriv = (params.privilegeText || '').trim();
  if (params.parentCase && cleanPriv) {
    parts.push(`lose privilege: ${cleanPriv}`);
  }

  if (params.parentCase && params.hasWarning && parts.length === 0) {
    return `${name} will receive a warning only (no Coins, thumb, or privilege change).`;
  }

  if (parts.length === 0) {
    return params.parentCase
      ? `Reply only — no Coins, thumb, warning, or privilege change for ${name}.`
      : `Reply only — no Coins or thumb change for ${name}.`;
  }

  const joined =
    parts.length === 1
      ? parts[0]
      : parts.length === 2
      ? `${parts[0]} and ${parts[1]}`
      : `${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}`;
  return `${name} will ${joined}.`;
}

// --- Part 3: Gummy Adventures & Family Commitments ---
export interface StarterAdventureIdea {
  title: string;
  description: string;
}

export const DEFAULT_ADVENTURE_SUGGESTIONS: readonly StarterAdventureIdea[] = [
  { title: 'Feeding ducks', description: 'Walk to the pond with oats or peas and watch the ducks.' },
  { title: 'Park visits', description: 'Spend unhurried time exploring the local park together.' },
  { title: 'Hill walks', description: 'Head up a nearby trail or hill and enjoy the view.' },
  { title: 'Playground', description: 'Play on the swings, slides, and climbing frames.' },
  { title: 'Bike rides', description: 'Go for a relaxed family cycle ride together.' },
  { title: 'Nature hunts', description: 'Spot interesting leaves, pinecones, birds, and bugs.' },
  { title: 'Baking', description: 'Bake something simple and cosy in the kitchen together.' },
  { title: 'Game nights', description: 'Pull out a favourite board game or card game at home.' },
  { title: 'Storytime', description: 'Read extra chapters or picture books curled up together.' },
  { title: 'Picnics', description: 'Pack simple sandwiches and eat outside on a blanket.' },
] as const;

export function getAdventurePool(adventures: Adventure[]): Adventure[] {
  return adventures.filter((a) => a.inPool !== false);
}

/**
 * Selects 2 distinct suggestions from the available pool while avoiding unnecessary repetition.
 * Prioritises activities chosen fewer times, then least recently chosen, then least recently offered.
 */
export function selectTwoAdventureSuggestions(
  adventures: Adventure[],
  excludeIds: string[] = []
): Adventure[] {
  const pool = getAdventurePool(adventures);
  if (pool.length < 2) return pool.slice();

  const excluded = new Set(excludeIds);
  const preferred = pool.filter((a) => !excluded.has(a.id));
  const candidates = preferred.length >= 2 ? preferred : pool;

  const sorted = [...candidates].sort((a, b) => {
    const chosenDiff = (a.timesChosen || 0) - (b.timesChosen || 0);
    if (chosenDiff !== 0) return chosenDiff;
    const lastChosenA = a.lastChosenAtIso || '';
    const lastChosenB = b.lastChosenAtIso || '';
    if (lastChosenA !== lastChosenB) return lastChosenA.localeCompare(lastChosenB);
    const lastOfferedA = a.lastOfferedAtIso || '';
    const lastOfferedB = b.lastOfferedAtIso || '';
    if (lastOfferedA !== lastOfferedB) return lastOfferedA.localeCompare(lastOfferedB);
    return a.title.localeCompare(b.title);
  });

  return sorted.slice(0, 2);
}

/**
 * Returns the ISO week key (e.g. '2027-01-04', Monday of the week) for a given YYYY-MM-DD date.
 */
export function getWeekKeyForDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2027, (m || 1) - 1, d || 1));
  const day = dt.getUTCDay(); // 0=Sun..6=Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diffToMonday);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate()
  ).padStart(2, '0')}`;
}

export function adventureCommitmentId(weekKey: string, childId: string, adventureId: string): string {
  return `com_adv_${sanitizeIdSegment(weekKey, 16)}_${sanitizeIdSegment(childId, 32)}_${sanitizeIdSegment(
    adventureId,
    40
  )}`;
}

export function commitmentDisputeConcernId(commitmentId: string): string {
  return `con_disp_${sanitizeIdSegment(commitmentId, 100)}`;
}

export function getCommitmentStatusLabel(status: CommitmentStatus): string {
  switch (status) {
    case 'awaiting_response':
      return 'Awaiting response';
    case 'scheduled':
    case 'active':
      return 'Accepted / Scheduled';
    case 'completed':
    case 'kept':
      return 'Completed';
    case 'postponed':
      return 'Postponed';
    case 'cancelled':
      return 'Cancelled';
    case 'needs_talk':
      return 'Needs a talk';
    default:
      return status;
  }
}

export function isCommitmentCompleted(status: CommitmentStatus): boolean {
  return status === 'completed' || status === 'kept';
}

export function isCommitmentOpen(status: CommitmentStatus): boolean {
  return (
    status === 'awaiting_response' ||
    status === 'scheduled' ||
    status === 'active' ||
    status === 'postponed' ||
    status === 'needs_talk'
  );
}

/**
 * Children can always dispute a commitment that is active/scheduled/postponed OR even after a parent marked it completed,
 * as long as it has not already been disputed or cancelled.
 */
export function canChildDisputeCommitment(c: Pick<Commitment, 'status' | 'disputed' | 'linkedConcernId'>): boolean {
  if (c.disputed || c.linkedConcernId) return false;
  if (c.status === 'cancelled') return false;
  return true;
}
