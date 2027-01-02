import React from 'react';
import { ThumbsUp } from 'lucide-react';
import { HERO_LEVEL_NAMES, HERO_MAX_THUMBS } from '../lib/heroScore';
import { HeroLevel } from '../types';

interface HeroTrackProps {
  level: HeroLevel;
  thumbs: number;
  size?: 'compact' | 'md' | 'lg';
  showLabel?: boolean;
}

/**
 * Displays a child's Hero Score level (1 Normal .. 5 Hero) and 4-space track
 * filled ONLY with green thumbs up. Never displays a numerical score.
 */
export const HeroTrack: React.FC<HeroTrackProps> = ({
  level,
  thumbs,
  size = 'md',
  showLabel = true,
}) => {
  const safeLevel: HeroLevel =
    level <= 1 ? 1 : level === 2 ? 2 : level === 3 ? 3 : level === 4 ? 4 : 5;
  const safeThumbs = Math.max(0, Math.min(HERO_MAX_THUMBS, Math.round(thumbs || 0)));
  const levelName = HERO_LEVEL_NAMES[safeLevel];

  const slotClass =
    size === 'lg'
      ? 'w-11 h-11 rounded-xl'
      : size === 'compact'
      ? 'w-6 h-6 rounded-md'
      : 'w-9 h-9 rounded-lg';

  const iconClass =
    size === 'lg'
      ? 'w-5 h-5'
      : size === 'compact'
      ? 'w-3.5 h-3.5'
      : 'w-4 h-4';

  return (
    <div
      className={size === 'compact' ? 'inline-flex items-center gap-2' : 'space-y-2'}
      aria-label={`Hero level ${safeLevel} ${levelName}, ${safeThumbs} of ${HERO_MAX_THUMBS} thumbs up`}
    >
      {showLabel && (
        <span
          className={
            size === 'compact'
              ? 'text-xs font-medium text-[#1F2320] whitespace-nowrap'
              : 'block text-sm font-semibold text-[#1F2320]'
          }
        >
          Level {safeLevel} · {levelName}
        </span>
      )}
      <div className={size === 'compact' ? 'flex items-center gap-1' : 'flex items-center gap-2'}>
        {Array.from({ length: HERO_MAX_THUMBS }).map((_, idx) => {
          const filled = idx < safeThumbs;
          return (
            <span
              key={idx}
              aria-hidden="true"
              className={`${slotClass} flex items-center justify-center border transition-colors ${
                filled
                  ? 'bg-[#E7F3EE] border-[#1B6F50]/40 text-[#1B6F50]'
                  : 'bg-[#F9F8F5] border-dashed border-[#D4CEC2] text-transparent'
              }`}
            >
              {filled && <ThumbsUp className={iconClass} fill="currentColor" strokeWidth={1.75} />}
            </span>
          );
        })}
      </div>
    </div>
  );
};
