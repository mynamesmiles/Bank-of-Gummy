import { useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { Check } from 'lucide-react';
import { BankerHub } from './components/BankerHub';
import { ChildOverview } from './components/ChildOverview';
import { FamilyOnboarding } from './components/FamilyOnboarding';
import { JudgeHub } from './components/JudgeHub';
import { ParentConsole } from './components/ParentConsole';
import { ShopkeeperHub } from './components/ShopkeeperHub';
import { WelcomeLanding } from './components/WelcomeLanding';
import { useFamilyData } from './hooks/useFamilyData';
import { AVATAR_SWATCHES } from './lib/dates';
import { auth, googleProvider } from './lib/firebase';
import { ActiveTab } from './types';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('home');
  const [selectedChildId, setSelectedChildId] = useState<string | null>(null);
  const [parentUnlocked, setParentUnlocked] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const data = useFamilyData(authReady, user?.uid || null);

  useEffect(() => {
    if (data.children.length === 0) {
      setSelectedChildId(null);
    } else if (!selectedChildId || !data.children.some((c) => c.id === selectedChildId)) {
      setSelectedChildId(data.children[0].id);
    }
  }, [data.children, selectedChildId]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(t);
  }, [notice]);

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
    setParentUnlocked(false);
    setActiveTab('home');
    await signOut(auth);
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

  if (!data.activeFamily) {
    return (
      <FamilyOnboarding
        uid={user.uid}
        defaultParentName={user.displayName?.split(' ')[0] || 'Parent'}
        onSignOut={handleSignOut}
      />
    );
  }

  const family = data.activeFamily;
  const activeChild = data.children.find((c) => c.id === selectedChildId) || null;
  const waitingCount =
    data.jobs.filter((j) => j.status === 'submitted').length +
    data.shopRequests.filter((r) => r.status === 'pending').length +
    data.concerns.filter((c) => c.status !== 'resolved').length;

  const navItems: { key: ActiveTab; label: string }[] = [
    { key: 'home', label: 'Overview' },
    { key: 'banker', label: 'Banker' },
    { key: 'shopkeeper', label: 'Shopkeeper' },
    { key: 'judge', label: 'Judge' },
    { key: 'parent', label: waitingCount > 0 ? `Parents (${waitingCount})` : 'Parents' },
  ];

  return (
    <div className="min-h-screen bg-[#F9F8F5] text-[#1F2320] flex flex-col">
      {/* Top Bar: strict 3-zone contract */}
      <header className="sticky top-0 z-20 bg-[#F9F8F5]/95 backdrop-blur border-b border-[#E5E1D8]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={() => setActiveTab('home')}
            className="font-display text-lg font-semibold tracking-tight text-[#1F2320] whitespace-nowrap shrink-0 cursor-pointer"
          >
            The Bank of Gummy
          </button>

          <nav
            className="hidden md:flex items-center gap-6 text-sm font-medium"
            aria-label="Primary navigation"
          >
            {navItems.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveTab(item.key)}
                className={`py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b-2 ${
                  activeTab === item.key
                    ? 'text-[#1F2320] border-[#1B6F50]'
                    : 'text-[#5B615C] border-transparent hover:text-[#1F2320]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <button
            type="button"
            onClick={handleSignOut}
            className="px-3.5 py-1.5 rounded-lg border border-[#D4CEC2] text-xs font-medium text-[#5B615C] hover:text-[#1F2320] hover:border-[#1F2320]/40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Sign out
          </button>
        </div>

        {/* Mobile navigation row */}
        <nav
          className="md:hidden flex items-center gap-4 px-4 pb-2.5 overflow-x-auto text-xs font-medium"
          aria-label="Mobile navigation"
        >
          {navItems.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setActiveTab(item.key)}
              className={`py-1 whitespace-nowrap shrink-0 border-b-2 cursor-pointer ${
                activeTab === item.key
                  ? 'text-[#1F2320] border-[#1B6F50]'
                  : 'text-[#5B615C] border-transparent'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-7 space-y-6">
        {/* Workspace Toolbar: Child Switcher (when in child-facing tabs) */}
        {activeTab !== 'parent' && data.children.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2">
              {data.children.map((ch) => {
                const swatch = AVATAR_SWATCHES[ch.avatarColor] || AVATAR_SWATCHES.emerald;
                const active = activeChild?.id === ch.id;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => setSelectedChildId(ch.id)}
                    className={`inline-flex items-center gap-2 pl-2 pr-3.5 py-1.5 rounded-full border text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-white border-[#1F2320]/30 text-[#1F2320] font-semibold'
                        : 'bg-transparent border-transparent text-[#5B615C] hover:bg-[#F3F1EC]'
                    }`}
                  >
                    <span
                      className={`w-6 h-6 rounded-full ${swatch.bg} ${swatch.text} text-xs font-semibold flex items-center justify-center`}
                    >
                      {ch.name.charAt(0).toUpperCase()}
                    </span>
                    <span>{ch.name}</span>
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-[#7A807A]">{family.name}</p>
          </div>
        )}

        {/* Inline Toast Notification */}
        {notice && (
          <div
            role="status"
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#E7F3EE] border border-[#1B6F50]/20 text-sm text-[#13523B]"
          >
            <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{notice}</span>
          </div>
        )}

        {/* No children empty state for kid views */}
        {activeTab !== 'parent' && !activeChild && !data.loadingData ? (
          <section className="bg-white border border-[#E5E1D8] rounded-2xl p-10 text-center max-w-lg mx-auto">
            <h1 className="font-display text-2xl font-semibold mb-2">
              Welcome to {family.name}
            </h1>
            <p className="text-sm text-[#5B615C] mb-6">
              Add your first child in the Parents tab to begin tracking Gummy Coins, Star Savings, Gummy Shop rewards, and Goodness.
            </p>
            <button
              type="button"
              onClick={() => setActiveTab('parent')}
              className="px-5 py-2.5 rounded-lg bg-[#1B6F50] text-white text-sm font-semibold hover:bg-[#13523B] cursor-pointer"
            >
              Open Parents tab
            </button>
          </section>
        ) : (
          <>
            {activeTab === 'home' && activeChild && (
              <ChildOverview
                familyId={family.id}
                currencyName={family.currencyName}
                child={activeChild}
                jobs={data.jobs}
                bills={data.bills}
                savings={data.savings}
                shopItems={data.shopItems}
                shopRequests={data.shopRequests}
                adventures={data.adventures}
                commitments={data.commitments}
                concerns={data.concerns}
                onNavigate={setActiveTab}
              />
            )}

            {activeTab === 'banker' && activeChild && (
              <BankerHub
                familyId={family.id}
                ownerId={user.uid}
                currencyName={family.currencyName}
                child={activeChild}
                jobs={data.jobs}
                bills={data.bills}
                savings={data.savings}
                transactions={data.transactions}
                onNotice={setNotice}
              />
            )}

            {activeTab === 'shopkeeper' && activeChild && (
              <ShopkeeperHub
                familyId={family.id}
                ownerId={user.uid}
                currencyName={family.currencyName}
                child={activeChild}
                shopItems={data.shopItems}
                shopRequests={data.shopRequests}
                adventures={data.adventures}
                onNotice={setNotice}
              />
            )}

            {activeTab === 'judge' && activeChild && (
              <JudgeHub
                familyId={family.id}
                ownerId={user.uid}
                child={activeChild}
                commitments={data.commitments}
                concerns={data.concerns}
                goodnessEvents={data.goodnessEvents}
                onNotice={setNotice}
              />
            )}

            {activeTab === 'parent' && (
              <ParentConsole
                family={family}
                ownerId={user.uid}
                childrenList={data.children}
                jobs={data.jobs}
                bills={data.bills}
                shopItems={data.shopItems}
                shopRequests={data.shopRequests}
                adventures={data.adventures}
                commitments={data.commitments}
                concerns={data.concerns}
                unlocked={parentUnlocked}
                onUnlock={() => setParentUnlocked(true)}
                onNotice={setNotice}
              />
            )}
          </>
        )}
      </main>

      <footer className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 border-t border-[#E5E1D8] flex flex-wrap items-center justify-between gap-2 text-xs text-[#7A807A]">
        <span>The Bank of Gummy · {family.name}</span>
        <span>A little bank that teaches big lessons.</span>
      </footer>
    </div>
  );
}
