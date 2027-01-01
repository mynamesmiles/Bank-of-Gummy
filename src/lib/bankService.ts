import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  addDaysIso,
  advanceBillDate,
  makeId,
  nextAllowanceIso,
  todayIso,
} from './dates';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  applyJobBonus,
  applyShopDiscount,
  calculateStarPayout,
  getGoodnessBenefits,
} from './goodness';
import {
  Adventure,
  AllowanceDay,
  AvatarColor,
  BillCadence,
  CharacterKey,
  ChildProfile,
  Commitment,
  CommitmentStatus,
  ConcernKind,
  ConcernStatus,
  FairnessConcern,
  Family,
  GoodnessCategory,
  GummyJob,
  JobStatus,
  MiniBill,
  ShopCategory,
  ShopItem,
  ShopRequest,
  StarSaving,
  TransactionType,
} from '../types';

const clampStr = (s: string, max: number): string => s.trim().slice(0, max);
const clampInt = (n: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, Math.round(Number.isFinite(n) ? n : min)));

export async function createFamily(
  ownerId: string,
  name: string,
  parentDisplayName: string,
  currencyName = 'Gummy Coins',
  parentPin = ''
): Promise<string> {
  const familyId = makeId('fam');
  const cleanPin = /^[0-9]{4,6}$/.test(parentPin.trim()) ? parentPin.trim() : '';
  const path = `families/${familyId}`;
  try {
    await setDoc(doc(db, 'families', familyId), {
      ownerId,
      name: clampStr(name || 'Our Family', 60),
      parentDisplayName: clampStr(parentDisplayName || 'Parent', 60),
      currencyName: clampStr(currencyName || 'Gummy Coins', 24),
      parentPin: cleanPin,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return familyId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateFamilySettings(
  familyId: string,
  patch: Pick<Family, 'name' | 'parentDisplayName' | 'currencyName' | 'parentPin'>
): Promise<void> {
  const cleanPin = /^[0-9]{4,6}$/.test(patch.parentPin.trim()) ? patch.parentPin.trim() : '';
  const path = `families/${familyId}`;
  try {
    await updateDoc(doc(db, 'families', familyId), {
      name: clampStr(patch.name || 'Our Family', 60),
      parentDisplayName: clampStr(patch.parentDisplayName || 'Parent', 60),
      currencyName: clampStr(patch.currencyName || 'Gummy Coins', 24),
      parentPin: cleanPin,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

/**
 * Explicit user-triggered starter family (strictly 10 docs total).
 */
export async function createSampleFamily(
  ownerId: string,
  parentDisplayName: string
): Promise<string> {
  const familyId = makeId('fam');
  const mayaId = makeId('ch');
  const leoId = makeId('ch');
  const today = todayIso();

  try {
    // Batch 1: Family root (1 doc)
    await setDoc(doc(db, 'families', familyId), {
      ownerId,
      name: 'The Honeywood Family',
      parentDisplayName: clampStr(parentDisplayName || 'Parent', 60),
      currencyName: 'Gummy Coins',
      parentPin: '',
      createdAt: serverTimestamp(),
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
      goodnessScore: 76,
      allowanceAmount: 15,
      allowanceDay: 'Sunday',
      nextAllowanceDate: nextAllowanceIso('Sunday'),
      goalTitle: 'Watercolor Art Kit',
      goalTargetCoins: 80,
      goalShopItemId: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    childBatch.set(doc(db, 'families', familyId, 'children', leoId), {
      ownerId,
      name: 'Leo',
      avatarColor: 'coral',
      age: 6,
      coinBalance: 26,
      goodnessScore: 62,
      allowanceAmount: 10,
      allowanceDay: 'Sunday',
      nextAllowanceDate: nextAllowanceIso('Sunday'),
      goalTitle: 'Pick Friday Movie Night',
      goalTargetCoins: 35,
      goalShopItemId: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await childBatch.commit();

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
      goodnessBonusPercent: 5,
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
      title: 'Lantern Walk & Hot Cocoa',
      description: 'A free evening walk around the park listening for owls.',
      scheduledDate: addDaysIso(today, 3),
      favoriteChildIds: [mayaId],
      status: 'upcoming',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    starter.set(doc(db, 'families', familyId, 'commitments', makeId('com')), {
      ownerId,
      childId: leoId,
      title: 'Read two bedtime stories together on Saturday',
      promisedBy: 'parent',
      dueDate: addDaysIso(today, 2),
      status: 'active',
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
  }
): Promise<string> {
  const childId = makeId('ch');
  const path = `families/${familyId}/children/${childId}`;
  try {
    await setDoc(doc(db, 'families', familyId, 'children', childId), {
      ownerId,
      name: clampStr(input.name, 40),
      avatarColor: input.avatarColor,
      age: clampInt(input.age, 1, 21),
      coinBalance: clampInt(input.startingCoins, 0, 1000000),
      goodnessScore: 60,
      allowanceAmount: clampInt(input.allowanceAmount, 0, 10000),
      allowanceDay: input.allowanceDay,
      nextAllowanceDate: nextAllowanceIso(input.allowanceDay),
      goalTitle: '',
      goalTargetCoins: 0,
      goalShopItemId: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return childId;
  } catch (err) {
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

export async function deleteChild(familyId: string, childId: string): Promise<void> {
  const path = `families/${familyId}/children/${childId}`;
  try {
    await deleteDoc(doc(db, 'families', familyId, 'children', childId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function payAllowance(
  familyId: string,
  ownerId: string,
  child: ChildProfile
): Promise<void> {
  const amount = clampInt(child.allowanceAmount, 0, 10000);
  if (amount <= 0) return;
  const newBalance = clampInt(child.coinBalance + amount, 0, 1000000);
  const nextDate = addDaysIso(
    child.nextAllowanceDate > todayIso() ? child.nextAllowanceDate : todayIso(),
    7
  );
  const batch = writeBatch(db);
  batch.update(doc(db, 'families', familyId, 'children', child.id), {
    coinBalance: newBalance,
    nextAllowanceDate: nextDate,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'families', familyId, 'transactions', makeId('tx')), {
    ownerId,
    childId: child.id,
    character: 'banker' as CharacterKey,
    type: 'allowance' as TransactionType,
    amountCoins: amount,
    balanceAfter: newBalance,
    title: `${child.allowanceDay} Pocket Money`,
    note: 'Weekly allowance paid by the Gummy Banker.',
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `families/${familyId}/children/${child.id}`);
  }
}

export async function adjustCoins(
  familyId: string,
  ownerId: string,
  child: ChildProfile,
  delta: number,
  title: string,
  note: string,
  character: CharacterKey = 'banker'
): Promise<void> {
  const cleanDelta = clampInt(delta, -100000, 100000);
  if (cleanDelta === 0) return;
  const newBalance = clampInt(child.coinBalance + cleanDelta, 0, 1000000);
  const actualDelta = newBalance - child.coinBalance;
  const batch = writeBatch(db);
  batch.update(doc(db, 'families', familyId, 'children', child.id), {
    coinBalance: newBalance,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'families', familyId, 'transactions', makeId('tx')), {
    ownerId,
    childId: child.id,
    character,
    type: 'adjustment' as TransactionType,
    amountCoins: actualDelta,
    balanceAfter: newBalance,
    title: clampStr(title || 'Coin Adjustment', 80),
    note: clampStr(note, 200),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `families/${familyId}/transactions`);
  }
}

// --- Gummy Jobs ---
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
  const jobId = makeId('job');
  const path = `families/${familyId}/jobs/${jobId}`;
  try {
    await setDoc(doc(db, 'families', familyId, 'jobs', jobId), {
      ownerId,
      childId: input.childId,
      title: clampStr(input.title, 80),
      description: clampStr(input.description, 240),
      rewardCoins: clampInt(input.rewardCoins, 0, 100000),
      dueDate: input.dueDate || todayIso(),
      status: 'open',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function duplicateJob(
  familyId: string,
  ownerId: string,
  source: GummyJob,
  targetChildId: string
): Promise<void> {
  await createJob(familyId, ownerId, {
    childId: targetChildId,
    title: source.title,
    description: source.description,
    rewardCoins: source.rewardCoins,
    dueDate: source.dueDate,
  });
}

export async function delegateJob(
  familyId: string,
  job: GummyJob,
  targetChildId: string
): Promise<void> {
  const path = `families/${familyId}/jobs/${job.id}`;
  try {
    await updateDoc(doc(db, 'families', familyId, 'jobs', job.id), {
      childId: targetChildId,
      title: job.title,
      description: job.description,
      rewardCoins: job.rewardCoins,
      dueDate: job.dueDate,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function setJobStatus(
  familyId: string,
  jobId: string,
  status: Exclude<JobStatus, 'approved'>
): Promise<void> {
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

export async function approveJobAndPay(
  familyId: string,
  ownerId: string,
  job: GummyJob,
  child: ChildProfile
): Promise<{ totalReward: number; bonusCoins: number }> {
  const { totalReward, bonusCoins, bonusPercent } = applyJobBonus(
    job.rewardCoins,
    child.goodnessScore
  );
  const newBalance = clampInt(child.coinBalance + totalReward, 0, 1000000);
  const batch = writeBatch(db);
  batch.update(doc(db, 'families', familyId, 'jobs', job.id), {
    status: 'approved',
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'families', familyId, 'children', child.id), {
    coinBalance: newBalance,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'families', familyId, 'transactions', makeId('tx')), {
    ownerId,
    childId: child.id,
    character: 'banker' as CharacterKey,
    type: 'job' as TransactionType,
    amountCoins: totalReward,
    balanceAfter: newBalance,
    title: clampStr(job.title, 80),
    note:
      bonusCoins > 0
        ? `Includes +${bonusCoins} Goodness bonus (+${bonusPercent}%).`
        : 'Gummy Job completed and approved.',
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
    return { totalReward, bonusCoins };
  } catch (err) {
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

// --- Mini-Bills ---
export async function createBill(
  familyId: string,
  ownerId: string,
  input: {
    childId: string;
    title: string;
    amountCoins: number;
    cadence: BillCadence;
    nextDueDate: string;
  }
): Promise<void> {
  const billId = makeId('bill');
  try {
    await setDoc(doc(db, 'families', familyId, 'bills', billId), {
      ownerId,
      childId: input.childId,
      title: clampStr(input.title, 80),
      amountCoins: clampInt(input.amountCoins, 0, 100000),
      cadence: input.cadence,
      nextDueDate: input.nextDueDate || addDaysIso(todayIso(), 7),
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `families/${familyId}/bills/${billId}`);
  }
}

export async function payBill(
  familyId: string,
  ownerId: string,
  bill: MiniBill,
  child: ChildProfile
): Promise<void> {
  if (child.coinBalance < bill.amountCoins) {
    throw new Error('Not enough Gummy Coins to pay this Mini-Bill yet.');
  }
  const newBalance = clampInt(child.coinBalance - bill.amountCoins, 0, 1000000);
  const nextDue = advanceBillDate(
    bill.nextDueDate > todayIso() ? bill.nextDueDate : todayIso(),
    bill.cadence
  );
  const batch = writeBatch(db);
  batch.update(doc(db, 'families', familyId, 'bills', bill.id), {
    nextDueDate: nextDue,
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'families', familyId, 'children', child.id), {
    coinBalance: newBalance,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'families', familyId, 'transactions', makeId('tx')), {
    ownerId,
    childId: child.id,
    character: 'banker' as CharacterKey,
    type: 'bill' as TransactionType,
    amountCoins: -bill.amountCoins,
    balanceAfter: newBalance,
    title: clampStr(`Mini-Bill: ${bill.title}`, 80),
    note: `${bill.cadence} responsibility paid on time.`,
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `families/${familyId}/bills/${bill.id}`);
  }
}

export async function toggleBillActive(familyId: string, bill: MiniBill): Promise<void> {
  try {
    await updateDoc(doc(db, 'families', familyId, 'bills', bill.id), {
      title: bill.title,
      amountCoins: bill.amountCoins,
      cadence: bill.cadence,
      nextDueDate: bill.nextDueDate,
      active: !bill.active,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `families/${familyId}/bills/${bill.id}`);
  }
}

export async function deleteBill(familyId: string, billId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'families', familyId, 'bills', billId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `families/${familyId}/bills/${billId}`);
  }
}

// --- Star Savings ---
export async function createStarSaving(
  familyId: string,
  ownerId: string,
  child: ChildProfile,
  input: {
    label: string;
    principalCoins: number;
    termDays: number;
    baseRatePercent: number;
  }
): Promise<void> {
  const principal = clampInt(input.principalCoins, 1, 1000000);
  if (child.coinBalance < principal) {
    throw new Error('Not enough Gummy Coins available for this deposit.');
  }
  const { starBonusPercent } = getGoodnessBenefits(child.goodnessScore);
  const startDate = todayIso();
  const maturesDate = addDaysIso(startDate, clampInt(input.termDays, 1, 365));
  const newBalance = clampInt(child.coinBalance - principal, 0, 1000000);
  const savingId = makeId('sav');

  const batch = writeBatch(db);
  batch.set(doc(db, 'families', familyId, 'savings', savingId), {
    ownerId,
    childId: child.id,
    label: clampStr(input.label || 'Star Saving', 80),
    principalCoins: principal,
    baseRatePercent: clampInt(input.baseRatePercent, 0, 50),
    goodnessBonusPercent: clampInt(starBonusPercent, 0, 30),
    termDays: clampInt(input.termDays, 1, 365),
    startDate,
    maturesDate,
    status: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'families', familyId, 'children', child.id), {
    coinBalance: newBalance,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'families', familyId, 'transactions', makeId('tx')), {
    ownerId,
    childId: child.id,
    character: 'banker' as CharacterKey,
    type: 'savings_deposit' as TransactionType,
    amountCoins: -principal,
    balanceAfter: newBalance,
    title: clampStr(`Star Saving: ${input.label}`, 80),
    note: `Locked for ${input.termDays} days until ${maturesDate}.`,
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `families/${familyId}/savings/${savingId}`);
  }
}

export async function claimStarSaving(
  familyId: string,
  ownerId: string,
  saving: StarSaving,
  child: ChildProfile,
  early = false
): Promise<number> {
  const payout = early
    ? saving.principalCoins
    : calculateStarPayout(
        saving.principalCoins,
        saving.baseRatePercent,
        saving.goodnessBonusPercent
      ).totalPayout;
  const bonus = payout - saving.principalCoins;
  const newBalance = clampInt(child.coinBalance + payout, 0, 1000000);
  const batch = writeBatch(db);
  batch.update(doc(db, 'families', familyId, 'savings', saving.id), {
    status: early ? 'withdrawn_early' : 'matured',
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'families', familyId, 'children', child.id), {
    coinBalance: newBalance,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'families', familyId, 'transactions', makeId('tx')), {
    ownerId,
    childId: child.id,
    character: 'banker' as CharacterKey,
    type: 'savings_maturity' as TransactionType,
    amountCoins: payout,
    balanceAfter: newBalance,
    title: clampStr(early ? `Early Return: ${saving.label}` : `Star Matured: ${saving.label}`, 80),
    note: early
      ? 'Original coins returned without patience bonus.'
      : `Principal + ${bonus} reward coins earned for waiting!`,
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
    return payout;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `families/${familyId}/savings/${saving.id}`);
  }
}

// --- Gummy Shop ---
export async function createShopItem(
  familyId: string,
  ownerId: string,
  input: {
    title: string;
    description: string;
    category: ShopCategory;
    basePriceCoins: number;
  }
): Promise<void> {
  const itemId = makeId('item');
  try {
    await setDoc(doc(db, 'families', familyId, 'shopItems', itemId), {
      ownerId,
      title: clampStr(input.title, 80),
      description: clampStr(input.description, 200),
      category: input.category,
      basePriceCoins: clampInt(input.basePriceCoins, 1, 1000000),
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `families/${familyId}/shopItems/${itemId}`);
  }
}

export async function toggleShopItemActive(familyId: string, item: ShopItem): Promise<void> {
  try {
    await updateDoc(doc(db, 'families', familyId, 'shopItems', item.id), {
      title: item.title,
      description: item.description,
      category: item.category,
      basePriceCoins: item.basePriceCoins,
      active: !item.active,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `families/${familyId}/shopItems/${item.id}`);
  }
}

export async function deleteShopItem(familyId: string, itemId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'families', familyId, 'shopItems', itemId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `families/${familyId}/shopItems/${itemId}`);
  }
}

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
): Promise<void> {
  const reqId = makeId('req');
  const isCustomWish = !input.shopItemId;
  const pricing = isCustomWish
    ? {
        finalPrice: clampInt(input.basePriceCoins, 0, 1000000),
        discountPercent: getGoodnessBenefits(child.goodnessScore).shopDiscountPercent,
      }
    : applyShopDiscount(input.basePriceCoins, child.goodnessScore);

  try {
    await setDoc(doc(db, 'families', familyId, 'shopRequests', reqId), {
      ownerId,
      childId: child.id,
      shopItemId: input.shopItemId.trim(),
      title: clampStr(input.title, 80),
      category: input.category,
      quotedPriceCoins: clampInt(pricing.finalPrice, 0, 1000000),
      discountPercent: clampInt(pricing.discountPercent, 0, 50),
      wishNote: clampStr(input.wishNote, 220),
      status: 'pending',
      decisionNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `families/${familyId}/shopRequests/${reqId}`);
  }
}

export async function decideShopRequest(
  familyId: string,
  ownerId: string,
  req: ShopRequest,
  child: ChildProfile,
  decision: 'approved' | 'declined',
  decisionNote: string,
  overridePrice?: number
): Promise<void> {
  const finalPrice =
    overridePrice !== undefined
      ? clampInt(overridePrice, 0, 1000000)
      : req.quotedPriceCoins;

  if (decision === 'approved') {
    if (child.coinBalance < finalPrice) {
      throw new Error(`${child.name} needs ${finalPrice - child.coinBalance} more coins first.`);
    }
    const newBalance = clampInt(child.coinBalance - finalPrice, 0, 1000000);
    const batch = writeBatch(db);
    batch.update(doc(db, 'families', familyId, 'shopRequests', req.id), {
      status: 'approved',
      quotedPriceCoins: finalPrice,
      discountPercent: req.discountPercent,
      decisionNote: clampStr(decisionNote, 200),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'families', familyId, 'children', child.id), {
      coinBalance: newBalance,
      updatedAt: serverTimestamp(),
    });
    if (finalPrice > 0) {
      batch.set(doc(db, 'families', familyId, 'transactions', makeId('tx')), {
        ownerId,
        childId: child.id,
        character: 'shopkeeper' as CharacterKey,
        type: 'shop_purchase' as TransactionType,
        amountCoins: -finalPrice,
        balanceAfter: newBalance,
        title: clampStr(`Shop: ${req.title}`, 80),
        note:
          req.discountPercent > 0
            ? `Includes ${req.discountPercent}% Goodness discount.`
            : 'Approved by the Gummy Shopkeeper.',
        createdAt: serverTimestamp(),
      });
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `families/${familyId}/shopRequests/${req.id}`);
    }
  } else {
    try {
      await updateDoc(doc(db, 'families', familyId, 'shopRequests', req.id), {
        status: 'declined',
        quotedPriceCoins: finalPrice,
        discountPercent: req.discountPercent,
        decisionNote: clampStr(decisionNote, 200),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `families/${familyId}/shopRequests/${req.id}`);
    }
  }
}

export async function cancelShopRequest(familyId: string, reqId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'families', familyId, 'shopRequests', reqId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `families/${familyId}/shopRequests/${reqId}`);
  }
}

// --- Gummy Adventures ---
export async function createAdventure(
  familyId: string,
  ownerId: string,
  input: {
    title: string;
    description: string;
    scheduledDate: string;
  }
): Promise<void> {
  const advId = makeId('adv');
  try {
    await setDoc(doc(db, 'families', familyId, 'adventures', advId), {
      ownerId,
      title: clampStr(input.title, 80),
      description: clampStr(input.description, 240),
      scheduledDate: input.scheduledDate || addDaysIso(todayIso(), 2),
      favoriteChildIds: [],
      status: 'upcoming',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `families/${familyId}/adventures/${advId}`);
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
  try {
    await updateDoc(doc(db, 'families', familyId, 'adventures', adv.id), {
      title: adv.title,
      description: adv.description,
      scheduledDate: adv.scheduledDate,
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `families/${familyId}/adventures/${adv.id}`);
  }
}

export async function deleteAdventure(familyId: string, advId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'families', familyId, 'adventures', advId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `families/${familyId}/adventures/${advId}`);
  }
}

// --- Family Commitments ---
export async function createCommitment(
  familyId: string,
  ownerId: string,
  input: {
    childId: string;
    title: string;
    promisedBy: 'parent' | 'child';
    dueDate: string;
    note: string;
  }
): Promise<void> {
  const commId = makeId('com');
  try {
    await setDoc(doc(db, 'families', familyId, 'commitments', commId), {
      ownerId,
      childId: input.childId,
      title: clampStr(input.title, 100),
      promisedBy: input.promisedBy,
      dueDate: input.dueDate || addDaysIso(todayIso(), 3),
      status: 'active',
      note: clampStr(input.note, 220),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `families/${familyId}/commitments/${commId}`);
  }
}

export async function updateCommitmentStatus(
  familyId: string,
  comm: Commitment,
  status: CommitmentStatus,
  note?: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'families', familyId, 'commitments', comm.id), {
      title: comm.title,
      dueDate: comm.dueDate,
      status,
      note: clampStr(note !== undefined ? note : comm.note, 220),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `families/${familyId}/commitments/${comm.id}`);
  }
}

export async function deleteCommitment(familyId: string, commId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'families', familyId, 'commitments', commId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `families/${familyId}/commitments/${commId}`);
  }
}

// --- Fairness Concerns (Gummy Judge) ---
export async function createConcern(
  familyId: string,
  ownerId: string,
  input: {
    childId: string;
    kind: ConcernKind;
    title: string;
    details: string;
  }
): Promise<void> {
  const concernId = makeId('con');
  try {
    await setDoc(doc(db, 'families', familyId, 'concerns', concernId), {
      ownerId,
      childId: input.childId,
      kind: input.kind,
      title: clampStr(input.title, 100),
      details: clampStr(input.details, 400),
      status: 'open',
      resolutionNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `families/${familyId}/concerns/${concernId}`);
  }
}

export async function updateConcernStatus(
  familyId: string,
  concern: FairnessConcern,
  status: ConcernStatus,
  resolutionNote: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'families', familyId, 'concerns', concern.id), {
      status,
      resolutionNote: clampStr(resolutionNote, 300),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `families/${familyId}/concerns/${concern.id}`);
  }
}

// --- Gummy Goodness Events ---
export async function recordGoodnessEvent(
  familyId: string,
  ownerId: string,
  child: ChildProfile,
  input: {
    category: GoodnessCategory;
    delta: number;
    title: string;
    note: string;
  }
): Promise<number> {
  const cleanDelta = clampInt(input.delta, -20, 20);
  const newScore = clampInt(child.goodnessScore + cleanDelta, 0, 100);
  const batch = writeBatch(db);
  batch.update(doc(db, 'families', familyId, 'children', child.id), {
    goodnessScore: newScore,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'families', familyId, 'goodnessEvents', makeId('ge')), {
    ownerId,
    childId: child.id,
    category: input.category,
    delta: cleanDelta,
    scoreAfter: newScore,
    title: clampStr(input.title, 100),
    note: clampStr(input.note, 200),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
    return newScore;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `families/${familyId}/goodnessEvents`);
  }
}
