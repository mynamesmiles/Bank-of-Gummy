import React, { useState } from 'react';
import { createFamily, createSampleFamily } from '../lib/bankService';
import { ASSETS } from '../lib/assets';
import { COMMON_TIMEZONES, detectDefaultTimezone } from '../lib/devicePrefs';
import { isValidPinFormat, MIN_PIN_LENGTH, sanitizePinInput } from '../lib/pinCrypto';
import { SafeImage } from './SafeImage';

interface OnboardingProps {
  uid: string;
  defaultParentName: string;
  onSignOut: () => void;
}

export const FamilyOnboarding: React.FC<OnboardingProps> = ({
  uid,
  defaultParentName,
  onSignOut,
}) => {
  const defaultTz = detectDefaultTimezone();
  const timezoneChoices = Array.from(new Set([defaultTz, ...COMMON_TIMEZONES]));

  const [familyName, setFamilyName] = useState('');
  const [parentName, setParentName] = useState(defaultParentName || 'Parent');
  const [currencyName, setCurrencyName] = useState('Gummy Coins');
  const [timezone, setTimezone] = useState(defaultTz);
  const [parentPin, setParentPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const validatePin = (): string | null => {
    if (!isValidPinFormat(parentPin)) {
      return `Please choose a Parent PIN of at least ${MIN_PIN_LENGTH} digits (numbers only).`;
    }
    if (parentPin !== confirmPin) {
      return 'The two Parent PIN entries do not match.';
    }
    return null;
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!familyName.trim()) {
      setError('Please enter a name for your family.');
      return;
    }
    const pinErr = validatePin();
    if (pinErr) {
      setError(pinErr);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await createFamily(uid, familyName, parentName, currencyName, parentPin, timezone);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create your family bank.');
      setBusy(false);
    }
  };

  const handleSample = async () => {
    const pinErr = validatePin();
    if (pinErr) {
      setError(`Set and confirm your ${MIN_PIN_LENGTH}+ digit Parent PIN on the right before starting the sample family.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await createSampleFamily(uid, parentName || 'Parent', parentPin, timezone);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create sample family.');
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F9F8F5] text-[#1F2320]">
      <header className="max-w-5xl mx-auto px-6 h-16 flex items-center justify-between gap-8 border-b border-[#E5E1D8]">
        <span className="font-display text-lg font-semibold tracking-tight whitespace-nowrap shrink-0">
          The Bank of Gummy
        </span>
        <button
          type="button"
          onClick={onSignOut}
          className="text-sm font-medium text-[#5B615C] hover:text-[#1F2320] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Sign out
        </button>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-12 grid lg:grid-cols-12 gap-10 items-start">
        <div className="lg:col-span-5">
          <div className="rounded-2xl overflow-hidden border border-[#E5E1D8] mb-5 bg-[#F3F1EC]">
            <SafeImage
              src={ASSETS.hero}
              alt="The Bank of Gummy village square"
              fallbackTitle="The Bank of Gummy"
              className="w-full aspect-[16/10] object-cover"
            />
          </div>
          <h1 className="font-display text-3xl font-semibold mb-3">Open your family branch</h1>
          <p className="text-sm text-[#5B615C] leading-relaxed mb-6">
            Start with a clean blank slate for your own children, or explore immediately using a small starter family with Maya and Leo. Your Parent PIN is stored only as a salted hash.
          </p>
          <button
            type="button"
            onClick={handleSample}
            disabled={busy}
            className="w-full px-5 py-3 rounded-lg border border-[#1B6F50] text-[#1B6F50] bg-[#E7F3EE]/60 text-sm font-semibold hover:bg-[#E7F3EE] transition-colors disabled:opacity-60 cursor-pointer"
          >
            {busy ? 'Setting up...' : 'Explore with sample family (Maya & Leo)'}
          </button>
        </div>

        <form
          onSubmit={handleCreate}
          className="lg:col-span-7 bg-white border border-[#E5E1D8] rounded-2xl p-8 space-y-5"
        >
          <div>
            <h2 className="font-display text-2xl font-semibold mb-1">Create your family</h2>
            <p className="text-sm text-[#5B615C]">
              You can add children, set child PINs, adjust allowances, and change these settings anytime.
            </p>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <label className="block">
              <span className="block text-xs font-medium text-[#5B615C] mb-1.5">Family name</span>
              <input
                type="text"
                maxLength={60}
                value={familyName}
                onChange={(e) => setFamilyName(e.target.value)}
                placeholder="e.g. The Miller Family"
                className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4CEC2] bg-white text-sm text-[#1F2320] focus:outline-none focus:ring-2 focus:ring-[#1B6F50]/30 focus:border-[#1B6F50]"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-[#5B615C] mb-1.5">Your name (parent)</span>
              <input
                type="text"
                maxLength={60}
                value={parentName}
                onChange={(e) => setParentName(e.target.value)}
                placeholder="Mum, Dad, Alex..."
                className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4CEC2] bg-white text-sm text-[#1F2320] focus:outline-none focus:ring-2 focus:ring-[#1B6F50]/30 focus:border-[#1B6F50]"
              />
            </label>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <label className="block">
              <span className="block text-xs font-medium text-[#5B615C] mb-1.5">Coin name</span>
              <input
                type="text"
                maxLength={24}
                value={currencyName}
                onChange={(e) => setCurrencyName(e.target.value)}
                placeholder="Gummy Coins"
                className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4CEC2] bg-white text-sm text-[#1F2320] focus:outline-none focus:ring-2 focus:ring-[#1B6F50]/30 focus:border-[#1B6F50]"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-[#5B615C] mb-1.5">Family timezone</span>
              <select
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-[#D4CEC2] bg-white text-sm text-[#1F2320] focus:outline-none focus:ring-2 focus:ring-[#1B6F50]/30 focus:border-[#1B6F50]"
              >
                {timezoneChoices.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid sm:grid-cols-2 gap-4 pt-1 border-t border-[#E5E1D8]">
            <label className="block">
              <span className="block text-xs font-medium text-[#5B615C] mb-1.5">
                Parent PIN (6–12 digits, required)
              </span>
              <input
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                value={parentPin}
                onChange={(e) => setParentPin(sanitizePinInput(e.target.value))}
                placeholder="At least 6 digits"
                className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4CEC2] bg-white text-sm font-mono tracking-widest text-[#1F2320] focus:outline-none focus:ring-2 focus:ring-[#1B6F50]/30 focus:border-[#1B6F50]"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-[#5B615C] mb-1.5">
                Confirm Parent PIN
              </span>
              <input
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                value={confirmPin}
                onChange={(e) => setConfirmPin(sanitizePinInput(e.target.value))}
                placeholder="Repeat PIN"
                className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4CEC2] bg-white text-sm font-mono tracking-widest text-[#1F2320] focus:outline-none focus:ring-2 focus:ring-[#1B6F50]/30 focus:border-[#1B6F50]"
              />
            </label>
          </div>

          <p className="text-xs text-[#7A807A]">
            Used on shared family devices to enter Parent Mode. It is a household safeguard stored as a salted hash, not a separate Google account.
          </p>

          {error && (
            <p className="text-sm text-[#B8424D]" role="alert">
              {error}
            </p>
          )}

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="px-6 py-2.5 rounded-lg bg-[#1B6F50] text-white text-sm font-semibold hover:bg-[#13523B] transition-colors disabled:opacity-60 cursor-pointer"
            >
              {busy ? 'Creating...' : 'Create family bank'}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
};
