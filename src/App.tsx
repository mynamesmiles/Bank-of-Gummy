import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, reauthenticateWithPopup, signInWithPopup, signOut, User } from 'firebase/auth';
import {
  AlertCircle,
  Briefcase,
  Check,
  Home,
  Landmark,
  Lock,
  Scale,
  Settings,
  ShoppingBag,
} from 'lucide-react';
import { BackupExportCard } from './components/BackupExportCard';
import { BankerHub } from './components/BankerHub';
import { ChildOverview } from './components/ChildOverview';
import { DeviceSetupCard } from './components/DeviceSetupCard';
import { FamilyOnboarding } from './components/FamilyOnboarding';
import { JudgeHub } from './components/JudgeHub';
import { ParentConsole } from './components/ParentConsole';
import { PinPadModal } from './components/PinPadModal';
import { ShopkeeperHub } from './components/ShopkeeperHub';
import { BottomNavBar, BottomNavItem, GummyCard } from './components/ui';
import { WelcomeLanding } from './components/WelcomeLanding';
import { useFamilyData } from './hooks/useFamilyData';
import { loadAllTransactions, setParentPin, verifyPinAttempt } from './lib/bankService';
import {
  DEFAULT_INACTIVITY_MINUTES,
  loadDevicePreferences,
  saveDevicePreferences,
} from './lib/devicePrefs';
import { auth, googleProvider } from './lib/firebase';
import { compareTransactionsNewestFirst } from './lib/ledgerLogic';
import { isValidPinFormat, MIN_PIN_LENGTH, sanitizePinInput } from './lib/pinCrypto';
import { getActiveFamilyParents } from './lib/stage4to7Logic';
import {
  ActiveTab,
  CoinTransaction,
  DevicePreferences,
  DeviceRole,
  ParentSection,
  SessionMode,
} from './types';

type PinTarget = null | { type: 'parent'; parentId: string } | { type: 'child'; childId: string };

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('home');
  const [parentSection, setParentSection] = useState<ParentSection>('decisions');
  const [selectedChildId, setSelectedChildId] = useState<string | null>(null);
  const [sessionMode, setSessionMode] = useState<SessionMode>('locked');
  const [activeParentId, setActiveParentId] = useState<string>('parent');
  const [activeParentName, setActiveParentName] = useState<string>('');
  const [pinTarget, setPinTarget] = useState<PinTarget>(null);
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [reauthBusy, setReauthBusy] = useState(false);
  const [showGoogleRecoveryReset, setShowGoogleRecoveryReset] = useState(false);
  const [setupPin, setSetupPin] = useState('');
  const [setupPinConfirm, setSetupPinConfirm] = useState('');
  const [setupPinError, setSetupPinError] = useState<string | null>(null);
  const [setupPinBusy, setSetupPinBusy] = useState(false);
  const [devicePrefs, setDevicePrefs] = useState<DevicePreferences>({
    deviceRole: 'unset',
    preferredChildId: null,
    updatedAt: 0,
  });
  const [notice, setNotice] = useState<string | null>(null);
  const [olderTransactions, setOlderTransactions] = useState<CoinTransaction[]>([]);
  const [olderLoaded, setOlderLoaded] = useState(false);
  const [loadingOlderTx, setLoadingOlderTx] = useState(false);

  const lastActivityRef = useRef<number>(Date.now());
  const initializedFamilyIdRef = useRef<string | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const data = useFamilyData(authReady, user?.uid || null);
  const family = data.activeFamily;
  const activeChildren = data.children.filter((c) => c.status !== 'archived');
  const activeParents = family ? getActiveFamilyParents(family) : [];
  const defaultParent = activeParents[0] || { id: 'parent', displayName: family?.parentDisplayName || 'Parent', status: 'active' as const };
  const parentCred = data.pinCredentials.find((c) => c.id === 'parent') || null;
  const credMap = new Map(data.pinCredentials.map((c) => [c.id, c]));

  // Load local device role when family loads or switches
  useEffect(() => {
    if (!family) {
      initializedFamilyIdRef.current = null;
      setSessionMode('locked');
      setPinTarget(null);
      return;
    }
    if (initializedFamilyIdRef.current === family.id) return;
    initializedFamilyIdRef.current = family.id;
    const loaded = loadDevicePreferences(family.id);
    setDevicePrefs(loaded);
    setSessionMode('locked');
    const firstParent = getActiveFamilyParents(family)[0] || { id: 'parent', displayName: family.parentDisplayName };
    setActiveParentId(firstParent.id);
    setActiveParentName(firstParent.displayName);
    setPinTarget(loaded.deviceRole === 'parent' ? { type: 'parent', parentId: firstParent.id } : null);
    setPinError(null);
    setShowGoogleRecoveryReset(false);
    setActiveTab(loaded.deviceRole === 'parent' ? 'parent' : 'home');
    setParentSection('decisions');
    setOlderTransactions([]);
    setOlderLoaded(false);
  }, [family]);

  const mergedTransactions = useMemo(() => {
    if (olderTransactions.length === 0) return data.transactions;
    const byId = new Map<string, CoinTransaction>();
    for (const tx of olderTransactions) byId.set(tx.id, tx);
    for (const tx of data.transactions) byId.set(tx.id, tx);
    return Array.from(byId.values()).sort(compareTransactionsNewestFirst);
  }, [data.transactions, olderTransactions]);

  const handleLoadOlderTransactions = useCallback(async () => {
    if (!family || !user) return;
    setLoadingOlderTx(true);
    try {
      const res = await loadAllTransactions(family.id, user.uid, 500);
      setOlderTransactions(res.transactions);
      setOlderLoaded(true);
      if (res.transactions.length > data.transactions.length) {
        setNotice(`Loaded ${res.transactions.length} transactions from history.`);
      } else {
        setNotice('All available transactions are already shown.');
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not load older transactions.');
    } finally {
      setLoadingOlderTx(false);
    }
  }, [family, user, data.transactions.length]);

  const hasOlderTransactions = data.transactions.length >= 120 && !olderLoaded;

  // Keep selected child valid within active children
  useEffect(() => {
    if (activeChildren.length === 0) {
      setSelectedChildId(null);
    } else if (selectedChildId && !activeChildren.some((c) => c.id === selectedChildId)) {
      setSelectedChildId(activeChildren[0].id);
      if (sessionMode === 'child') {
        setSessionMode('locked');
      }
    }
  }, [activeChildren, selectedChildId, sessionMode]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 4500);
    return () => window.clearTimeout(t);
  }, [notice]);

  const lockParentMode = useCallback((showMessage = false) => {
    setSessionMode('locked');
    setPinTarget({ type: 'parent', parentId: defaultParent.id });
    setPinError(null);
    setShowGoogleRecoveryReset(false);
    if (showMessage) {
      setNotice('Parent Mode locked for safety. Unfinished drafts are saved for this session.');
    }
  }, [defaultParent.id]);

  // Inactivity locking for Parent Mode (incl. mobile visibilitychange / pageshow)
  useEffect(() => {
    if (sessionMode !== 'parent' || !family) return;
    const timeoutMs = (family.inactivityTimeoutMinutes || DEFAULT_INACTIVITY_MINUTES) * 60 * 1000;
    lastActivityRef.current = Date.now();

    const bumpActivity = () => {
      lastActivityRef.current = Date.now();
    };
    const checkIdle = () => {
      if (Date.now() - lastActivityRef.current >= timeoutMs) {
        lockParentMode(true);
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkIdle();
      }
    };

    const events: (keyof WindowEventMap)[] = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
    events.forEach((ev) => window.addEventListener(ev, bumpActivity, { passive: true }));
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pageshow', checkIdle);
    const interval = window.setInterval(checkIdle, 15000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, bumpActivity));
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pageshow', checkIdle);
      window.clearInterval(interval);
    };
  }, [sessionMode, family, lockParentMode]);

  const handleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in was cancelled or blocked.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    setSessionMode('locked');
    setPinTarget(null);
    setSelectedChildId(null);
    setActiveTab('home');
    await signOut(auth);
  };

  const handleSaveDevicePrefs = (prefs: {
    deviceRole: Exclude<DeviceRole, 'unset'>;
    preferredChildId: string | null;
  }) => {
    if (!family) return;
    const next = saveDevicePreferences(family.id, prefs);
    setDevicePrefs(next);
    if (sessionMode !== 'parent') {
      setSessionMode('locked');
      setPinTarget(prefs.deviceRole === 'parent' ? { type: 'parent', parentId: defaultParent.id } : null);
      setActiveTab(prefs.deviceRole === 'parent' ? 'parent' : 'home');
    }
  };

  const handleGoogleReauthForPin = async (): Promise<boolean> => {
    if (!user) return false;
    setReauthBusy(true);
    setPinError(null);
    try {
      await reauthenticateWithPopup(user, googleProvider);
      return true;
    } catch (err) {
      const msg =
        err instanceof Error && err.message.includes('popup')
          ? 'Google sign-in popup was blocked. Please allow popups for this site and try again.'
          : 'Google verification was cancelled or failed. Please try again.';
      setPinError(msg);
      return false;
    } finally {
      setReauthBusy(false);
    }
  };

  const handleLegacyOrRecoveryPinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!family || !user) return;
    if (!isValidPinFormat(setupPin)) {
      setSetupPinError(`Please enter ${MIN_PIN_LENGTH} to 12 digits (numbers only).`);
      return;
    }
    if (setupPin !== setupPinConfirm) {
      setSetupPinError('The two PIN entries do not match.');
      return;
    }
    setSetupPinBusy(true);
    setSetupPinError(null);
    try {
      await setParentPin(family.id, user.uid, setupPin, Boolean(family.parentPin));
      setSetupPin('');
      setSetupPinConfirm('');
      setShowGoogleRecoveryReset(false);
      setSessionMode('parent');
      setPinTarget(null);
      setActiveTab('parent');
      lastActivityRef.current = Date.now();
      setNotice('Parent PIN saved as a salted hash.');
    } catch (err) {
      setSetupPinError(err instanceof Error ? err.message : 'Could not save Parent PIN.');
    } finally {
      setSetupPinBusy(false);
    }
  };

  const handleVerifyPin = async (attemptPin: string) => {
    if (!family || !pinTarget) return;
    const cred =
      pinTarget.type === 'parent'
        ? credMap.get(pinTarget.parentId) || parentCred
        : credMap.get(pinTarget.childId) || null;
    if (!cred) {
      setPinError('No PIN has been set yet. Ask a parent to set one in Parent Mode.');
      return;
    }
    setPinBusy(true);
    setPinError(null);
    try {
      const res = await verifyPinAttempt(family.id, cred, attemptPin);
      if (res.ok) {
        if (pinTarget.type === 'parent') {
          const matchedParent = activeParents.find((p) => p.id === pinTarget.parentId) || defaultParent;
          setActiveParentId(matchedParent.id);
          setActiveParentName(matchedParent.displayName);
          setSessionMode('parent');
          setActiveTab('parent');
          setParentSection('decisions');
          lastActivityRef.current = Date.now();
        } else {
          setSelectedChildId(pinTarget.childId);
          setSessionMode('child');
          setActiveTab('home');
        }
        setPinTarget(null);
      } else if (res.remainingLockSeconds > 0) {
        setPinError(null);
      } else {
        setPinError('That PIN did not match.');
      }
    } catch (err) {
      setPinError(err instanceof Error ? err.message : 'Could not verify PIN right now.');
    } finally {
      setPinBusy(false);
    }
  };

  const handleNavClick = (tab: ActiveTab) => {
    if (tab === 'parent') {
      if (sessionMode === 'parent') {
        setActiveTab('parent');
      } else {
        setPinError(null);
        setShowGoogleRecoveryReset(false);
        setPinTarget({ type: 'parent', parentId: defaultParent.id });
      }
      return;
    }
    if (sessionMode === 'locked') {
      setPinTarget(null);
      return;
    }
    if (sessionMode === 'parent' && !selectedChildId && activeChildren.length > 0) {
      setSelectedChildId(activeChildren[0].id);
    }
    setActiveTab(tab);
  };

  const handleRequestChildSwitch = (childId: string) => {
    if (sessionMode === 'parent') {
      setSelectedChildId(childId);
      return;
    }
    if (sessionMode === 'child' && selectedChildId === childId) return;
    setPinError(null);
    setPinTarget({ type: 'child', childId });
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F9F8F5] flex items-center justify-center p-6">
        <p className="font-display text-xl text-[#5B615C]">Opening The Bank of Gummy...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <WelcomeLanding onSignIn={handleSignIn} signingIn={signingIn} error={authError} />
    );
  }

  if (data.loadingFamilies) {
    return (
      <div className="min-h-screen bg-[#F9F8F5] flex items-center justify-center p-6">
        <p className="font-display text-xl text-[#5B615C]">Loading your family branch...</p>
      </div>
    );
  }

  if (!family) {
    return (
      <FamilyOnboarding
        uid={user.uid}
        defaultParentName={user.displayName?.split(' ')[0] || 'Parent'}
        onSignOut={handleSignOut}
      />
    );
  }

  const activeChild = activeChildren.find((c) => c.id === selectedChildId) || null;
  const waitingCount =
    data.jobs.filter((j) => j.status === 'submitted' && (j.seriesState || 'active') !== 'archived').length +
    data.shopRequests.filter((r) => r.status === 'pending').length +
    data.concerns.filter((c) => c.status !== 'resolved').length +
    (family.weeklyAdventureOffer?.status === 'child_chosen' ? 1 : 0);

  const needsLegacyParentPinSetup = !data.loadingData && !parentCred;
  const needsDeviceRoleSetup = !data.loadingData && parentCred && devicePrefs.deviceRole === 'unset';
  const showPinGate =
    !data.loadingData &&
    Boolean(parentCred) &&
    !needsDeviceRoleSetup &&
    (pinTarget !== null || sessionMode === 'locked');

  const showNavigation =
    !needsLegacyParentPinSetup &&
    !needsDeviceRoleSetup &&
    !showPinGate &&
    sessionMode !== 'locked';

  const childNavItems: BottomNavItem<ActiveTab>[] = [
    {
      key: 'home',
      label: 'Home',
      icon: <Home className="w-5 h-5" aria-hidden="true" />,
      active: activeTab === 'home',
      tone: 'banker',
    },
    {
      key: 'jobs',
      label: 'Jobs',
      icon: <Briefcase className="w-5 h-5" aria-hidden="true" />,
      active: activeTab === 'jobs',
      tone: 'banker',
    },
    {
      key: 'banker',
      label: 'Banker',
      icon: <Landmark className="w-5 h-5" aria-hidden="true" />,
      active: activeTab === 'banker',
      tone: 'banker',
    },
    {
      key: 'shopkeeper',
      label: 'Shop',
      icon: <ShoppingBag className="w-5 h-5" aria-hidden="true" />,
      active: activeTab === 'shopkeeper',
      tone: 'shop',
    },
    {
      key: 'judge',
      label: 'Judge',
      icon: <Scale className="w-5 h-5" aria-hidden="true" />,
      active: activeTab === 'judge',
      tone: 'judge',
    },
  ];

  const parentNavItems: BottomNavItem<Exclude<ParentSection, 'family'>>[] = [
    {
      key: 'decisions',
      label: 'Home',
      icon: <Home className="w-5 h-5" aria-hidden="true" />,
      active: activeTab === 'parent' && parentSection === 'decisions',
      tone: 'banker',
      badgeCount: waitingCount,
    },
    {
      key: 'ledger',
      label: 'Banker',
      icon: <Landmark className="w-5 h-5" aria-hidden="true" />,
      active: activeTab === 'parent' && parentSection === 'ledger',
      tone: 'banker',
    },
    {
      key: 'jobs',
      label: 'Jobs',
      icon: <Briefcase className="w-5 h-5" aria-hidden="true" />,
      active: activeTab === 'parent' && parentSection === 'jobs',
      tone: 'banker',
    },
    {
      key: 'shop',
      label: 'Shop',
      icon: <ShoppingBag className="w-5 h-5" aria-hidden="true" />,
      active: activeTab === 'parent' && parentSection === 'shop',
      tone: 'shop',
    },
    {
      key: 'goodness',
      label: 'Judge',
      icon: <Scale className="w-5 h-5" aria-hidden="true" />,
      active: activeTab === 'parent' && parentSection === 'goodness',
      tone: 'judge',
    },
  ];

  const renderMainHeader = () => (
    <header className="sticky top-0 z-20 bg-[#F9F8F5]/95 backdrop-blur border-b border-[#E5E1D8]">
      <div className="max-w-5xl mx-auto px-4 h-14 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            if (sessionMode === 'parent') {
              setActiveTab('parent');
              setParentSection('decisions');
            } else {
              handleNavClick('home');
            }
          }}
          className="font-display text-base sm:text-lg font-semibold tracking-tight text-[#1F2320] whitespace-nowrap shrink-0 cursor-pointer min-h-[44px] flex items-center"
        >
          The Bank of Gummy
        </button>

        <div className="flex items-center gap-2 shrink-0">
          {showNavigation && sessionMode === 'parent' && (
            <button
              type="button"
              aria-label="Family settings"
              title="Family settings"
              onClick={() => {
                setActiveTab('parent');
                setParentSection('family');
              }}
              className={`w-11 h-11 rounded-xl border flex items-center justify-center cursor-pointer ${
                activeTab === 'parent' && parentSection === 'family'
                  ? 'bg-[#E6F2F1] border-[#0F5E59] text-[#0F5E59]'
                  : 'bg-white border-[#E5E1D8] text-[#5B615C] hover:text-[#1F2320]'
              }`}
            >
              <Settings className="w-5 h-5" aria-hidden="true" />
            </button>
          )}

          {sessionMode !== 'locked' && !needsLegacyParentPinSetup && !needsDeviceRoleSetup && (
            <button
              type="button"
              onClick={() => {
                setSessionMode('locked');
                setPinTarget(devicePrefs.deviceRole === 'parent' ? { type: 'parent', parentId: defaultParent.id } : null);
                setPinError(null);
              }}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-xl border border-[#E5E1D8] bg-white text-xs font-semibold text-[#5B615C] hover:text-[#1F2320] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Lock</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleSignOut}
            className="min-h-[44px] px-3 rounded-xl border border-[#E5E1D8] bg-white text-xs font-semibold text-[#5B615C] hover:text-[#1F2320] whitespace-nowrap shrink-0 cursor-pointer"
          >
            Sign out
          </button>
        </div>
      </div>
    </header>
  );

  // Target credential info for PinPadModal
  const activePinCred =
    pinTarget?.type === 'parent'
      ? credMap.get(pinTarget.parentId) || parentCred
      : pinTarget?.type === 'child'
        ? credMap.get(pinTarget.childId) || null
        : null;
  const targetParentProfile =
    pinTarget?.type === 'parent'
      ? activeParents.find((p) => p.id === pinTarget.parentId) || defaultParent
      : null;
  const activePinLockMs =
    activePinCred?.lockedUntil && typeof activePinCred.lockedUntil.toMillis === 'function'
      ? activePinCred.lockedUntil.toMillis()
      : null;
  const targetChildProfile =
    pinTarget?.type === 'child' ? activeChildren.find((c) => c.id === pinTarget.childId) || null : null;

  return (
    <div className="min-h-screen bg-[#F9F8F5] text-[#1F2320] flex flex-col">
      {renderMainHeader()}

      <main className={`flex-1 max-w-5xl w-full mx-auto px-4 py-6 space-y-6 ${showNavigation ? 'pb-24' : ''}`}>
        {data.dataError && (
          <div
            role="alert"
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#FCECEE] border border-[#B8424D]/25 text-sm text-[#B8424D]"
          >
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{data.dataError}</span>
          </div>
        )}

        {notice && (
          <div
            role="status"
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#E7F3EE] border border-[#1B6F50]/20 text-sm text-[#13523B]"
          >
            <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{notice}</span>
          </div>
        )}

        {data.loadingData ? (
          <div className="py-20 text-center">
            <p className="font-display text-xl text-[#5B615C]">Syncing {family.name}...</p>
          </div>
        ) : needsLegacyParentPinSetup ? (
          /* Non-destructive first-time hashed PIN setup for pre-Step-1 families */
          <div className="max-w-xl mx-auto space-y-6">
            <form
              onSubmit={handleLegacyOrRecoveryPinSubmit}
              className="bg-white border border-[#E5E1D8] rounded-2xl p-6 sm:p-8 space-y-4"
            >
              <div>
                <h1 className="font-display text-2xl font-semibold text-[#1F2320]">
                  Set up your Parent PIN
                </h1>
                <p className="text-sm text-[#5B615C] mt-1">
                  To protect Parent Mode on shared family devices, choose a new 6–12 digit Parent PIN. It is stored only as a salted hash. None of your existing family records will be deleted.
                </p>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="block text-xs font-medium text-[#5B615C] mb-1">New Parent PIN</span>
                  <input
                    type="password"
                    inputMode="numeric"
                    autoComplete="new-password"
                    value={setupPin}
                    onChange={(e) => setSetupPin(sanitizePinInput(e.target.value))}
                    placeholder="6–12 digits"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4CEC2] text-sm font-mono tracking-widest"
                  />
                </label>
                <label className="block">
                  <span className="block text-xs font-medium text-[#5B615C] mb-1">Confirm PIN</span>
                  <input
                    type="password"
                    inputMode="numeric"
                    autoComplete="new-password"
                    value={setupPinConfirm}
                    onChange={(e) => setSetupPinConfirm(sanitizePinInput(e.target.value))}
                    placeholder="Repeat PIN"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4CEC2] text-sm font-mono tracking-widest"
                  />
                </label>
              </div>
              {setupPinError && (
                <p className="text-xs text-[#B8424D]" role="alert">
                  {setupPinError}
                </p>
              )}
              <button
                type="submit"
                disabled={setupPinBusy}
                className="w-full px-4 py-2.5 rounded-lg bg-[#1B6F50] text-white text-sm font-semibold hover:bg-[#13523B] disabled:opacity-60 cursor-pointer"
              >
                {setupPinBusy ? 'Saving...' : 'Save Parent PIN & continue'}
              </button>
            </form>
            <BackupExportCard familyId={family.id} ownerId={user.uid} onNotice={setNotice} />
          </div>
        ) : needsDeviceRoleSetup ? (
          <DeviceSetupCard
            childrenList={data.children}
            initialPrefs={devicePrefs}
            mode="onboarding"
            onSave={handleSaveDevicePrefs}
          />
        ) : showPinGate ? (
          showGoogleRecoveryReset ? (
            <form
              onSubmit={handleLegacyOrRecoveryPinSubmit}
              className="max-w-sm mx-auto bg-white border border-[#E5E1D8] rounded-2xl p-6 sm:p-7 space-y-4"
            >
              <div>
                <h1 className="font-display text-2xl font-semibold text-[#1F2320]">
                  Reset Parent PIN
                </h1>
                <p className="text-sm text-[#5B615C] mt-1">
                  Google verification confirmed. Choose a new 6–12 digit Parent PIN.
                </p>
              </div>
              <label className="block">
                <span className="block text-xs font-medium text-[#5B615C] mb-1">New Parent PIN</span>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  value={setupPin}
                  onChange={(e) => setSetupPin(sanitizePinInput(e.target.value))}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4CEC2] text-sm font-mono tracking-widest"
                />
              </label>
              <label className="block">
                <span className="block text-xs font-medium text-[#5B615C] mb-1">Confirm PIN</span>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  value={setupPinConfirm}
                  onChange={(e) => setSetupPinConfirm(sanitizePinInput(e.target.value))}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4CEC2] text-sm font-mono tracking-widest"
                />
              </label>
              {setupPinError && (
                <p className="text-xs text-[#B8424D]" role="alert">
                  {setupPinError}
                </p>
              )}
              <button
                type="submit"
                disabled={setupPinBusy}
                className="w-full px-4 py-2.5 rounded-lg bg-[#1B6F50] text-white text-sm font-semibold hover:bg-[#13523B] cursor-pointer"
              >
                {setupPinBusy ? 'Saving...' : 'Save new Parent PIN'}
              </button>
              <button
                type="button"
                onClick={() => setShowGoogleRecoveryReset(false)}
                className="w-full text-xs text-[#5B615C] hover:text-[#1F2320] cursor-pointer"
              >
                Cancel
              </button>
            </form>
          ) : pinTarget?.type === 'parent' ? (
            <PinPadModal
              title={activeParents.length > 1 && targetParentProfile ? `${targetParentProfile.displayName}` : 'Parent Mode'}
              cardHolderName={targetParentProfile?.displayName || family.parentDisplayName}
              subtitle={`Enter Parent PIN · ${family.name}`}
              submitLabel="Enter Parent Mode"
              accentColor="emerald"
              lockedUntilMs={activePinLockMs}
              failedAttempts={activePinCred?.failedAttempts || 0}
              error={pinError}
              busy={pinBusy}
              onSubmit={handleVerifyPin}
              secondaryAction={{
                label: reauthBusy ? 'Verifying with Google...' : 'Forgot Parent PIN? Verify with Google',
                disabled: reauthBusy,
                onClick: () => {
                  void handleGoogleReauthForPin().then((ok) => {
                    if (ok) {
                      setSetupPin('');
                      setSetupPinConfirm('');
                      setSetupPinError(null);
                      setShowGoogleRecoveryReset(true);
                    }
                  });
                },
              }}
              onCancel={
                sessionMode === 'child' || devicePrefs.deviceRole === 'child'
                  ? () => {
                      setPinTarget(null);
                      setPinError(null);
                    }
                  : undefined
              }
              footnote="Household safeguard for shared devices — not a separate Google account or database role."
            />
          ) : pinTarget?.type === 'child' && targetChildProfile ? (
            credMap.has(targetChildProfile.id) ? (
              <PinPadModal
                title={`Hi, ${targetChildProfile.name}!`}
                cardHolderName={targetChildProfile.name}
                subtitle="Enter your secret child PIN"
                submitLabel="Open my bank"
                accentColor="indigo"
                lockedUntilMs={activePinLockMs}
                failedAttempts={activePinCred?.failedAttempts || 0}
                error={pinError}
                busy={pinBusy}
                onSubmit={handleVerifyPin}
                onCancel={() => {
                  setPinTarget(null);
                  setPinError(null);
                }}
              />
            ) : (
              <section className="max-w-md mx-auto bg-white border border-[#E5E1D8] rounded-2xl p-6 text-center space-y-4">
                <h1 className="font-display text-2xl font-semibold text-[#1F2320]">
                  {targetChildProfile.name} needs a PIN first
                </h1>
                <p className="text-sm text-[#5B615C]">
                  Ask a parent to open Parent Mode and set a 6-digit PIN for {targetChildProfile.name} in Family settings.
                </p>
                <div className="flex flex-col sm:flex-row gap-2 justify-center">
                  <button
                    type="button"
                    onClick={() => setPinTarget(null)}
                    className="min-h-[44px] px-4 rounded-xl border border-[#D4CEC2] text-sm font-medium text-[#5B615C] cursor-pointer"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={() => setPinTarget({ type: 'parent', parentId: defaultParent.id })}
                    className="min-h-[44px] px-4 rounded-xl bg-[#0F5E59] text-white text-sm font-semibold hover:bg-[#0A433F] cursor-pointer"
                  >
                    Parent Mode
                  </button>
                </div>
              </section>
            )
          ) : (
            /* Child Selection Screen */
            <section className="max-w-xl mx-auto py-2 space-y-6">
              <div className="text-center space-y-1">
                <p className="text-xs font-medium text-[#5B615C]">{family.name}</p>
                <h1 className="font-display text-3xl font-semibold text-[#1F2320]">
                  Who is visiting today?
                </h1>
                <p className="text-sm text-[#5B615C]">
                  Pick your Gummy Card and enter your PIN.
                </p>
              </div>

              {activeChildren.length === 0 ? (
                <GummyCard
                  icon={<Lock className="w-5 h-5" />}
                  title="No children set up yet"
                  subtitle="A parent can add child profiles and PINs in Family settings"
                  tone="banker"
                />
              ) : (
                <div className="space-y-2">
                  {activeChildren.map((ch) => {
                    const hasPin = credMap.has(ch.id);
                    return (
                      <GummyCard
                        key={ch.id}
                        icon={
                          <span className="text-base font-bold">
                            {ch.name.charAt(0).toUpperCase()}
                          </span>
                        }
                        title={ch.name}
                        subtitle={hasPin ? 'Tap to enter PIN' : 'Parent PIN setup needed'}
                        statusOrFigure={devicePrefs.preferredChildId === ch.id ? 'Usual' : undefined}
                        tone="judge"
                        onClick={() => handleRequestChildSwitch(ch.id)}
                      />
                    );
                  })}
                </div>
              )}

              <div className="pt-4 border-t border-[#E5E1D8] space-y-2">
                <p className="text-xs text-center text-[#6B716B]">Parents</p>
                <div className="flex flex-wrap justify-center gap-2">
                  {activeParents.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setPinError(null);
                        setShowGoogleRecoveryReset(false);
                        setPinTarget({ type: 'parent', parentId: p.id });
                      }}
                      className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-2xl border border-[#E5E1D8] bg-white text-xs font-semibold text-[#1F2320] hover:bg-[#F3F1EC] cursor-pointer"
                    >
                      <Lock className="w-3.5 h-3.5 text-[#0F5E59]" aria-hidden="true" />
                      {activeParents.length > 1 ? `${p.displayName} (PIN)` : 'Parent Mode (PIN)'}
                    </button>
                  ))}
                </div>
              </div>
            </section>
          )
        ) : (
          <>
            {/* Read-only preview banner when a parent views a child's screens */}
            {activeTab !== 'parent' && sessionMode === 'parent' && activeChild && (
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-[#FDF4E7] border border-[#C98A2B]/35 text-xs text-[#7B4B0B]">
                <span>
                  Previewing <strong>{activeChild.name}</strong>’s view (read-only). Changes are turned off during preview.
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTab('parent')}
                  className="font-semibold underline underline-offset-2 hover:text-[#5B3606] cursor-pointer"
                >
                  Back to Parent Desk
                </button>
              </div>
            )}

            {/* Workspace Toolbar: Child Switcher (read-only preview selector in Parent Mode only) */}
            {activeTab !== 'parent' && activeChildren.length > 0 && sessionMode === 'parent' && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {activeChildren.map((ch) => {
                    const active = activeChild?.id === ch.id;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => handleRequestChildSwitch(ch.id)}
                        className={`inline-flex items-center gap-2 min-h-[44px] px-3 rounded-xl border text-sm whitespace-nowrap shrink-0 cursor-pointer ${
                          active
                            ? 'bg-white border-[#0F5E59] text-[#0F5E59] font-semibold'
                            : 'bg-white border-[#E5E1D8] text-[#5B615C] hover:text-[#1F2320]'
                        }`}
                      >
                        <span>{ch.name}</span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-[#5B615C]">{family.name}</p>
              </div>
            )}

            {/* No children empty state for kid views */}
            {activeTab !== 'parent' && !activeChild ? (
              <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6 text-center max-w-lg mx-auto">
                <h1 className="font-display text-2xl font-semibold mb-2">
                  Welcome to {family.name}
                </h1>
                <p className="text-sm text-[#5B615C] mb-6">
                  Add your first child in Family settings to begin tracking Gummy Coins, Star Savings, Gummy Shop rewards, and Hero Score.
                </p>
                {sessionMode === 'parent' && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('parent');
                      setParentSection('family');
                    }}
                    className="min-h-[44px] px-5 rounded-xl bg-[#0F5E59] text-white text-sm font-semibold hover:bg-[#0A433F] cursor-pointer"
                  >
                    Open Family settings
                  </button>
                )}
              </section>
            ) : (
              <>
                {activeTab === 'home' && activeChild && (
                  <ChildOverview
                    familyId={family.id}
                    currencyName={family.currencyName}
                    heroShopDiscounts={family.heroShopDiscounts}
                    weeklyAdventureOffer={family.weeklyAdventureOffer || null}
                    child={activeChild}
                    jobs={data.jobs}
                    bills={data.bills}
                    savings={data.savings}
                    shopItems={data.shopItems}
                    shopRequests={data.shopRequests}
                    adventures={data.adventures}
                    commitments={data.commitments}
                    concerns={data.concerns}
                    readOnlyPreview={sessionMode === 'parent'}
                    onNavigate={handleNavClick}
                  />
                )}

                {(activeTab === 'jobs' || activeTab === 'banker') && activeChild && (
                  <BankerHub
                    familyId={family.id}
                    ownerId={user.uid}
                    currencyName={family.currencyName}
                    timezone={family.timezone}
                    starOptions={family.starSavingOptions}
                    child={activeChild}
                    jobs={data.jobs}
                    bills={data.bills}
                    savings={data.savings}
                    transactions={mergedTransactions}
                    hasOlderTransactions={hasOlderTransactions}
                    loadingOlderTransactions={loadingOlderTx}
                    onLoadOlderTransactions={handleLoadOlderTransactions}
                    defaultSection={activeTab === 'jobs' ? 'jobs' : 'savings'}
                    readOnlyPreview={sessionMode === 'parent'}
                    onNotice={setNotice}
                  />
                )}

                {activeTab === 'shopkeeper' && activeChild && (
                  <ShopkeeperHub
                    familyId={family.id}
                    ownerId={user.uid}
                    currencyName={family.currencyName}
                    heroShopDiscounts={family.heroShopDiscounts}
                    child={activeChild}
                    shopItems={data.shopItems}
                    shopRequests={data.shopRequests}
                    adventures={data.adventures}
                    weeklyAdventureOffer={family.weeklyAdventureOffer || null}
                    readOnlyPreview={sessionMode === 'parent'}
                    onNotice={setNotice}
                  />
                )}

                {activeTab === 'judge' && activeChild && (
                  <JudgeHub
                    familyId={family.id}
                    ownerId={user.uid}
                    currencyName={family.currencyName}
                    heroShopDiscounts={family.heroShopDiscounts}
                    child={activeChild}
                    commitments={data.commitments}
                    concerns={data.concerns}
                    heroEvents={data.heroEvents}
                    readOnlyPreview={sessionMode === 'parent'}
                    onNotice={setNotice}
                  />
                )}

                {activeTab === 'parent' && sessionMode === 'parent' && (
                  <ParentConsole
                    family={family}
                    ownerId={user.uid}
                    activeParentId={activeParentId}
                    activeParentName={activeParentName || family.parentDisplayName}
                    section={parentSection}
                    onSectionChange={setParentSection}
                    childrenList={data.children}
                    pinCredentials={data.pinCredentials}
                    transactions={mergedTransactions}
                    hasOlderTransactions={hasOlderTransactions}
                    loadingOlderTransactions={loadingOlderTx}
                    onLoadOlderTransactions={handleLoadOlderTransactions}
                    jobs={data.jobs}
                    bills={data.bills}
                    savings={data.savings}
                    shopItems={data.shopItems}
                    shopRequests={data.shopRequests}
                    adventures={data.adventures}
                    commitments={data.commitments}
                    concerns={data.concerns}
                    heroEvents={data.heroEvents}
                    goodnessEvents={data.goodnessEvents}
                    devicePrefs={devicePrefs}
                    onSaveDevicePrefs={handleSaveDevicePrefs}
                    onPreviewChild={(childId) => {
                      setSelectedChildId(childId);
                      setActiveTab('home');
                    }}
                    onLockParent={() => lockParentMode(false)}
                    onGoogleReauthForPin={handleGoogleReauthForPin}
                    onNotice={setNotice}
                  />
                )}
              </>
            )}
          </>
        )}
      </main>

      <footer className={`max-w-5xl w-full mx-auto px-4 py-6 border-t border-[#E5E1D8] flex flex-wrap items-center justify-between gap-2 text-xs text-[#6B716B] ${showNavigation ? 'mb-16' : ''}`}>
        <span>The Bank of Gummy · {family.name}</span>
        <span>A little bank that teaches big lessons.</span>
      </footer>

      {showNavigation && sessionMode === 'parent' && activeTab === 'parent' && (
        <BottomNavBar
          items={parentNavItems}
          onSelect={(sec) => {
            setActiveTab('parent');
            setParentSection(sec);
          }}
          ariaLabel="Parent navigation"
        />
      )}

      {showNavigation && (sessionMode === 'child' || activeTab !== 'parent') && (
        <BottomNavBar
          items={childNavItems}
          onSelect={handleNavClick}
          ariaLabel="Child navigation"
        />
      )}
    </div>
  );
}
