export const GOODNESS_MIN = 50;
export const GOODNESS_MAX = 100;
export const GOODNESS_DEFAULT = 50;

export const MAX_GOODNESS_STAR_BONUS_PERCENT = 10;
export const MAX_GOODNESS_SHOP_DISCOUNT_PERCENT = 10;
export const MAX_GOODNESS_JOB_BONUS_PERCENT = 10;
export const MAX_GOODNESS_JUDGE_REDUCTION_PERCENT = 20;

export interface GoodnessBenefits {
  score: number;
  tierName: string;
  description: string;
  /** Profit-only bonus at Star Savings maturity: 50=0%, 60=2%, ..., 100=10% (0.2 percentage points per point). */
  starBonusPercent: number;
  /** Modest capped Gummy Shop discount: 50=0% .. 100=10% (0.2 percentage points per point). */
  shopDiscountPercent: number;
  /** Modest capped Gummy Job reward boost: 50=0% .. 100=10% (0.2 percentage points per point). */
  jobBonusPercent: number;
  /** Suggested (never automatic/silent) reduction for Judge consequences: 50=0% .. 100=20%. */
  judgeReductionPercent: number;
  minScore: number;
  nextTierScore: number | null;
  nextTierName: string | null;
}

/**
 * Clamps any Goodness score into the Stage 8 range [50, 100].
 * Legacy scores below 50 safely normalize to 50 without breaking reads.
 */
export function clampGoodnessScore(score: number): number {
  if (!Number.isFinite(score)) return GOODNESS_DEFAULT;
  return Math.max(GOODNESS_MIN, Math.min(GOODNESS_MAX, Math.round(score)));
}

/**
 * Computes a parent-initiated Goodness change strictly bounded to [50, 100].
 */
export function applyGoodnessDelta(
  currentScore: number,
  rawDelta: number
): {
  scoreBefore: number;
  requestedDelta: number;
  appliedDelta: number;
  scoreAfter: number;
} {
  const scoreBefore = clampGoodnessScore(currentScore);
  const requestedDelta = Math.max(-25, Math.min(25, Math.round(Number.isFinite(rawDelta) ? rawDelta : 0)));
  const scoreAfter = clampGoodnessScore(scoreBefore + requestedDelta);
  return {
    scoreBefore,
    requestedDelta,
    appliedDelta: scoreAfter - scoreBefore,
    scoreAfter,
  };
}

/**
 * Exact Star Savings profit-only Goodness bonus (evaluated at maturity, NOT purchase).
 * 50 = 0%, 60 = 2%, 70 = 4%, 80 = 6%, 90 = 8%, 100 = 10% (+0.2 percentage points per point above 50).
 */
export function getStarGoodnessBonusPercent(score: number): number {
  const clamped = clampGoodnessScore(score);
  return Math.round((clamped - GOODNESS_MIN) * 0.2 * 10) / 10;
}

/**
 * Modest, capped Gummy Shop discount percent (0% at 50, up to 10% at 100).
 */
export function getShopGoodnessDiscountPercent(score: number): number {
  const clamped = clampGoodnessScore(score);
  return Math.min(
    MAX_GOODNESS_SHOP_DISCOUNT_PERCENT,
    Math.round((clamped - GOODNESS_MIN) * 0.2 * 10) / 10
  );
}

/**
 * Modest, capped Gummy Job reward improvement percent (0% at 50, up to 10% at 100).
 */
export function getJobGoodnessBonusPercent(score: number): number {
  const clamped = clampGoodnessScore(score);
  return Math.min(
    MAX_GOODNESS_JOB_BONUS_PERCENT,
    Math.round((clamped - GOODNESS_MIN) * 0.2 * 10) / 10
  );
}

export function getJobGoodnessMultiplier(score: number): number {
  const pct = getJobGoodnessBonusPercent(score);
  return Math.round((1 + pct / 100) * 10000) / 10000;
}

/**
 * Modest, capped suggested reduction for Judge consequences (0% at 50, up to 20% at 100).
 * Always shown alongside the original consequence for explicit parent confirmation.
 */
export function getJudgeSuggestedReductionPercent(score: number): number {
  const clamped = clampGoodnessScore(score);
  return Math.min(
    MAX_GOODNESS_JUDGE_REDUCTION_PERCENT,
    Math.round((clamped - GOODNESS_MIN) * 0.4)
  );
}

export function getGoodnessBenefits(score: number): GoodnessBenefits {
  const clamped = clampGoodnessScore(score);
  const starBonusPercent = getStarGoodnessBonusPercent(clamped);
  const shopDiscountPercent = getShopGoodnessDiscountPercent(clamped);
  const jobBonusPercent = getJobGoodnessBonusPercent(clamped);
  const judgeReductionPercent = getJudgeSuggestedReductionPercent(clamped);

  if (clamped >= 90) {
    return {
      score: clamped,
      tierName: 'Golden Heart',
      description: 'Consistent kindness, honesty, trust, and keeping promises.',
      starBonusPercent,
      shopDiscountPercent,
      jobBonusPercent,
      judgeReductionPercent,
      minScore: 90,
      nextTierScore: null,
      nextTierName: null,
    };
  }
  if (clamped >= 75) {
    return {
      score: clamped,
      tierName: 'Trusted Helper',
      description: 'Thoughtful contribution and dependability are making a clear difference.',
      starBonusPercent,
      shopDiscountPercent,
      jobBonusPercent,
      judgeReductionPercent,
      minScore: 75,
      nextTierScore: 90,
      nextTierName: 'Golden Heart',
    };
  }
  if (clamped >= 60) {
    return {
      score: clamped,
      tierName: 'Kind Companion',
      description: 'Kind, honest, and helpful choices are building steady trust.',
      starBonusPercent,
      shopDiscountPercent,
      jobBonusPercent,
      judgeReductionPercent,
      minScore: 60,
      nextTierScore: 75,
      nextTierName: 'Trusted Helper',
    };
  }
  return {
    score: clamped,
    tierName: 'Steady Start',
    description: 'Everyone begins at 50. Goodness grows through kindness, honesty, and keeping promises — never bought with Coins.',
    starBonusPercent,
    shopDiscountPercent,
    jobBonusPercent,
    judgeReductionPercent,
    minScore: 50,
    nextTierScore: 60,
    nextTierName: 'Kind Companion',
  };
}

export function applyShopDiscount(basePrice: number, score: number): {
  basePrice: number;
  finalPrice: number;
  discountPercent: number;
  savedCoins: number;
} {
  const cleanBase = Math.max(0, Math.round(Number.isFinite(basePrice) ? basePrice : 0));
  if (cleanBase === 0) {
    return { basePrice: 0, finalPrice: 0, discountPercent: 0, savedCoins: 0 };
  }
  const discountPercent = getShopGoodnessDiscountPercent(score);
  const rawSaved = Math.round((cleanBase * discountPercent) / 100);
  const finalPrice = Math.max(1, cleanBase - rawSaved);
  return {
    basePrice: cleanBase,
    finalPrice,
    discountPercent,
    savedCoins: cleanBase - finalPrice,
  };
}

export function applyJobBonus(baseReward: number, score: number): {
  totalReward: number;
  bonusCoins: number;
  bonusPercent: number;
} {
  const cleanBase = Math.max(0, Math.round(Number.isFinite(baseReward) ? baseReward : 0));
  const bonusPercent = getJobGoodnessBonusPercent(score);
  const bonusCoins = cleanBase > 0 ? Math.round((cleanBase * bonusPercent) / 100) : 0;
  return {
    totalReward: cleanBase + bonusCoins,
    bonusCoins,
    bonusPercent,
  };
}

export interface JudgeConsequenceSuggestion {
  goodnessScore: number;
  reductionPercent: number;
  originalFineCoins: number;
  suggestedFineCoins: number;
  fineReductionCoins: number;
  originalRestrictionMinutes: number;
  suggestedRestrictionMinutes: number;
  restrictionReductionMinutes: number;
  hasSuggestion: boolean;
}

/**
 * Computes a transparent, parent-reviewed suggestion for reducing a Judge consequence
 * based on the child's current Goodness score. Never applied automatically.
 */
export function suggestJudgeConsequenceReduction(params: {
  goodnessScore: number;
  proposedFineCoins?: number;
  proposedRestrictionMinutes?: number;
}): JudgeConsequenceSuggestion {
  const score = clampGoodnessScore(params.goodnessScore);
  const reductionPercent = getJudgeSuggestedReductionPercent(score);
  const originalFineCoins = Math.max(0, Math.round(params.proposedFineCoins || 0));
  const originalRestrictionMinutes = Math.max(0, Math.round(params.proposedRestrictionMinutes || 0));

  const fineReductionCoins =
    originalFineCoins > 0 && reductionPercent > 0
      ? Math.min(originalFineCoins, Math.round((originalFineCoins * reductionPercent) / 100))
      : 0;
  const suggestedFineCoins = Math.max(0, originalFineCoins - fineReductionCoins);

  const restrictionReductionMinutes =
    originalRestrictionMinutes > 0 && reductionPercent > 0
      ? Math.min(
          originalRestrictionMinutes,
          Math.round((originalRestrictionMinutes * reductionPercent) / 100)
        )
      : 0;
  const suggestedRestrictionMinutes = Math.max(
    0,
    originalRestrictionMinutes - restrictionReductionMinutes
  );

  return {
    goodnessScore: score,
    reductionPercent,
    originalFineCoins,
    suggestedFineCoins,
    fineReductionCoins,
    originalRestrictionMinutes,
    suggestedRestrictionMinutes,
    restrictionReductionMinutes,
    hasSuggestion: fineReductionCoins > 0 || restrictionReductionMinutes > 0,
  };
}

export const STAR_TERMS: { label: string; termDays: number; baseRatePercent: number }[] = [
  { label: '7-day Mini Star', termDays: 7, baseRatePercent: 6 },
  { label: '14-day Steady Star', termDays: 14, baseRatePercent: 10 },
  { label: '30-day Big Star', termDays: 30, baseRatePercent: 16 },
];
