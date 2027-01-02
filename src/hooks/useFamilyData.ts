import { useEffect, useState } from 'react';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { safeTimestampMs } from '../lib/dates';
import { db } from '../lib/firebase';
import { compareTransactionsNewestFirst } from '../lib/ledgerLogic';
import {
  Adventure,
  ChildProfile,
  CoinTransaction,
  Commitment,
  FairnessConcern,
  Family,
  GoodnessEvent,
  GummyJob,
  HeroEvent,
  MiniBill,
  PinCredential,
  ShopItem,
  ShopRequest,
  StarSaving,
} from '../types';

export interface HouseholdState {
  families: Family[];
  activeFamily: Family | null;
  children: ChildProfile[];
  pinCredentials: PinCredential[];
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
  heroEvents: HeroEvent[];
  loadingFamilies: boolean;
  loadingData: boolean;
  dataError: string | null;
}

export function useFamilyData(authReady: boolean, uid: string | null): HouseholdState {
  const [families, setFamilies] = useState<Family[]>([]);
  const [loadingFamilies, setLoadingFamilies] = useState(true);
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const [children, setChildren] = useState<ChildProfile[]>([]);
  const [pinCredentials, setPinCredentials] = useState<PinCredential[]>([]);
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
  const [heroEvents, setHeroEvents] = useState<HeroEvent[]>([]);

  // 1. Discover user's family
  useEffect(() => {
    if (!authReady) return;
    if (!uid) {
      setFamilies([]);
      setDataError(null);
      setLoadingFamilies(false);
      return;
    }
    setLoadingFamilies(true);
    setDataError(null);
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
        console.error('Firestore listener failed:', path, err);
        setDataError('Could not load your family right now. Please check your connection and try again.');
        setLoadingFamilies(false);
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
      setPinCredentials([]);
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
      setHeroEvents([]);
      setLoadingData(false);
      return;
    }

    setLoadingData(true);
    setDataError(null);
    let readyCount = 0;
    const total = 13;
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
          console.error('Firestore listener failed:', path, err);
          setDataError(`Could not sync ${subName}. Some data may be temporarily unavailable.`);
          markReady();
        }
      );
    };

    const unsubs = [
      sub<ChildProfile>('children', 16, setChildren, (a, b) => a.name.localeCompare(b.name)),
      sub<PinCredential>('pinCredentials', 20, setPinCredentials),
      sub<CoinTransaction>(
        'transactions',
        120,
        setTransactions,
        compareTransactionsNewestFirst
      ),
      sub<GummyJob>('jobs', 150, setJobs, (a, b) =>
        (a.occurrenceDate || a.dueDate || '9999-12-31').localeCompare(
          b.occurrenceDate || b.dueDate || '9999-12-31'
        )
      ),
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
      sub<HeroEvent>(
        'heroEvents',
        120,
        setHeroEvents,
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
    pinCredentials,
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
    heroEvents,
    loadingFamilies,
    loadingData,
    dataError,
  };
}
