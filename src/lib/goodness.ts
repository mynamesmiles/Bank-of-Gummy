export interface GoodnessBenefits {
  tierName: string;
  description: string;
  starBonusPercent: number;
  shopDiscountPercent: number;
  jobBonusPercent: number;
  minScore: number;
  nextTierScore: number | null;
  nextTierName: string | null;
}

export function getGoodnessBenefits(score: number): GoodnessBenefits {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  if (clamped >= 85) {
    return {
      tierName: 'Golden Heart',
      description: 'Steady kindness, honesty, and care lift every corner of the bank.',
      starBonusPercent: 8,
      shopDiscountPercent: 10,
      jobBonusPercent: 15,
      minScore: 85,
      nextTierScore: null,
      nextTierName: null,
    };
  }
  if (clamped >= 65) {
    return {
      tierName: 'Kind Companion',
      description: 'Thoughtful habits earn gentle discounts and warmer Star returns.',
      starBonusPercent: 5,
      shopDiscountPercent: 6,
      jobBonusPercent: 10,
      minScore: 65,
      nextTierScore: 85,
      nextTierName: 'Golden Heart',
    };
  }
  if (clamped >= 40) {
    return {
      tierName: 'Helpful Sprout',
      description: 'Good choices are taking root and nudging rewards a little higher.',
      starBonusPercent: 2,
      shopDiscountPercent: 3,
      jobBonusPercent: 5,
      minScore: 40,
      nextTierScore: 65,
      nextTierName: 'Kind Companion',
    };
  }
  return {
    tierName: 'Growing Seed',
    description: 'Every small act of kindness helps this score grow brighter.',
    starBonusPercent: 0,
    shopDiscountPercent: 0,
    jobBonusPercent: 0,
    minScore: 0,
    nextTierScore: 40,
    nextTierName: 'Helpful Sprout',
  };
}

export function applyShopDiscount(basePrice: number, score: number): {
  finalPrice: number;
  discountPercent: number;
  savedCoins: number;
} {
  const { shopDiscountPercent } = getGoodnessBenefits(score);
  const rawSaved = Math.floor((basePrice * shopDiscountPercent) / 100);
  const finalPrice = Math.max(1, basePrice - rawSaved);
  return {
    finalPrice,
    discountPercent: shopDiscountPercent,
    savedCoins: basePrice - finalPrice,
  };
}

export function applyJobBonus(baseReward: number, score: number): {
  totalReward: number;
  bonusCoins: number;
  bonusPercent: number;
} {
  const { jobBonusPercent } = getGoodnessBenefits(score);
  const bonusCoins = Math.round((baseReward * jobBonusPercent) / 100);
  return {
    totalReward: baseReward + bonusCoins,
    bonusCoins,
    bonusPercent: jobBonusPercent,
  };
}

export function calculateStarPayout(
  principal: number,
  baseRatePercent: number,
  goodnessBonusPercent: number
): {
  totalRatePercent: number;
  bonusCoins: number;
  totalPayout: number;
} {
  const totalRatePercent = baseRatePercent + goodnessBonusPercent;
  const bonusCoins = Math.max(1, Math.round((principal * totalRatePercent) / 100));
  return {
    totalRatePercent,
    bonusCoins,
    totalPayout: principal + bonusCoins,
  };
}

export const STAR_TERMS: { label: string; termDays: number; baseRatePercent: number }[] = [
  { label: '7-day Mini Star', termDays: 7, baseRatePercent: 6 },
  { label: '14-day Steady Star', termDays: 14, baseRatePercent: 10 },
  { label: '30-day Big Star', termDays: 30, baseRatePercent: 16 },
];
