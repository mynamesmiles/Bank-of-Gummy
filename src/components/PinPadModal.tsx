import React, { useEffect, useState } from 'react';
import { Delete, Lock, ShieldCheck } from 'lucide-react';
import {
  formatLockoutRemaining,
  MAX_PIN_LENGTH,
  MIN_PIN_LENGTH,
  sanitizePinInput,
} from '../lib/pinCrypto';

interface PinPadModalProps {
  title: string;
  subtitle: string;
  submitLabel?: string;
  accentColor?: 'emerald' | 'indigo';
  lockedUntilMs?: number | null;
  failedAttempts?: number;
  error?: string | null;
  busy?: boolean;
  onSubmit: (pin: string) => Promise<void> | void;
  secondaryAction?: {
    label: string;
    onClick: () => void;
    disabled?: boolean;
  };
  onCancel?: () => void;
  footnote?: string;
}

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

export const PinPadModal: React.FC<PinPadModalProps> = ({
  title,
  subtitle,
  submitLabel = 'Unlock',
  accentColor = 'emerald',
  lockedUntilMs = null,
  failedAttempts = 0,
  error = null,
  busy = false,
  onSubmit,
  secondaryAction,
  onCancel,
  footnote,
}) => {
  const [pin, setPin] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const remainingSeconds =
    lockedUntilMs && lockedUntilMs > nowMs ? Math.ceil((lockedUntilMs - nowMs) / 1000) : 0;
  const isLocked = remainingSeconds > 0;

  useEffect(() => {
    if (!lockedUntilMs || lockedUntilMs <= Date.now()) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= lockedUntilMs) {
        window.clearInterval(id);
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [lockedUntilMs]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (busy || isLocked) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        setPin((prev) => sanitizePinInput(prev + e.key));
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        setPin((prev) => prev.slice(0, -1));
      } else if (e.key === 'Enter' && pin.length >= MIN_PIN_LENGTH) {
        e.preventDefault();
        void handleTrySubmit();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

  const handleTrySubmit = async () => {
    if (busy || isLocked || pin.length < MIN_PIN_LENGTH) return;
    const attempt = pin;
    setPin('');
    await onSubmit(attempt);
  };

  const accentBtn =
    accentColor === 'indigo'
      ? 'bg-[#3C4D7E] hover:bg-[#2B3860]'
      : 'bg-[#1B6F50] hover:bg-[#13523B]';
  const dotActive = accentColor === 'indigo' ? 'bg-[#3C4D7E]' : 'bg-[#1B6F50]';

  const displaySlots = Math.max(MIN_PIN_LENGTH, pin.length);

  return (
    <div className="max-w-sm w-full mx-auto bg-white border border-[#E5E1D8] rounded-2xl p-6 sm:p-7 shadow-xs">
      <div className="text-center mb-5">
        <div
          className={`w-11 h-11 rounded-full mx-auto mb-3 flex items-center justify-center ${
            accentColor === 'indigo'
              ? 'bg-[#ECEFF7] text-[#3C4D7E]'
              : 'bg-[#E7F3EE] text-[#1B6F50]'
          }`}
        >
          <Lock className="w-5 h-5" aria-hidden="true" />
        </div>
        <h1 className="font-display text-2xl font-semibold text-[#1F2320]">{title}</h1>
        <p className="text-sm text-[#5B615C] mt-1">{subtitle}</p>
      </div>

      {/* Masked PIN dots */}
      <div
        className="flex items-center justify-center gap-2.5 min-h-[36px] mb-4"
        aria-label={`${pin.length} digits entered`}
      >
        {Array.from({ length: displaySlots }).map((_, idx) => (
          <span
            key={idx}
            className={`w-3.5 h-3.5 rounded-full transition-colors ${
              idx < pin.length ? dotActive : 'bg-[#E5E1D8]'
            }`}
          />
        ))}
      </div>

      <p className="text-center text-xs text-[#7A807A] mb-4">
        Enter {MIN_PIN_LENGTH}–{MAX_PIN_LENGTH} digits
      </p>

      {isLocked && (
        <div
          role="alert"
          className="mb-4 px-3.5 py-2.5 rounded-xl bg-[#FDF4E7] border border-[#C98A2B]/30 text-xs text-[#7B4B0B] text-center"
        >
          Too many tries. Please wait{' '}
          <strong className="font-semibold tabular-nums">
            {formatLockoutRemaining(remainingSeconds)}
          </strong>{' '}
          before trying again.
        </div>
      )}

      {!isLocked && error && (
        <div
          role="alert"
          className="mb-4 px-3.5 py-2.5 rounded-xl bg-[#FCECEE] border border-[#B8424D]/25 text-xs text-[#B8424D] text-center"
        >
          {error}
          {failedAttempts >= 3 && failedAttempts < 5 && (
            <span className="block mt-0.5 text-[#93303A]">
              5 incorrect tries pauses access briefly.
            </span>
          )}
        </div>
      )}

      {/* Touch-friendly keypad */}
      <div className="grid grid-cols-3 gap-2.5 mb-4">
        {DIGITS.map((digit) => (
          <button
            key={digit}
            type="button"
            disabled={busy || isLocked || pin.length >= MAX_PIN_LENGTH}
            onClick={() => setPin((prev) => sanitizePinInput(prev + digit))}
            className="h-12 sm:h-14 rounded-xl border border-[#E5E1D8] bg-[#F9F8F5] text-lg font-semibold text-[#1F2320] hover:bg-[#EFECE4] active:scale-[0.98] transition disabled:opacity-45 cursor-pointer tabular-nums"
          >
            {digit}
          </button>
        ))}
        <button
          type="button"
          disabled={busy || isLocked || pin.length === 0}
          onClick={() => setPin('')}
          className="h-12 sm:h-14 rounded-xl border border-[#E5E1D8] bg-white text-xs font-medium text-[#5B615C] hover:bg-[#F3F1EC] disabled:opacity-40 cursor-pointer"
        >
          Clear
        </button>
        <button
          type="button"
          disabled={busy || isLocked || pin.length >= MAX_PIN_LENGTH}
          onClick={() => setPin((prev) => sanitizePinInput(prev + '0'))}
          className="h-12 sm:h-14 rounded-xl border border-[#E5E1D8] bg-[#F9F8F5] text-lg font-semibold text-[#1F2320] hover:bg-[#EFECE4] active:scale-[0.98] transition disabled:opacity-45 cursor-pointer tabular-nums"
        >
          0
        </button>
        <button
          type="button"
          disabled={busy || isLocked || pin.length === 0}
          onClick={() => setPin((prev) => prev.slice(0, -1))}
          aria-label="Delete last digit"
          className="h-12 sm:h-14 rounded-xl border border-[#E5E1D8] bg-white text-[#5B615C] hover:bg-[#F3F1EC] flex items-center justify-center disabled:opacity-40 cursor-pointer"
        >
          <Delete className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>

      <button
        type="button"
        disabled={busy || isLocked || pin.length < MIN_PIN_LENGTH}
        onClick={() => void handleTrySubmit()}
        className={`w-full h-12 rounded-xl text-white text-sm font-semibold transition disabled:opacity-45 cursor-pointer ${accentBtn}`}
      >
        {busy ? 'Checking...' : submitLabel}
      </button>

      {(secondaryAction || onCancel) && (
        <div className="mt-4 flex flex-col items-center gap-2">
          {secondaryAction && (
            <button
              type="button"
              disabled={secondaryAction.disabled || busy}
              onClick={secondaryAction.onClick}
              className="text-xs font-medium text-[#1B6F50] hover:text-[#13523B] underline underline-offset-2 disabled:opacity-50 cursor-pointer"
            >
              {secondaryAction.label}
            </button>
          )}
          {onCancel && (
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="text-xs text-[#5B615C] hover:text-[#1F2320] cursor-pointer"
            >
              Back
            </button>
          )}
        </div>
      )}

      {footnote && (
        <p className="mt-4 pt-3 border-t border-[#E5E1D8] flex items-start gap-1.5 text-[11px] leading-relaxed text-[#7A807A]">
          <ShieldCheck className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#1B6F50]" aria-hidden="true" />
          <span>{footnote}</span>
        </p>
      )}
    </div>
  );
};
