import React, { useEffect } from 'react';
import { X } from 'lucide-react';

export type GummyTone = 'default' | 'banker' | 'shop' | 'judge';

const ICON_TONE_CLASSES: Record<GummyTone, string> = {
  default: 'bg-[#F3F1EC] text-[#1F2320]',
  banker: 'bg-[#E6F2F1] text-[#0F5E59]',
  shop: 'bg-[#FCECEE] text-[#B8424D]',
  judge: 'bg-[#F4EDF7] text-[#5B3266]',
};

const FIGURE_TONE_CLASSES: Record<GummyTone, string> = {
  default: 'text-[#1F2320]',
  banker: 'text-[#0F5E59]',
  shop: 'text-[#B8424D]',
  judge: 'text-[#5B3266]',
};

const ACTION_TONE_CLASSES: Record<GummyTone, string> = {
  default: 'bg-[#1F2320] text-white hover:bg-[#333834]',
  banker: 'bg-[#0F5E59] text-white hover:bg-[#0A433F]',
  shop: 'bg-[#B8424D] text-white hover:bg-[#8F2D37]',
  judge: 'bg-[#5B3266] text-white hover:bg-[#41214A]',
};

export interface GummyCardProps {
  icon: React.ReactNode;
  title: string;
  subtitle?: string;
  statusOrFigure?: React.ReactNode;
  tone?: GummyTone;
  action?: {
    label: string;
    onClick: () => void;
    tone?: GummyTone;
    variant?: 'primary' | 'secondary';
    disabled?: boolean;
  };
  onClick?: () => void;
  footer?: React.ReactNode;
  className?: string;
}

/**
 * Single reusable card: icon and title, one status or figure, one optional action.
 * Uses 8pt spacing, 16px padding and corners, white surface, subtle border, and no nested cards.
 */
export const GummyCard: React.FC<GummyCardProps> = ({
  icon,
  title,
  subtitle,
  statusOrFigure,
  tone = 'default',
  action,
  onClick,
  footer,
  className = '',
}) => {
  const iconTone = ICON_TONE_CLASSES[tone];
  const figureTone = FIGURE_TONE_CLASSES[tone];
  const actionTone = action ? ACTION_TONE_CLASSES[action.tone || tone] : '';

  const headerRow = (
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-3 min-w-0">
        <div
          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 overflow-hidden ${iconTone}`}
          aria-hidden="true"
        >
          {icon}
        </div>
        <div className="min-w-0">
          <h3 className="text-sm sm:text-base font-semibold text-[#1F2320] truncate">{title}</h3>
          {subtitle && <p className="text-xs text-[#5B615C] truncate mt-0.5">{subtitle}</p>}
        </div>
      </div>

      {(statusOrFigure !== undefined || action) && (
        <div className="flex items-center gap-3 shrink-0">
          {statusOrFigure !== undefined && (
            <span className={`text-sm font-semibold tabular-nums whitespace-nowrap ${figureTone}`}>
              {statusOrFigure}
            </span>
          )}
          {action && !onClick && (
            <button
              type="button"
              disabled={action.disabled}
              onClick={action.onClick}
              className={`min-h-[44px] px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                action.variant === 'secondary'
                  ? 'border border-[#D4CEC2] bg-white text-[#1F2320] hover:bg-[#F3F1EC]'
                  : actionTone
              }`}
            >
              {action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );

  if (onClick && !action && !footer) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`w-full text-left bg-white border border-[#E5E1D8] hover:border-[#D4CEC2] rounded-2xl p-4 min-h-[44px] cursor-pointer ${className}`}
      >
        {headerRow}
      </button>
    );
  }

  return (
    <div className={`bg-white border border-[#E5E1D8] rounded-2xl p-4 ${className}`}>
      {onClick ? (
        <button
          type="button"
          onClick={onClick}
          className="w-full text-left cursor-pointer min-h-[44px]"
        >
          {headerRow}
        </button>
      ) : (
        headerRow
      )}
      {footer && <div className="mt-4 pt-3 border-t border-[#E5E1D8]">{footer}</div>}
    </div>
  );
};

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}

export const BottomSheet: React.FC<BottomSheetProps> = ({
  open,
  onClose,
  title,
  subtitle,
  children,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg bg-white border-t sm:border border-[#E5E1D8] rounded-t-2xl sm:rounded-2xl p-4 sm:p-6 max-h-[85vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-10 h-1 rounded-full bg-[#D4CEC2] mx-auto mb-3 sm:hidden" aria-hidden="true" />
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#E5E1D8]">
          <div className="min-w-0">
            <h2 className="font-display text-xl font-semibold text-[#1F2320]">{title}</h2>
            {subtitle && <p className="text-xs text-[#5B615C] mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="w-11 h-11 rounded-xl border border-[#E5E1D8] bg-[#F9F8F5] text-[#5B615C] hover:text-[#1F2320] flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>
        <div className="pt-4 space-y-4">{children}</div>
      </div>
    </div>
  );
};

export interface BottomNavItem<T extends string = string> {
  key: T;
  label: string;
  icon: React.ReactNode;
  active: boolean;
  tone?: GummyTone;
  badgeCount?: number;
}

interface BottomNavBarProps<T extends string = string> {
  items: BottomNavItem<T>[];
  onSelect: (key: T) => void;
  ariaLabel?: string;
}

const ACTIVE_NAV_COLORS: Record<GummyTone, string> = {
  default: 'text-[#0F5E59] border-[#0F5E59]',
  banker: 'text-[#0F5E59] border-[#0F5E59]',
  shop: 'text-[#B8424D] border-[#B8424D]',
  judge: 'text-[#5B3266] border-[#5B3266]',
};

export function BottomNavBar<T extends string>({
  items,
  onSelect,
  ariaLabel = 'Primary navigation',
}: BottomNavBarProps<T>) {
  return (
    <nav
      aria-label={ariaLabel}
      className="fixed bottom-0 left-0 right-0 z-40 bg-white border-t border-[#E5E1D8]"
    >
      <div className="max-w-3xl mx-auto grid grid-cols-5 h-16 px-1">
        {items.map((item) => {
          const activeClass = ACTIVE_NAV_COLORS[item.tone || 'default'];
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onSelect(item.key)}
              aria-current={item.active ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-1 min-h-[44px] border-t-2 cursor-pointer ${
                item.active
                  ? `${activeClass} font-semibold`
                  : 'border-transparent text-[#5B615C] hover:text-[#1F2320] font-medium'
              }`}
            >
              <span className="relative flex items-center justify-center">
                {item.icon}
                {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                  <span
                    className="absolute -top-1 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#B8424D] text-white text-[10px] font-bold leading-4 text-center tabular-nums"
                    aria-label={`${item.badgeCount} waiting`}
                  >
                    {item.badgeCount > 9 ? '9+' : item.badgeCount}
                  </span>
                )}
              </span>
              <span className="text-[11px] leading-none whitespace-nowrap">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
