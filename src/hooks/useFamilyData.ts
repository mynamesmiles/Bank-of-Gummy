import { useEffect, useState } from 'react';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { safeTimestampMs } from '../lib/dates';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  Adventure,
  ChildProfile,
  CoinTransaction,
  Commitment,
  FairnessConcern,
  Family,
  GoodnessEvent,
  GummyJob,
  MiniBill,
  ShopItem,
  ShopRequest,
  StarSaving,
} from '../types';

export interface HouseholdState {
  families: Family[];
  activeFamily: Family | null;
  children: ChildProfile[];
  transactions: CoinTransaction[];
  jobs: GummyJob[];
  bills: MiniBill[];
  savings: StarSaving[];
  shopItems: ShopItem[];
  shopRequests: ShopRequest[];
  adventures: Adventure[];
  commitments: Commitment[];
  concerns: FairnessConcern[];
  goodnessEvents: GoodnessEvent[];
  loadingFamilies: boolean;
  loadingData: boolean;
}

export function useFamilyData(authReady: boolean, uid: string | null): HouseholdState {
  const [families, setFamilies] = useState<Family[]>([]);
  const [loadingFamilies, setLoadingFamilies] = useState(true);
  const [loadingData, setLoadingData] = useState(false);

  const [children, setChildren] = useState<ChildProfile[]>([]);
  const [transactions, setTransactions] = useState<CoinTransaction[]>([]);
  const [jobs, setJobs] = useState<GummyJob[]>([]);
  const [bills, setBills] = useState<MiniBill[]>([]);
  const [savings, setSavings] = useState<StarSaving[]>([]);
  const [shopItems, setShopItems] = useState<ShopItem[]>([]);
  const [shopRequests, setShopRequests] = useState<ShopRequest[]>([]);
  const [adventures, setAdventures] = useState<Adventure[]>([]);
  const [commitments, setCommitments] = useState<Commitment[]>([]);
  const [concerns, setConcerns] = useState<FairnessConcern[]>([]);
  const [goodnessEvents, setGoodnessEvents] = useState<GoodnessEvent[]>([]);

  // 1. Discover user's family
  useEffect(() => {
    if (!authReady) return;
    if (!uid) {
      setFamilies([]);
      setLoadingFamilies(false);
      return;
    }
    setLoadingFamilies(true);
    const path = 'families';
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(5));
    const unsub = onSnapshot(
      q,
      { includeMetadataChanges: true },
      (snap) => {
        if (snap.metadata.hasPendingWrites && snap.docs.some((d) => d.metadata.hasPendingWrites)) {
          return;
        }
        const list = snap.docs
          .filter((d) => !d.metadata.hasPendingWrites)
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Family, 'id'>) }))
          .sort((a, b) => safeTimestampMs(b.createdAt) - safeTimestampMs(a.createdAt));
        setFamilies(list);
        setLoadingFamilies(false);
      },
      (err) => {
        setLoadingFamilies(false);
        handleFirestoreError(err, OperationType.LIST, path);
      }
    );
    return unsub;
  }, [authReady, uid]);

  const activeFamily = families[0] || null;
  const familyId = activeFamily?.id || null;

  // 2. Subscribe to active family's bounded collections
  useEffect(() => {
    if (!authReady || !uid || !familyId) {
      setChildren([]);
      setTransactions([]);
      setJobs([]);
      setBills([]);
      setSavings([]);
      setShopItems([]);
      setShopRequests([]);
      setAdventures([]);
      setCommitments([]);
      setConcerns([]);
      setGoodnessEvents([]);
      setLoadingData(false);
      return;
    }

    setLoadingData(true);
    let readyCount = 0;
    const total = 11;
    const markReady = () => {
      readyCount += 1;
      if (readyCount >= total) setLoadingData(false);
    };

    const sub = <T extends { id: string }>(
      subName: string,
      maxDocs: number,
      setter: (items: T[]) => void,
      sorter?: (a: T, b: T) => number
    ) => {
      const path = `families/${familyId}/${subName}`;
      const q = query(collection(db, path), where('ownerId', '==', uid), limit(maxDocs));
      return onSnapshot(
        q,
        (snap) => {
          const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<T, 'id'>) } as T));
          setter(sorter ? rows.sort(sorter) : rows);
          markReady();
        },
        (err) => {
          markReady();
          handleFirestoreError(err, OperationType.LIST, path);
        }
      );
    };

    const unsubs = [
      sub<ChildProfile>('children', 16, setChildren, (a, b) => a.name.localeCompare(b.name)),
      sub<CoinTransaction>(
        'transactions',
        120,
        setTransactions,
        (a, b) => safeTimestampMs(b.createdAt) - safeTimestampMs(a.createdAt)
      ),
      sub<GummyJob>('jobs', 80, setJobs, (a, b) => a.dueDate.localeCompare(b.dueDate)),
      sub<MiniBill>('bills', 50, setBills, (a, b) => a.nextDueDate.localeCompare(b.nextDueDate)),
      sub<StarSaving>(
        'savings',
        60,
        setSavings,
        (a, b) => a.maturesDate.localeCompare(b.maturesDate)
      ),
      sub<ShopItem>('shopItems', 60, setShopItems, (a, b) => a.basePriceCoins - b.basePriceCoins),
      sub<ShopRequest>(
        'shopRequests',
        80,
        setShopRequests,
        (a, b) => safeTimestampMs(b.createdAt) - safeTimestampMs(a.createdAt)
      ),
      sub<Adventure>(
        'adventures',
        40,
        setAdventures,
        (a, b) => a.scheduledDate.localeCompare(b.scheduledDate)
      ),
      sub<Commitment>(
        'commitments',
        60,
        setCommitments,
        (a, b) => a.dueDate.localeCompare(b.dueDate)
      ),
      sub<FairnessConcern>(
        'concerns',
        60,
        setConcerns,
        (a, b) => safeTimestampMs(b.createdAt) - safeTimestampMs(a.createdAt)
      ),
      sub<GoodnessEvent>(
        'goodnessEvents',
        80,
        setGoodnessEvents,
        (a, b) => safeTimestampMs(b.createdAt) - safeTimestampMs(a.createdAt)
      ),
    ];

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, uid, familyId]);

  return {
    families,
    activeFamily,
    children,
    transactions,
    jobs,
    bills,
    savings,
    shopItems,
    shopRequests,
    adventures,
    commitments,
    concerns,
    goodnessEvents,
    loadingFamilies,
    loadingData,
  };
}
