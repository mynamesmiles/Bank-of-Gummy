import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  getDocsFromServer,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  addDaysIso,
  advanceBillDate,
  makeId,
  nextAllowanceIso,
  todayIso,
} from './dates';
import { DEFAULT_INACTIVITY_MINUTES, detectDefaultTimezone } from './devicePrefs';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  calculateJobPayout,
  canChildSubmitJob,
  firstOccurrenceOnOrAfter,
  isValidIsoDate,
  jobOccurrenceId,
  normalizeWeekdays,
  planRecurringCatchUp,
  weekdayOfIso,
} from './jobsLogic';
import {
  adjustmentTxId,
  allowanceRuleTxId,
  allowanceTxId,
  billTxId,
  compareTransactionsNewestFirst,
  computeBalanceTransition,
  createActionKey,
  creditTxId,
  jobTxId,
  judgeAmendTxId,
  judgeCompTxId,
  judgeFineTxId,
  nextLedgerSequence,
  openingTxId,
  reversalTxId,
  savingDepositTxId,
  savingMaturityTxId,
  shopRefundTxId,
  shopTxId,
  validateCoinAmount,
  validateCreditRequest,
} from './ledgerLogic';
import {
  applyGoodnessDelta,
  applyShopDiscount,
  clampGoodnessScore,
  getJobGoodnessBonusPercent,
  getJobGoodnessMultiplier,
  GOODNESS_DEFAULT,
  suggestJudgeConsequenceReduction,
} from './goodness';
import {
  adventureCommitmentId,
  appendJudgeAudit,
  commitmentDisputeConcernId,
  computeJudgeAmendmentCoinDelta,
  DEFAULT_ADVENTURE_SUGGESTIONS,
  getJudgeOutcomeLabel,
  getWeekKeyForDate,
  isParentInitiatedCase,
  selectTwoAdventureSuggestions,
} from './stage8Logic';
import {
  calculateLockoutSeconds,
  hashNewPin,
  isValidPinFormat,
  verifyPinHash,
} from './pinCrypto';
import {
  baseRateFromMultiplier,
  calculateStarContractPayout,
  computeDueAllowanceDates,
  computeDueBillDates,
  computeMiniBillPayment,
  getBillStatus,
  getEffectiveAllowanceSchedules,
  getFamilyParents,
  isChildEligibleForShopItem,
  isSafeImageUrl,
  isShopItemInStock,
  multiplierFromBaseRate,
} from './stage4to7Logic';
import {
  Adventure,
  AllowanceDay,
  AllowanceSchedule,
  AvatarColor,
  BillCadence,
  BillStatus,
  CharacterKey,
  ChildProfile,
  CoinTransaction,
  Commitment,
  CommitmentHistoryEntry,
  CommitmentStatus,
  ConcernKind,
  ConcernStatus,
  FairnessConcern,
  Family,
  FamilyParent,
  GoodnessCategory,
  GummyJob,
  JobRecurrenceType,
  JobSeriesState,
  JobStatus,
  JudgeAuditEntry,
  JudgeOutcomeType,
  MiniBill,
  PinCredential,
  ShopCategory,
  ShopItem,
  ShopRequest,
  StarSaving,
  StarSavingOption,
  SweetBoostType,
  TransactionType,
  WeeklyAdventureOffer,
} from '../types';

export class LedgerValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LedgerValidationError';
  }
}

const clampStr = (s: string, max: number): string => s.trim().slice(0, max);
const clampInt = (n: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, Math.round(Number.isFinite(n) ? n : min)));
const cleanAuthBy = (label?: string): string => clampStr(label || 'Parent', 80);

function buildStage2TxPayload(params: {
  ownerId: string;
  childId: string;
  character: CharacterKey;
  type: TransactionType;
  amountCoins: number;
  balanceBefore: number;
  balanceAfter: number;
  title: string;
  note: string;
  authorizedBy: string;
  ledgerSeq: number;
  relatedEventId?: string;
  scheduledDate?: string;
  reversesTxId?: string;
  creditsTxId?: string;
}) {
  const payload: Record<string, unknown> = {
    ownerId: params.ownerId,
    childId: params.childId,
    character: params.character,
    type: params.type,
    amountCoins: params.amountCoins,
    balanceBefore: params.balanceBefore,
    balanceAfter: params.balanceAfter,
    title: clampStr(params.title || 'Coin Entry', 80),
    note: clampStr(params.note || '', 200),
    authorizedBy: cleanAuthBy(params.authorizedBy),
    ledgerSeq: params.ledgerSeq,
    processedAtIso: new Date().toISOString(),
    createdAt: serverTimestamp(),
  };
  if (params.relatedEventId) payload.relatedEventId = clampStr(params.relatedEventId, 128);
  if (params.scheduledDate && /^\d{4}-\d{2}-\d{2}$/.test(params.scheduledDate)) {
    payload.scheduledDate = params.scheduledDate;
  }
  if (params.reversesTxId) payload.reversesTxId = clampStr(params.reversesTxId, 128);
  if (params.creditsTxId) payload.creditsTxId = clampStr(params.creditsTxId, 128);
  return payload;
}

async function recordOpeningBalanceEntry(
  familyId: string,
  ownerId: string,
  childId: string,
  authorizedBy: string,
  note: string
): Promise<boolean> {
  const txId = openingTxId(childId);
  const childRef = doc(db, 'families', familyId, 'children', childId);
  const txRef = doc(db, 'families', familyId, 'transactions', txId);

  return runTransaction(db, async (tx) => {
    const [childSnap, txSnap] = await Promise.all([tx.get(childRef), tx.get(txRef)]);
    if (!childSnap.exists() || txSnap.exists()) return false;
    const childData = childSnap.data() as Omit<ChildProfile, 'id'>;
    const startBal = clampInt(childData.coinBalance, 0, 1000000);
    if (startBal <= 0) return false;
    const nextSeq = nextLedgerSequence(childData.lastLedgerSeq);
    tx.update(childRef, {
      lastLedgerSeq: nextSeq,
      updatedAt: serverTimestamp(),
    });
    tx.set(
      txRef,
      buildStage2TxPayload({
        ownerId,
        childId,
        character: 'banker',
        type: 'opening_balance',
        amountCoins: startBal,
        balanceBefore: 0,
        balanceAfter: startBal,
        title: 'Opening Coin Balance',
        note,
        authorizedBy,
        ledgerSeq: nextSeq,
      })
    );
    return true;
  });
}

export async function createFamily(
  ownerId: string,
  name: string,
  parentDisplayName: string,
  currencyName = 'Gummy Coins',
  parentPin = '',
  timezone = detectDefaultTimezone(),
  inactivityTimeoutMinutes = DEFAULT_INACTIVITY_MINUTES
): Promise<string> {
  if (!isValidPinFormat(parentPin)) {
    throw new Error('Parent PIN must be at least 6 digits (numbers only).');
  }
  const hashed = await hashNewPin(parentPin);
  const familyId = makeId('fam');
  const path = `families/${familyId}`;
  const cleanTz = clampStr(timezone || 'Europe/London', 64);
  const cleanTimeout = clampInt(inactivityTimeoutMinutes, 1, 120);
  try {
    await setDoc(doc(db, 'families', familyId), {
      ownerId,
      name: clampStr(name || 'Our Family', 60),
      parentDisplayName: clampStr(parentDisplayName || 'Parent', 60),
      currencyName: clampStr(currencyName || 'Gummy Coins', 24),
      timezone: cleanTz,
      schemaVersion: 2,
      inactivityTimeoutMinutes: cleanTimeout,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'families', familyId, 'pinCredentials', 'parent'), {
      ownerId,
      subjectType: 'parent',
      subjectId: 'parent',
      pinHash: hashed.pinHash,
      pinSalt: hashed.pinSalt,
      iterations: hashed.iterations,
      failedAttempts: 0,
      lockedUntil: null,
      updatedAt: serverTimestamp(),
    });
    return familyId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateFamilySettings(
  familyId: string,
  patch: Pick<Family, 'name' | 'parentDisplayName' | 'currencyName'> & {
    timezone?: string;
    inactivityTimeoutMinutes?: number;
  }
): Promise<void> {
  const path = `families/${familyId}`;
  try {
    await updateDoc(doc(db, 'families', familyId), {
      name: clampStr(patch.name || 'Our Family', 60),
      parentDisplayName: clampStr(patch.parentDisplayName || 'Parent', 60),
      currencyName: clampStr(patch.currencyName || 'Gummy Coins', 24),
      timezone: clampStr(patch.timezone || 'Europe/London', 64),
      inactivityTimeoutMinutes: clampInt(
        patch.inactivityTimeoutMinutes ?? DEFAULT_INACTIVITY_MINUTES,
        1,
        120
      ),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function clearLegacyParentPin(familyId: string): Promise<void> {
  const path = `families/${familyId}`;
  try {
    await updateDoc(doc(db, 'families', familyId), {
      parentPin: '',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function setParentPin(
  familyId: string,
  ownerId: string,
  pin: string,
  clearLegacyField = false,
  parentCredId = 'parent'
): Promise<void> {
  if (!isValidPinFormat(pin)) {
    throw new Error('Parent PIN must be 6 to 12 digits.');
  }
  const credId =
    parentCredId === 'parent' || /^parent_[a-zA-Z0-9_-]+$/.test(parentCredId)
      ? parentCredId
      : 'parent';
  const hashed = await hashNewPin(pin);
  const path = `families/${familyId}/pinCredentials/${credId}`;
  try {
    await setDoc(doc(db, 'families', familyId, 'pinCredentials', credId), {
      ownerId,
      subjectType: 'parent',
      subjectId: credId,
      pinHash: hashed.pinHash,
      pinSalt: hashed.pinSalt,
      iterations: hashed.iterations,
      failedAttempts: 0,
      lockedUntil: null,
      updatedAt: serverTimestamp(),
    });
    if (clearLegacyField) {
      await clearLegacyParentPin(familyId);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function addParentProfile(
  family: Family,
  ownerId: string,
  displayName: string,
  pin: string
): Promise<FamilyParent> {
  const cleanName = clampStr(displayName, 60);
  if (!cleanName) {
    throw new Error('Please enter a name for the parent profile.');
  }
  if (!isValidPinFormat(pin)) {
    throw new Error('Parent PIN must be 6 to 12 digits.');
  }
  const existing = getFamilyParents(family);
  if (existing.length >= 10) {
    throw new Error('You can add up to 10 parent profiles.');
  }
  const newParent: FamilyParent = {
    id: makeId('parent'),
    displayName: cleanName,
    status: 'active',
  };
  await setParentPin(family.id, ownerId, pin, false, newParent.id);
  const updated = [...existing, newParent];
  try {
    await updateDoc(doc(db, 'families', family.id), {
      parents: updated,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `families/${family.id}`);
  }
  return newParent;
}

export async function updateParentProfile(
  family: Family,
  parentId: string,
  patch: { displayName?: string; status?: 'active' | 'archived' }
): Promise<void> {
  const existing = getFamilyParents(family);
  const next = existing.map((p) => {
    if (p.id !== parentId) return p;
    return {
      ...p,
      displayName: patch.displayName ? clampStr(patch.displayName, 60) : p.displayName,
      status: patch.status ?? p.status,
    };
  });
  if (next.filter((p) => p.status !== 'archived').length === 0) {
    throw new Error('At least one parent profile must remain active.');
  }
  const primaryName =
    parentId === 'parent' && patch.displayName
      ? clampStr(patch.displayName, 60)
      : family.parentDisplayName;
  try {
    await updateDoc(doc(db, 'families', family.id), {
      parents: next,
      parentDisplayName: primaryName,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `families/${family.id}`);
  }
}

export async function updateFamilyStarOptions(
  familyId: string,
  options: StarSavingOption[]
): Promise<void> {
  const cleanOptions = options
    .filter((o) => o && o.label.trim())
    .slice(0, 12)
    .map((o) => ({
      id: o.id && /^[a-zA-Z0-9_-]+$/.test(o.id) ? o.id : makeId('opt'),
      label: clampStr(o.label, 60),
      termDays: clampInt(o.termDays, 1, 365),
      multiplier: Math.max(1, Math.min(5, Math.round((Number(o.multiplier) || 1) * 100) / 100)),
      allowEarlyBreak: Boolean(o.allowEarlyBreak),
    }));
  try {
    await updateDoc(doc(db, 'families', familyId), {
      starSavingOptions: cleanOptions,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `families/${familyId}`);
  }
}

export async function setChildPin(
  familyId: string,
  ownerId: string,
  childId: string,
  pin: string
): Promise<void> {
  if (!isValidPinFormat(pin)) {
    throw new Error('Child PIN must be 6 to 12 digits.');
  }
  const hashed = await hashNewPin(pin);
  const path = `families/${familyId}/pinCredentials/${childId}`;
  try {
    await setDoc(doc(db, 'families', familyId, 'pinCredentials', childId), {
      ownerId,
      subjectType: 'child',
      subjectId: childId,
      pinHash: hashed.pinHash,
      pinSalt: hashed.pinSalt,
      iterations: hashed.iterations,
      failedAttempts: 0,
      lockedUntil: null,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export interface PinVerificationResult {
  ok: boolean;
  failedAttempts: number;
  lockedUntilMs: number | null;
  remainingLockSeconds: number;
}

export async function verifyPinAttempt(
  familyId: string,
  cred: PinCredential,
  attemptPin: string
): Promise<PinVerificationResult> {
  const now = Date.now();
  const existingLockMs =
    cred.lockedUntil && typeof cred.lockedUntil.toMillis === 'function'
      ? cred.lockedUntil.toMillis()
      : null;

  if (existingLockMs && existingLockMs > now) {
    return {
      ok: false,
      failedAttempts: cred.failedAttempts,
      lockedUntilMs: existingLockMs,
      remainingLockSeconds: Math.ceil((existingLockMs - now) / 1000),
    };
  }

  const ok = await verifyPinHash(attemptPin, cred.pinHash, cred.pinSalt, cred.iterations);
  const credRef = doc(db, 'families', familyId, 'pinCredentials', cred.id);
  const path = `families/${familyId}/pinCredentials/${cred.id}`;

  if (ok) {
    if (cred.failedAttempts > 0 || existingLockMs !== null) {
      try {
        await updateDoc(credRef, {
          failedAttempts: 0,
          lockedUntil: null,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    }
    return { ok: true, failedAttempts: 0, lockedUntilMs: null, remainingLockSeconds: 0 };
  }

  const nextFailures = Math.max(0, Math.round(cred.failedAttempts || 0)) + 1;
  const lockSeconds = calculateLockoutSeconds(nextFailures);
  const lockedUntilMs = lockSeconds > 0 ? now + lockSeconds * 1000 : null;
  try {
    await updateDoc(credRef, {
      failedAttempts: nextFailures,
      lockedUntil: lockedUntilMs ? Timestamp.fromMillis(lockedUntilMs) : null,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
  return {
    ok: false,
    failedAttempts: nextFailures,
    lockedUntilMs,
    remainingLockSeconds: lockSeconds,
  };
}

/**
 * Explicit user-triggered starter family (11 docs total incl. hashed parent PIN).
 */
export async function createSampleFamily(
  ownerId: string,
  parentDisplayName: string,
  parentPin: string,
  timezone = detectDefaultTimezone()
): Promise<string> {
  if (!isValidPinFormat(parentPin)) {
    throw new Error('Parent PIN must be at least 6 digits (numbers only).');
  }
  const hashed = await hashNewPin(parentPin);
  const familyId = makeId('fam');
  const mayaId = makeId('ch');
  const leoId = makeId('ch');
  const today = todayIso();
  const cleanTz = clampStr(timezone || 'Europe/London', 64);

  try {
    // Batch 1: Family root (1 doc) + hashed parent PIN credential
    await setDoc(doc(db, 'families', familyId), {
      ownerId,
      name: 'The Honeywood Family',
      parentDisplayName: clampStr(parentDisplayName || 'Parent', 60),
      currencyName: 'Gummy Coins',
      timezone: cleanTz,
      schemaVersion: 2,
      inactivityTimeoutMinutes: DEFAULT_INACTIVITY_MINUTES,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'families', familyId, 'pinCredentials', 'parent'), {
      ownerId,
      subjectType: 'parent',
      subjectId: 'parent',
      pinHash: hashed.pinHash,
      pinSalt: hashed.pinSalt,
      iterations: hashed.iterations,
      failedAttempts: 0,
      lockedUntil: null,
      updatedAt: serverTimestamp(),
    });

    // Batch 2: 2 children (must exist before child-linked subcollection creates)
    const childBatch = writeBatch(db);
    childBatch.set(doc(db, 'families', familyId, 'children', mayaId), {
      ownerId,
      name: 'Maya',
      avatarColor: 'emerald',
      age: 9,
      coinBalance: 48,
      goodnessScore: GOODNESS_DEFAULT,
      allowanceAmount: 15,
      allowanceDay: 'Sunday',
      nextAllowanceDate: nextAllowanceIso('Sunday'),
      goalTitle: 'Watercolor Art Kit',
      goalTargetCoins: 80,
      goalShopItemId: '',
      status: 'active',
      lastLedgerSeq: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    childBatch.set(doc(db, 'families', familyId, 'children', leoId), {
      ownerId,
      name: 'Leo',
      avatarColor: 'coral',
      age: 6,
      coinBalance: 26,
      goodnessScore: GOODNESS_DEFAULT,
      allowanceAmount: 10,
      allowanceDay: 'Sunday',
      nextAllowanceDate: nextAllowanceIso('Sunday'),
      goalTitle: 'Pick Friday Movie Night',
      goalTargetCoins: 35,
      goalShopItemId: '',
      status: 'active',
      lastLedgerSeq: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await childBatch.commit();

    // Record atomic opening-balance ledger entries for starter children
    await Promise.all([
      recordOpeningBalanceEntry(
        familyId,
        ownerId,
        mayaId,
        parentDisplayName || 'Parent',
        'Starting Gummy Coins for sample family.'
      ),
      recordOpeningBalanceEntry(
        familyId,
        ownerId,
        leoId,
        parentDisplayName || 'Parent',
        'Starting Gummy Coins for sample family.'
      ),
    ]);

    // Batch 3: 7 starter docs (total = 10 docs)
    const starter = writeBatch(db);
    starter.set(doc(db, 'families', familyId, 'jobs', makeId('job')), {
      ownerId,
      childId: mayaId,
      title: 'Water the porch plants',
      description: 'Give each pot a gentle drink before dinner.',
      rewardCoins: 8,
      dueDate: addDaysIso(today, 1),
      status: 'open',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    starter.set(doc(db, 'families', familyId, 'bills', makeId('bill')), {
      ownerId,
      childId: mayaId,
      title: 'Cozy bedroom upkeep',
      amountCoins: 5,
      cadence: 'Weekly',
      nextDueDate: addDaysIso(today, 4),
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    starter.set(doc(db, 'families', familyId, 'savings', makeId('sav')), {
      ownerId,
      childId: mayaId,
      label: 'Summer Bike Bell Star',
      principalCoins: 20,
      baseRatePercent: 10,
      goodnessBonusPercent: 0,
      termDays: 14,
      startDate: addDaysIso(today, -6),
      maturesDate: addDaysIso(today, 8),
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    starter.set(doc(db, 'families', familyId, 'shopItems', makeId('item')), {
      ownerId,
      title: 'Pick Friday Movie Night',
      description: 'Choose the family film and blanket fort layout.',
      category: 'Family Time',
      basePriceCoins: 35,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    starter.set(doc(db, 'families', familyId, 'shopItems', makeId('item')), {
      ownerId,
      title: 'Watercolor Art Kit',
      description: 'A pocket tin of paints and thick sketchbook paper.',
      category: 'Toy',
      basePriceCoins: 80,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    starter.set(doc(db, 'families', familyId, 'adventures', makeId('adv')), {
      ownerId,
      title: 'Feeding ducks',
      description: 'Walk to the pond with oats or peas and watch the ducks.',
      scheduledDate: addDaysIso(today, 3),
      favoriteChildIds: [mayaId],
      status: 'upcoming',
      inPool: true,
      timesChosen: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    starter.set(doc(db, 'families', familyId, 'commitments', makeId('com')), {
      ownerId,
      childId: leoId,
      title: 'Read two bedtime stories together on Saturday',
      promisedBy: 'parent',
      promisedByName: clampStr(parentDisplayName || 'Parent', 60),
      dueDate: addDaysIso(today, 2),
      status: 'scheduled',
      note: 'A promise kept both ways.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // Clean any undefined property on MiniBill
    await starter.commit();
    return familyId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `families/${familyId}`);
  }
}

export async function addChild(
  familyId: string,
  ownerId: string,
  input: {
    name: string;
    age: number;
    avatarColor: AvatarColor;
    allowanceAmount: number;
    allowanceDay: AllowanceDay;
    startingCoins: number;
    initialPin?: string;
    authorizedBy?: string;
  }
): Promise<string> {
  const cleanInitialPin = (input.initialPin || '').trim();
  if (cleanInitialPin && !isValidPinFormat(cleanInitialPin)) {
    throw new Error('Child PIN must be 6 to 12 digits (or left blank to set later).');
  }
  const startingCheck = validateCoinAmount(input.startingCoins, {
    min: 0,
    max: 1000000,
    label: 'Starting coins',
  });
  if (!startingCheck.ok) {
    throw new LedgerValidationError(startingCheck.error || 'Starting coins must be a whole number.');
  }
  const hashed = cleanInitialPin ? await hashNewPin(cleanInitialPin) : null;
  const childId = makeId('ch');
  const path = `families/${familyId}/children/${childId}`;
  try {
    await setDoc(doc(db, 'families', familyId, 'children', childId), {
      ownerId,
      name: clampStr(input.name, 40),
      avatarColor: input.avatarColor,
      age: clampInt(input.age, 1, 21),
      coinBalance: startingCheck.value,
      goodnessScore: GOODNESS_DEFAULT,
      allowanceAmount: clampInt(input.allowanceAmount, 0, 10000),
      allowanceDay: input.allowanceDay,
      nextAllowanceDate: nextAllowanceIso(input.allowanceDay),
      goalTitle: '',
      goalTargetCoins: 0,
      goalShopItemId: '',
      status: 'active',
      lastLedgerSeq: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    if (startingCheck.value > 0) {
      await recordOpeningBalanceEntry(
        familyId,
        ownerId,
        childId,
        input.authorizedBy || 'Parent',
        'Opening balance set when profile was created.'
      );
    }
    if (hashed) {
      await setDoc(doc(db, 'families', familyId, 'pinCredentials', childId), {
        ownerId,
        subjectType: 'child',
        subjectId: childId,
        pinHash: hashed.pinHash,
        pinSalt: hashed.pinSalt,
        iterations: hashed.iterations,
        failedAttempts: 0,
        lockedUntil: null,
        updatedAt: serverTimestamp(),
      });
    }
    return childId;
  } catch (err) {
    if (err instanceof LedgerValidationError) throw err;
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateChildGoal(
  familyId: string,
  childId: string,
  goalTitle: string,
  goalTargetCoins: number,
  goalShopItemId = ''
): Promise<void> {
  const path = `families/${familyId}/children/${childId}`;
  try {
    await updateDoc(doc(db, 'families', familyId, 'children', childId), {
      goalTitle: clampStr(goalTitle, 80),
      goalTargetCoins: clampInt(goalTargetCoins, 0, 1000000),
      goalShopItemId: goalShopItemId.trim(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateChildProfile(
  familyId: string,
  childId: string,
  patch: {
    name: string;
    age: number;
    avatarColor: AvatarColor;
    allowanceAmount: number;
    allowanceDay: AllowanceDay;
    nextAllowanceDate: string;
  }
): Promise<void> {
  const path = `families/${familyId}/children/${childId}`;
  try {
    await updateDoc(doc(db, 'families', familyId, 'children', childId), {
      name: clampStr(patch.name, 40),
      age: clampInt(patch.age, 1, 21),
      avatarColor: patch.avatarColor,
      allowanceAmount: clampInt(patch.allowanceAmount, 0, 10000),
      allowanceDay: patch.allowanceDay,
      nextAllowanceDate: patch.nextAllowanceDate,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function archiveChild(familyId: string, childId: string): Promise<void> {
  const path = `families/${familyId}/children/${childId}`;
  try {
    await updateDoc(doc(db, 'families', familyId, 'children', childId), {
      status: 'archived',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function restoreChild(familyId: string, childId: string): Promise<void> {
  const path = `families/${familyId}/children/${childId}`;
  try {
    await updateDoc(doc(db, 'families', familyId, 'children', childId), {
      status: 'active',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteChild(familyId: string, childId: string): Promise<void> {
  const path = `families/${familyId}/children/${childId}`;
  try {
    await deleteDoc(doc(db, 'families', familyId, 'children', childId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export interface LedgerOperationResult {
  txId: string;
  duplicate: boolean;
  balanceBefore: number;
  balanceAfter: number;
  amountCoins: number;
  ledgerSeq: number;
}

export async function payAllowance(
  familyId: string,
  ownerId: string,
  child: ChildProfile,
  authorizedBy = 'Parent'
): Promise<LedgerOperationResult> {
  const scheduledDate = child.nextAllowanceDate || todayIso();
  const txId = allowanceTxId(child.id, scheduledDate);
  const childRef = doc(db, 'families', familyId, 'children', child.id);
  const txRef = doc(db, 'families', familyId, 'transactions', txId);

  try {
    return await runTransaction(db, async (tx) => {
      const [childSnap, txSnap] = await Promise.all([tx.get(childRef), tx.get(txRef)]);
      if (!childSnap.exists()) {
        throw new LedgerValidationError('Child profile could not be found.');
      }
      const liveChild = childSnap.data() as Omit<ChildProfile, 'id'>;
      if (txSnap.exists()) {
        const existingTx = txSnap.data() as Omit<CoinTransaction, 'id'>;
        return {
          txId,
          duplicate: true,
          balanceBefore: existingTx.balanceBefore ?? liveChild.coinBalance,
          balanceAfter: existingTx.balanceAfter,
          amountCoins: existingTx.amountCoins,
          ledgerSeq: existingTx.ledgerSeq ?? liveChild.lastLedgerSeq ?? 0,
        };
      }
      const amount = clampInt(liveChild.allowanceAmount, 0, 10000);
      if (amount <= 0) {
        throw new LedgerValidationError('Allowance amount must be at least 1 Coin.');
      }
      const transition = computeBalanceTransition(liveChild.coinBalance, amount);
      const nextSeq = nextLedgerSequence(liveChild.lastLedgerSeq);
      const nextDate = addDaysIso(
        liveChild.nextAllowanceDate > todayIso() ? liveChild.nextAllowanceDate : todayIso(),
        7
      );
      tx.update(childRef, {
        coinBalance: transition.balanceAfter,
        lastLedgerSeq: nextSeq,
        nextAllowanceDate: nextDate,
        updatedAt: serverTimestamp(),
      });
      tx.set(
        txRef,
        buildStage2TxPayload({
          ownerId,
          childId: child.id,
          character: 'banker',
          type: 'allowance',
          amountCoins: transition.amountCoins,
          balanceBefore: transition.balanceBefore,
          balanceAfter: transition.balanceAfter,
          title: `${liveChild.allowanceDay} Pocket Money`,
          note: `Weekly allowance paid by ${cleanAuthBy(authorizedBy)}.`,
          authorizedBy,
          ledgerSeq: nextSeq,
          scheduledDate,
        })
      );
      return {
        txId,
        duplicate: false,
        balanceBefore: transition.balanceBefore,
        balanceAfter: transition.balanceAfter,
        amountCoins: transition.amountCoins,
        ledgerSeq: nextSeq,
      };
    });
  } catch (err) {
    if (err instanceof LedgerValidationError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `families/${familyId}/children/${child.id}`);
  }
}

// --- Stage 5: Multiple Allowances ---
export async function saveChildAllowances(
  familyId: string,
  childId: string,
  allowances: AllowanceSchedule[]
): Promise<void> {
  const clean = allowances
    .filter((a) => a && a.label.trim())
    .slice(0, 12)
    .map((a) => {
      const cadence: 'Weekly' | 'Monthly' = a.cadence === 'Monthly' ? 'Monthly' : 'Weekly';
      const item: AllowanceSchedule = {
        id: a.id && /^[a-zA-Z0-9_-]+$/.test(a.id) ? a.id : makeId('alw'),
        label: clampStr(a.label, 60),
        amountCoins: clampInt(a.amountCoins, 0, 10000),
        cadence,
        nextDueDate: /^\d{4}-\d{2}-\d{2}$/.test(a.nextDueDate) ? a.nextDueDate : todayIso(),
        status:
          a.status === 'paused' || a.status === 'cancelled' ? a.status : 'active',
      };
      if (cadence === 'Weekly') {
        item.weekday = clampInt(a.weekday ?? 0, 0, 6);
      } else {
        item.dayOfMonth = clampInt(a.dayOfMonth ?? 1, 1, 31);
      }
      if (a.lastPaidDueDate && /^\d{4}-\d{2}-\d{2}$/.test(a.lastPaidDueDate)) {
        item.lastPaidDueDate = a.lastPaidDueDate;
      }
      if (a.lastProcessedAtIso) {
        item.lastProcessedAtIso = clampStr(a.lastProcessedAtIso, 40);
      }
      return item;
    });

  try {
    await updateDoc(doc(db, 'families', familyId, 'children', childId), {
      allowances: clean,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `families/${familyId}/children/${childId}`);
  }
}

export interface AllowanceCatchUpResult {
  paidCount: number;
  totalCoins: number;
  details: string[];
}

export async function processDueAllowances(
  familyId: string,
  ownerId: string,
  childrenList: ChildProfile[],
  asOfIso = todayIso(),
  authorizedBy = 'Allowance schedule'
): Promise<AllowanceCatchUpResult> {
  const result: AllowanceCatchUpResult = { paidCount: 0, totalCoins: 0, details: [] };

  for (const child of childrenList) {
    if (child.status === 'archived') continue;
    const candidateSchedules = getEffectiveAllowanceSchedules(child).filter(
      (s) => s.status === 'active' && s.amountCoins > 0 && s.nextDueDate && s.nextDueDate <= asOfIso
    );
    if (candidateSchedules.length === 0) continue;

    const childRef = doc(db, 'families', familyId, 'children', child.id);

    try {
      const outcome = await runTransaction(db, async (tx) => {
        const childSnap = await tx.get(childRef);
        if (!childSnap.exists()) return { paidCount: 0, totalCoins: 0, details: [] as string[] };
        const liveChild = {
          id: childSnap.id,
          ...(childSnap.data() as Omit<ChildProfile, 'id'>),
        };
        if (liveChild.status === 'archived') {
          return { paidCount: 0, totalCoins: 0, details: [] as string[] };
        }

        const isUsingArray = Array.isArray(liveChild.allowances);
        const schedules = getEffectiveAllowanceSchedules(liveChild);

        // Pre-plan all due occurrences and perform ALL tx.get reads before ANY writes
        const planned: Array<{
          scheduleIdx: number;
          rule: AllowanceSchedule & { isLegacyAdapter?: boolean };
          scheduledDate: string;
          txId: string;
          nextAfter: string;
        }> = [];
        const updatedSchedules = schedules.map((s) => ({ ...s }));
        let legacyNextDate: string | null = null;

        for (let i = 0; i < schedules.length; i += 1) {
          const rule = schedules[i];
          if (rule.status !== 'active' || rule.amountCoins <= 0 || !rule.nextDueDate) continue;
          const { dueDates, nextAfter } = computeDueAllowanceDates(
            rule.nextDueDate,
            rule.cadence,
            asOfIso,
            rule.dayOfMonth,
            12
          );
          if (dueDates.length === 0) continue;
          for (const scheduledDate of dueDates) {
            const txId = rule.isLegacyAdapter
              ? allowanceTxId(liveChild.id, scheduledDate)
              : allowanceRuleTxId(liveChild.id, rule.id, scheduledDate);
            planned.push({ scheduleIdx: i, rule, scheduledDate, txId, nextAfter });
          }
          if (rule.isLegacyAdapter) {
            legacyNextDate = nextAfter;
          } else {
            updatedSchedules[i] = {
              ...updatedSchedules[i],
              nextDueDate: nextAfter,
            };
          }
        }

        if (planned.length === 0) {
          return { paidCount: 0, totalCoins: 0, details: [] as string[] };
        }

        const txRefs = planned.map((p) => doc(db, 'families', familyId, 'transactions', p.txId));
        const txSnaps = await Promise.all(txRefs.map((ref) => tx.get(ref)));

        let runningBalance = clampInt(liveChild.coinBalance, 0, 1000000);
        let runningSeq = liveChild.lastLedgerSeq || 0;
        let paidCount = 0;
        let totalCoins = 0;
        const details: string[] = [];
        const processedAtIso = new Date().toISOString();

        for (let idx = 0; idx < planned.length; idx += 1) {
          const p = planned[idx];
          if (txSnaps[idx].exists()) {
            continue;
          }
          const amt = clampInt(p.rule.amountCoins, 1, 10000);
          const transition = computeBalanceTransition(runningBalance, amt);
          runningBalance = transition.balanceAfter;
          runningSeq = nextLedgerSequence(runningSeq);
          paidCount += 1;
          totalCoins += amt;
          details.push(`${liveChild.name}: +${amt} (${p.rule.label}, ${p.scheduledDate})`);

          if (!p.rule.isLegacyAdapter) {
            updatedSchedules[p.scheduleIdx] = {
              ...updatedSchedules[p.scheduleIdx],
              lastPaidDueDate: p.scheduledDate,
              lastProcessedAtIso: processedAtIso,
            };
          }

          tx.set(
            txRefs[idx],
            buildStage2TxPayload({
              ownerId,
              childId: liveChild.id,
              character: 'banker',
              type: 'allowance',
              amountCoins: transition.amountCoins,
              balanceBefore: transition.balanceBefore,
              balanceAfter: transition.balanceAfter,
              title: clampStr(p.rule.label || 'Pocket Money', 80),
              note: `${p.rule.cadence} allowance (scheduled ${p.scheduledDate}, processed automatically on Parent Mode open).`,
              authorizedBy,
              ledgerSeq: runningSeq,
              scheduledDate: p.scheduledDate,
            })
          );
        }

        const childUpdate: Record<string, unknown> = {
          updatedAt: serverTimestamp(),
        };
        if (paidCount > 0) {
          childUpdate.coinBalance = runningBalance;
          childUpdate.lastLedgerSeq = runningSeq;
        }
        if (isUsingArray) {
          const cleaned = updatedSchedules.map((s) => {
            const copy: Record<string, unknown> = { ...s };
            delete copy.isLegacyAdapter;
            return copy;
          });
          childUpdate.allowances = cleaned;
        } else if (legacyNextDate) {
          childUpdate.nextAllowanceDate = legacyNextDate;
        }
        tx.update(childRef, childUpdate);

        return { paidCount, totalCoins, details };
      });

      result.paidCount += outcome.paidCount;
      result.totalCoins += outcome.totalCoins;
      result.details.push(...outcome.details);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `families/${familyId}/children/${child.id}`);
    }
  }

  return result;
}

export async function adjustCoins(
  familyId: string,
  ownerId: string,
  childId: string,
  input: {
    direction: 'add' | 'remove';
    amount: number;
    reason: string;
    note?: string;
    authorizedBy: string;
    actionKey: string;
    character?: CharacterKey;
  }
): Promise<LedgerOperationResult> {
  const check = validateCoinAmount(input.amount, { min: 1, max: 100000, label: 'Adjustment amount' });
  if (!check.ok) {
    throw new LedgerValidationError(check.error || 'Please enter a valid whole number of Coins.');
  }
  const cleanReason = clampStr(input.reason, 80);
  if (!cleanReason) {
    throw new LedgerValidationError('Please enter a short reason for this adjustment.');
  }
  const actionKey = input.actionKey?.trim() || createActionKey('adj');
  const txId = adjustmentTxId(actionKey);
  const signedDelta = input.direction === 'add' ? check.value : -check.value;
  const childRef = doc(db, 'families', familyId, 'children', childId);
  const txRef = doc(db, 'families', familyId, 'transactions', txId);

  try {
    return await runTransaction(db, async (tx) => {
      const [childSnap, txSnap] = await Promise.all([tx.get(childRef), tx.get(txRef)]);
      if (!childSnap.exists()) {
        throw new LedgerValidationError('Child profile could not be found.');
      }
      const liveChild = childSnap.data() as Omit<ChildProfile, 'id'>;
      if (txSnap.exists()) {
        const existingTx = txSnap.data() as Omit<CoinTransaction, 'id'>;
        return {
          txId,
          duplicate: true,
          balanceBefore: existingTx.balanceBefore ?? liveChild.coinBalance,
          balanceAfter: existingTx.balanceAfter,
          amountCoins: existingTx.amountCoins,
          ledgerSeq: existingTx.ledgerSeq ?? liveChild.lastLedgerSeq ?? 0,
        };
      }
      let transition;
      try {
        transition = computeBalanceTransition(liveChild.coinBalance, signedDelta);
      } catch (e) {
        throw new LedgerValidationError(
          e instanceof Error ? e.message : 'Adjustment could not be applied.'
        );
      }
      const nextSeq = nextLedgerSequence(liveChild.lastLedgerSeq);
      tx.update(childRef, {
        coinBalance: transition.balanceAfter,
        lastLedgerSeq: nextSeq,
        updatedAt: serverTimestamp(),
      });
      tx.set(
        txRef,
        buildStage2TxPayload({
          ownerId,
          childId,
          character: input.character || 'banker',
          type: 'adjustment',
          amountCoins: transition.amountCoins,
          balanceBefore: transition.balanceBefore,
          balanceAfter: transition.balanceAfter,
          title: cleanReason,
          note: clampStr(
            input.note ||
              (input.direction === 'add'
                ? 'Manual parent addition.'
                : 'Manual parent deduction.'),
            200
          ),
          authorizedBy: input.authorizedBy,
          ledgerSeq: nextSeq,
        })
      );
      return {
        txId,
        duplicate: false,
        balanceBefore: transition.balanceBefore,
        balanceAfter: transition.balanceAfter,
        amountCoins: transition.amountCoins,
        ledgerSeq: nextSeq,
      };
    });
  } catch (err) {
    if (err instanceof LedgerValidationError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `families/${familyId}/transactions/${txId}`);
  }
}

export async function creditTransaction(
  familyId: string,
  ownerId: string,
  originalTxId: string,
  input: {
    amount: number;
    reason: string;
    authorizedBy: string;
    actionKey: string;
  }
): Promise<LedgerOperationResult> {
  const cleanReason = clampStr(input.reason, 80);
  if (!cleanReason) {
    throw new LedgerValidationError('Please enter a short reason for this credit.');
  }
  const amountCheck = validateCoinAmount(input.amount, {
    min: 1,
    max: 1000000,
    label: 'Credit amount',
  });
  if (!amountCheck.ok) {
    throw new LedgerValidationError(
      amountCheck.error || 'Please enter a valid whole-number credit amount.'
    );
  }
  const actionKey = input.actionKey?.trim() || createActionKey('cred');
  const txPath = `families/${familyId}/transactions`;
  const credId = creditTxId(originalTxId, actionKey);
  const origRef = doc(db, txPath, originalTxId);
  const credRef = doc(db, txPath, credId);
  const legacyRevRef = doc(db, txPath, reversalTxId(originalTxId));

  try {
    return await runTransaction(db, async (tx) => {
      const [origSnap, credSnap, legacyRevSnap] = await Promise.all([
        tx.get(origRef),
        tx.get(credRef),
        tx.get(legacyRevRef),
      ]);
      if (!origSnap.exists()) {
        throw new LedgerValidationError('The original transaction could not be found.');
      }
      const origData = { id: origSnap.id, ...(origSnap.data() as Omit<CoinTransaction, 'id'>) };
      if (origData.ownerId !== ownerId) {
        throw new LedgerValidationError('This transaction does not belong to your family.');
      }
      if (credSnap.exists()) {
        const existingCred = credSnap.data() as Omit<CoinTransaction, 'id'>;
        return {
          txId: credId,
          duplicate: true,
          balanceBefore: existingCred.balanceBefore ?? 0,
          balanceAfter: existingCred.balanceAfter,
          amountCoins: existingCred.amountCoins,
          ledgerSeq: existingCred.ledgerSeq ?? 0,
        };
      }
      const childRef = doc(db, 'families', familyId, 'children', origData.childId);
      const childSnap = await tx.get(childRef);
      if (!childSnap.exists()) {
        throw new LedgerValidationError('The child profile for this transaction could not be found.');
      }
      const liveChild = childSnap.data() as Omit<ChildProfile, 'id'>;
      if (liveChild.ownerId !== ownerId) {
        throw new LedgerValidationError('This child profile does not belong to your family.');
      }

      // Fresh server read of family transactions (single-field ownerId query, no composite index needed).
      // Because childRef is read and updated inside this transaction, concurrent credits on the same
      // child/transaction serialize via optimistic concurrency retry and re-run this sum check.
      const allTxSnap = await getDocsFromServer(
        query(collection(db, txPath), where('ownerId', '==', ownerId), limit(1000))
      );
      if (allTxSnap.docs.length >= 1000) {
        throw new LedgerValidationError(
          'Transaction history exceeds the 1,000-entry check limit. Please contact support before crediting.'
        );
      }
      let alreadyCreditedTotal = 0;
      let hasHistoricalReversal = legacyRevSnap.exists();
      for (const d of allTxSnap.docs) {
        const row = d.data() as Omit<CoinTransaction, 'id'>;
        if (row.type === 'reversal' && row.reversesTxId === origData.id) {
          hasHistoricalReversal = true;
        }
        if (
          row.type === 'credit' &&
          row.creditsTxId === origData.id &&
          row.childId === origData.childId &&
          Number.isInteger(row.amountCoins) &&
          row.amountCoins > 0
        ) {
          alreadyCreditedTotal += row.amountCoins;
        }
      }

      let validated;
      try {
        validated = validateCreditRequest(
          origData,
          amountCheck.value,
          alreadyCreditedTotal,
          hasHistoricalReversal,
          liveChild.coinBalance
        );
      } catch (e) {
        throw new LedgerValidationError(
          e instanceof Error ? e.message : 'This transaction cannot be credited.'
        );
      }

      const nextSeq = nextLedgerSequence(liveChild.lastLedgerSeq);
      const { transition } = validated;
      const cleanNote = clampStr(
        `${cleanReason} (Credit for "${origData.title}")`,
        200
      );

      tx.update(childRef, {
        coinBalance: transition.balanceAfter,
        lastLedgerSeq: nextSeq,
        updatedAt: serverTimestamp(),
      });
      tx.set(
        credRef,
        buildStage2TxPayload({
          ownerId,
          childId: origData.childId,
          character: origData.character || 'banker',
          type: 'credit',
          amountCoins: transition.amountCoins,
          balanceBefore: transition.balanceBefore,
          balanceAfter: transition.balanceAfter,
          title: cleanReason,
          note: cleanNote,
          authorizedBy: input.authorizedBy,
          ledgerSeq: nextSeq,
          relatedEventId: origData.id,
          creditsTxId: origData.id,
        })
      );
      return {
        txId: credId,
        duplicate: false,
        balanceBefore: transition.balanceBefore,
        balanceAfter: transition.balanceAfter,
        amountCoins: transition.amountCoins,
        ledgerSeq: nextSeq,
      };
    });
  } catch (err) {
    if (err instanceof LedgerValidationError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `${txPath}/${credId}`);
  }
}

export async function loadAllTransactions(
  familyId: string,
  ownerId: string,
  maxDocs = 500
): Promise<{ transactions: CoinTransaction[]; reachedLimit: boolean }> {
  const path = `families/${familyId}/transactions`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', ownerId), limit(maxDocs));
    const snap = await getDocs(q);
    const rows = snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<CoinTransaction, 'id'>) }))
      .sort(compareTransactionsNewestFirst);
    return { transactions: rows, reachedLimit: snap.docs.length >= maxDocs };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

// --- Gummy Jobs (Stage 3) ---
export interface CreateJobsInput {
  childIds: string[];
  title: string;
  description: string;
  rewardCoins: number;
  /** Optional deadline in YYYY-MM-DD (or '' when no deadline). */
  dueDate?: string;
  recurrenceType?: JobRecurrenceType;
  recurrenceWeekdays?: number[];
  recurrenceDayOfMonth?: number;
  sweetBoostType?: SweetBoostType;
  sweetBoostValue?: number;
}

export interface UpdateJobPatch {
  childId?: string;
  title?: string;
  description?: string;
  rewardCoins?: number;
  dueDate?: string;
  recurrenceType?: JobRecurrenceType;
  recurrenceWeekdays?: number[];
  recurrenceDayOfMonth?: number;
  sweetBoostType?: SweetBoostType;
  sweetBoostValue?: number;
  seriesState?: JobSeriesState;
}

export interface ApproveJobOptions {
  authorizedBy?: string;
  sweetBoostType?: SweetBoostType;
  sweetBoostValue?: number;
  overrideRewardCoins?: number | null;
  /** Explicit escape hatch for tests/legacy callers; UI always approves submitted jobs. */
  allowNonSubmitted?: boolean;
}

function buildJobDocPayload(params: {
  ownerId: string;
  childId: string;
  title: string;
  description: string;
  rewardCoins: number;
  dueDate: string;
  seriesId: string;
  recurrenceType: JobRecurrenceType;
  recurrenceWeekdays?: number[];
  recurrenceDayOfMonth?: number;
  occurrenceDate: string;
  seriesState: JobSeriesState;
  sweetBoostType: SweetBoostType;
  sweetBoostValue: number;
}): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    ownerId: params.ownerId,
    childId: params.childId,
    title: clampStr(params.title, 80),
    description: clampStr(params.description, 240),
    rewardCoins: clampInt(params.rewardCoins, 0, 100000),
    dueDate: params.dueDate && isValidIsoDate(params.dueDate) ? params.dueDate : '',
    status: 'open',
    seriesId: params.seriesId,
    recurrenceType: params.recurrenceType,
    occurrenceDate:
      params.occurrenceDate && isValidIsoDate(params.occurrenceDate) ? params.occurrenceDate : '',
    seriesState: params.seriesState,
    sweetBoostType: params.sweetBoostType,
    sweetBoostValue: params.sweetBoostType === 'fixed' ? clampInt(params.sweetBoostValue, 0, 100000) : 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (params.recurrenceType === 'weekdays' || params.recurrenceType === 'weekly') {
    const wd = normalizeWeekdays(params.recurrenceWeekdays);
    if (wd.length > 0) {
      payload.recurrenceWeekdays = wd;
    }
  }
  if (params.recurrenceType === 'monthly') {
    payload.recurrenceDayOfMonth = clampInt(params.recurrenceDayOfMonth || 1, 1, 31);
  }
  return payload;
}

/**
 * Creates one independent Gummy Job document per selected child.
 * Recurring jobs receive deterministic IDs (`occ_<seriesId>_<childId>_<YYYY-MM-DD>`) so catch-up never duplicates.
 */
export async function createJobsForChildren(
  familyId: string,
  ownerId: string,
  input: CreateJobsInput
): Promise<{ createdIds: string[]; seriesId: string }> {
  const uniqueChildIds = Array.from(new Set(input.childIds.filter((id) => Boolean(id))));
  if (uniqueChildIds.length === 0) {
    throw new LedgerValidationError('Select at least one child for this job.');
  }
  const cleanTitle = clampStr(input.title, 80);
  if (!cleanTitle) {
    throw new LedgerValidationError('Enter a short title for this job.');
  }
  const rewardCheck = validateCoinAmount(input.rewardCoins, {
    min: 0,
    max: 100000,
    label: 'Coin reward',
  });
  if (!rewardCheck.ok) {
    throw new LedgerValidationError(rewardCheck.error || 'Enter a valid whole number of Coins.');
  }

  const recurrenceType: JobRecurrenceType = input.recurrenceType || 'one_off';
  const rawDue = (input.dueDate || '').trim();
  const hasDeadline = isValidIsoDate(rawDue);
  const startBase = hasDeadline ? rawDue : todayIso();

  let weekdays = normalizeWeekdays(input.recurrenceWeekdays);
  if (recurrenceType === 'weekdays' && weekdays.length === 0) {
    throw new LedgerValidationError('Choose at least one weekday for this recurring job.');
  }
  if (recurrenceType === 'weekly' && weekdays.length === 0) {
    weekdays = [weekdayOfIso(startBase)];
  }
  const dayOfMonth =
    recurrenceType === 'monthly'
      ? clampInt(
          input.recurrenceDayOfMonth || Number(startBase.split('-')[2]) || 1,
          1,
          31
        )
      : undefined;

  const boostType: SweetBoostType = input.sweetBoostType || 'none';
  const boostValue = boostType === 'fixed' ? clampInt(input.sweetBoostValue || 0, 0, 100000) : 0;
  const seriesId = recurrenceType === 'one_off' ? makeId('job') : makeId('ser');
  const firstOccDate =
    recurrenceType === 'one_off'
      ? hasDeadline
        ? rawDue
        : ''
      : firstOccurrenceOnOrAfter(startBase, {
          recurrenceType,
          recurrenceWeekdays: weekdays,
          recurrenceDayOfMonth: dayOfMonth,
        });
  const storedDueDate = recurrenceType === 'one_off' ? (hasDeadline ? rawDue : '') : firstOccDate;

  const batch = writeBatch(db);
  const createdIds: string[] = [];

  for (const childId of uniqueChildIds) {
    const jobId =
      recurrenceType === 'one_off'
        ? makeId('job')
        : jobOccurrenceId(seriesId, childId, firstOccDate);
    createdIds.push(jobId);
    batch.set(
      doc(db, 'families', familyId, 'jobs', jobId),
      buildJobDocPayload({
        ownerId,
        childId,
        title: cleanTitle,
        description: input.description || '',
        rewardCoins: rewardCheck.value,
        dueDate: storedDueDate,
        seriesId,
        recurrenceType,
        recurrenceWeekdays: weekdays,
        recurrenceDayOfMonth: dayOfMonth,
        occurrenceDate: firstOccDate,
        seriesState: 'active',
        sweetBoostType: boostType,
        sweetBoostValue: boostValue,
      })
    );
  }

  try {
    await batch.commit();
    return { createdIds, seriesId };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `families/${familyId}/jobs`);
  }
}

export async function createJob(
  familyId: string,
  ownerId: string,
  input: {
    childId: string;
    title: string;
    description: string;
    rewardCoins: number;
    dueDate: string;
  }
): Promise<void> {
  await createJobsForChildren(familyId, ownerId, {
    childIds: [input.childId],
    title: input.title,
    description: input.description,
    rewardCoins: input.rewardCoins,
    dueDate: input.dueDate,
    recurrenceType: 'one_off',
  });
}

export async function duplicateJob(
  familyId: string,
  ownerId: string,
  source: GummyJob,
  targetChildId: string
): Promise<void> {
  await createJobsForChildren(familyId, ownerId, {
    childIds: [targetChildId],
    title: source.title,
    description: source.description,
    rewardCoins: source.rewardCoins,
    dueDate: source.dueDate,
    recurrenceType: source.recurrenceType || 'one_off',
    recurrenceWeekdays: source.recurrenceWeekdays,
    recurrenceDayOfMonth: source.recurrenceDayOfMonth,
    sweetBoostType: source.sweetBoostType || 'none',
    sweetBoostValue: source.sweetBoostValue || 0,
  });
}

export async function updateJob(
  familyId: string,
  job: GummyJob,
  patch: UpdateJobPatch
): Promise<void> {
  if (job.status === 'approved') {
    throw new LedgerValidationError('Approved jobs cannot be edited because Coins were already paid.');
  }
  const cleanTitle = patch.title !== undefined ? clampStr(patch.title, 80) : job.title;
  if (!cleanTitle) {
    throw new LedgerValidationError('Enter a short title for this job.');
  }
  const rewardVal = patch.rewardCoins !== undefined ? patch.rewardCoins : job.rewardCoins;
  const rewardCheck = validateCoinAmount(rewardVal, {
    min: 0,
    max: 100000,
    label: 'Coin reward',
  });
  if (!rewardCheck.ok) {
    throw new LedgerValidationError(rewardCheck.error || 'Enter a valid whole number of Coins.');
  }

  const nextRecurrence: JobRecurrenceType = patch.recurrenceType ?? job.recurrenceType ?? 'one_off';
  const nextWeekdays =
    patch.recurrenceWeekdays !== undefined
      ? normalizeWeekdays(patch.recurrenceWeekdays)
      : normalizeWeekdays(job.recurrenceWeekdays);

  if (nextRecurrence === 'weekdays' && nextWeekdays.length === 0) {
    throw new LedgerValidationError('Choose at least one weekday for this recurring job.');
  }

  const nextBoostType: SweetBoostType = patch.sweetBoostType ?? job.sweetBoostType ?? 'none';
  const nextBoostValue =
    nextBoostType === 'fixed'
      ? clampInt(patch.sweetBoostValue ?? job.sweetBoostValue ?? 0, 0, 100000)
      : 0;
  const nextDue =
    patch.dueDate !== undefined
      ? isValidIsoDate(patch.dueDate.trim())
        ? patch.dueDate.trim()
        : ''
      : job.dueDate || '';

  const updatePayload: Record<string, unknown> = {
    childId: patch.childId || job.childId,
    title: cleanTitle,
    description: clampStr(patch.description ?? job.description ?? '', 240),
    rewardCoins: rewardCheck.value,
    dueDate: nextDue,
    recurrenceType: nextRecurrence,
    sweetBoostType: nextBoostType,
    sweetBoostValue: nextBoostValue,
    seriesState: patch.seriesState ?? job.seriesState ?? 'active',
    updatedAt: serverTimestamp(),
  };

  if (nextRecurrence === 'weekdays' || nextRecurrence === 'weekly') {
    updatePayload.recurrenceWeekdays =
      nextWeekdays.length > 0 ? nextWeekdays : [weekdayOfIso(nextDue || todayIso())];
  }
  if (nextRecurrence === 'monthly') {
    const dom =
      patch.recurrenceDayOfMonth ??
      job.recurrenceDayOfMonth ??
      (nextDue ? Number(nextDue.split('-')[2]) : Number(todayIso().split('-')[2]));
    updatePayload.recurrenceDayOfMonth = clampInt(dom || 1, 1, 31);
  }

  const path = `families/${familyId}/jobs/${job.id}`;
  try {
    await updateDoc(doc(db, 'families', familyId, 'jobs', job.id), updatePayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function delegateJob(
  familyId: string,
  job: GummyJob,
  targetChildId: string
): Promise<void> {
  await updateJob(familyId, job, { childId: targetChildId });
}

/**
 * Updates seriesState ('active' | 'paused' | 'archived') for a job or all unapproved occurrences
 * of a recurring series (scoped to the same seriesId + childId when `scopeToChild` is provided).
 * Approved occurrences are never altered.
 */
export async function setJobSeriesState(
  familyId: string,
  targetJobs: GummyJob[],
  nextState: JobSeriesState
): Promise<number> {
  const editable = targetJobs.filter((j) => j.status !== 'approved');
  if (editable.length === 0) return 0;

  const batch = writeBatch(db);
  for (const job of editable) {
    batch.update(doc(db, 'families', familyId, 'jobs', job.id), {
      seriesState: nextState,
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
    return editable.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `families/${familyId}/jobs`);
  }
}

/**
 * Safe client-side catch-up for recurring Gummy Jobs (no Cloud Functions or Scheduler needed).
 * Uses deterministic IDs (`occ_<seriesId>_<childId>_<YYYY-MM-DD>`) inside Firestore transactions
 * so simultaneous tabs or reloads never create duplicate occurrences.
 */
export async function syncRecurringJobOccurrences(
  familyId: string,
  ownerId: string,
  existingJobs: GummyJob[],
  upToIso = todayIso()
): Promise<number> {
  const planned = planRecurringCatchUp(existingJobs, upToIso);
  if (planned.length === 0) return 0;

  let createdCount = 0;
  for (const occ of planned) {
    const jobRef = doc(db, 'families', familyId, 'jobs', occ.id);
    try {
      const created = await runTransaction(db, async (tx) => {
        const snap = await tx.get(jobRef);
        if (snap.exists()) return false;
        tx.set(
          jobRef,
          buildJobDocPayload({
            ownerId,
            childId: occ.childId,
            title: occ.template.title,
            description: occ.template.description,
            rewardCoins: occ.template.rewardCoins,
            dueDate: occ.occurrenceDate,
            seriesId: occ.seriesId,
            recurrenceType: occ.template.recurrenceType || 'daily',
            recurrenceWeekdays: occ.template.recurrenceWeekdays,
            recurrenceDayOfMonth: occ.template.recurrenceDayOfMonth,
            occurrenceDate: occ.occurrenceDate,
            seriesState: 'active',
            sweetBoostType: 'none',
            sweetBoostValue: 0,
          })
        );
        return true;
      });
      if (created) createdCount += 1;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `families/${familyId}/jobs/${occ.id}`);
    }
  }
  return createdCount;
}

/**
 * Child marks their own job occurrence as done (awaiting parent check).
 * Never awards Coins and atomically prevents duplicate submission.
 */
export async function submitJobOccurrence(
  familyId: string,
  jobId: string
): Promise<void> {
  const jobRef = doc(db, 'families', familyId, 'jobs', jobId);
  const path = `families/${familyId}/jobs/${jobId}`;
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(jobRef);
      if (!snap.exists()) {
        throw new LedgerValidationError('This job could not be found.');
      }
      const liveJob = snap.data() as Omit<GummyJob, 'id'>;
      if (liveJob.status === 'submitted') {
        throw new LedgerValidationError('This job is already waiting for a parent check.');
      }
      if (liveJob.status === 'approved') {
        throw new LedgerValidationError('This job has already been approved and paid.');
      }
      if (!canChildSubmitJob(liveJob)) {
        throw new LedgerValidationError('This job is not open to submit right now.');
      }
      tx.update(jobRef, {
        status: 'submitted',
        submittedAtIso: new Date().toISOString(),
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (err instanceof LedgerValidationError) throw err;
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

/**
 * Parent rejects a submitted job with an optional short reason and retry option.
 * Never creates a Coin transaction.
 */
export async function rejectJobOccurrence(
  familyId: string,
  jobId: string,
  reason: string,
  allowRetry = true
): Promise<void> {
  const jobRef = doc(db, 'families', familyId, 'jobs', jobId);
  const path = `families/${familyId}/jobs/${jobId}`;
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(jobRef);
      if (!snap.exists()) {
        throw new LedgerValidationError('This job could not be found.');
      }
      const liveJob = snap.data() as Omit<GummyJob, 'id'>;
      if (liveJob.status === 'approved') {
        throw new LedgerValidationError('Approved jobs cannot be rejected.');
      }
      if (liveJob.status !== 'submitted') {
        throw new LedgerValidationError('Only submitted jobs can be rejected.');
      }
      tx.update(jobRef, {
        status: 'rejected',
        rejectionReason: clampStr(reason, 200),
        allowRetry: Boolean(allowRetry),
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (err instanceof LedgerValidationError) throw err;
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function setJobStatus(
  familyId: string,
  jobId: string,
  status: Exclude<JobStatus, 'approved'>
): Promise<void> {
  if (status === 'submitted') {
    await submitJobOccurrence(familyId, jobId);
    return;
  }
  if (status === 'rejected') {
    await rejectJobOccurrence(familyId, jobId, '', true);
    return;
  }
  const path = `families/${familyId}/jobs/${jobId}`;
  try {
    await updateDoc(doc(db, 'families', familyId, 'jobs', jobId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

/**
 * Atomically approves a job and pays the child through the Stage 2 Coin ledger.
 * Automatic Goodness bonuses are intentionally NOT applied in Stage 3 (`goodnessMultiplier = 1`).
 */
export async function approveJobAndPay(
  familyId: string,
  ownerId: string,
  job: GummyJob,
  child: ChildProfile,
  optionsOrAuthorizedBy: string | ApproveJobOptions = 'Parent'
): Promise<{
  totalReward: number;
  baseReward: number;
  boostCoins: number;
  overridden: boolean;
  paidTxId: string;
}> {
  const options: ApproveJobOptions =
    typeof optionsOrAuthorizedBy === 'string'
      ? { authorizedBy: optionsOrAuthorizedBy }
      : optionsOrAuthorizedBy;
  const authorizedBy = cleanAuthBy(options.authorizedBy);

  if (options.overrideRewardCoins !== undefined && options.overrideRewardCoins !== null) {
    const check = validateCoinAmount(options.overrideRewardCoins, {
      min: 0,
      max: 1000000,
      label: 'Final reward',
    });
    if (!check.ok) {
      throw new LedgerValidationError(check.error || 'Enter a valid whole number of Coins.');
    }
  }

  const jobRef = doc(db, 'families', familyId, 'jobs', job.id);
  const childRef = doc(db, 'families', familyId, 'children', child.id);
  const txId = jobTxId(job.id);
  const txRef = doc(db, 'families', familyId, 'transactions', txId);

  try {
    return await runTransaction(db, async (tx) => {
      const [jobSnap, childSnap, txSnap] = await Promise.all([
        tx.get(jobRef),
        tx.get(childRef),
        tx.get(txRef),
      ]);
      if (!jobSnap.exists() || !childSnap.exists()) {
        throw new LedgerValidationError('Job or child profile could not be found.');
      }
      const liveJob = jobSnap.data() as Omit<GummyJob, 'id'>;
      if (liveJob.status === 'approved' || Boolean(liveJob.paidTxId) || txSnap.exists()) {
        throw new LedgerValidationError('This job has already been approved and paid.');
      }
      if (!options.allowNonSubmitted && liveJob.status !== 'submitted') {
        throw new LedgerValidationError('This job must be marked done before it can be approved.');
      }
      if (liveJob.childId !== child.id) {
        throw new LedgerValidationError('This job belongs to a different child profile.');
      }

      const liveChild = childSnap.data() as Omit<ChildProfile, 'id'>;
      const boostType: SweetBoostType = options.sweetBoostType ?? liveJob.sweetBoostType ?? 'none';
      const boostValue =
        options.sweetBoostValue !== undefined
          ? options.sweetBoostValue
          : liveJob.sweetBoostValue ?? 0;

      // Stage 8: apply modest, capped Goodness reward improvement (0..10%) while preserving explicit parent override
      const goodnessMult = getJobGoodnessMultiplier(liveChild.goodnessScore);
      const goodnessPct = getJobGoodnessBonusPercent(liveChild.goodnessScore);

      const calc = calculateJobPayout({
        baseRewardCoins: liveJob.rewardCoins,
        sweetBoostType: boostType,
        sweetBoostValue: boostValue,
        overrideRewardCoins: options.overrideRewardCoins,
        goodnessMultiplier: goodnessMult,
      });

      const resolvedTxId = calc.finalRewardCoins > 0 ? txId : '';
      const approvedAtIso = new Date().toISOString();

      tx.update(jobRef, {
        status: 'approved',
        approvedAmountCoins: calc.finalRewardCoins,
        approvedBy: authorizedBy,
        approvedAtIso,
        paidTxId: resolvedTxId,
        sweetBoostType: calc.sweetBoostType,
        sweetBoostValue: calc.sweetBoostValue,
        rejectionReason: '',
        updatedAt: serverTimestamp(),
      });

      if (calc.finalRewardCoins > 0) {
        let transition;
        try {
          transition = computeBalanceTransition(liveChild.coinBalance, calc.finalRewardCoins);
        } catch (e) {
          throw new LedgerValidationError(
            e instanceof Error ? e.message : 'Cannot pay job reward.'
          );
        }
        const nextSeq = nextLedgerSequence(liveChild.lastLedgerSeq);
        tx.update(childRef, {
          coinBalance: transition.balanceAfter,
          lastLedgerSeq: nextSeq,
          updatedAt: serverTimestamp(),
        });

        const noteParts: string[] = [];
        if (calc.sweetBoostType === 'double') {
          noteParts.push(`Double Sweet Boost (+${calc.boostCoins})`);
        } else if (calc.sweetBoostType === 'fixed' && calc.boostCoins > 0) {
          noteParts.push(`Sweet Boost (+${calc.boostCoins})`);
        }
        if (goodnessPct > 0 && !calc.overridden) {
          const withoutGoodness = calculateJobPayout({
            baseRewardCoins: liveJob.rewardCoins,
            sweetBoostType: boostType,
            sweetBoostValue: boostValue,
            goodnessMultiplier: 1,
          }).calculatedRewardCoins;
          const goodnessExtra = Math.max(0, calc.calculatedRewardCoins - withoutGoodness);
          if (goodnessExtra > 0) {
            noteParts.push(`Goodness +${goodnessPct}% (+${goodnessExtra})`);
          }
        }
        if (calc.overridden) {
          noteParts.push(`Adjusted from ${calc.calculatedRewardCoins} to ${calc.finalRewardCoins}`);
        }
        const note =
          noteParts.length > 0
            ? `Gummy Job approved (${noteParts.join('; ')}).`
            : 'Gummy Job completed and approved.';

        tx.set(
          txRef,
          buildStage2TxPayload({
            ownerId,
            childId: child.id,
            character: 'banker',
            type: 'job',
            amountCoins: transition.amountCoins,
            balanceBefore: transition.balanceBefore,
            balanceAfter: transition.balanceAfter,
            title: clampStr(liveJob.title, 80),
            note: clampStr(note, 200),
            authorizedBy,
            ledgerSeq: nextSeq,
            relatedEventId: job.id,
            scheduledDate: liveJob.occurrenceDate || liveJob.dueDate || undefined,
          })
        );
      }

      return {
        totalReward: calc.finalRewardCoins,
        baseReward: calc.baseRewardCoins,
        boostCoins: calc.boostCoins,
        overridden: calc.overridden,
        paidTxId: resolvedTxId,
      };
    });
  } catch (err) {
    if (err instanceof LedgerValidationError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `families/${familyId}/jobs/${job.id}`);
  }
}

export async function deleteJob(familyId: string, jobId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'families', familyId, 'jobs', jobId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `families/${familyId}/jobs/${jobId}`);
  }
}

// --- Mini-Bills (Stage 4) ---
export async function createBill(
  familyId: string,
  ownerId: string,
  input: {
    childId: string;
    title: string;
    description?: string;
    amountCoins: number;
    cadence: BillCadence;
    billingDayOfMonth?: number;
    nextDueDate: string;
  }
): Promise<void> {
  const billId = makeId('bill');
  const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(input.nextDueDate)
    ? input.nextDueDate
    : addDaysIso(todayIso(), 7);
  const payload: Record<string, unknown> = {
    ownerId,
    childId: input.childId,
    title: clampStr(input.title, 80),
    description: clampStr(input.description || '', 240),
    amountCoins: clampInt(input.amountCoins, 0, 100000),
    cadence: input.cadence,
    nextDueDate: dueDate,
    active: true,
    status: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.cadence === 'Monthly') {
    const dom = input.billingDayOfMonth ?? (Number(dueDate.split('-')[2]) || 1);
    payload.billingDayOfMonth = clampInt(dom, 1, 31);
  }
  try {
    await setDoc(doc(db, 'families', familyId, 'bills', billId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `families/${familyId}/bills/${billId}`);
  }
}

export async function updateBill(
  familyId: string,
  bill: MiniBill,
  patch: {
    title?: string;
    description?: string;
    amountCoins?: number;
    cadence?: BillCadence;
    billingDayOfMonth?: number;
    nextDueDate?: string;
    status?: BillStatus;
  }
): Promise<void> {
  const nextCadence = patch.cadence ?? bill.cadence;
  const nextStatus = patch.status ?? getBillStatus(bill);
  const nextDue =
    patch.nextDueDate && /^\d{4}-\d{2}-\d{2}$/.test(patch.nextDueDate)
      ? patch.nextDueDate
      : bill.nextDueDate;
  const payload: Record<string, unknown> = {
    title: clampStr(patch.title ?? bill.title, 80),
    description: clampStr(patch.description ?? bill.description ?? '', 240),
    amountCoins: clampInt(patch.amountCoins ?? bill.amountCoins, 0, 100000),
    cadence: nextCadence,
    nextDueDate: nextDue,
    status: nextStatus,
    active: nextStatus === 'active',
    updatedAt: serverTimestamp(),
  };
  if (nextCadence === 'Monthly') {
    const dom =
      patch.billingDayOfMonth ??
      bill.billingDayOfMonth ??
      (Number(nextDue.split('-')[2]) || 1);
    payload.billingDayOfMonth = clampInt(dom, 1, 31);
  }
  try {
    await updateDoc(doc(db, 'families', familyId, 'bills', bill.id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `families/${familyId}/bills/${bill.id}`);
  }
}

export async function setBillStatus(
  familyId: string,
  bill: MiniBill,
  status: BillStatus
): Promise<void> {
  try {
    await updateDoc(doc(db, 'families', familyId, 'bills', bill.id), {
      active: status === 'active',
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `families/${familyId}/bills/${bill.id}`);
  }
}

export interface MiniBillCatchUpResult {
  processedCount: number;
  fullCount: number;
  partialCount: number;
  skippedZeroCount: number;
  details: string[];
}

export async function processDueMiniBills(
  familyId: string,
  ownerId: string,
  bills: MiniBill[],
  asOfIso = todayIso(),
  authorizedBy = 'Mini-Bill schedule'
): Promise<MiniBillCatchUpResult> {
  const result: MiniBillCatchUpResult = {
    processedCount: 0,
    fullCount: 0,
    partialCount: 0,
    skippedZeroCount: 0,
    details: [],
  };

  for (const bill of bills) {
    if (getBillStatus(bill) !== 'active') continue;
    if (!bill.nextDueDate || bill.nextDueDate > asOfIso) continue;

    const billRef = doc(db, 'families', familyId, 'bills', bill.id);
    const childRef = doc(db, 'families', familyId, 'children', bill.childId);

    try {
      const outcome = await runTransaction(db, async (tx) => {
        const [billSnap, childSnap] = await Promise.all([tx.get(billRef), tx.get(childRef)]);
        if (!billSnap.exists() || !childSnap.exists()) {
          return { processed: 0, full: 0, partial: 0, zero: 0, details: [] as string[] };
        }
        const liveBill = { id: billSnap.id, ...(billSnap.data() as Omit<MiniBill, 'id'>) };
        if (getBillStatus(liveBill) !== 'active' || !liveBill.nextDueDate || liveBill.nextDueDate > asOfIso) {
          return { processed: 0, full: 0, partial: 0, zero: 0, details: [] as string[] };
        }
        const liveChild = { id: childSnap.id, ...(childSnap.data() as Omit<ChildProfile, 'id'>) };
        const { dueDates, nextAfter } = computeDueBillDates(
          liveBill.nextDueDate,
          liveBill.cadence,
          asOfIso,
          liveBill.billingDayOfMonth,
          12
        );
        if (dueDates.length === 0) {
          return { processed: 0, full: 0, partial: 0, zero: 0, details: [] as string[] };
        }

        const txRefs = dueDates.map((d) =>
          doc(db, 'families', familyId, 'transactions', billTxId(liveBill.id, d))
        );
        const txSnaps = await Promise.all(txRefs.map((ref) => tx.get(ref)));

        let runningBalance = clampInt(liveChild.coinBalance, 0, 1000000);
        let runningSeq = liveChild.lastLedgerSeq || 0;
        let processed = 0;
        let full = 0;
        let partial = 0;
        let zero = 0;
        let lastStatus: 'full' | 'partial' | 'skipped_zero' = 'full';
        let lastPaid = 0;
        let lastShortfall = 0;
        let lastDueDate = liveBill.lastScheduledDueDate || '';
        const details: string[] = [];
        const processedAtIso = new Date().toISOString();

        for (let i = 0; i < dueDates.length; i += 1) {
          const scheduledDate = dueDates[i];
          if (txSnaps[i].exists()) {
            continue;
          }
          const plan = computeMiniBillPayment(runningBalance, liveBill.amountCoins);
          processed += 1;
          lastStatus = plan.status;
          lastPaid = plan.deductedCoins;
          lastShortfall = plan.shortfallCoins;
          lastDueDate = scheduledDate;

          if (plan.status === 'full') {
            full += 1;
            details.push(`${liveBill.title} (${liveChild.name}): paid ${plan.deductedCoins} (due ${scheduledDate})`);
          } else if (plan.status === 'partial') {
            partial += 1;
            details.push(
              `${liveBill.title} (${liveChild.name}): partial payment ${plan.deductedCoins} of ${plan.dueAmount} (short ${plan.shortfallCoins}, no debt, due ${scheduledDate})`
            );
          } else {
            zero += 1;
            details.push(
              `${liveBill.title} (${liveChild.name}): 0 paid (balance was 0, due ${scheduledDate}, no debt)`
            );
          }

          if (plan.deductedCoins > 0) {
            const transition = computeBalanceTransition(runningBalance, -plan.deductedCoins);
            runningBalance = transition.balanceAfter;
            runningSeq = nextLedgerSequence(runningSeq);
            tx.set(
              txRefs[i],
              buildStage2TxPayload({
                ownerId,
                childId: liveChild.id,
                character: 'banker',
                type: 'bill',
                amountCoins: transition.amountCoins,
                balanceBefore: transition.balanceBefore,
                balanceAfter: transition.balanceAfter,
                title: clampStr(`Mini-Bill: ${liveBill.title}`, 80),
                note:
                  plan.status === 'partial'
                    ? `Partial payment (${plan.deductedCoins} of ${plan.dueAmount}; ${plan.shortfallCoins} short, no debt carried over).`
                    : `${liveBill.cadence} bill paid (scheduled ${scheduledDate}).`,
                authorizedBy,
                ledgerSeq: runningSeq,
                relatedEventId: liveBill.id,
                scheduledDate,
              })
            );
          }
        }

        const billUpdate: Record<string, unknown> = {
          nextDueDate: nextAfter,
          updatedAt: serverTimestamp(),
        };
        if (processed > 0) {
          billUpdate.lastPaymentStatus = lastStatus;
          billUpdate.lastPaidCoins = lastPaid;
          billUpdate.lastShortfallCoins = lastShortfall;
          billUpdate.lastProcessedAtIso = processedAtIso;
          if (lastDueDate) billUpdate.lastScheduledDueDate = lastDueDate;
        }
        tx.update(billRef, billUpdate);

        if (runningSeq !== (liveChild.lastLedgerSeq || 0)) {
          tx.update(childRef, {
            coinBalance: runningBalance,
            lastLedgerSeq: runningSeq,
            updatedAt: serverTimestamp(),
          });
        }

        return { processed, full, partial, zero, details };
      });

      result.processedCount += outcome.processed;
      result.fullCount += outcome.full;
      result.partialCount += outcome.partial;
      result.skippedZeroCount += outcome.zero;
      result.details.push(...outcome.details);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `families/${familyId}/bills/${bill.id}`);
    }
  }

  return result;
}

export async function payBill(
  familyId: string,
  ownerId: string,
  bill: MiniBill,
  child: ChildProfile,
  authorizedBy = 'Parent'
): Promise<void> {
  const billRef = doc(db, 'families', familyId, 'bills', bill.id);
  const childRef = doc(db, 'families', familyId, 'children', child.id);

  try {
    await runTransaction(db, async (tx) => {
      const [billSnap, childSnap] = await Promise.all([tx.get(billRef), tx.get(childRef)]);
      if (!billSnap.exists() || !childSnap.exists()) {
        throw new LedgerValidationError('Mini-Bill or child profile could not be found.');
      }
      const liveBill = billSnap.data() as Omit<MiniBill, 'id'>;
      const liveChild = childSnap.data() as Omit<ChildProfile, 'id'>;
      if (getBillStatus(liveBill) !== 'active') {
        throw new LedgerValidationError('This Mini-Bill is paused or cancelled.');
      }
      const dueDate = liveBill.nextDueDate || todayIso();
      if (dueDate > todayIso()) {
        throw new LedgerValidationError('Mini-Bills cannot be deducted early before their due date.');
      }
      const txId = billTxId(bill.id, dueDate);
      const txRef = doc(db, 'families', familyId, 'transactions', txId);
      const txSnap = await tx.get(txRef);
      if (txSnap.exists()) {
        throw new LedgerValidationError('This Mini-Bill period has already been processed.');
      }
      const plan = computeMiniBillPayment(liveChild.coinBalance, liveBill.amountCoins);
      const nextDue = advanceBillDate(dueDate, liveBill.cadence, liveBill.billingDayOfMonth);
      tx.update(billRef, {
        nextDueDate: nextDue,
        lastPaymentStatus: plan.status,
        lastPaidCoins: plan.deductedCoins,
        lastShortfallCoins: plan.shortfallCoins,
        lastProcessedAtIso: new Date().toISOString(),
        lastScheduledDueDate: dueDate,
        updatedAt: serverTimestamp(),
      });
      if (plan.deductedCoins > 0) {
        const transition = computeBalanceTransition(liveChild.coinBalance, -plan.deductedCoins);
        const nextSeq = nextLedgerSequence(liveChild.lastLedgerSeq);
        tx.update(childRef, {
          coinBalance: transition.balanceAfter,
          lastLedgerSeq: nextSeq,
          updatedAt: serverTimestamp(),
        });
        tx.set(
          txRef,
          buildStage2TxPayload({
            ownerId,
            childId: child.id,
            character: 'banker',
            type: 'bill',
            amountCoins: transition.amountCoins,
            balanceBefore: transition.balanceBefore,
            balanceAfter: transition.balanceAfter,
            title: clampStr(`Mini-Bill: ${liveBill.title}`, 80),
            note:
              plan.status === 'partial'
                ? `Partial payment (${plan.deductedCoins} of ${plan.dueAmount}; ${plan.shortfallCoins} short, no debt carried over).`
                : `${liveBill.cadence} bill paid (scheduled ${dueDate}).`,
            authorizedBy,
            ledgerSeq: nextSeq,
            relatedEventId: bill.id,
            scheduledDate: dueDate,
          })
        );
      }
    });
  } catch (err) {
    if (err instanceof LedgerValidationError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `families/${familyId}/bills/${bill.id}`);
  }
}

export async function toggleBillActive(familyId: string, bill: MiniBill): Promise<void> {
  const nextStatus: BillStatus = getBillStatus(bill) === 'active' ? 'paused' : 'active';
  await setBillStatus(familyId, bill, nextStatus);
}

export async function deleteBill(familyId: string, billId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'families', familyId, 'bills', billId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `families/${familyId}/bills/${billId}`);
  }
}

// --- Star Savings (Stage 6) ---
export async function createStarSaving(
  familyId: string,
  ownerId: string,
  child: ChildProfile,
  input: {
    label: string;
    principalCoins: number;
    termDays: number;
    baseRatePercent?: number;
    multiplier?: number;
    allowEarlyBreak?: boolean;
  },
  authorizedBy = 'Family'
): Promise<void> {
  const check = validateCoinAmount(input.principalCoins, {
    min: 1,
    max: 1000000,
    label: 'Deposit amount',
  });
  if (!check.ok) {
    throw new LedgerValidationError(check.error || 'Enter a whole number of Coins.');
  }
  const principal = check.value;
  const startDate = todayIso();
  const termDays = clampInt(input.termDays, 1, 365);
  const maturesDate = addDaysIso(startDate, termDays);
  const multiplier =
    typeof input.multiplier === 'number' && Number.isFinite(input.multiplier) && input.multiplier >= 1
      ? Math.min(5, Math.round(input.multiplier * 1000) / 1000)
      : multiplierFromBaseRate(input.baseRatePercent ?? 0);
  const payout = calculateStarContractPayout({
    principalCoins: principal,
    multiplier,
    goodnessScoreAtMaturity: null,
  });
  const earlyBreakEnabled = input.allowEarlyBreak !== false;
  const savingId = makeId('sav');
  const savingRef = doc(db, 'families', familyId, 'savings', savingId);
  const childRef = doc(db, 'families', familyId, 'children', child.id);
  const txRef = doc(db, 'families', familyId, 'transactions', savingDepositTxId(savingId));

  try {
    await runTransaction(db, async (tx) => {
      const childSnap = await tx.get(childRef);
      if (!childSnap.exists()) {
        throw new LedgerValidationError('Child profile could not be found.');
      }
      const liveChild = childSnap.data() as Omit<ChildProfile, 'id'>;
      let transition;
      try {
        transition = computeBalanceTransition(liveChild.coinBalance, -principal);
      } catch {
        throw new LedgerValidationError('Not enough Gummy Coins available for this deposit.');
      }
      const nextSeq = nextLedgerSequence(liveChild.lastLedgerSeq);

      tx.set(savingRef, {
        ownerId,
        childId: child.id,
        label: clampStr(input.label || 'Star Saving', 80),
        principalCoins: principal,
        baseRatePercent: baseRateFromMultiplier(multiplier),
        // Stage 6 does NOT apply any Goodness bonus yet (prepared safely for Stage 8 at maturity).
        goodnessBonusPercent: 0,
        termDays,
        startDate,
        maturesDate,
        status: 'active',
        multiplier,
        earlyBreakEnabled,
        expectedProfitCoins: payout.baseProfitCoins,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      tx.update(childRef, {
        coinBalance: transition.balanceAfter,
        lastLedgerSeq: nextSeq,
        updatedAt: serverTimestamp(),
      });
      tx.set(
        txRef,
        buildStage2TxPayload({
          ownerId,
          childId: child.id,
          character: 'banker',
          type: 'savings_deposit',
          amountCoins: transition.amountCoins,
          balanceBefore: transition.balanceBefore,
          balanceAfter: transition.balanceAfter,
          title: clampStr(`Star Saving: ${input.label}`, 80),
          note: `Locked for ${termDays} days until ${maturesDate} (${multiplier}× payout, no compounding).`,
          authorizedBy,
          ledgerSeq: nextSeq,
          relatedEventId: savingId,
          scheduledDate: maturesDate,
        })
      );
    });
  } catch (err) {
    if (err instanceof LedgerValidationError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `families/${familyId}/savings/${savingId}`);
  }
}

export async function claimStarSaving(
  familyId: string,
  ownerId: string,
  saving: StarSaving,
  child: ChildProfile,
  early = false,
  authorizedBy = 'Family'
): Promise<number> {
  const savingRef = doc(db, 'families', familyId, 'savings', saving.id);
  const childRef = doc(db, 'families', familyId, 'children', child.id);
  const txRef = doc(db, 'families', familyId, 'transactions', savingMaturityTxId(saving.id));

  try {
    return await runTransaction(db, async (tx) => {
      const [savingSnap, childSnap, txSnap] = await Promise.all([
        tx.get(savingRef),
        tx.get(childRef),
        tx.get(txRef),
      ]);
      if (!savingSnap.exists() || !childSnap.exists()) {
        throw new LedgerValidationError('Star Saving or child profile could not be found.');
      }
      const liveSaving = savingSnap.data() as Omit<StarSaving, 'id'>;
      if (liveSaving.status !== 'active' || txSnap.exists()) {
        throw new LedgerValidationError('This Star Saving has already been settled.');
      }
      if (early && liveSaving.earlyBreakEnabled === false) {
        throw new LedgerValidationError('Early withdrawal is turned off for this Star Saving.');
      }
      const liveChild = childSnap.data() as Omit<ChildProfile, 'id'>;
      // Stage 8: Evaluate Star Savings Goodness profit bonus AT MATURITY (never at purchase, never on early break)
      const maturityGoodnessScore = early ? null : clampGoodnessScore(liveChild.goodnessScore);
      const calc = calculateStarContractPayout({
        principalCoins: liveSaving.principalCoins,
        multiplier: liveSaving.multiplier,
        baseRatePercent: liveSaving.baseRatePercent,
        goodnessScoreAtMaturity: maturityGoodnessScore,
      });
      const payout = early ? liveSaving.principalCoins : calc.totalPayoutCoins;
      const profit = payout - liveSaving.principalCoins;
      let transition;
      try {
        transition = computeBalanceTransition(liveChild.coinBalance, payout);
      } catch (e) {
        throw new LedgerValidationError(e instanceof Error ? e.message : 'Cannot claim Star Saving.');
      }
      const nextSeq = nextLedgerSequence(liveChild.lastLedgerSeq);
      const processedAtIso = new Date().toISOString();

      const savingUpdate: Record<string, unknown> = {
        status: early ? 'withdrawn_early' : 'matured',
        actualPaidCoins: payout,
        processedAtIso,
        updatedAt: serverTimestamp(),
      };
      if (!early && maturityGoodnessScore !== null) {
        savingUpdate.goodnessBonusPercent = calc.goodnessBonusPercent;
        savingUpdate.goodnessScoreAtMaturity = maturityGoodnessScore;
        savingUpdate.goodnessBonusOnProfitCoins = calc.goodnessBonusOnProfitCoins;
      }

      tx.update(savingRef, savingUpdate);
      tx.update(childRef, {
        coinBalance: transition.balanceAfter,
        lastLedgerSeq: nextSeq,
        updatedAt: serverTimestamp(),
      });
      const maturityNote = early
        ? 'Original deposit returned; profit forfeited for early withdrawal.'
        : calc.goodnessBonusOnProfitCoins > 0
        ? `Deposit + ${calc.baseProfitCoins} base profit + ${calc.goodnessBonusOnProfitCoins} Goodness profit bonus (${calc.goodnessBonusPercent}% at Goodness ${maturityGoodnessScore}).`
        : `Deposit + ${profit} profit earned at maturity (Goodness ${maturityGoodnessScore}).`;
      tx.set(
        txRef,
        buildStage2TxPayload({
          ownerId,
          childId: child.id,
          character: 'banker',
          type: 'savings_maturity',
          amountCoins: transition.amountCoins,
          balanceBefore: transition.balanceBefore,
          balanceAfter: transition.balanceAfter,
          title: clampStr(
            early ? `Early Return: ${liveSaving.label}` : `Star Matured: ${liveSaving.label}`,
            80
          ),
          note: clampStr(maturityNote, 200),
          authorizedBy,
          ledgerSeq: nextSeq,
          relatedEventId: saving.id,
          scheduledDate: liveSaving.maturesDate,
        })
      );
      return payout;
    });
  } catch (err) {
    if (err instanceof LedgerValidationError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `families/${familyId}/savings/${saving.id}`);
  }
}

export async function processDueStarMaturities(
  familyId: string,
  ownerId: string,
  savings: StarSaving[],
  asOfIso = todayIso(),
  authorizedBy = 'Star Savings maturity'
): Promise<{ maturedCount: number; totalCoins: number; details: string[] }> {
  let maturedCount = 0;
  let totalCoins = 0;
  const details: string[] = [];

  for (const s of savings) {
    if (s.status !== 'active' || !s.maturesDate || s.maturesDate > asOfIso) continue;
    const savingRef = doc(db, 'families', familyId, 'savings', s.id);
    const childRef = doc(db, 'families', familyId, 'children', s.childId);
    const txRef = doc(db, 'families', familyId, 'transactions', savingMaturityTxId(s.id));

    try {
      const payout = await runTransaction(db, async (tx) => {
        const [savingSnap, childSnap, txSnap] = await Promise.all([
          tx.get(savingRef),
          tx.get(childRef),
          tx.get(txRef),
        ]);
        if (!savingSnap.exists() || !childSnap.exists()) return 0;
        const liveSaving = savingSnap.data() as Omit<StarSaving, 'id'>;
        if (liveSaving.status !== 'active' || liveSaving.maturesDate > asOfIso || txSnap.exists()) {
          return 0;
        }
        const liveChild = childSnap.data() as Omit<ChildProfile, 'id'>;
        // Stage 8: Evaluate Goodness profit bonus at maturity
        const maturityGoodnessScore = clampGoodnessScore(liveChild.goodnessScore);
        const calc = calculateStarContractPayout({
          principalCoins: liveSaving.principalCoins,
          multiplier: liveSaving.multiplier,
          baseRatePercent: liveSaving.baseRatePercent,
          goodnessScoreAtMaturity: maturityGoodnessScore,
        });
        const total = calc.totalPayoutCoins;
        const transition = computeBalanceTransition(liveChild.coinBalance, total);
        const nextSeq = nextLedgerSequence(liveChild.lastLedgerSeq);

        tx.update(savingRef, {
          status: 'matured',
          actualPaidCoins: total,
          goodnessBonusPercent: calc.goodnessBonusPercent,
          goodnessScoreAtMaturity: maturityGoodnessScore,
          goodnessBonusOnProfitCoins: calc.goodnessBonusOnProfitCoins,
          processedAtIso: new Date().toISOString(),
          updatedAt: serverTimestamp(),
        });
        tx.update(childRef, {
          coinBalance: transition.balanceAfter,
          lastLedgerSeq: nextSeq,
          updatedAt: serverTimestamp(),
        });
        const maturityNote =
          calc.goodnessBonusOnProfitCoins > 0
            ? `Matured on ${liveSaving.maturesDate}; deposit + ${calc.baseProfitCoins} base profit + ${calc.goodnessBonusOnProfitCoins} Goodness bonus (${calc.goodnessBonusPercent}% at Goodness ${maturityGoodnessScore}).`
            : `Matured on ${liveSaving.maturesDate}; deposit + ${calc.totalProfitCoins} profit paid.`;
        tx.set(
          txRef,
          buildStage2TxPayload({
            ownerId,
            childId: s.childId,
            character: 'banker',
            type: 'savings_maturity',
            amountCoins: transition.amountCoins,
            balanceBefore: transition.balanceBefore,
            balanceAfter: transition.balanceAfter,
            title: clampStr(`Star Matured: ${liveSaving.label}`, 80),
            note: clampStr(maturityNote, 200),
            authorizedBy,
            ledgerSeq: nextSeq,
            relatedEventId: s.id,
            scheduledDate: liveSaving.maturesDate,
          })
        );
        return total;
      });
      if (payout > 0) {
        maturedCount += 1;
        totalCoins += payout;
        details.push(`${s.label}: +${payout} (matured ${s.maturesDate})`);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `families/${familyId}/savings/${s.id}`);
    }
  }

  return { maturedCount, totalCoins, details };
}

// --- Gummy Shop (Stage 7) ---
export interface ShopItemInput {
  title: string;
  description: string;
  category: ShopCategory;
  basePriceCoins: number;
  imageUrl?: string;
  eligibleChildIds?: string[];
  quantityLimit?: number | null;
  isFree?: boolean;
}

export async function createShopItem(
  familyId: string,
  ownerId: string,
  input: ShopItemInput
): Promise<void> {
  if (!isSafeImageUrl(input.imageUrl)) {
    throw new LedgerValidationError('Image URL must start with https://, http://, or /.');
  }
  const itemId = makeId('item');
  const isFree = Boolean(input.isFree) || clampInt(input.basePriceCoins, 0, 1000000) === 0;
  const price = isFree ? 0 : clampInt(input.basePriceCoins, 0, 1000000);
  const qtyLimit =
    input.quantityLimit === null || input.quantityLimit === undefined
      ? null
      : clampInt(input.quantityLimit, 0, 100000);
  const eligible = Array.isArray(input.eligibleChildIds)
    ? input.eligibleChildIds.filter((id) => id && /^[a-zA-Z0-9_-]+$/.test(id)).slice(0, 20)
    : [];

  try {
    await setDoc(doc(db, 'families', familyId, 'shopItems', itemId), {
      ownerId,
      title: clampStr(input.title, 80),
      description: clampStr(input.description, 200),
      category: input.category,
      basePriceCoins: price,
      active: true,
      imageUrl: clampStr(input.imageUrl || '', 400),
      eligibleChildIds: eligible,
      quantityLimit: qtyLimit,
      quantityRemaining: qtyLimit,
      isFree,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `families/${familyId}/shopItems/${itemId}`);
  }
}

export async function updateShopItem(
  familyId: string,
  item: ShopItem,
  patch: Partial<ShopItemInput> & { active?: boolean; quantityRemaining?: number | null }
): Promise<void> {
  const nextImage = patch.imageUrl !== undefined ? patch.imageUrl : item.imageUrl || '';
  if (!isSafeImageUrl(nextImage)) {
    throw new LedgerValidationError('Image URL must start with https://, http://, or /.');
  }
  const nextIsFree =
    patch.isFree !== undefined
      ? patch.isFree
      : patch.basePriceCoins !== undefined
      ? patch.basePriceCoins <= 0
      : Boolean(item.isFree);
  const nextPrice = nextIsFree
    ? 0
    : clampInt(patch.basePriceCoins ?? item.basePriceCoins, 0, 1000000);
  const nextLimit =
    patch.quantityLimit !== undefined
      ? patch.quantityLimit === null
        ? null
        : clampInt(patch.quantityLimit, 0, 100000)
      : item.quantityLimit ?? null;
  const nextRemaining =
    nextLimit === null
      ? null
      : patch.quantityRemaining !== undefined && patch.quantityRemaining !== null
      ? clampInt(patch.quantityRemaining, 0, nextLimit)
      : item.quantityRemaining !== null && item.quantityRemaining !== undefined
      ? Math.min(item.quantityRemaining, nextLimit)
      : nextLimit;
  const nextEligible =
    patch.eligibleChildIds !== undefined
      ? patch.eligibleChildIds.filter((id) => id && /^[a-zA-Z0-9_-]+$/.test(id)).slice(0, 20)
      : item.eligibleChildIds || [];

  try {
    await updateDoc(doc(db, 'families', familyId, 'shopItems', item.id), {
      title: clampStr(patch.title ?? item.title, 80),
      description: clampStr(patch.description ?? item.description, 200),
      category: patch.category ?? item.category,
      basePriceCoins: nextPrice,
      active: patch.active ?? item.active,
      imageUrl: clampStr(nextImage, 400),
      eligibleChildIds: nextEligible,
      quantityLimit: nextLimit,
      quantityRemaining: nextRemaining,
      isFree: nextIsFree,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `families/${familyId}/shopItems/${item.id}`);
  }
}

export async function toggleShopItemActive(familyId: string, item: ShopItem): Promise<void> {
  await updateShopItem(familyId, item, { active: !item.active });
}

export async function deleteShopItem(familyId: string, itemId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'families', familyId, 'shopItems', itemId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `families/${familyId}/shopItems/${itemId}`);
  }
}

/**
 * Stage 7 request submission:
 * - Catalogue items charge FULL basePriceCoins immediately inside runTransaction (NO Goodness discount).
 * - Blocks overdraft, unavailable/ineligible/sold-out items.
 * - Custom wishes default to 0 deducted until parent reviews/prices (no 0-amount tx written).
 * - Declining or cancelling a paid request creates a NEW positive refund transaction.
 */
export async function createShopRequest(
  familyId: string,
  ownerId: string,
  child: ChildProfile,
  input: {
    shopItemId: string;
    title: string;
    category: ShopCategory;
    basePriceCoins: number;
    wishNote: string;
  }
): Promise<{ reqId: string; deductedCoins: number }> {
  const reqId = makeId('req');
  const cleanItemId = input.shopItemId.trim();
  const isCustomWish = !cleanItemId;
  const reqRef = doc(db, 'families', familyId, 'shopRequests', reqId);
  const childRef = doc(db, 'families', familyId, 'children', child.id);
  const txId = shopTxId(reqId);
  const txRef = doc(db, 'families', familyId, 'transactions', txId);

  try {
    return await runTransaction(db, async (tx) => {
      const childSnap = await tx.get(childRef);
      if (!childSnap.exists()) {
        throw new LedgerValidationError('Child profile could not be found.');
      }
      const liveChild = childSnap.data() as Omit<ChildProfile, 'id'>;

      let priceToDeduct = 0;
      let appliedDiscountPercent = 0;
      let appliedSavedCoins = 0;
      let itemSnapRef: ReturnType<typeof doc> | null = null;
      let itemNextRemaining: number | null = null;
      let title = clampStr(input.title, 80);
      let category = input.category;

      if (!isCustomWish) {
        itemSnapRef = doc(db, 'families', familyId, 'shopItems', cleanItemId);
        const itemSnap = await tx.get(itemSnapRef);
        if (!itemSnap.exists()) {
          throw new LedgerValidationError('That shop reward is no longer available.');
        }
        const liveItem = itemSnap.data() as Omit<ShopItem, 'id'>;
        if (!liveItem.active) {
          throw new LedgerValidationError('That shop reward is currently unavailable.');
        }
        if (!isChildEligibleForShopItem(liveItem, child.id)) {
          throw new LedgerValidationError('This reward is not available for your profile.');
        }
        if (!isShopItemInStock(liveItem)) {
          throw new LedgerValidationError('This reward is currently out of stock.');
        }
        title = liveItem.title;
        category = liveItem.category;
        if (liveItem.isFree || liveItem.basePriceCoins <= 0) {
          priceToDeduct = 0;
          appliedDiscountPercent = 0;
        } else {
          // Stage 8: Apply modest, capped Goodness Shop discount (0..10%, rounded to whole Coins)
          const discounted = applyShopDiscount(liveItem.basePriceCoins, liveChild.goodnessScore);
          priceToDeduct = discounted.finalPrice;
          appliedDiscountPercent = discounted.discountPercent;
          appliedSavedCoins = discounted.savedCoins;
        }
        if (liveItem.quantityLimit !== null && liveItem.quantityLimit !== undefined) {
          const remaining = liveItem.quantityRemaining ?? liveItem.quantityLimit;
          itemNextRemaining = Math.max(0, remaining - 1);
        }
      } else {
        // Custom wish: quoted price is child's suggestion; deduct 0 until parent agrees a price
        priceToDeduct = 0;
      }

      const quotedPriceCoins = isCustomWish
        ? clampInt(input.basePriceCoins, 0, 1000000)
        : priceToDeduct;

      if (priceToDeduct > 0) {
        let transition;
        try {
          transition = computeBalanceTransition(liveChild.coinBalance, -priceToDeduct);
        } catch {
          throw new LedgerValidationError(
            `Not enough Coins yet — you need ${priceToDeduct - liveChild.coinBalance} more.`
          );
        }
        const nextSeq = nextLedgerSequence(liveChild.lastLedgerSeq);
        tx.update(childRef, {
          coinBalance: transition.balanceAfter,
          lastLedgerSeq: nextSeq,
          updatedAt: serverTimestamp(),
        });
        const shopNote =
          appliedSavedCoins > 0
            ? `Deducted when requested (saved ${appliedSavedCoins} via ${appliedDiscountPercent}% Goodness discount; refunded in full if declined).`
            : 'Deducted when request was submitted (refunded in full if declined or cancelled).';
        tx.set(
          txRef,
          buildStage2TxPayload({
            ownerId,
            childId: child.id,
            character: 'shopkeeper',
            type: 'shop_purchase',
            amountCoins: transition.amountCoins,
            balanceBefore: transition.balanceBefore,
            balanceAfter: transition.balanceAfter,
            title: clampStr(`Shop: ${title}`, 80),
            note: clampStr(shopNote, 200),
            authorizedBy: liveChild.name,
            ledgerSeq: nextSeq,
            relatedEventId: reqId,
          })
        );
      }

      if (itemSnapRef && itemNextRemaining !== null) {
        tx.update(itemSnapRef, {
          quantityRemaining: itemNextRemaining,
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(reqRef, {
        ownerId,
        childId: child.id,
        shopItemId: cleanItemId,
        title,
        category,
        quotedPriceCoins,
        discountPercent: appliedDiscountPercent,
        wishNote: clampStr(input.wishNote, 220),
        status: 'pending',
        decisionNote: '',
        paidTxId: priceToDeduct > 0 ? txId : '',
        refundTxId: '',
        deductedCoins: priceToDeduct,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      return { reqId, deductedCoins: priceToDeduct };
    });
  } catch (err) {
    if (err instanceof LedgerValidationError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `families/${familyId}/shopRequests/${reqId}`);
  }
}

export async function decideShopRequest(
  familyId: string,
  ownerId: string,
  req: ShopRequest,
  child: ChildProfile,
  decision: 'approved' | 'declined' | 'cancelled',
  decisionNote: string,
  overridePrice?: number,
  authorizedBy = 'Parent',
  alternative?: { title?: string; priceCoins?: number; note?: string }
): Promise<{ refundedCoins: number; chargedCoins: number }> {
  const reqRef = doc(db, 'families', familyId, 'shopRequests', req.id);
  const childRef = doc(db, 'families', familyId, 'children', child.id);
  const paidTxId = shopTxId(req.id);
  const paidTxRef = doc(db, 'families', familyId, 'transactions', paidTxId);
  const refundTxId = shopRefundTxId(req.id);
  const refundTxRef = doc(db, 'families', familyId, 'transactions', refundTxId);

  try {
    return await runTransaction(db, async (tx) => {
      const [reqSnap, childSnap, paidTxSnap, refundTxSnap] = await Promise.all([
        tx.get(reqRef),
        tx.get(childRef),
        tx.get(paidTxRef),
        tx.get(refundTxRef),
      ]);
      if (!reqSnap.exists() || !childSnap.exists()) {
        throw new LedgerValidationError('Shop request or child profile could not be found.');
      }
      const liveReq = reqSnap.data() as Omit<ShopRequest, 'id'>;
      if (liveReq.status !== 'pending') {
        throw new LedgerValidationError('This shop request has already been decided.');
      }
      const liveChild = childSnap.data() as Omit<ChildProfile, 'id'>;
      const alreadyPaidCoins = paidTxSnap.exists()
        ? Math.abs((paidTxSnap.data() as Omit<CoinTransaction, 'id'>).amountCoins)
        : liveReq.deductedCoins || 0;

      // Read linked shopItem if we might restore stock on decline/cancel
      let itemRef: ReturnType<typeof doc> | null = null;
      let restoreQty: number | null = null;
      if ((decision === 'declined' || decision === 'cancelled') && liveReq.shopItemId) {
        itemRef = doc(db, 'families', familyId, 'shopItems', liveReq.shopItemId);
        const itemSnap = await tx.get(itemRef);
        if (itemSnap.exists()) {
          const liveItem = itemSnap.data() as Omit<ShopItem, 'id'>;
          if (liveItem.quantityLimit !== null && liveItem.quantityLimit !== undefined) {
            const currentRem = liveItem.quantityRemaining ?? 0;
            restoreQty = Math.min(liveItem.quantityLimit, currentRem + 1);
          }
        }
      }

      const processedAtIso = new Date().toISOString();
      const altFields: Record<string, unknown> = {};
      if (alternative?.title?.trim()) {
        altFields.alternativeTitle = clampStr(alternative.title, 80);
      }
      if (alternative?.priceCoins !== undefined && Number.isFinite(alternative.priceCoins)) {
        altFields.alternativePriceCoins = clampInt(alternative.priceCoins, 0, 1000000);
      }
      if (alternative?.note?.trim()) {
        altFields.alternativeNote = clampStr(alternative.note, 200);
      }

      if (decision === 'declined' || decision === 'cancelled') {
        let refundedCoins = 0;
        let nextRefundTxId = '';

        if (alreadyPaidCoins > 0 && !refundTxSnap.exists()) {
          refundedCoins = alreadyPaidCoins;
          nextRefundTxId = refundTxId;
          const transition = computeBalanceTransition(liveChild.coinBalance, refundedCoins);
          const nextSeq = nextLedgerSequence(liveChild.lastLedgerSeq);
          tx.update(childRef, {
            coinBalance: transition.balanceAfter,
            lastLedgerSeq: nextSeq,
            updatedAt: serverTimestamp(),
          });
          tx.set(
            refundTxRef,
            buildStage2TxPayload({
              ownerId,
              childId: child.id,
              character: 'shopkeeper',
              type: 'refund',
              amountCoins: transition.amountCoins,
              balanceBefore: transition.balanceBefore,
              balanceAfter: transition.balanceAfter,
              title: clampStr(`Refund: ${liveReq.title}`, 80),
              note:
                decision === 'cancelled'
                  ? `Full refund for cancelled shop request.`
                  : `Full refund for declined shop request.`,
              authorizedBy,
              ledgerSeq: nextSeq,
              relatedEventId: req.id,
            })
          );
        }

        if (itemRef && restoreQty !== null) {
          tx.update(itemRef, {
            quantityRemaining: restoreQty,
            updatedAt: serverTimestamp(),
          });
        }

        tx.update(reqRef, {
          status: decision,
          quotedPriceCoins:
            overridePrice !== undefined
              ? clampInt(overridePrice, 0, 1000000)
              : liveReq.quotedPriceCoins,
          discountPercent: liveReq.discountPercent,
          decisionNote: clampStr(decisionNote, 200),
          refundTxId: nextRefundTxId,
          processedAtIso,
          ...altFields,
          updatedAt: serverTimestamp(),
        });
        return { refundedCoins, chargedCoins: 0 };
      }

      // Approving request
      const finalPrice =
        overridePrice !== undefined
          ? clampInt(overridePrice, 0, 1000000)
          : liveReq.quotedPriceCoins;
      let chargedCoins = 0;

      // Only deduct at approval if this was a custom wish (0 deducted) or a legacy pre-Stage-7 pending request
      if (!paidTxSnap.exists() && alreadyPaidCoins === 0 && finalPrice > 0) {
        let transition;
        try {
          transition = computeBalanceTransition(liveChild.coinBalance, -finalPrice);
        } catch {
          throw new LedgerValidationError(
            `${liveChild.name} needs ${finalPrice - liveChild.coinBalance} more coins first.`
          );
        }
        const nextSeq = nextLedgerSequence(liveChild.lastLedgerSeq);
        chargedCoins = finalPrice;
        tx.update(childRef, {
          coinBalance: transition.balanceAfter,
          lastLedgerSeq: nextSeq,
          updatedAt: serverTimestamp(),
        });
        tx.set(
          paidTxRef,
          buildStage2TxPayload({
            ownerId,
            childId: child.id,
            character: 'shopkeeper',
            type: 'shop_purchase',
            amountCoins: transition.amountCoins,
            balanceBefore: transition.balanceBefore,
            balanceAfter: transition.balanceAfter,
            title: clampStr(`Shop: ${liveReq.title}`, 80),
            note: 'Approved by the Gummy Shopkeeper.',
            authorizedBy,
            ledgerSeq: nextSeq,
            relatedEventId: req.id,
          })
        );
      }

      tx.update(reqRef, {
        status: 'approved',
        quotedPriceCoins: finalPrice,
        discountPercent: liveReq.discountPercent,
        decisionNote: clampStr(decisionNote, 200),
        processedAtIso,
        updatedAt: serverTimestamp(),
      });
      return { refundedCoins: 0, chargedCoins };
    });
  } catch (err) {
    if (err instanceof LedgerValidationError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `families/${familyId}/shopRequests/${req.id}`);
  }
}

export async function cancelShopRequest(
  _familyId: string,
  _reqId: string
): Promise<void> {
  throw new LedgerValidationError(
    'Only parents can cancel or refund a pending shop request.'
  );
}

// --- Gummy Adventures & Weekly Selection (Stage 8) ---
export async function createAdventure(
  familyId: string,
  ownerId: string,
  input: {
    title: string;
    description: string;
    scheduledDate?: string;
    inPool?: boolean;
  }
): Promise<void> {
  const cleanTitle = clampStr(input.title, 80);
  if (!cleanTitle) {
    throw new LedgerValidationError('Please enter a title for the free adventure suggestion.');
  }
  const advId = makeId('adv');
  try {
    await setDoc(doc(db, 'families', familyId, 'adventures', advId), {
      ownerId,
      title: cleanTitle,
      description: clampStr(input.description || '', 240),
      scheduledDate:
        input.scheduledDate && /^\d{4}-\d{2}-\d{2}$/.test(input.scheduledDate)
          ? input.scheduledDate
          : addDaysIso(todayIso(), 2),
      favoriteChildIds: [],
      status: 'upcoming',
      inPool: input.inPool !== false,
      timesChosen: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `families/${familyId}/adventures/${advId}`);
  }
}

export async function seedStarterAdventures(
  familyId: string,
  ownerId: string,
  existingAdventures: Adventure[]
): Promise<number> {
  const existingTitles = new Set(existingAdventures.map((a) => a.title.trim().toLowerCase()));
  const toCreate = DEFAULT_ADVENTURE_SUGGESTIONS.filter(
    (s) => !existingTitles.has(s.title.trim().toLowerCase())
  );
  if (toCreate.length === 0) return 0;

  const batch = writeBatch(db);
  const defaultDate = addDaysIso(todayIso(), 3);
  for (const idea of toCreate) {
    const advId = makeId('adv');
    batch.set(doc(db, 'families', familyId, 'adventures', advId), {
      ownerId,
      title: clampStr(idea.title, 80),
      description: clampStr(idea.description, 240),
      scheduledDate: defaultDate,
      favoriteChildIds: [],
      status: 'upcoming',
      inPool: true,
      timesChosen: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
    return toCreate.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `families/${familyId}/adventures`);
  }
}

export async function updateAdventurePoolItem(
  familyId: string,
  adv: Adventure,
  patch: {
    title?: string;
    description?: string;
    scheduledDate?: string;
    inPool?: boolean;
    status?: 'upcoming' | 'done';
  }
): Promise<void> {
  const cleanTitle = patch.title !== undefined ? clampStr(patch.title, 80) : adv.title;
  if (!cleanTitle) {
    throw new LedgerValidationError('Adventure title cannot be empty.');
  }
  try {
    await updateDoc(doc(db, 'families', familyId, 'adventures', adv.id), {
      title: cleanTitle,
      description: clampStr(patch.description ?? adv.description, 240),
      scheduledDate:
        patch.scheduledDate && /^\d{4}-\d{2}-\d{2}$/.test(patch.scheduledDate)
          ? patch.scheduledDate
          : adv.scheduledDate,
      status: patch.status ?? adv.status,
      inPool: patch.inPool !== undefined ? Boolean(patch.inPool) : adv.inPool !== false,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `families/${familyId}/adventures/${adv.id}`);
  }
}

export async function toggleAdventureFavorite(
  familyId: string,
  adv: Adventure,
  childId: string
): Promise<void> {
  const exists = adv.favoriteChildIds.includes(childId);
  const next = exists
    ? adv.favoriteChildIds.filter((id) => id !== childId)
    : [...adv.favoriteChildIds, childId].slice(0, 12);
  try {
    await updateDoc(doc(db, 'families', familyId, 'adventures', adv.id), {
      favoriteChildIds: next,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `families/${familyId}/adventures/${adv.id}`);
  }
}

export async function setAdventureStatus(
  familyId: string,
  adv: Adventure,
  status: 'upcoming' | 'done'
): Promise<void> {
  await updateAdventurePoolItem(familyId, adv, { status });
}

export async function deleteAdventure(familyId: string, advId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'families', familyId, 'adventures', advId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `families/${familyId}/adventures/${advId}`);
  }
}

/**
 * Picks 2 non-repeating suggestions from the parent-managed adventure pool and offers them to a child.
 */
export async function offerWeeklyAdventures(
  familyId: string,
  childId: string,
  adventures: Adventure[],
  offeredBy: string,
  excludeIds: string[] = []
): Promise<WeeklyAdventureOffer> {
  const picked = selectTwoAdventureSuggestions(adventures, excludeIds);
  if (picked.length < 2) {
    throw new LedgerValidationError(
      'Add at least 2 free activity suggestions in the pool before offering a weekly choice.'
    );
  }
  const nowIso = new Date().toISOString();
  const weekKey = getWeekKeyForDate(todayIso());
  const offer: WeeklyAdventureOffer = {
    weekKey,
    childId,
    optionIds: [picked[0].id, picked[1].id],
    status: 'offered',
    offeredBy: cleanAuthBy(offeredBy),
    offeredAtIso: nowIso,
  };

  const batch = writeBatch(db);
  batch.update(doc(db, 'families', familyId), {
    weeklyAdventureOffer: offer,
    updatedAt: serverTimestamp(),
  });
  for (const adv of picked) {
    batch.update(doc(db, 'families', familyId, 'adventures', adv.id), {
      lastOfferedAtIso: nowIso,
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
    return offer;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `families/${familyId}`);
  }
}

/**
 * Child chooses 1 of the 2 offered weekly suggestions. The unselected suggestion remains in the pool.
 */
export async function chooseWeeklyAdventure(
  familyId: string,
  childId: string,
  chosenAdventureId: string
): Promise<WeeklyAdventureOffer> {
  const famRef = doc(db, 'families', familyId);
  try {
    return await runTransaction(db, async (tx) => {
      const famSnap = await tx.get(famRef);
      if (!famSnap.exists()) {
        throw new LedgerValidationError('Family record could not be found.');
      }
      const fam = famSnap.data() as Omit<Family, 'id'>;
      const offer = fam.weeklyAdventureOffer;
      if (!offer || offer.status !== 'offered') {
        throw new LedgerValidationError('There is no open weekly adventure choice right now.');
      }
      if (offer.childId && offer.childId !== childId) {
        throw new LedgerValidationError('This weekly choice is currently set for another child.');
      }
      if (!offer.optionIds.includes(chosenAdventureId)) {
        throw new LedgerValidationError('Please choose one of the two offered suggestions.');
      }
      const updatedOffer: WeeklyAdventureOffer = {
        ...offer,
        chosenAdventureId,
        chosenByChildId: childId,
        status: 'child_chosen',
      };
      tx.update(famRef, {
        weeklyAdventureOffer: updatedOffer,
        updatedAt: serverTimestamp(),
      });
      return updatedOffer;
    });
  } catch (err) {
    if (err instanceof LedgerValidationError) throw err;
    handleFirestoreError(err, OperationType.UPDATE, `families/${familyId}`);
  }
}

/**
 * Parent confirms a suitable day for the child's chosen weekly adventure and atomically creates
 * a deterministic Family Commitment (preventing duplicate activity commitments).
 */
export async function confirmWeeklyAdventureCommitment(
  familyId: string,
  ownerId: string,
  chosenAdventure: Adventure,
  childId: string,
  confirmedDate: string,
  confirmedBy: string,
  explanation = ''
): Promise<{ commitmentId: string; duplicate: boolean }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(confirmedDate)) {
    throw new LedgerValidationError('Please pick a valid date for this family commitment.');
  }
  const famRef = doc(db, 'families', familyId);
  const advRef = doc(db, 'families', familyId, 'adventures', chosenAdventure.id);

  try {
    return await runTransaction(db, async (tx) => {
      const [famSnap, advSnap] = await Promise.all([tx.get(famRef), tx.get(advRef)]);
      if (!famSnap.exists()) {
        throw new LedgerValidationError('Family record could not be found.');
      }
      const fam = famSnap.data() as Omit<Family, 'id'>;
      const offer = fam.weeklyAdventureOffer;
      const weekKey = offer?.weekKey || getWeekKeyForDate(confirmedDate);
      const commId = adventureCommitmentId(weekKey, childId, chosenAdventure.id);
      const commRef = doc(db, 'families', familyId, 'commitments', commId);
      const commSnap = await tx.get(commRef);

      if (commSnap.exists()) {
        return { commitmentId: commId, duplicate: true };
      }

      const nowIso = new Date().toISOString();
      const cleanActor = cleanAuthBy(confirmedBy);
      const cleanExplanation = clampStr(explanation, 240);
      const initHistory: CommitmentHistoryEntry[] = [
        {
          atIso: nowIso,
          actor: cleanActor,
          status: 'scheduled',
          note: clampStr(
            cleanExplanation || `Confirmed weekly Gummy Adventure for ${confirmedDate}.`,
            200
          ),
        },
      ];

      tx.set(commRef, {
        ownerId,
        childId,
        title: clampStr(chosenAdventure.title, 100),
        promisedBy: 'parent',
        promisedByName: cleanActor,
        dueDate: confirmedDate,
        status: 'scheduled',
        note: clampStr(chosenAdventure.description || 'Weekly Gummy Adventure promise.', 220),
        adventureId: chosenAdventure.id,
        explanation: cleanExplanation,
        parentConfirmed: false,
        childConfirmed: false,
        disputed: false,
        history: initHistory,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (advSnap.exists()) {
        const liveAdv = advSnap.data() as Omit<Adventure, 'id'>;
        tx.update(advRef, {
          scheduledDate: confirmedDate,
          lastChosenAtIso: nowIso,
          timesChosen: (liveAdv.timesChosen || 0) + 1,
          updatedAt: serverTimestamp(),
        });
      }

      if (offer) {
        const confirmedOffer: WeeklyAdventureOffer = {
          ...offer,
          chosenAdventureId: chosenAdventure.id,
          chosenByChildId: childId,
          confirmedDate,
          commitmentId: commId,
          status: 'confirmed',
        };
        tx.update(famRef, {
          weeklyAdventureOffer: confirmedOffer,
          updatedAt: serverTimestamp(),
        });
      }

      return { commitmentId: commId, duplicate: false };
    });
  } catch (err) {
    if (err instanceof LedgerValidationError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `families/${familyId}/commitments`);
  }
}

/**
 * Parent skips the current week's adventure with a calm explanation (weather, illness, busy week — never punishment).
 */
export async function skipWeeklyAdventure(
  familyId: string,
  reason: string,
  actorName: string
): Promise<void> {
  const cleanReason = clampStr(reason, 220);
  if (!cleanReason) {
    throw new LedgerValidationError('Please add a brief explanation for skipping this week.');
  }
  const famRef = doc(db, 'families', familyId);
  try {
    await runTransaction(db, async (tx) => {
      const famSnap = await tx.get(famRef);
      if (!famSnap.exists()) {
        throw new LedgerValidationError('Family record could not be found.');
      }
      const fam = famSnap.data() as Omit<Family, 'id'>;
      const existing = fam.weeklyAdventureOffer;
      const skippedOffer: WeeklyAdventureOffer = {
        weekKey: existing?.weekKey || getWeekKeyForDate(todayIso()),
        childId: existing?.childId || '',
        optionIds: existing?.optionIds || [],
        status: 'skipped',
        offeredBy: cleanAuthBy(actorName),
        offeredAtIso: existing?.offeredAtIso || new Date().toISOString(),
        skipReason: cleanReason,
      };
      tx.update(famRef, {
        weeklyAdventureOffer: skippedOffer,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (err instanceof LedgerValidationError) throw err;
    handleFirestoreError(err, OperationType.UPDATE, `families/${familyId}`);
  }
}

// --- Family Commitments (Stage 8) ---
export async function createCommitment(
  familyId: string,
  ownerId: string,
  input: {
    childId: string;
    title: string;
    promisedBy: 'parent' | 'child';
    promisedByName?: string;
    dueDate: string;
    note: string;
    status?: CommitmentStatus;
    adventureId?: string;
    explanation?: string;
  }
): Promise<string> {
  const cleanTitle = clampStr(input.title, 100);
  if (!cleanTitle) {
    throw new LedgerValidationError('Please describe what is being promised.');
  }
  const commId = makeId('com');
  const dueDate =
    input.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(input.dueDate)
      ? input.dueDate
      : addDaysIso(todayIso(), 3);
  const initialStatus: CommitmentStatus = input.status || 'scheduled';
  const actor = cleanAuthBy(
    input.promisedByName || (input.promisedBy === 'parent' ? 'Parent' : 'Child')
  );
  const nowIso = new Date().toISOString();
  const payload: Record<string, unknown> = {
    ownerId,
    childId: input.childId,
    title: cleanTitle,
    promisedBy: input.promisedBy,
    promisedByName: actor,
    dueDate,
    status: initialStatus,
    note: clampStr(input.note || '', 220),
    explanation: clampStr(input.explanation || '', 240),
    parentConfirmed: false,
    childConfirmed: false,
    disputed: false,
    history: [
      {
        atIso: nowIso,
        actor,
        status: initialStatus,
        note: clampStr(input.explanation || input.note || 'Family commitment created.', 200),
      },
    ],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.adventureId) {
    payload.adventureId = clampStr(input.adventureId, 80);
  }
  try {
    await setDoc(doc(db, 'families', familyId, 'commitments', commId), payload);
    return commId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `families/${familyId}/commitments/${commId}`);
  }
}

export async function updateCommitmentStatus(
  familyId: string,
  comm: Commitment,
  status: CommitmentStatus,
  note?: string,
  options?: {
    dueDate?: string;
    explanation?: string;
    actorName?: string;
  }
): Promise<void> {
  const nextDue =
    options?.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(options.dueDate)
      ? options.dueDate
      : comm.dueDate;
  const cleanExplanation = clampStr(
    options?.explanation !== undefined ? options.explanation : comm.explanation || '',
    240
  );
  const actor = cleanAuthBy(options?.actorName || 'Parent');
  const nextHistory: CommitmentHistoryEntry[] = [
    ...(Array.isArray(comm.history) ? comm.history : []),
    {
      atIso: new Date().toISOString(),
      actor,
      status,
      note: clampStr(
        options?.explanation || note || `Updated status to ${status}.`,
        200
      ),
    },
  ].slice(-20);

  const patch: Record<string, unknown> = {
    title: comm.title,
    dueDate: nextDue,
    status,
    note: clampStr(note !== undefined ? note : comm.note, 220),
    explanation: cleanExplanation,
    history: nextHistory,
    updatedAt: serverTimestamp(),
  };
  if (status === 'completed' || status === 'kept') {
    patch.parentConfirmed = true;
    patch.parentConfirmedAtIso = new Date().toISOString();
  }
  try {
    await updateDoc(doc(db, 'families', familyId, 'commitments', comm.id), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `families/${familyId}/commitments/${comm.id}`);
  }
}

/**
 * Parent reschedules/postpones or cancels a commitment with a calm explanation (illness, weather, etc.).
 */
export async function rescheduleOrCancelCommitment(
  familyId: string,
  comm: Commitment,
  input: {
    status: 'scheduled' | 'postponed' | 'cancelled';
    newDueDate?: string;
    explanation: string;
    actorName: string;
  }
): Promise<void> {
  const cleanExp = clampStr(input.explanation, 240);
  if (!cleanExp) {
    throw new LedgerValidationError('Please add a brief explanation for the change.');
  }
  const nextDue =
    input.newDueDate && /^\d{4}-\d{2}-\d{2}$/.test(input.newDueDate)
      ? input.newDueDate
      : comm.dueDate;
  await updateCommitmentStatus(familyId, comm, input.status, comm.note, {
    dueDate: nextDue,
    explanation: cleanExp,
    actorName: input.actorName,
  });
}

/**
 * Both parent and child can confirm whether a commitment was fulfilled.
 */
export async function confirmCommitmentFulfilled(
  familyId: string,
  comm: Commitment,
  actorRole: 'parent' | 'child',
  actorName: string
): Promise<void> {
  const commRef = doc(db, 'families', familyId, 'commitments', comm.id);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(commRef);
      if (!snap.exists()) {
        throw new LedgerValidationError('Family commitment could not be found.');
      }
      const live = snap.data() as Omit<Commitment, 'id'>;
      const nowIso = new Date().toISOString();
      const actor = cleanAuthBy(actorName);
      const nextParentConfirmed = actorRole === 'parent' ? true : Boolean(live.parentConfirmed);
      const nextChildConfirmed = actorRole === 'child' ? true : Boolean(live.childConfirmed);
      const nextHistory: CommitmentHistoryEntry[] = [
        ...(Array.isArray(live.history) ? live.history : []),
        {
          atIso: nowIso,
          actor,
          status: 'completed' as const,
          note:
            actorRole === 'parent'
              ? 'Parent confirmed this commitment happened.'
              : 'Child confirmed this commitment happened.',
        },
      ].slice(-20);

      const patch: Record<string, unknown> = {
        status: 'completed',
        parentConfirmed: nextParentConfirmed,
        childConfirmed: nextChildConfirmed,
        history: nextHistory,
        updatedAt: serverTimestamp(),
      };
      if (actorRole === 'parent') {
        patch.parentConfirmedAtIso = nowIso;
      } else {
        patch.childConfirmedAtIso = nowIso;
      }
      tx.update(commRef, patch);
    });
  } catch (err) {
    if (err instanceof LedgerValidationError) throw err;
    handleFirestoreError(err, OperationType.UPDATE, `families/${familyId}/commitments/${comm.id}`);
  }
}

/**
 * Child can dispute a commitment (even if the parent already marked it completed),
 * creating a single deterministic Gummy Judge concern so disagreements are handled fairly without duplicates.
 */
export async function disputeCommitmentToJudge(
  familyId: string,
  ownerId: string,
  comm: Commitment,
  child: ChildProfile,
  reason: string
): Promise<{ concernId: string; duplicate: boolean }> {
  const cleanReason = clampStr(reason, 360);
  if (!cleanReason) {
    throw new LedgerValidationError('Please explain what happened from your point of view.');
  }
  const concernId = commitmentDisputeConcernId(comm.id);
  const commRef = doc(db, 'families', familyId, 'commitments', comm.id);
  const concernRef = doc(db, 'families', familyId, 'concerns', concernId);

  try {
    return await runTransaction(db, async (tx) => {
      const [commSnap, concernSnap] = await Promise.all([tx.get(commRef), tx.get(concernRef)]);
      if (!commSnap.exists()) {
        throw new LedgerValidationError('Family commitment could not be found.');
      }
      if (concernSnap.exists()) {
        return { concernId, duplicate: true };
      }
      const liveComm = commSnap.data() as Omit<Commitment, 'id'>;
      if (liveComm.status === 'cancelled') {
        throw new LedgerValidationError('Cancelled commitments cannot be disputed.');
      }
      const nowIso = new Date().toISOString();
      const today = todayIso();
      const nextHistory: CommitmentHistoryEntry[] = [
        ...(Array.isArray(liveComm.history) ? liveComm.history : []),
        {
          atIso: nowIso,
          actor: clampStr(child.name, 60),
          status: 'needs_talk' as const,
          note: clampStr(`Disputed by ${child.name}: ${cleanReason}`, 200),
        },
      ].slice(-20);

      tx.update(commRef, {
        status: 'needs_talk',
        disputed: true,
        disputeReason: clampStr(cleanReason, 240),
        disputedAtIso: nowIso,
        linkedConcernId: concernId,
        history: nextHistory,
        updatedAt: serverTimestamp(),
      });

      const auditEntry: JudgeAuditEntry = {
        atIso: nowIso,
        actor: clampStr(child.name, 60),
        action: 'created',
        summary: clampStr(
          `Disputed family commitment "${liveComm.title}" (scheduled ${liveComm.dueDate}).`,
          240
        ),
      };

      tx.set(concernRef, {
        ownerId,
        childId: child.id,
        initiatedBy: 'child',
        kind: liveComm.adventureId ? 'Missed Activity' : 'Broken Family Promise',
        title: clampStr(`Commitment dispute: ${liveComm.title}`, 100),
        details: clampStr(cleanReason, 400),
        issueDate: today,
        raisedBy: clampStr(child.name, 60),
        relatedCommitmentId: comm.id,
        status: 'open',
        resolutionNote: '',
        linkedTxIds: [],
        auditTrail: [auditEntry],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      return { concernId, duplicate: false };
    });
  } catch (err) {
    if (err instanceof LedgerValidationError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `families/${familyId}/concerns/${concernId}`);
  }
}

export async function deleteCommitment(familyId: string, commId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'families', familyId, 'commitments', commId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `families/${familyId}/commitments/${commId}`);
  }
}

// --- Gummy Judge (Stage 8: Parent Issues & Child Concerns with Audit Trail) ---
export async function createConcern(
  familyId: string,
  ownerId: string,
  input: {
    childId: string;
    kind: ConcernKind;
    title: string;
    details: string;
    raisedBy?: string;
    issueDate?: string;
    relatedCommitmentId?: string;
  }
): Promise<string> {
  const cleanTitle = clampStr(input.title, 100);
  const cleanDetails = clampStr(input.details, 400);
  if (!cleanTitle || !cleanDetails) {
    throw new LedgerValidationError('Please enter a short summary and explain what happened.');
  }
  const concernId = makeId('con');
  const nowIso = new Date().toISOString();
  const actor = cleanAuthBy(input.raisedBy || 'Child');
  const issueDate =
    input.issueDate && /^\d{4}-\d{2}-\d{2}$/.test(input.issueDate) ? input.issueDate : todayIso();
  const payload: Record<string, unknown> = {
    ownerId,
    childId: input.childId,
    initiatedBy: 'child',
    kind: input.kind,
    title: cleanTitle,
    details: cleanDetails,
    issueDate,
    raisedBy: actor,
    status: 'open',
    resolutionNote: '',
    linkedTxIds: [],
    auditTrail: [
      {
        atIso: nowIso,
        actor,
        action: 'created',
        summary: clampStr(`Child raised concern (${input.kind}): ${cleanTitle}`, 240),
      },
    ],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.relatedCommitmentId) {
    payload.relatedCommitmentId = clampStr(input.relatedCommitmentId, 128);
  }
  try {
    await setDoc(doc(db, 'families', familyId, 'concerns', concernId), payload);
    return concernId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `families/${familyId}/concerns/${concernId}`);
  }
}

export async function createParentJudgeIssue(
  familyId: string,
  ownerId: string,
  input: {
    childId: string;
    title: string;
    details: string;
    raisedBy: string;
    issueDate?: string;
  }
): Promise<string> {
  const cleanTitle = clampStr(input.title, 100);
  const cleanDetails = clampStr(input.details, 400);
  if (!cleanTitle || !cleanDetails) {
    throw new LedgerValidationError('Please describe the issue and explain what happened.');
  }
  const concernId = makeId('con');
  const nowIso = new Date().toISOString();
  const actor = cleanAuthBy(input.raisedBy);
  const issueDate =
    input.issueDate && /^\d{4}-\d{2}-\d{2}$/.test(input.issueDate) ? input.issueDate : todayIso();
  try {
    await setDoc(doc(db, 'families', familyId, 'concerns', concernId), {
      ownerId,
      childId: input.childId,
      initiatedBy: 'parent',
      kind: 'Parent Issue',
      title: cleanTitle,
      details: cleanDetails,
      issueDate,
      raisedBy: actor,
      status: 'open',
      resolutionNote: '',
      linkedTxIds: [],
      auditTrail: [
        {
          atIso: nowIso,
          actor,
          action: 'created',
          summary: clampStr(`Parent raised issue: ${cleanTitle}`, 240),
        },
      ],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return concernId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `families/${familyId}/concerns/${concernId}`);
  }
}

/**
 * Child submits their side of the story on a parent-raised Judge issue.
 */
export async function submitChildJudgeResponse(
  familyId: string,
  concernId: string,
  childName: string,
  responseText: string
): Promise<void> {
  const cleanResp = clampStr(responseText, 400);
  if (!cleanResp) {
    throw new LedgerValidationError('Please write your response before submitting.');
  }
  const concernRef = doc(db, 'families', familyId, 'concerns', concernId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(concernRef);
      if (!snap.exists()) {
        throw new LedgerValidationError('Judge case could not be found.');
      }
      const live = snap.data() as Omit<FairnessConcern, 'id'>;
      if (live.status === 'resolved') {
        throw new LedgerValidationError('This case has already been decided.');
      }
      const nowIso = new Date().toISOString();
      const actor = cleanAuthBy(childName);
      const nextAudit = appendJudgeAudit(live.auditTrail, {
        atIso: nowIso,
        actor,
        action: 'child_response',
        summary: clampStr(`Child submitted response: ${cleanResp}`, 240),
      });
      tx.update(concernRef, {
        childResponse: cleanResp,
        childRespondedAtIso: nowIso,
        status: 'child_responded',
        auditTrail: nextAudit,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (err instanceof LedgerValidationError) throw err;
    handleFirestoreError(err, OperationType.UPDATE, `families/${familyId}/concerns/${concernId}`);
  }
}

export interface JudgeDecisionInput {
  outcomeType: JudgeOutcomeType;
  decisionReason: string;
  decidedBy: string;
  actionKey: string;
  /** Parent-issue fine fields (original vs Goodness-suggested vs explicitly confirmed final) */
  originalFineCoins?: number;
  finalFineCoins?: number;
  /** Parent-issue privilege restriction fields (record only; never pretends to lock devices) */
  originalRestrictionMinutes?: number;
  finalRestrictionMinutes?: number;
  privilegeDescription?: string;
  /** Child-concern small Coin compensation */
  compensationCoins?: number;
}

/**
 * Parent records the final decision on a Gummy Judge case (either a parent-raised issue
 * or a child-raised concern). Coin deductions/compensations execute atomically through
 * the existing immutable ledger and never allow a negative Coin balance.
 */
export async function decideJudgeCase(
  familyId: string,
  ownerId: string,
  concern: FairnessConcern,
  child: ChildProfile,
  input: JudgeDecisionInput
): Promise<{ txId: string | null; balanceAfter: number | null }> {
  const cleanReason = clampStr(input.decisionReason, 300);
  if (!cleanReason) {
    throw new LedgerValidationError('Please record a clear reason for this Judge decision.');
  }
  const actor = cleanAuthBy(input.decidedBy);
  const actionKey = input.actionKey?.trim() || createActionKey('jdg');
  const parentCase = isParentInitiatedCase(concern);

  const fineCoins =
    parentCase && input.outcomeType === 'coin_deduction'
      ? clampInt(input.finalFineCoins ?? 0, 0, 100000)
      : 0;
  const origFineCoins =
    parentCase && input.outcomeType === 'coin_deduction'
      ? clampInt(input.originalFineCoins ?? fineCoins, 0, 100000)
      : 0;
  const restMinutes =
    parentCase && input.outcomeType === 'privilege_restriction'
      ? clampInt(input.finalRestrictionMinutes ?? 0, 0, 43200)
      : 0;
  const origRestMinutes =
    parentCase && input.outcomeType === 'privilege_restriction'
      ? clampInt(input.originalRestrictionMinutes ?? restMinutes, 0, 43200)
      : 0;
  const compCoins =
    !parentCase && input.outcomeType === 'coin_compensation'
      ? clampInt(input.compensationCoins ?? 0, 0, 100000)
      : 0;

  if (parentCase && input.outcomeType === 'coin_deduction' && fineCoins <= 0) {
    throw new LedgerValidationError('Enter a whole-number Coin deduction of at least 1 Coin.');
  }
  if (!parentCase && input.outcomeType === 'coin_compensation' && compCoins <= 0) {
    throw new LedgerValidationError('Enter a whole-number Coin compensation of at least 1 Coin.');
  }

  const concernRef = doc(db, 'families', familyId, 'concerns', concern.id);
  const childRef = doc(db, 'families', familyId, 'children', child.id);
  const coinDelta = parentCase ? -fineCoins : compCoins;
  const txId =
    coinDelta < 0
      ? judgeFineTxId(concern.id, actionKey)
      : coinDelta > 0
      ? judgeCompTxId(concern.id, actionKey)
      : null;
  const txRef = txId ? doc(db, 'families', familyId, 'transactions', txId) : null;

  try {
    return await runTransaction(db, async (tx) => {
      const reads = [tx.get(concernRef), tx.get(childRef)];
      if (txRef) reads.push(tx.get(txRef));
      const [concernSnap, childSnap, txSnap] = await Promise.all(reads);

      if (!concernSnap.exists() || !childSnap.exists()) {
        throw new LedgerValidationError('Judge case or child profile could not be found.');
      }
      const liveConcern = concernSnap.data() as Omit<FairnessConcern, 'id'>;
      if (liveConcern.status === 'resolved') {
        throw new LedgerValidationError(
          'This case is already decided. Use Amend Decision to update it with an audit trail.'
        );
      }
      if (txSnap && txSnap.exists()) {
        return { txId, balanceAfter: null };
      }

      const liveChild = childSnap.data() as Omit<ChildProfile, 'id'>;
      const suggestion = suggestJudgeConsequenceReduction({
        goodnessScore: liveChild.goodnessScore,
        proposedFineCoins: origFineCoins,
        proposedRestrictionMinutes: origRestMinutes,
      });

      const nowIso = new Date().toISOString();
      let balanceAfter: number | null = null;
      const linkedTxIds = Array.isArray(liveConcern.linkedTxIds) ? [...liveConcern.linkedTxIds] : [];

      if (coinDelta !== 0 && txRef && txId) {
        let transition;
        try {
          transition = computeBalanceTransition(liveChild.coinBalance, coinDelta);
        } catch {
          throw new LedgerValidationError(
            coinDelta < 0
              ? `Cannot deduct ${Math.abs(coinDelta)} Coins — ${liveChild.name} only has ${liveChild.coinBalance} Coins (balances cannot go below 0).`
              : 'Cannot apply Coin compensation.'
          );
        }
        const nextSeq = nextLedgerSequence(liveChild.lastLedgerSeq);
        balanceAfter = transition.balanceAfter;
        linkedTxIds.push(txId);

        tx.update(childRef, {
          coinBalance: transition.balanceAfter,
          lastLedgerSeq: nextSeq,
          updatedAt: serverTimestamp(),
        });
        tx.set(
          txRef,
          buildStage2TxPayload({
            ownerId,
            childId: child.id,
            character: 'judge',
            type: coinDelta < 0 ? 'fine' : 'compensation',
            amountCoins: transition.amountCoins,
            balanceBefore: transition.balanceBefore,
            balanceAfter: transition.balanceAfter,
            title: clampStr(
              coinDelta < 0
                ? `Judge: ${liveConcern.title}`
                : `Judge Compensation: ${liveConcern.title}`,
              80
            ),
            note: clampStr(
              coinDelta < 0 && origFineCoins !== fineCoins
                ? `${cleanReason} (Proposed ${origFineCoins}, Goodness-suggested ${suggestion.suggestedFineCoins}, confirmed ${fineCoins}).`
                : cleanReason,
              200
            ),
            authorizedBy: actor,
            ledgerSeq: nextSeq,
            relatedEventId: concern.id,
          })
        );
      }

      const summaryParts = [`Decision: ${getJudgeOutcomeLabel(input.outcomeType)}`];
      if (fineCoins > 0) {
        summaryParts.push(
          origFineCoins !== fineCoins
            ? `Fine ${fineCoins} Coins (proposed ${origFineCoins}, suggested ${suggestion.suggestedFineCoins})`
            : `Fine ${fineCoins} Coins`
        );
      }
      if (restMinutes > 0) {
        summaryParts.push(
          `Privilege record ${restMinutes} min${
            input.privilegeDescription ? ` (${clampStr(input.privilegeDescription, 60)})` : ''
          }`
        );
      }
      if (compCoins > 0) {
        summaryParts.push(`Compensation +${compCoins} Coins`);
      }

      const nextAudit = appendJudgeAudit(liveConcern.auditTrail, {
        atIso: nowIso,
        actor,
        action: 'decided',
        outcomeType: input.outcomeType,
        summary: clampStr(`${summaryParts.join(' · ')} — ${cleanReason}`, 240),
        txId: txId || undefined,
      });

      const updatePayload: Record<string, unknown> = {
        status: 'resolved',
        outcomeType: input.outcomeType,
        decisionReason: cleanReason,
        resolutionNote: cleanReason,
        decidedBy: actor,
        decidedAtIso: nowIso,
        originalFineCoins: origFineCoins,
        suggestedFineCoins: suggestion.suggestedFineCoins,
        finalFineCoins: fineCoins,
        originalRestrictionMinutes: origRestMinutes,
        suggestedRestrictionMinutes: suggestion.suggestedRestrictionMinutes,
        finalRestrictionMinutes: restMinutes,
        privilegeDescription: clampStr(input.privilegeDescription || '', 160),
        goodnessScoreAtDecision: suggestion.goodnessScore,
        goodnessReductionPercent: suggestion.reductionPercent,
        compensationCoins: compCoins,
        linkedTxIds: linkedTxIds.slice(-20),
        auditTrail: nextAudit,
        updatedAt: serverTimestamp(),
      };

      tx.update(concernRef, updatePayload);
      return { txId, balanceAfter };
    });
  } catch (err) {
    if (err instanceof LedgerValidationError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `families/${familyId}/concerns/${concern.id}`);
  }
}

/**
 * Parent edits/amends an already-decided Judge case (including outcomes from child complaints).
 * Any net Coin change creates a NEW linked immutable ledger transaction and appends to auditTrail.
 */
export async function amendJudgeCase(
  familyId: string,
  ownerId: string,
  concern: FairnessConcern,
  child: ChildProfile,
  input: JudgeDecisionInput
): Promise<{ txId: string | null; deltaCoins: number }> {
  const cleanReason = clampStr(input.decisionReason, 300);
  if (!cleanReason) {
    throw new LedgerValidationError('Please record a reason for amending this decision.');
  }
  const actor = cleanAuthBy(input.decidedBy);
  const actionKey = input.actionKey?.trim() || createActionKey('amd');
  const parentCase = isParentInitiatedCase(concern);

  const nextFineCoins =
    parentCase && input.outcomeType === 'coin_deduction'
      ? clampInt(input.finalFineCoins ?? 0, 0, 100000)
      : 0;
  const nextOrigFineCoins =
    parentCase && input.outcomeType === 'coin_deduction'
      ? clampInt(input.originalFineCoins ?? nextFineCoins, 0, 100000)
      : 0;
  const nextRestMinutes =
    parentCase && input.outcomeType === 'privilege_restriction'
      ? clampInt(input.finalRestrictionMinutes ?? 0, 0, 43200)
      : 0;
  const nextOrigRestMinutes =
    parentCase && input.outcomeType === 'privilege_restriction'
      ? clampInt(input.originalRestrictionMinutes ?? nextRestMinutes, 0, 43200)
      : 0;
  const nextCompCoins =
    !parentCase && input.outcomeType === 'coin_compensation'
      ? clampInt(input.compensationCoins ?? 0, 0, 100000)
      : 0;

  if (parentCase && input.outcomeType === 'coin_deduction' && nextFineCoins <= 0) {
    throw new LedgerValidationError('Enter a whole-number Coin deduction of at least 1 Coin.');
  }
  if (!parentCase && input.outcomeType === 'coin_compensation' && nextCompCoins <= 0) {
    throw new LedgerValidationError('Enter a whole-number Coin compensation of at least 1 Coin.');
  }

  const concernRef = doc(db, 'families', familyId, 'concerns', concern.id);
  const childRef = doc(db, 'families', familyId, 'children', child.id);
  const amendTxId = judgeAmendTxId(concern.id, actionKey);
  const txRef = doc(db, 'families', familyId, 'transactions', amendTxId);

  try {
    return await runTransaction(db, async (tx) => {
      const [concernSnap, childSnap, txSnap] = await Promise.all([
        tx.get(concernRef),
        tx.get(childRef),
        tx.get(txRef),
      ]);
      if (!concernSnap.exists() || !childSnap.exists()) {
        throw new LedgerValidationError('Judge case or child profile could not be found.');
      }
      if (txSnap.exists()) {
        return { txId: amendTxId, deltaCoins: 0 };
      }

      const liveConcern = concernSnap.data() as Omit<FairnessConcern, 'id'>;
      const liveChild = childSnap.data() as Omit<ChildProfile, 'id'>;
      const coinPlan = computeJudgeAmendmentCoinDelta({
        initiatedBy: parentCase ? 'parent' : 'child',
        previousFineCoins: liveConcern.finalFineCoins || 0,
        nextFineCoins,
        previousCompensationCoins: liveConcern.compensationCoins || 0,
        nextCompensationCoins: nextCompCoins,
      });

      const suggestion = suggestJudgeConsequenceReduction({
        goodnessScore: liveChild.goodnessScore,
        proposedFineCoins: nextOrigFineCoins,
        proposedRestrictionMinutes: nextOrigRestMinutes,
      });

      const nowIso = new Date().toISOString();
      const linkedTxIds = Array.isArray(liveConcern.linkedTxIds) ? [...liveConcern.linkedTxIds] : [];
      let createdTxId: string | null = null;

      if (coinPlan.deltaCoins !== 0 && coinPlan.txType) {
        let transition;
        try {
          transition = computeBalanceTransition(liveChild.coinBalance, coinPlan.deltaCoins);
        } catch {
          throw new LedgerValidationError(
            `Cannot apply amended Coin adjustment (${coinPlan.deltaCoins}) — balance cannot go below 0.`
          );
        }
        const nextSeq = nextLedgerSequence(liveChild.lastLedgerSeq);
        createdTxId = amendTxId;
        linkedTxIds.push(amendTxId);

        tx.update(childRef, {
          coinBalance: transition.balanceAfter,
          lastLedgerSeq: nextSeq,
          updatedAt: serverTimestamp(),
        });
        tx.set(
          txRef,
          buildStage2TxPayload({
            ownerId,
            childId: child.id,
            character: 'judge',
            type: coinPlan.txType,
            amountCoins: transition.amountCoins,
            balanceBefore: transition.balanceBefore,
            balanceAfter: transition.balanceAfter,
            title: clampStr(`Judge Amended: ${liveConcern.title}`, 80),
            note: clampStr(
              `Amended by ${actor}: ${cleanReason}`,
              200
            ),
            authorizedBy: actor,
            ledgerSeq: nextSeq,
            relatedEventId: concern.id,
          })
        );
      }

      const deltaText =
        coinPlan.deltaCoins !== 0
          ? ` (Ledger adjustment ${coinPlan.deltaCoins > 0 ? '+' : ''}${coinPlan.deltaCoins} Coins)`
          : '';
      const nextAudit = appendJudgeAudit(liveConcern.auditTrail, {
        atIso: nowIso,
        actor,
        action: 'amended',
        outcomeType: input.outcomeType,
        summary: clampStr(
          `Amended to ${getJudgeOutcomeLabel(input.outcomeType)}${deltaText} — ${cleanReason}`,
          240
        ),
        txId: createdTxId || undefined,
      });

      tx.update(concernRef, {
        status: 'resolved',
        outcomeType: input.outcomeType,
        decisionReason: cleanReason,
        resolutionNote: cleanReason,
        decidedBy: actor,
        decidedAtIso: nowIso,
        originalFineCoins: nextOrigFineCoins,
        suggestedFineCoins: suggestion.suggestedFineCoins,
        finalFineCoins: nextFineCoins,
        originalRestrictionMinutes: nextOrigRestMinutes,
        suggestedRestrictionMinutes: suggestion.suggestedRestrictionMinutes,
        finalRestrictionMinutes: nextRestMinutes,
        privilegeDescription: clampStr(input.privilegeDescription || '', 160),
        goodnessScoreAtDecision: suggestion.goodnessScore,
        goodnessReductionPercent: suggestion.reductionPercent,
        compensationCoins: nextCompCoins,
        linkedTxIds: linkedTxIds.slice(-20),
        auditTrail: nextAudit,
        updatedAt: serverTimestamp(),
      });

      return { txId: createdTxId, deltaCoins: coinPlan.deltaCoins };
    });
  } catch (err) {
    if (err instanceof LedgerValidationError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `families/${familyId}/concerns/${concern.id}`);
  }
}

export async function updateConcernStatus(
  familyId: string,
  concern: FairnessConcern,
  status: ConcernStatus,
  resolutionNote: string,
  actorName = 'Parent'
): Promise<void> {
  const nowIso = new Date().toISOString();
  const nextAudit = appendJudgeAudit(concern.auditTrail, {
    atIso: nowIso,
    actor: cleanAuthBy(actorName),
    action: status === 'resolved' ? 'decided' : 'status_changed',
    summary: clampStr(
      resolutionNote ? `Marked ${status}: ${resolutionNote}` : `Marked ${status}.`,
      240
    ),
  });
  try {
    await updateDoc(doc(db, 'families', familyId, 'concerns', concern.id), {
      status,
      resolutionNote: clampStr(resolutionNote, 300),
      auditTrail: nextAudit,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `families/${familyId}/concerns/${concern.id}`);
  }
}

// --- Gummy Goodness Events (Stage 8: 50–100 scale, never automatic Coins, always recorded reason & parent) ---
export async function recordGoodnessEvent(
  familyId: string,
  ownerId: string,
  child: ChildProfile,
  input: {
    category: GoodnessCategory;
    delta: number;
    title: string;
    note?: string;
    recordedBy?: string;
    recordedDate?: string;
    relatedEventId?: string;
  }
): Promise<{ scoreBefore: number; scoreAfter: number; appliedDelta: number }> {
  const cleanTitle = clampStr(input.title, 100);
  if (!cleanTitle) {
    throw new LedgerValidationError('Please record a clear reason for every Goodness change.');
  }
  const rawDelta = Math.round(Number(input.delta));
  if (!Number.isFinite(rawDelta) || rawDelta === 0) {
    throw new LedgerValidationError('Goodness change must be a non-zero whole number.');
  }
  const boundedDelta = Math.max(-25, Math.min(25, rawDelta));
  const childRef = doc(db, 'families', familyId, 'children', child.id);
  const eventId = makeId('ge');
  const eventRef = doc(db, 'families', familyId, 'goodnessEvents', eventId);
  const recordedBy = cleanAuthBy(input.recordedBy || 'Parent');
  const recordedDate =
    input.recordedDate && /^\d{4}-\d{2}-\d{2}$/.test(input.recordedDate)
      ? input.recordedDate
      : todayIso();

  try {
    return await runTransaction(db, async (tx) => {
      const childSnap = await tx.get(childRef);
      if (!childSnap.exists()) {
        throw new LedgerValidationError('Child profile could not be found.');
      }
      const liveChild = childSnap.data() as Omit<ChildProfile, 'id'>;
      const calc = applyGoodnessDelta(liveChild.goodnessScore, boundedDelta);

      tx.update(childRef, {
        goodnessScore: calc.scoreAfter,
        updatedAt: serverTimestamp(),
      });

      const eventPayload: Record<string, unknown> = {
        ownerId,
        childId: child.id,
        category: input.category,
        delta: calc.appliedDelta !== 0 ? calc.appliedDelta : boundedDelta,
        scoreBefore: calc.scoreBefore,
        scoreAfter: calc.scoreAfter,
        title: cleanTitle,
        note: clampStr(input.note || '', 200),
        recordedBy,
        recordedDate,
        createdAt: serverTimestamp(),
      };
      if (input.relatedEventId) {
        eventPayload.relatedEventId = clampStr(input.relatedEventId, 128);
      }

      tx.set(eventRef, eventPayload);
      return {
        scoreBefore: calc.scoreBefore,
        scoreAfter: calc.scoreAfter,
        appliedDelta: calc.appliedDelta,
      };
    });
  } catch (err) {
    if (err instanceof LedgerValidationError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `families/${familyId}/goodnessEvents/${eventId}`);
  }
}
