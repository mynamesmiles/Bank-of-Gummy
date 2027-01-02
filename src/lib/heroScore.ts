import { ChildProfile, HeroLevel, HeroShopDiscounts, HeroThumbDirection } from '../types';

export const HERO_MIN_LEVEL: HeroLevel = 1;
export const HERO_MAX_LEVEL: HeroLevel = 5;
export const HERO_MAX_THUMBS = 4;

export const HERO_LEVEL_NAMES: Record<HeroLevel, string> = {
  1: 'Normal',
  2: 'Good',
  3: 'Great',
  4: 'Excellent',
  5: 'Hero',
};

export const HERO_LEVEL_LIST: ReadonlyArray<{ level: HeroLevel; name: string }> = [
  { level: 1, name: 'Normal' },
  { level: 2, name: 'Good' },
  { level: 3, name: 'Great' },
  { level: 4, name: 'Excellent' },
  { level: 5, name: 'Hero' },
] as const;

export const DEFAULT_HERO_SHOP_DISCOUNTS: HeroShopDiscounts = {
  1: 0,
  2: 2,
  3: 4,
  4: 6,
  5: 8,
};

export interface HeroState {
  level: HeroLevel;
  thumbs: number;
  name: string;
  label: string;
}

export interface HeroTransitionResult {
  levelBefore: HeroLevel;
  thumbsBefore: number;
  levelAfter: HeroLevel;
  thumbsAfter: number;
  direction: HeroThumbDirection;
  changed: boolean;
}

export interface HeroShopPriceBreakdown {
  originalPriceCoins: number;
  discountCoins: number;
  finalPriceCoins: number;
}

function clampHeroLevel(raw: unknown): HeroLevel {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return HERO_MIN_LEVEL;
  const rounded = Math.round(n);
  if (rounded <= 1) return 1;
  if (rounded === 2) return 2;
  if (rounded === 3) return 3;
  if (rounded === 4) return 4;
  return 5;
}

function clampHeroThumbs(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(HERO_MAX_THUMBS, Math.round(n)));
}

/**
 * Reads a child's Hero Score state strictly from `heroLevel` and `heroThumbs`.
 * Everyone — including existing children without Hero fields — starts at Level 1 with 0 thumbs.
 * Legacy numerical `goodnessScore` is intentionally NEVER read or converted.
 */
export function getHeroState(
  child?: Partial<Pick<ChildProfile, 'heroLevel' | 'heroThumbs'>> | null
): HeroState {
  const level =
    child && typeof child.heroLevel === 'number' && Number.isFinite(child.heroLevel)
      ? clampHeroLevel(child.heroLevel)
      : HERO_MIN_LEVEL;
  const thumbs =
    child && typeof child.heroThumbs === 'number' && Number.isFinite(child.heroThumbs)
      ? clampHeroThumbs(child.heroThumbs)
      : 0;
  const name = HERO_LEVEL_NAMES[level];
  return {
    level,
    thumbs,
    name,
    label: `Level ${level} · ${name}`,
  };
}

/**
 * Applies exactly one thumb up or one thumb down according to Hero Score rules:
 * - Each level has 4 spaces (0..4 filled thumbs).
 * - Thumbs up fills 1 space; at Levels 1–4 when all 4 spaces are filled, moves up 1 level and resets to 0 thumbs.
 * - Thumbs down removes 1 space; at Levels 2–5 when at 0 thumbs, moves down 1 level and sets to 4 thumbs.
 * - Thumbs up at Level 5 with 4 thumbs changes nothing (still recorded in history).
 * - Thumbs down at Level 1 with 0 thumbs changes nothing (still recorded in history).
 */
export function applyHeroThumb(
  current: Pick<HeroState, 'level' | 'thumbs'>,
  direction: HeroThumbDirection
): HeroTransitionResult {
  const levelBefore = clampHeroLevel(current.level);
  const thumbsBefore = clampHeroThumbs(current.thumbs);

  if (direction === 'up') {
    if (levelBefore === HERO_MAX_LEVEL && thumbsBefore === HERO_MAX_THUMBS) {
      return {
        levelBefore,
        thumbsBefore,
        levelAfter: levelBefore,
        thumbsAfter: thumbsBefore,
        direction,
        changed: false,
      };
    }
    if (thumbsBefore >= HERO_MAX_THUMBS) {
      return {
        levelBefore,
        thumbsBefore,
        levelAfter: clampHeroLevel(levelBefore + 1),
        thumbsAfter: 0,
        direction,
        changed: true,
      };
    }
    return {
      levelBefore,
      thumbsBefore,
      levelAfter: levelBefore,
      thumbsAfter: thumbsBefore + 1,
      direction,
      changed: true,
    };
  }

  // direction === 'down'
  if (levelBefore === HERO_MIN_LEVEL && thumbsBefore === 0) {
    return {
      levelBefore,
      thumbsBefore,
      levelAfter: levelBefore,
      thumbsAfter: thumbsBefore,
      direction,
      changed: false,
    };
  }
  if (thumbsBefore <= 0) {
    return {
      levelBefore,
      thumbsBefore,
      levelAfter: clampHeroLevel(levelBefore - 1),
      thumbsAfter: HERO_MAX_THUMBS,
      direction,
      changed: true,
    };
  }
  return {
    levelBefore,
    thumbsBefore,
    levelAfter: levelBefore,
    thumbsAfter: thumbsBefore - 1,
    direction,
    changed: true,
  };
}

function cleanDiscountValue(raw: unknown, fallback: number): number {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100000, Math.round(n)));
}

/**
 * Normalizes a family's editable Hero Score Shop discounts map for Levels 1–5.
 * Accepts numeric or string keys so Firestore maps round-trip cleanly.
 */
export function normalizeHeroShopDiscounts(
  raw?: Partial<Record<string | number, number>> | null
): HeroShopDiscounts {
  const src = raw || {};
  return {
    1: cleanDiscountValue(src[1] ?? src['1'], DEFAULT_HERO_SHOP_DISCOUNTS[1]),
    2: cleanDiscountValue(src[2] ?? src['2'], DEFAULT_HERO_SHOP_DISCOUNTS[2]),
    3: cleanDiscountValue(src[3] ?? src['3'], DEFAULT_HERO_SHOP_DISCOUNTS[3]),
    4: cleanDiscountValue(src[4] ?? src['4'], DEFAULT_HERO_SHOP_DISCOUNTS[4]),
    5: cleanDiscountValue(src[5] ?? src['5'], DEFAULT_HERO_SHOP_DISCOUNTS[5]),
  };
}

export function serializeHeroShopDiscountsForFirestore(
  raw?: Partial<Record<string | number, number>> | null
): Record<'1' | '2' | '3' | '4' | '5', number> {
  const normalized = normalizeHeroShopDiscounts(raw);
  return {
    '1': normalized[1],
    '2': normalized[2],
    '3': normalized[3],
    '4': normalized[4],
    '5': normalized[5],
  };
}

export function getHeroShopDiscountCoins(
  heroLevel: HeroLevel,
  discounts?: Partial<Record<string | number, number>> | null
): number {
  const normalized = normalizeHeroShopDiscounts(discounts);
  return normalized[clampHeroLevel(heroLevel)];
}

/**
 * Computes fixed-Coin Hero Score pricing for a Gummy Shop item:
 * - Explicitly free items (or 0-Coin base price) stay free: 0 / 0 / 0.
 * - Paid items ALWAYS cost at least 1 Coin after discount.
 * - `discountCoins` equals the actual Coins saved (`originalPriceCoins - finalPriceCoins`).
 */
export function calculateHeroShopPrice(
  basePriceCoins: number,
  heroLevel: HeroLevel,
  discounts?: Partial<Record<string | number, number>> | null,
  isFree = false
): HeroShopPriceBreakdown {
  const originalPriceCoins = Math.max(
    0,
    Math.round(Number.isFinite(basePriceCoins) ? basePriceCoins : 0)
  );
  if (isFree || originalPriceCoins === 0) {
    return {
      originalPriceCoins: 0,
      discountCoins: 0,
      finalPriceCoins: 0,
    };
  }
  const configuredDiscount = getHeroShopDiscountCoins(heroLevel, discounts);
  const finalPriceCoins = Math.max(1, originalPriceCoins - configuredDiscount);
  const discountCoins = originalPriceCoins - finalPriceCoins;
  return {
    originalPriceCoins,
    discountCoins,
    finalPriceCoins,
  };
}
