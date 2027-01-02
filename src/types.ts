import { Timestamp } from 'firebase/firestore';

export type CharacterKey = 'banker' | 'shopkeeper' | 'judge';
export type AvatarColor = 'emerald' | 'coral' | 'indigo' | 'amber' | 'teal' | 'plum';
export type AllowanceDay =
  | 'Sunday'
  | 'Monday'
  | 'Tuesday'
  | 'Wednesday'
  | 'Thursday'
  | 'Friday'
  | 'Saturday';
export type TransactionType =
  | 'allowance'
  | 'job'
  | 'job_bonus'
  | 'bill'
  | 'savings_deposit'
  | 'savings_maturity'
  | 'shop_purchase'
  | 'refund'
  | 'fine'
  | 'compensation'
  | 'opening_balance'
  | 'reversal'
  | 'adjustment'
  | 'credit';
export type JobStatus = 'open' | 'submitted' | 'approved' | 'returned' | 'rejected';
export type JobRecurrenceType = 'one_off' | 'daily' | 'weekdays' | 'weekly' | 'monthly';
export type JobSeriesState = 'active' | 'paused' | 'archived';
export type SweetBoostType = 'none' | 'double' | 'fixed';
export type BillCadence = 'Weekly' | 'Monthly';
export type BillStatus = 'active' | 'paused' | 'cancelled';
export type BillPaymentStatus = 'full' | 'partial' | 'skipped_zero';
export type SavingStatus = 'active' | 'matured' | 'withdrawn_early';
export type ModernShopCategory =
  | 'Little Treats'
  | 'Fun Stuff'
  | 'Big Adventures'
  | 'Dream Rewards';
export type LegacyShopCategory = 'Toy' | 'Treat' | 'Experience' | 'Family Time';
export type ShopCategory = ModernShopCategory | LegacyShopCategory;
export type ShopRequestStatus = 'pending' | 'approved' | 'declined' | 'cancelled';
export type AdventureStatus = 'upcoming' | 'done';
export type CommitmentStatus =
  | 'awaiting_response'
  | 'scheduled'
  | 'completed'
  | 'postponed'
  | 'cancelled'
  | 'active'
  | 'kept'
  | 'needs_talk';
export type ConcernKind =
  | 'Broken Family Promise'
  | 'Missed Activity'
  | 'Unfairness'
  | 'Parent Lost Temper'
  | 'Parent Issue'
  | 'Broken Promise'
  | 'Accountability'
  | 'Consequence';
export type ConcernStatus = 'open' | 'child_responded' | 'heard' | 'resolved';
export type JudgeOutcomeType =
  | 'warning'
  | 'coin_deduction'
  | 'privilege_restriction'
  | 'no_consequence'
  | 'apology'
  | 'explanation'
  | 'makeup_activity'
  | 'reschedule'
  | 'coin_compensation'
  | 'privilege_treat'
  | 'family_time'
  | 'declined_with_explanation';
export type GoodnessCategory =
  | 'Kindness'
  | 'Honesty'
  | 'Helpfulness'
  | 'Responsibility'
  | 'Trust'
  | 'Contribution'
  | 'Keeping Promises'
  | 'Consequence';

export type HeroLevel = 1 | 2 | 3 | 4 | 5;
export type HeroThumbDirection = 'up' | 'down';
export type HeroShopDiscounts = Record<HeroLevel, number>;

export type ChildStatus = 'active' | 'archived';
export type DeviceRole = 'unset' | 'parent' | 'child';
export type SessionMode = 'locked' | 'parent' | 'child';

export interface FamilyParent {
  id: string;
  displayName: string;
  status: 'active' | 'archived';
}

export interface StarSavingOption {
  id: string;
  label: string;
  termDays: number;
  /** Flat maturity multiplier, e.g. 1.10 means +10% profit (no compounding). */
  multiplier: number;
  allowEarlyBreak: boolean;
}

export interface WeeklyAdventureOffer {
  weekKey: string;
  childId: string;
  optionIds: string[];
  chosenAdventureId?: string;
  chosenByChildId?: string;
  status: 'offered' | 'child_chosen' | 'confirmed' | 'skipped';
  confirmedDate?: string;
  commitmentId?: string;
  skipReason?: string;
  offeredBy: string;
  offeredAtIso: string;
}

export interface AllowanceSchedule {
  id: string;
  label: string;
  amountCoins: number;
  cadence: 'Weekly' | 'Monthly';
  /** 0 = Sunday .. 6 = Saturday when cadence === 'Weekly'. */
  weekday?: number;
  /** 1..31 when cadence === 'Monthly' (clamped for shorter months). */
  dayOfMonth?: number;
  nextDueDate: string;
  status: 'active' | 'paused' | 'cancelled';
  lastPaidDueDate?: string;
  lastProcessedAtIso?: string;
}

export interface Family {
  id: string;
  ownerId: string;
  name: string;
  parentDisplayName: string;
  currencyName: string;
  /** Optional legacy plaintext PIN retained only for safe transition of pre-Step-1 records. Never written by new code. */
  parentPin?: string;
  /** Explicit IANA timezone (e.g. 'Europe/London'). Optional when reading pre-Step-1 docs. */
  timezone?: string;
  /** Schema revision (Step 1 writes 2). Optional when reading pre-Step-1 docs. */
  schemaVersion?: number;
  /** Inactivity lock timeout in minutes for Parent Mode (default 15). */
  inactivityTimeoutMinutes?: number;
  /** Optional list of parent profiles (each with their own PIN credential doc). */
  parents?: FamilyParent[];
  /** Optional parent-configured Star Savings fixed-term options (Stage 6). */
  starSavingOptions?: StarSavingOption[];
  /** Optional Stage 8 weekly 2-option Gummy Adventure offer state. */
  weeklyAdventureOffer?: WeeklyAdventureOffer | null;
  /** Optional parent-configured fixed-Coin Gummy Shop discounts for Hero Score Levels 1–5. */
  heroShopDiscounts?: HeroShopDiscounts;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface PinCredential {
  id: string;
  ownerId: string;
  subjectType: 'parent' | 'child';
  subjectId: string;
  pinHash: string;
  pinSalt: string;
  iterations: number;
  failedAttempts: number;
  lockedUntil?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface DevicePreferences {
  deviceRole: DeviceRole;
  preferredChildId: string | null;
  updatedAt: number;
}

export interface ChildProfile {
  id: string;
  ownerId: string;
  name: string;
  avatarColor: AvatarColor;
  age: number;
  coinBalance: number;
  /** Legacy numerical Goodness field retained optional for pre-Hero-Score documents only. Never read for Hero Score. */
  goodnessScore?: number;
  /** Hero Score level (1..5). Missing values default to 1. */
  heroLevel?: HeroLevel;
  /** Hero Score filled green thumbs on current level's 4-space track (0..4). Missing values default to 0. */
  heroThumbs?: number;
  allowanceAmount: number;
  allowanceDay: AllowanceDay;
  nextAllowanceDate: string;
  goalTitle: string;
  goalTargetCoins: number;
  goalShopItemId: string;
  /** Soft-archive flag so family history is preserved. Defaults to 'active' on pre-Step-1 docs. */
  status?: ChildStatus;
  /** Monotonic per-child ledger sequence counter. */
  lastLedgerSeq?: number;
  /** Optional multiple recurring allowance schedules (Stage 5). */
  allowances?: AllowanceSchedule[];
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface CoinTransaction {
  id: string;
  ownerId: string;
  childId: string;
  character: CharacterKey;
  type: TransactionType;
  amountCoins: number;
  /** Child Coin balance immediately before this transaction. */
  balanceBefore?: number;
  balanceAfter: number;
  title: string;
  note: string;
  /** Parent display name or system source authorizing the movement (Stage 2). */
  authorizedBy?: string;
  /** Related job, bill, saving, shop request, or original transaction ID (Stage 2). */
  relatedEventId?: string;
  /** YYYY-MM-DD scheduled date where applicable (e.g. allowance or Mini-Bill). */
  scheduledDate?: string;
  /** Original transaction ID when type === 'reversal'. Original transaction remains immutable. */
  reversesTxId?: string;
  /** Original negative transaction ID when type === 'credit'. Original transaction remains immutable. */
  creditsTxId?: string;
  /** Monotonic per-child ledger sequence number (Stage 2). */
  ledgerSeq?: number;
  /** Locked Shop purchase pricing recorded on shop_purchase transactions. */
  originalPriceCoins?: number;
  discountCoins?: number;
  finalPriceCoins?: number;
  /** ISO-8601 UTC processing timestamp recorded alongside serverTimestamp(). */
  processedAtIso?: string;
  createdAt?: Timestamp | null;
}

export interface GummyJob {
  id: string;
  ownerId: string;
  childId: string;
  title: string;
  description: string;
  rewardCoins: number;
  /** Optional YYYY-MM-DD deadline (empty string when no deadline is set). */
  dueDate: string;
  status: JobStatus;
  /** Stage 3 optional fields (all absent on pre-Stage-3 jobs and defaulted safely). */
  seriesId?: string;
  recurrenceType?: JobRecurrenceType;
  recurrenceWeekdays?: number[];
  recurrenceDayOfMonth?: number;
  occurrenceDate?: string;
  seriesState?: JobSeriesState;
  sweetBoostType?: SweetBoostType;
  sweetBoostValue?: number;
  submittedAtIso?: string;
  approvedAtIso?: string;
  approvedBy?: string;
  approvedAmountCoins?: number;
  paidTxId?: string;
  rejectionReason?: string;
  allowRetry?: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface MiniBill {
  id: string;
  ownerId: string;
  childId: string;
  title: string;
  description?: string;
  amountCoins: number;
  cadence: BillCadence;
  billingDayOfMonth?: number;
  nextDueDate: string;
  active: boolean;
  status?: BillStatus;
  lastPaymentStatus?: BillPaymentStatus;
  lastPaidCoins?: number;
  lastShortfallCoins?: number;
  lastProcessedAtIso?: string;
  lastScheduledDueDate?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface StarSaving {
  id: string;
  ownerId: string;
  childId: string;
  label: string;
  principalCoins: number;
  baseRatePercent: number;
  goodnessBonusPercent: number;
  termDays: number;
  startDate: string;
  maturesDate: string;
  status: SavingStatus;
  /** Stage 6 optional contract fields (locked at purchase). */
  multiplier?: number;
  earlyBreakEnabled?: boolean;
  expectedProfitCoins?: number;
  actualPaidCoins?: number;
  processedAtIso?: string;
  /** Stage 8 optional maturity Goodness bonus fields (evaluated at maturity, never purchase). */
  goodnessScoreAtMaturity?: number;
  goodnessBonusOnProfitCoins?: number;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface ShopItem {
  id: string;
  ownerId: string;
  title: string;
  description: string;
  category: ShopCategory;
  basePriceCoins: number;
  active: boolean;
  /** Stage 7 optional catalogue fields. */
  imageUrl?: string;
  eligibleChildIds?: string[];
  quantityLimit?: number | null;
  quantityRemaining?: number | null;
  isFree?: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface ShopRequest {
  id: string;
  ownerId: string;
  childId: string;
  shopItemId: string;
  title: string;
  category: ShopCategory;
  quotedPriceCoins: number;
  discountPercent: number;
  wishNote: string;
  status: ShopRequestStatus;
  decisionNote: string;
  /** Locked pricing captured when the request is submitted (Hero Score or catalogue changes never alter it). */
  originalPriceCoins?: number;
  discountCoins?: number;
  finalPriceCoins?: number;
  /** Stage 7 immediate-deduction / refund / alternative fields. */
  paidTxId?: string;
  refundTxId?: string;
  deductedCoins?: number;
  alternativeTitle?: string;
  alternativePriceCoins?: number;
  alternativeNote?: string;
  processedAtIso?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface Adventure {
  id: string;
  ownerId: string;
  title: string;
  description: string;
  scheduledDate: string;
  favoriteChildIds: string[];
  status: AdventureStatus;
  /** Stage 8 optional suggestion pool metadata to avoid unnecessary repetition. */
  inPool?: boolean;
  lastOfferedAtIso?: string;
  lastChosenAtIso?: string;
  timesChosen?: number;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface CommitmentHistoryEntry {
  atIso: string;
  actor: string;
  action?: string;
  status: CommitmentStatus;
  note?: string;
}

export interface Commitment {
  id: string;
  ownerId: string;
  childId: string;
  title: string;
  promisedBy: 'parent' | 'child';
  dueDate: string;
  status: CommitmentStatus;
  note: string;
  /** Stage 8 optional commitment tracking, confirmation, explanation, and dispute fields. */
  promisedByName?: string;
  adventureId?: string;
  explanation?: string;
  parentConfirmed?: boolean;
  parentConfirmedAtIso?: string;
  childConfirmed?: boolean;
  childConfirmedAtIso?: string;
  disputed?: boolean;
  disputeReason?: string;
  disputedAtIso?: string;
  linkedConcernId?: string;
  history?: CommitmentHistoryEntry[];
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type JudgeAdjustmentMode = 'coins_only' | 'hero_only' | 'both' | 'neither';
export type JudgeCoinDirection = 'award' | 'deduct';

export interface JudgeAuditEntry {
  atIso: string;
  actor: string;
  action:
    | 'created'
    | 'child_response'
    | 'child_responded'
    | 'status_changed'
    | 'decided'
    | 'amended'
    | 'corrected';
  summary: string;
  outcomeType?: JudgeOutcomeType;
  coinDelta?: number;
  txId?: string;
}

export interface JudgeDecisionSnapshot {
  decidedAtIso: string;
  decidedBy: string;
  outcomeType: JudgeOutcomeType;
  adjustmentMode: JudgeAdjustmentMode;
  decisionReason: string;
  hasWarning: boolean;
  warningText?: string;
  hasPrivilegeRestriction: boolean;
  privilegeDescription?: string;
  finalRestrictionMinutes?: number;
  coinDirection?: JudgeCoinDirection;
  requestedCoins?: number;
  actualCoins?: number;
  coinPartial?: boolean;
  coinReason?: string;
  coinTxId?: string;
  heroDirection?: HeroThumbDirection;
  heroReason?: string;
  heroEventId?: string;
  heroLevelBefore?: HeroLevel;
  heroThumbsBefore?: number;
  heroLevelAfter?: HeroLevel;
  heroThumbsAfter?: number;
  heroChanged?: boolean;
}

export interface JudgeCorrectionEntry {
  id: string;
  atIso: string;
  actor: string;
  reason: string;
  kind: 'coins' | 'hero' | 'both' | 'note';
  targetTxId?: string;
  coinTxId?: string;
  coinDirection?: JudgeCoinDirection;
  requestedCoins?: number;
  actualCoins?: number;
  coinPartial?: boolean;
  targetHeroEventId?: string;
  heroOutcome?: 'opposite_thumb' | 'note_only';
  heroDirection?: HeroThumbDirection;
  heroEventId?: string;
  heroLevelBefore?: HeroLevel;
  heroThumbsBefore?: number;
  heroLevelAfter?: HeroLevel;
  heroThumbsAfter?: number;
  heroChanged?: boolean;
  note?: string;
}

export interface FairnessConcern {
  id: string;
  ownerId: string;
  childId: string;
  kind: ConcernKind;
  title: string;
  details: string;
  status: ConcernStatus;
  resolutionNote: string;
  /** Stage 8 Gummy Judge parent-led & child-concern fields (all optional for backwards compatibility). */
  initiatedBy?: 'parent' | 'child';
  issueDate?: string;
  raisedBy?: string;
  relatedCommitmentId?: string;
  childResponse?: string;
  childRespondedAtIso?: string;
  outcomeType?: JudgeOutcomeType;
  adjustmentMode?: JudgeAdjustmentMode;
  /** Simplified proposed consequence on a parent issue (nothing applied until Confirm). */
  proposedWarning?: boolean;
  proposedCoins?: number;
  proposedThumbDown?: boolean;
  proposedPrivilege?: string;
  hasWarning?: boolean;
  warningText?: string;
  hasPrivilegeRestriction?: boolean;
  coinDirection?: JudgeCoinDirection;
  requestedCoins?: number;
  actualCoins?: number;
  coinPartial?: boolean;
  coinReason?: string;
  coinTxId?: string;
  heroDirection?: HeroThumbDirection;
  heroReason?: string;
  heroEventId?: string;
  heroChanged?: boolean;
  originalDecision?: JudgeDecisionSnapshot;
  originalFineCoins?: number;
  suggestedFineCoins?: number;
  finalFineCoins?: number;
  originalRestrictionMinutes?: number;
  suggestedRestrictionMinutes?: number;
  finalRestrictionMinutes?: number;
  privilegeDescription?: string;
  goodnessScoreAtDecision?: number;
  goodnessReductionPercent?: number;
  compensationCoins?: number;
  decisionReason?: string;
  decidedBy?: string;
  decidedAtIso?: string;
  linkedTxIds?: string[];
  linkedHeroEventIds?: string[];
  correctedTxIds?: string[];
  correctedHeroEventIds?: string[];
  corrections?: JudgeCorrectionEntry[];
  auditTrail?: JudgeAuditEntry[];
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface GoodnessEvent {
  id: string;
  ownerId: string;
  childId: string;
  category: GoodnessCategory;
  delta: number;
  scoreAfter: number;
  title: string;
  note: string;
  /** Stage 8 optional audit fields. */
  scoreBefore?: number;
  recordedBy?: string;
  recordedDate?: string;
  relatedEventId?: string;
  createdAt?: Timestamp | null;
}

export interface HeroEvent {
  id: string;
  ownerId: string;
  childId: string;
  direction: HeroThumbDirection;
  reason: string;
  note: string;
  levelBefore: HeroLevel;
  thumbsBefore: number;
  levelAfter: HeroLevel;
  thumbsAfter: number;
  changed: boolean;
  recordedBy: string;
  recordedDate: string;
  relatedConcernId?: string;
  isCorrection?: boolean;
  correctsHeroEventId?: string;
  correctionNote?: string;
  createdAt?: Timestamp | null;
}

export interface BackupVerificationResult {
  fileName: string;
  exportedAt: string;
  totalRecords: number;
  counts: Record<string, number>;
  byteSize: number;
  verified: boolean;
}

export type ActiveTab = 'home' | 'jobs' | 'banker' | 'shopkeeper' | 'judge' | 'parent';
export type ParentSection = 'decisions' | 'ledger' | 'jobs' | 'shop' | 'goodness' | 'family';

