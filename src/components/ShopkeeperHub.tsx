import React, { useMemo, useState } from 'react';
import { Heart, Target } from 'lucide-react';
import { ASSETS } from '../lib/assets';
import {
  cancelShopRequest,
  createShopRequest,
  toggleAdventureFavorite,
  updateChildGoal,
} from '../lib/bankService';
import { formatShortDate } from '../lib/dates';
import { applyShopDiscount, getGoodnessBenefits } from '../lib/goodness';
import {
  Adventure,
  ChildProfile,
  ShopCategory,
  ShopItem,
  ShopRequest,
} from '../types';
import { SafeImage } from './SafeImage';

interface ShopkeeperHubProps {
  familyId: string;
  ownerId: string;
  currencyName: string;
  child: ChildProfile;
  shopItems: ShopItem[];
  shopRequests: ShopRequest[];
  adventures: Adventure[];
  onNotice: (msg: string) => void;
}

type ShopSection = 'shop' | 'wishes' | 'adventures';

const CATEGORIES: ShopCategory[] = ['Toy', 'Treat', 'Experience', 'Family Time'];

export const ShopkeeperHub: React.FC<ShopkeeperHubProps> = ({
  familyId,
  ownerId,
  currencyName,
  child,
  shopItems,
  shopRequests,
  adventures,
  onNotice,
}) => {
  const [section, setSection] = useState<ShopSection>('shop');
  const [categoryFilter, setCategoryFilter] = useState<'All' | ShopCategory>('All');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Custom wish form
  const [wishTitle, setWishTitle] = useState('');
  const [wishCategory, setWishCategory] = useState<ShopCategory>('Experience');
  const [wishNote, setWishNote] = useState('');
  const [wishEstimate, setWishEstimate] = useState('');

  const goodness = getGoodnessBenefits(child.goodnessScore);
  const activeItems = useMemo(
    () =>
      shopItems.filter(
        (item) =>
          item.active && (categoryFilter === 'All' || item.category === categoryFilter)
      ),
    [shopItems, categoryFilter]
  );
  const childRequests = useMemo(
    () => shopRequests.filter((r) => r.childId === child.id),
    [shopRequests, child.id]
  );

  const handleRequestItem = async (item: ShopItem) => {
    setBusyId(item.id);
    setError(null);
    try {
      await createShopRequest(familyId, ownerId, child, {
        shopItemId: item.id,
        title: item.title,
        category: item.category,
        basePriceCoins: item.basePriceCoins,
        wishNote: '',
      });
      onNotice(`Requested "${item.title}" from the Gummy Shopkeeper.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send request.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSetGoal = async (item: ShopItem) => {
    const { finalPrice } = applyShopDiscount(item.basePriceCoins, child.goodnessScore);
    setBusyId(`goal-${item.id}`);
    try {
      await updateChildGoal(familyId, child.id, item.title, finalPrice, item.id);
      onNotice(`Set "${item.title}" as your savings goal.`);
    } finally {
      setBusyId(null);
    }
  };

  const handleSubmitWish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wishTitle.trim()) return;
    setBusyId('new-wish');
    setError(null);
    try {
      await createShopRequest(familyId, ownerId, child, {
        shopItemId: '',
        title: wishTitle,
        category: wishCategory,
        basePriceCoins: Math.max(0, Math.round(Number(wishEstimate) || 0)),
        wishNote,
      });
      setWishTitle('');
      setWishNote('');
      setWishEstimate('');
      onNotice('Your wish has been shared with the Gummy Shopkeeper!');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit wish.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Character Header */}
      <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center gap-6">
        <div className="w-24 h-24 rounded-2xl overflow-hidden border border-[#E5E1D8] bg-[#F9F8F5] shrink-0">
          <SafeImage
            src={ASSETS.shopkeeper}
            alt="The Gummy Shopkeeper"
            fallbackTitle="The Gummy Shopkeeper"
            className="w-full h-full object-cover object-top"
          />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-xs font-medium text-[#B8424D] mb-1">Incentives and Wishes</p>
          <h1 className="font-display text-3xl font-semibold text-[#1F2320] mb-1">
            The Gummy Shopkeeper
          </h1>
          <p className="text-sm text-[#5B615C] max-w-xl">
            Browse rewards to save towards, pitch your own wishes, or pick a free Gummy Adventure for the family this week.
          </p>
        </div>
        <div className="sm:text-right shrink-0">
          <p className="text-xs text-[#7A807A]">Goodness discount</p>
          <p className="font-display text-3xl font-semibold text-[#B8424D] tabular-nums">
            {goodness.shopDiscountPercent}%
          </p>
          <p className="text-xs text-[#5B615C]">{goodness.tierName}</p>
        </div>
      </section>

      {/* Segmented Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F3F1EC] rounded-xl">
          {(
            [
              ['shop', 'Rewards Shop'],
              ['wishes', 'My Wishes'],
              ['adventures', 'Gummy Adventures'],
            ] as [ShopSection, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSection(key)}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                section === key
                  ? 'bg-white text-[#1F2320] shadow-xs'
                  : 'text-[#5B615C] hover:text-[#1F2320]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {section === 'shop' && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(['All', ...CATEGORIES] as ('All' | ShopCategory)[]).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`px-3 py-1.5 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  categoryFilter === cat
                    ? 'bg-[#B8424D] text-white font-medium'
                    : 'text-[#5B615C] hover:bg-[#F3F1EC]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        )}
      </div>

      {error && (
        <p className="text-sm text-[#B8424D] bg-[#FCECEE] border border-[#B8424D]/20 rounded-lg px-4 py-2.5" role="alert">
          {error}
        </p>
      )}

      {/* Shop Catalogue */}
      {section === 'shop' && (
        <section>
          {activeItems.length === 0 ? (
            <div className="bg-white border border-[#E5E1D8] rounded-2xl p-8 text-center">
              <p className="text-sm text-[#5B615C]">
                No rewards in this aisle yet. Parents can stock the Gummy Shop from the Parents tab.
              </p>
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {activeItems.map((item) => {
                const { finalPrice, savedCoins } = applyShopDiscount(
                  item.basePriceCoins,
                  child.goodnessScore
                );
                const canAfford = child.coinBalance >= finalPrice;
                const isGoal = child.goalShopItemId === item.id;
                return (
                  <article
                    key={item.id}
                    className="bg-white border border-[#E5E1D8] rounded-2xl p-6 flex flex-col justify-between"
                  >
                    <div>
                      <p className="text-xs text-[#B8424D] font-medium mb-1">{item.category}</p>
                      <h3 className="font-display text-xl font-semibold text-[#1F2320] mb-1.5">
                        {item.title}
                      </h3>
                      {item.description && (
                        <p className="text-sm text-[#5B615C] leading-relaxed mb-5">
                          {item.description}
                        </p>
                      )}
                    </div>

                    <div className="pt-4 border-t border-[#E5E1D8] space-y-3">
                      <div className="flex items-baseline justify-between gap-2 tabular-nums">
                        <div className="flex items-baseline gap-2">
                          <span className="font-mono text-xl font-semibold text-[#1F2320]">
                            {finalPrice}
                          </span>
                          <span className="text-xs text-[#5B615C]">{currencyName}</span>
                          {savedCoins > 0 && (
                            <span className="font-mono text-xs text-[#7A807A] line-through">
                              {item.basePriceCoins}
                            </span>
                          )}
                        </div>
                        {savedCoins > 0 && (
                          <span className="text-[11px] font-medium text-[#9F6313]">
                            Save {savedCoins}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => handleRequestItem(item)}
                          className="flex-1 px-3 py-2 rounded-lg bg-[#B8424D] text-white text-xs font-semibold hover:bg-[#93303A] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
                        >
                          {busyId === item.id
                            ? 'Sending...'
                            : canAfford
                            ? 'Request reward'
                            : 'Put on wish list'}
                        </button>
                        <button
                          type="button"
                          disabled={busyId === `goal-${item.id}`}
                          onClick={() => handleSetGoal(item)}
                          title="Set as savings goal"
                          className={`px-3 py-2 rounded-lg border text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            isGoal
                              ? 'border-[#1B6F50] text-[#1B6F50] bg-[#E7F3EE]/60'
                              : 'border-[#E5E1D8] text-[#5B615C] hover:border-[#D4CEC2]'
                          }`}
                        >
                          <Target className="w-3.5 h-3.5" aria-hidden="true" />
                          {isGoal ? 'Goal' : 'Save for'}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Wishes & Requests */}
      {section === 'wishes' && (
        <section className="grid lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSubmitWish}
            className="lg:col-span-5 bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-4"
          >
            <div>
              <h2 className="font-display text-xl font-semibold text-[#1F2320] mb-1">
                Pitch a wish
              </h2>
              <p className="text-xs text-[#5B615C]">
                Ask for a toy, treat, outing, or special family time. Parents can set a fair Coin price.
              </p>
            </div>
            <label className="block">
              <span className="block text-xs font-medium text-[#5B615C] mb-1">Wish idea</span>
              <input
                type="text"
                maxLength={80}
                required
                value={wishTitle}
                onChange={(e) => setWishTitle(e.target.value)}
                placeholder="e.g. Saturday pancake breakfast"
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm focus:outline-none focus:border-[#B8424D]"
              />
            </label>
            <div className="grid sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="block text-xs font-medium text-[#5B615C] mb-1">Kind</span>
                <select
                  value={wishCategory}
                  onChange={(e) => setWishCategory(e.target.value as ShopCategory)}
                  className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white focus:outline-none focus:border-[#B8424D]"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="block text-xs font-medium text-[#5B615C] mb-1">
                  Suggested coins (optional)
                </span>
                <input
                  type="number"
                  min={0}
                  max={100000}
                  value={wishEstimate}
                  onChange={(e) => setWishEstimate(e.target.value)}
                  placeholder="Let parent set"
                  className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm tabular-nums focus:outline-none focus:border-[#B8424D]"
                />
              </label>
            </div>
            <label className="block">
              <span className="block text-xs font-medium text-[#5B615C] mb-1">Why it matters</span>
              <textarea
                rows={3}
                maxLength={220}
                value={wishNote}
                onChange={(e) => setWishNote(e.target.value)}
                placeholder="Tell the Shopkeeper a little about it..."
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm focus:outline-none focus:border-[#B8424D]"
              />
            </label>
            <button
              type="submit"
              disabled={busyId === 'new-wish'}
              className="w-full px-4 py-2.5 rounded-lg bg-[#B8424D] text-white text-sm font-semibold hover:bg-[#93303A] transition-colors cursor-pointer"
            >
              {busyId === 'new-wish' ? 'Sending...' : 'Send wish'}
            </button>
          </form>

          <div className="lg:col-span-7 bg-white border border-[#E5E1D8] rounded-2xl p-6">
            <h2 className="font-display text-xl font-semibold text-[#1F2320] mb-4">
              Your requests & wishes
            </h2>
            {childRequests.length === 0 ? (
              <p className="text-sm text-[#5B615C] py-6">
                No wishes or purchase requests yet.
              </p>
            ) : (
              <ul className="divide-y divide-[#E5E1D8]">
                {childRequests.map((req) => (
                  <li key={req.id} className="py-4 flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#1F2320]">{req.title}</p>
                      <p className="text-xs text-[#5B615C] mt-0.5 tabular-nums">
                        {req.category}
                        <span aria-hidden="true"> · </span>
                        {req.quotedPriceCoins > 0 ? `${req.quotedPriceCoins} coins` : 'Price pending'}
                        {req.discountPercent > 0 ? ` (${req.discountPercent}% off)` : ''}
                        <span aria-hidden="true"> · </span>
                        <span
                          className={
                            req.status === 'approved'
                              ? 'text-[#1B6F50]'
                              : req.status === 'declined'
                              ? 'text-[#B8424D]'
                              : 'text-[#9F6313]'
                          }
                        >
                          {req.status === 'pending'
                            ? 'Waiting for parent'
                            : req.status === 'approved'
                            ? 'Approved'
                            : 'Not this time'}
                        </span>
                      </p>
                      {req.wishNote && <p className="text-xs text-[#7A807A] mt-1">{req.wishNote}</p>}
                      {req.decisionNote && (
                        <p className="text-xs text-[#1F2320] mt-1">
                          Parent note: {req.decisionNote}
                        </p>
                      )}
                    </div>
                    {req.status === 'pending' && (
                      <button
                        type="button"
                        onClick={() => cancelShopRequest(familyId, req.id)}
                        className="text-xs text-[#7A807A] hover:text-[#B8424D] underline underline-offset-2 cursor-pointer"
                      >
                        Cancel
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {/* Gummy Adventures (Free Weekly Family Activities) */}
      {section === 'adventures' && (
        <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6">
          <div className="mb-5">
            <h2 className="font-display text-xl font-semibold text-[#1F2320]">
              Gummy Adventures
            </h2>
            <p className="text-sm text-[#5B615C] mt-0.5">
              Weekly suggestions for free family time — no Coins needed. Tap the heart to vote for your favorites.
            </p>
          </div>
          {adventures.length === 0 ? (
            <p className="text-sm text-[#5B615C] py-6">
              No Gummy Adventures planned yet. Parents can add free family ideas in the Parents tab.
            </p>
          ) : (
            <ul className="divide-y divide-[#E5E1D8]">
              {adventures.map((adv) => {
                const fav = adv.favoriteChildIds.includes(child.id);
                return (
                  <li key={adv.id} className="py-4 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-semibold text-[#1F2320]">{adv.title}</p>
                      {adv.description && (
                        <p className="text-sm text-[#5B615C] mt-0.5">{adv.description}</p>
                      )}
                      <p className="text-xs text-[#7A807A] mt-1 tabular-nums">
                        Free family activity
                        <span aria-hidden="true"> · </span>
                        {formatShortDate(adv.scheduledDate)}
                        <span aria-hidden="true"> · </span>
                        {adv.status === 'done' ? 'Enjoyed together' : 'Upcoming'}
                        {adv.favoriteChildIds.length > 0
                          ? ` · ${adv.favoriteChildIds.length} heart${adv.favoriteChildIds.length === 1 ? '' : 's'}`
                          : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleAdventureFavorite(familyId, adv, child.id)}
                      className={`px-3.5 py-2 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        fav
                          ? 'border-[#B8424D] bg-[#FCECEE] text-[#B8424D]'
                          : 'border-[#E5E1D8] text-[#5B615C] hover:border-[#D4CEC2]'
                      }`}
                    >
                      <Heart
                        className="w-3.5 h-3.5"
                        fill={fav ? 'currentColor' : 'none'}
                        aria-hidden="true"
                      />
                      {fav ? 'Excited' : 'Vote'}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  );
};
