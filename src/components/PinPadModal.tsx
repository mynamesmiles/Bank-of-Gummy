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
  cardHolderName?: string;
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
  cardHolderName,
  submitLabel = 'Enter',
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

  const isParent = accentColor === 'emerald';
  const cardSurface = isParent ? 'bg-[#0F5E59]' : 'bg-[#5B3266]';
  const cardStripe = isParent ? 'bg-[#0A433F]' : 'bg-[#41214A]';
  const submitClasses = isParent
    ? 'bg-[#0F5E59] hover:bg-[#0A433F]'
    : 'bg-[#5B3266] hover:bg-[#41214A]';
  const screenBg = isParent ? 'bg-[#102624]' : 'bg-[#221528]';
  const screenDotActive = isParent ? 'bg-[#6EE7B7]' : 'bg-[#F3C969]';
  const displaySlots = Math.max(MIN_PIN_LENGTH, pin.length);
  const holderLabel = cardHolderName || title;

  return (
    <div className="max-w-sm w-full mx-auto bg-white border border-[#E5E1D8] rounded-2xl p-4 space-y-4">
      {/* Static Cash Machine Card Slot + Gummy Card */}
      <div className="space-y-2">
        <div className="h-2 w-28 mx-auto rounded-full bg-[#D4CEC2]" aria-hidden="true" />
        <div className={`rounded-2xl p-4 text-white border border-black/10 ${cardSurface}`}>
          <div className="flex items-center justify-between gap-2 mb-4">
            <span className="text-[11px] font-semibold tracking-wider uppercase text-white/90">
              Gummy Card
            </span>
            <span className="text-[11px] font-mono text-white/80">
              {isParent ? 'PARENT' : 'MEMBER'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <svg
              width="34"
              height="24"
              viewBox="0 0 34 24"
              fill="none"
              aria-hidden="true"
              className="shrink-0"
            >
              <rect x="0.5" y="0.5" width="33" height="23" rx="4" fill="#E6C875" stroke="#B69034" />
              <line x1="11" y1="1" x2="11" y2="23" stroke="#B69034" strokeWidth="1" />
              <line x1="23" y1="1" x2="23" y2="23" stroke="#B69034" strokeWidth="1" />
              <line x1="1" y1="12" x2="33" y2="12" stroke="#B69034" strokeWidth="1" />
            </svg>
            <div className="min-w-0 text-right">
              <p className="font-display text-base font-semibold truncate">{holderLabel}</p>
              <p className="text-[11px] text-white/80 truncate">{subtitle}</p>
            </div>
          </div>
          <div className={`mt-3 -mx-4 -mb-4 px-4 py-1.5 rounded-b-2xl flex items-center justify-between text-[10px] font-mono text-white/80 ${cardStripe}`}>
            <span>BANK OF GUMMY</span>
            <span>•••• ••••</span>
          </div>
        </div>
      </div>

      {/* Small ATM Screen */}
      <div className={`rounded-2xl p-4 text-center border border-[#1F2320] ${screenBg}`}>
        <div className="flex items-center justify-between text-[11px] font-mono text-white/75 mb-2">
          <span className="inline-flex items-center gap-1">
            <Lock className="w-3 h-3" aria-hidden="true" />
            PIN SCREEN
          </span>
          <span>
            {MIN_PIN_LENGTH}–{MAX_PIN_LENGTH} DIGITS
          </span>
        </div>

        <h1 className="font-display text-lg font-semibold text-white">{title}</h1>

        <div
          className="flex items-center justify-center gap-2 min-h-[32px] mt-2"
          aria-label={`${pin.length} digits entered`}
        >
          {Array.from({ length: displaySlots }).map((_, idx) => (
            <span
              key={idx}
              className={`w-3.5 h-3.5 rounded-full ${
                idx < pin.length ? screenDotActive : 'bg-white/25'
              }`}
            />
          ))}
        </div>

        {isLocked && (
          <div
            role="alert"
            className="mt-3 px-3 py-2 rounded-xl bg-[#FDF4E7] text-xs text-[#7B4B0B]"
          >
            Locked for{' '}
            <strong className="font-semibold tabular-nums">
              {formatLockoutRemaining(remainingSeconds)}
            </strong>
          </div>
        )}

        {!isLocked && error && (
          <div
            role="alert"
            className="mt-3 px-3 py-2 rounded-xl bg-[#FCECEE] text-xs text-[#93303A]"
          >
            {error}
            {failedAttempts >= 3 && failedAttempts < 5 && (
              <span className="block mt-0.5">5 wrong tries pauses access briefly.</span>
            )}
          </div>
        )}
      </div>

      {/* Chunky Static ATM Keypad */}
      <div className="grid grid-cols-3 gap-2">
        {DIGITS.map((digit) => (
          <button
            key={digit}
            type="button"
            disabled={busy || isLocked || pin.length >= MAX_PIN_LENGTH}
            onClick={() => setPin((prev) => sanitizePinInput(prev + digit))}
            className="h-14 rounded-2xl border-2 border-[#D4CEC2] bg-[#F9F8F5] text-xl font-bold text-[#1F2320] hover:bg-[#EFECE4] disabled:opacity-45 cursor-pointer tabular-nums"
          >
            {digit}
          </button>
        ))}
        <button
          type="button"
          disabled={busy || isLocked || pin.length === 0}
          onClick={() => setPin('')}
          className="h-14 rounded-2xl border-2 border-[#D4CEC2] bg-white text-xs font-semibold text-[#5B615C] hover:bg-[#F3F1EC] disabled:opacity-40 cursor-pointer"
        >
          Clear
        </button>
        <button
          type="button"
          disabled={busy || isLocked || pin.length >= MAX_PIN_LENGTH}
          onClick={() => setPin((prev) => sanitizePinInput(prev + '0'))}
          className="h-14 rounded-2xl border-2 border-[#D4CEC2] bg-[#F9F8F5] text-xl font-bold text-[#1F2320] hover:bg-[#EFECE4] disabled:opacity-45 cursor-pointer tabular-nums"
        >
          0
        </button>
        <button
          type="button"
          disabled={busy || isLocked || pin.length === 0}
          onClick={() => setPin((prev) => prev.slice(0, -1))}
          aria-label="Delete last digit"
          className="h-14 rounded-2xl border-2 border-[#D4CEC2] bg-white text-[#5B615C] hover:bg-[#F3F1EC] flex items-center justify-center disabled:opacity-40 cursor-pointer"
        >
          <Delete className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>

      <button
        type="button"
        disabled={busy || isLocked || pin.length < MIN_PIN_LENGTH}
        onClick={() => void handleTrySubmit()}
        className={`w-full h-12 rounded-2xl text-white text-sm font-semibold disabled:opacity-45 cursor-pointer ${submitClasses}`}
      >
        {busy ? 'Checking...' : submitLabel}
      </button>

      {(secondaryAction || onCancel) && (
        <div className="flex flex-col items-center gap-2 pt-1">
          {secondaryAction && (
            <button
              type="button"
              disabled={secondaryAction.disabled || busy}
              onClick={secondaryAction.onClick}
              className="min-h-[44px] px-3 text-xs font-medium text-[#0F5E59] hover:text-[#0A433F] underline underline-offset-2 disabled:opacity-50 cursor-pointer"
            >
              {secondaryAction.label}
            </button>
          )}
          {onCancel && (
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="min-h-[44px] px-4 text-xs font-medium text-[#5B615C] hover:text-[#1F2320] cursor-pointer"
            >
              Back
            </button>
          )}
        </div>
      )}

      {footnote && (
        <p className="pt-3 border-t border-[#E5E1D8] flex items-start gap-2 text-[11px] leading-relaxed text-[#6B716B]">
          <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[#0F5E59]" aria-hidden="true" />
          <span>{footnote}</span>
        </p>
      )}
    </div>
  );
};
