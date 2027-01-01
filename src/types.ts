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
  | 'bill'
  | 'savings_deposit'
  | 'savings_maturity'
  | 'shop_purchase'
  | 'adjustment';
export type JobStatus = 'open' | 'submitted' | 'approved' | 'returned';
export type BillCadence = 'Weekly' | 'Monthly';
export type SavingStatus = 'active' | 'matured' | 'withdrawn_early';
export type ShopCategory = 'Toy' | 'Treat' | 'Experience' | 'Family Time';
export type ShopRequestStatus = 'pending' | 'approved' | 'declined';
export type AdventureStatus = 'upcoming' | 'done';
export type CommitmentStatus = 'active' | 'kept' | 'needs_talk';
export type ConcernKind = 'Unfairness' | 'Broken Promise' | 'Accountability' | 'Consequence';
export type ConcernStatus = 'open' | 'heard' | 'resolved';
export type GoodnessCategory =
  | 'Kindness'
  | 'Honesty'
  | 'Helpfulness'
  | 'Responsibility'
  | 'Consequence';

export interface Family {
  id: string;
  ownerId: string;
  name: string;
  parentDisplayName: string;
  currencyName: string;
  parentPin: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface ChildProfile {
  id: string;
  ownerId: string;
  name: string;
  avatarColor: AvatarColor;
  age: number;
  coinBalance: number;
  goodnessScore: number;
  allowanceAmount: number;
  allowanceDay: AllowanceDay;
  nextAllowanceDate: string;
  goalTitle: string;
  goalTargetCoins: number;
  goalShopItemId: string;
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
  balanceAfter: number;
  title: string;
  note: string;
  createdAt?: Timestamp | null;
}

export interface GummyJob {
  id: string;
  ownerId: string;
  childId: string;
  title: string;
  description: string;
  rewardCoins: number;
  dueDate: string;
  status: JobStatus;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface MiniBill {
  id: string;
  ownerId: string;
  childId: string;
  title: string;
  amountCoins: number;
  cadence: BillCadence;
  nextDueDate: string;
  active: boolean;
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
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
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
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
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
  createdAt?: Timestamp | null;
}

export type ActiveTab = 'home' | 'banker' | 'shopkeeper' | 'judge' | 'parent';
