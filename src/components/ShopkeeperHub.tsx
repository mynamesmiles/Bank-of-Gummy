import React, { useMemo, useState } from 'react';
import { Heart, Target } from 'lucide-react';
import { ASSETS } from '../lib/assets';
import {
  chooseWeeklyAdventure,
  createShopRequest,
  toggleAdventureFavorite,
  updateChildGoal,
} from '../lib/bankService';
import { formatShortDate } from '../lib/dates';
import { calculateHeroShopPrice, getHeroShopDiscountCoins, getHeroState } from '../lib/heroScore';
import {
  isChildEligibleForShopItem,
  isSafeImageUrl,
  isShopItemInStock,
  MODERN_SHOP_CATEGORIES,
  normalizeShopCategory,
} from '../lib/stage4to7Logic';
import {
  Adventure,
  ChildProfile,
  HeroShopDiscounts,
  ModernShopCategory,
  ShopItem,
  ShopRequest,
  WeeklyAdventureOffer,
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
  weeklyAdventureOffer?: WeeklyAdventureOffer | null;
  heroShopDiscounts?: HeroShopDiscounts;
  readOnlyPreview?: boolean;
  onNotice: (msg: string) => void;
}

type ShopSection = 'shop' | 'wishes' | 'adventures';

export const ShopkeeperHub: React.FC<ShopkeeperHubProps> = ({
  familyId,
  ownerId,
  currencyName,
  child,
  shopItems,
  shopRequests,
  adventures,
  weeklyAdventureOffer = null,
  heroShopDiscounts,
  readOnlyPreview = false,
  onNotice,
}) => {
  const [section, setSection] = useState<ShopSection>('shop');
  const [categoryFilter, setCategoryFilter] = useState<'All' | ModernShopCategory>('All');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Custom wish form
  const [wishTitle, setWishTitle] = useState('');
  const [wishCategory, setWishCategory] = useState<ModernShopCategory>('Big Adventures');
  const [wishNote, setWishNote] = useState('');
  const [wishEstimate, setWishEstimate] = useState('');

  const activeItems = useMemo(
    () =>
      shopItems.filter(
        (item) =>
          item.active &&
          isChildEligibleForShopItem(item, child.id) &&
          (categoryFilter === 'All' || normalizeShopCategory(item.category) === categoryFilter)
      ),
    [shopItems, child.id, categoryFilter]
  );
  const childRequests = useMemo(
    () => shopRequests.filter((r) => r.childId === child.id),
    [shopRequests, child.id]
  );

  const handleRequestItem = async (item: ShopItem) => {
    if (readOnlyPreview) return;
    setBusyId(item.id);
    setError(null);
    try {
      const res = await createShopRequest(familyId, ownerId, child, {
        shopItemId: item.id,
        title: item.title,
        category: item.category,
        basePriceCoins: item.isFree ? 0 : item.basePriceCoins,
        wishNote: '',
      });
      onNotice(
        res.deductedCoins > 0
          ? `Requested "${item.title}". ${res.deductedCoins} ${currencyName} were deducted (refunded in full if declined or cancelled).`
          : `Requested "${item.title}" from the Gummy Shopkeeper.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send request.');
    } finally {
      setBusyId(null);
    }
  };

  const hero = getHeroState(child);
  const heroLevelDiscount = getHeroShopDiscountCoins(hero.level, heroShopDiscounts);
  const offerForChild =
    weeklyAdventureOffer && (!weeklyAdventureOffer.childId || weeklyAdventureOffer.childId === child.id)
      ? weeklyAdventureOffer
      : null;
  const offeredAdventures = useMemo(() => {
    if (!offerForChild) return [];
    const byId = new Map(adventures.map((a) => [a.id, a]));
    return offerForChild.optionIds
      .map((id) => byId.get(id))
      .filter((a): a is Adventure => Boolean(a));
  }, [offerForChild, adventures]);

  const handleChooseWeeklyAdventure = async (adv: Adventure) => {
    if (readOnlyPreview) return;
    setBusyId(`pick-${adv.id}`);
    setError(null);
    try {
      await chooseWeeklyAdventure(familyId, child.id, adv.id);
      onNotice(
        `You picked "${adv.title}" for this week! A parent will confirm a suitable day to make it a Family Commitment.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your choice.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSetGoal = async (item: ShopItem) => {
    if (readOnlyPreview) return;
    const price = calculateHeroShopPrice(
      item.basePriceCoins,
      hero.level,
      heroShopDiscounts,
      Boolean(item.isFree)
    ).finalPriceCoins;
    setBusyId(`goal-${item.id}`);
    try {
      await updateChildGoal(familyId, child.id, item.title, price, item.id);
      onNotice(`Set "${item.title}" as your savings goal.`);
    } finally {
      setBusyId(null);
    }
  };

  const handleSubmitWish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnlyPreview || !wishTitle.trim()) return;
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
      onNotice('Your wish has been shared with the Gummy Shopkeeper! No Coins deducted yet.');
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
            Browse optional rewards to save towards, pitch your own wishes, or vote on free Gummy Adventures for the family.
          </p>
        </div>
        <div className="sm:text-right shrink-0">
          <p className="text-xs text-[#7A807A]">Available to spend</p>
          <p className="font-display text-3xl font-semibold text-[#B8424D] tabular-nums">
            {child.coinBalance}
          </p>
          <p className="text-xs text-[#5B615C]">{currencyName}</p>
        </div>
      </section>

      <p className="text-xs text-[#5B615C] bg-[#F3F1EC] border border-[#E5E1D8] rounded-xl px-4 py-2.5">
        Hugs, attention, reassurance, and everyday family time never cost Coins — the Gummy Shop is only for extra optional rewards.
      </p>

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
            {(['All', ...MODERN_SHOP_CATEGORIES] as ('All' | ModernShopCategory)[]).map((cat) => (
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
        <section className="space-y-4">
          <p className="text-xs text-[#7A807A]">
            When you request a paid reward, the locked final price is deducted straight away (refunded in full if declined or cancelled).
            {heroLevelDiscount > 0
              ? ` Your Hero Level (${hero.name}) takes up to ${heroLevelDiscount} ${currencyName} off paid items (minimum 1 ${currencyName}).`
              : ` Your Hero Level (${hero.name}) has 0 ${currencyName} Shop discount right now.`}
          </p>
          {activeItems.length === 0 ? (
            <div className="bg-white border border-[#E5E1D8] rounded-2xl p-8 text-center">
              <p className="text-sm text-[#5B615C]">
                No rewards in this aisle yet. Parents can stock the Gummy Shop from the Parent Desk.
              </p>
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {activeItems.map((item) => {
                const isFree = Boolean(item.isFree) || item.basePriceCoins === 0;
                const pricing = calculateHeroShopPrice(
                  item.basePriceCoins,
                  hero.level,
                  heroShopDiscounts,
                  isFree
                );
                const price = pricing.finalPriceCoins;
                const canAfford = child.coinBalance >= price;
                const inStock = isShopItemInStock(item);
                const isGoal = child.goalShopItemId === item.id;
                const hasLimit = item.quantityLimit !== null && item.quantityLimit !== undefined;
                const remaining = item.quantityRemaining ?? item.quantityLimit ?? 0;
                const showImage = Boolean(item.imageUrl && isSafeImageUrl(item.imageUrl));
                return (
                  <article
                    key={item.id}
                    className="bg-white border border-[#E5E1D8] rounded-2xl p-6 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-2">
                      {showImage && (
                        <div className="w-full h-36 rounded-xl overflow-hidden border border-[#E5E1D8] bg-[#F9F8F5] mb-3">
                          <SafeImage
                            src={item.imageUrl!}
                            alt={item.title}
                            fallbackTitle={item.title}
                            className="w-full h-full object-cover"
                          />
                        </div>
                      )}
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="text-xs text-[#B8424D] font-medium">
                          {normalizeShopCategory(item.category)}
                        </p>
                        {hasLimit && (
                          <span className="text-[11px] text-[#7A807A] tabular-nums">
                            {remaining > 0 ? `${remaining} left` : 'Out of stock'}
                          </span>
                        )}
                      </div>
                      <h3 className="font-display text-xl font-semibold text-[#1F2320]">
                        {item.title}
                      </h3>
                      {item.description && (
                        <p className="text-sm text-[#5B615C] leading-relaxed">
                          {item.description}
                        </p>
                      )}
                    </div>

                    <div className="pt-4 border-t border-[#E5E1D8] space-y-3">
                      <div className="space-y-1.5 tabular-nums">
                        {isFree ? (
                          <span className="font-mono text-lg font-semibold text-[#1B6F50]">
                            Free
                          </span>
                        ) : (
                          <>
                            <div className="flex items-baseline justify-between gap-2">
                              <div className="flex items-baseline gap-2">
                                <span className="font-mono text-xl font-semibold text-[#1F2320]">
                                  {price}
                                </span>
                                <span className="text-xs text-[#5B615C]">{currencyName}</span>
                              </div>
                              {!canAfford && (
                                <span className="text-[11px] text-[#7A807A]">
                                  Need {price - child.coinBalance} more
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#5B615C] flex flex-wrap gap-x-2 gap-y-0.5">
                              <span>Original: {pricing.originalPriceCoins}</span>
                              <span aria-hidden="true">·</span>
                              <span className={pricing.discountCoins > 0 ? 'text-[#1B6F50] font-medium' : ''}>
                                Discount: {pricing.discountCoins > 0 ? `-${pricing.discountCoins}` : '0'}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-semibold text-[#1F2320]">
                                Final: {pricing.finalPriceCoins}
                              </span>
                            </div>
                          </>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={readOnlyPreview || busyId === item.id || !inStock || (!isFree && !canAfford)}
                          onClick={() => handleRequestItem(item)}
                          className="flex-1 px-3 py-2 rounded-lg bg-[#B8424D] text-white text-xs font-semibold hover:bg-[#93303A] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                        >
                          {busyId === item.id
                            ? 'Sending...'
                            : !inStock
                            ? 'Out of stock'
                            : isFree
                            ? 'Request (Free)'
                            : canAfford
                            ? `Request (${price})`
                            : 'Not enough Coins'}
                        </button>
                        {!isFree && (
                          <button
                            type="button"
                            disabled={readOnlyPreview || busyId === `goal-${item.id}`}
                            onClick={() => handleSetGoal(item)}
                            title="Set as savings goal"
                            className={`px-3 py-2 rounded-lg border text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                              isGoal
                                ? 'border-[#1B6F50] text-[#1B6F50] bg-[#E7F3EE]/60'
                                : 'border-[#E5E1D8] text-[#5B615C] hover:border-[#D4CEC2]'
                            }`}
                          >
                            <Target className="w-3.5 h-3.5" aria-hidden="true" />
                            {isGoal ? 'Goal' : 'Save for'}
                          </button>
                        )}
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
                Suggest a treat, toy, outing, or special dream reward. Custom wishes do not deduct Coins until a parent approves a price.
              </p>
            </div>
            <label className="block">
              <span className="block text-xs font-medium text-[#5B615C] mb-1">Wish idea</span>
              <input
                type="text"
                maxLength={80}
                required
                disabled={readOnlyPreview}
                value={wishTitle}
                onChange={(e) => setWishTitle(e.target.value)}
                placeholder="e.g. Saturday pancake breakfast"
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm focus:outline-none focus:border-[#B8424D] disabled:bg-[#F3F1EC]"
              />
            </label>
            <div className="grid sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="block text-xs font-medium text-[#5B615C] mb-1">Category</span>
                <select
                  disabled={readOnlyPreview}
                  value={wishCategory}
                  onChange={(e) => setWishCategory(e.target.value as ModernShopCategory)}
                  className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm bg-white focus:outline-none focus:border-[#B8424D] disabled:bg-[#F3F1EC]"
                >
                  {MODERN_SHOP_CATEGORIES.map((c) => (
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
                  disabled={readOnlyPreview}
                  value={wishEstimate}
                  onChange={(e) => setWishEstimate(e.target.value)}
                  placeholder="Let parent set"
                  className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm tabular-nums focus:outline-none focus:border-[#B8424D] disabled:bg-[#F3F1EC]"
                />
              </label>
            </div>
            <label className="block">
              <span className="block text-xs font-medium text-[#5B615C] mb-1">Why it matters</span>
              <textarea
                rows={3}
                maxLength={220}
                disabled={readOnlyPreview}
                value={wishNote}
                onChange={(e) => setWishNote(e.target.value)}
                placeholder="Tell the Shopkeeper a little about it..."
                className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] text-sm focus:outline-none focus:border-[#B8424D] disabled:bg-[#F3F1EC]"
              />
            </label>
            <button
              type="submit"
              disabled={readOnlyPreview || busyId === 'new-wish'}
              className="w-full px-4 py-2.5 rounded-lg bg-[#B8424D] text-white text-sm font-semibold hover:bg-[#93303A] transition-colors cursor-pointer disabled:opacity-50"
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
                  <li key={req.id} className="py-4 space-y-1.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-sm font-semibold text-[#1F2320]">{req.title}</p>
                      <span
                        className={`text-xs font-medium ${
                          req.status === 'approved'
                            ? 'text-[#1B6F50]'
                            : req.status === 'declined' || req.status === 'cancelled'
                            ? 'text-[#B8424D]'
                            : 'text-[#9F6313]'
                        }`}
                      >
                        {req.status === 'pending'
                          ? 'Waiting for parent'
                          : req.status === 'approved'
                          ? 'Approved'
                          : req.status === 'cancelled'
                          ? 'Cancelled'
                          : 'Declined'}
                      </span>
                    </div>
                    <p className="text-xs text-[#5B615C] tabular-nums">
                      {normalizeShopCategory(req.category)}
                      <span aria-hidden="true"> · </span>
                      {typeof req.originalPriceCoins === 'number' && req.shopItemId && req.originalPriceCoins > 0
                        ? `Original ${req.originalPriceCoins} · Discount -${req.discountCoins ?? 0} · Final ${req.finalPriceCoins ?? req.quotedPriceCoins} ${currencyName}`
                        : req.quotedPriceCoins > 0
                        ? `${req.quotedPriceCoins} ${currencyName}`
                        : 'Free / price pending'}
                      {req.deductedCoins && req.deductedCoins > 0
                        ? req.refundTxId
                          ? ` · Refunded +${req.deductedCoins} ${currencyName}`
                          : ` · ${req.deductedCoins} ${currencyName} paid`
                        : ''}
                    </p>
                    {req.wishNote && <p className="text-xs text-[#7A807A]">{req.wishNote}</p>}
                    {req.decisionNote && (
                      <p className="text-xs text-[#1F2320]">
                        Parent note: {req.decisionNote}
                      </p>
                    )}
                    {req.alternativeTitle && (
                      <div className="mt-1.5 px-3 py-2 rounded-lg bg-[#F9F8F5] border border-[#E5E1D8] text-xs text-[#1F2320]">
                        <span className="font-semibold">Parent alternative:</span> {req.alternativeTitle}
                        {typeof req.alternativePriceCoins === 'number' && req.alternativePriceCoins >= 0
                          ? ` (${req.alternativePriceCoins} ${currencyName})`
                          : ''}
                        {req.alternativeNote ? ` — ${req.alternativeNote}` : ''}
                      </div>
                    )}
                    {req.status === 'pending' && (
                      <p className="text-[11px] text-[#7A807A]">
                        Need to cancel? Ask a parent in Parent Mode to cancel and refund it.
                      </p>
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
        <div className="space-y-6">
          {offerForChild && (
            <section className="bg-white border border-[#1B6F50]/30 rounded-2xl p-6 space-y-4">
              <div>
                <p className="text-xs font-medium text-[#1B6F50] mb-0.5">
                  This week’s Gummy Adventure
                </p>
                <h2 className="font-display text-xl font-semibold text-[#1F2320]">
                  {offerForChild.status === 'offered'
                    ? 'Pick one free family adventure'
                    : offerForChild.status === 'child_chosen'
                    ? 'Waiting for a parent to confirm the day'
                    : offerForChild.status === 'confirmed'
                    ? 'Adventure confirmed as a Family Commitment'
                    : 'This week’s adventure was skipped'}
                </h2>
                <p className="text-xs text-[#5B615C] mt-0.5">
                  {offerForChild.status === 'offered'
                    ? 'Choose one of these two free suggestions. The other idea goes right back into the family pool for another week.'
                    : offerForChild.status === 'child_chosen'
                    ? 'Your choice is saved. A parent will pick a suitable day and add it to Family Commitments.'
                    : offerForChild.status === 'confirmed'
                    ? `Planned for ${offerForChild.confirmedDate ? formatShortDate(offerForChild.confirmedDate) : 'this week'}. Check Family Commitments under the Gummy Judge tab.`
                    : offerForChild.skipReason || 'Sometimes weather, illness, or busy weeks mean we skip a week — never a punishment.'}
                </p>
              </div>

              {offerForChild.status === 'offered' && offeredAdventures.length > 0 && (
                <div className="grid sm:grid-cols-2 gap-4">
                  {offeredAdventures.map((adv) => (
                    <div
                      key={adv.id}
                      className="border border-[#E5E1D8] rounded-xl p-4 flex flex-col justify-between gap-3 bg-[#F9F8F5]"
                    >
                      <div>
                        <p className="text-sm font-semibold text-[#1F2320]">{adv.title}</p>
                        {adv.description && (
                          <p className="text-xs text-[#5B615C] mt-1 leading-relaxed">
                            {adv.description}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={readOnlyPreview || busyId === `pick-${adv.id}`}
                        onClick={() => handleChooseWeeklyAdventure(adv)}
                        className="w-full px-3.5 py-2 rounded-lg bg-[#1B6F50] text-white text-xs font-semibold hover:bg-[#13523B] transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {busyId === `pick-${adv.id}` ? 'Saving...' : 'Choose this adventure'}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {offerForChild.status === 'child_chosen' && offerForChild.chosenAdventureId && (
                <div className="px-4 py-3 rounded-xl bg-[#E7F3EE]/60 border border-[#1B6F50]/20 text-sm text-[#13523B]">
                  Chosen:{' '}
                  <strong>
                    {adventures.find((a) => a.id === offerForChild.chosenAdventureId)?.title ||
                      'Your selected adventure'}
                  </strong>
                </div>
              )}
            </section>
          )}

          <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6">
            <div className="mb-5">
              <h2 className="font-display text-xl font-semibold text-[#1F2320]">
                Family Adventure Ideas
              </h2>
              <p className="text-sm text-[#5B615C] mt-0.5">
                Free family activities — about spending time together and keeping promises, never earning Coins. Tap the heart to mark your favourites.
              </p>
            </div>
            {adventures.length === 0 ? (
              <p className="text-sm text-[#5B615C] py-6">
                No Gummy Adventures in the pool yet. Parents can add free family ideas in the Parent Desk.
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
                          {adv.inPool === false ? 'Paused from weekly pool' : 'In weekly pool'}
                          {adv.favoriteChildIds.length > 0
                            ? ` · ${adv.favoriteChildIds.length} heart${adv.favoriteChildIds.length === 1 ? '' : 's'}`
                            : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={readOnlyPreview}
                        onClick={() => toggleAdventureFavorite(familyId, adv, child.id)}
                        className={`px-3.5 py-2 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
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
        </div>
      )}
    </div>
  );
};

