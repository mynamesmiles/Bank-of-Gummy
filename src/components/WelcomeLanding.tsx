import React from 'react';
import { ASSETS } from '../lib/assets';
import { SafeImage } from './SafeImage';

interface WelcomeLandingProps {
  onSignIn: () => void;
  signingIn: boolean;
  error: string | null;
}

export const WelcomeLanding: React.FC<WelcomeLandingProps> = ({
  onSignIn,
  signingIn,
  error,
}) => {
  return (
    <div className="min-h-screen bg-[#F9F8F5] text-[#1F2320]">
      {/* Top Bar: strict 3-zone contract */}
      <header className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8 border-b border-[#E5E1D8]">
        <a
          href="#top"
          className="font-display text-lg font-semibold tracking-tight text-[#1F2320] whitespace-nowrap shrink-0"
        >
          The Bank of Gummy
        </a>
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#5B615C]">
          <a href="#characters" className="hover:text-[#1F2320] transition-colors whitespace-nowrap shrink-0">
            Characters
          </a>
          <a href="#goodness" className="hover:text-[#1F2320] transition-colors whitespace-nowrap shrink-0">
            Goodness
          </a>
          <a href="#how-it-works" className="hover:text-[#1F2320] transition-colors whitespace-nowrap shrink-0">
            How it works
          </a>
        </nav>
        <button
          type="button"
          onClick={onSignIn}
          disabled={signingIn}
          className="px-4 py-2 rounded-lg bg-[#1B6F50] text-white text-sm font-medium hover:bg-[#13523B] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
        >
          {signingIn ? 'Signing in...' : 'Sign in'}
        </button>
      </header>

      {/* Hero Split */}
      <section id="top" className="max-w-6xl mx-auto px-6 py-12 lg:py-16 grid lg:grid-cols-12 gap-10 items-stretch">
        <div className="lg:col-span-5 flex flex-col justify-center">
          <p className="text-sm font-medium text-[#1B6F50] mb-3">
            A family bank for growing minds
          </p>
          <h1 className="font-display text-[clamp(2.25rem,4vw,3.5rem)] leading-[1.08] font-semibold text-[#1F2320] mb-5">
            A little bank that teaches big lessons.
          </h1>
          <p className="text-base text-[#5B615C] leading-relaxed mb-8 max-w-md">
            Help children learn about money, saving, responsibility, kindness, and fairness through three friendly gummy bear guides — with Gummy Goodness connecting every corner of family life.
          </p>
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={onSignIn}
              disabled={signingIn}
              className="px-6 py-3 rounded-lg bg-[#1B6F50] text-white text-sm font-semibold hover:bg-[#13523B] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
            >
              {signingIn ? 'Opening your bank...' : 'Sign in with Google'}
            </button>
            <a
              href="#characters"
              className="text-sm font-medium text-[#1F2320] underline underline-offset-4 decoration-[#D4CEC2] hover:decoration-[#1F2320] transition-colors whitespace-nowrap shrink-0"
            >
              Meet the three bears
            </a>
          </div>
          {error && (
            <p className="mt-4 text-sm text-[#B8424D]" role="alert">
              {error}
            </p>
          )}
        </div>

        <div className="lg:col-span-7">
          <div className="h-full min-h-[280px] rounded-2xl overflow-hidden border border-[#E5E1D8] bg-[#F3F1EC]">
            <SafeImage
              src={ASSETS.hero}
              alt="The Bank of Gummy village square with a mint-green bank kiosk, a striped reward shop stall, and a sunny wooden bench with balance scales"
              fallbackTitle="The Bank of Gummy Square"
              className="w-full h-full object-cover"
            />
          </div>
        </div>
      </section>

      {/* Three Characters */}
      <section id="characters" className="max-w-6xl mx-auto px-6 py-12 border-t border-[#E5E1D8]">
        <div className="max-w-2xl mb-10">
          <h2 className="font-display text-3xl font-semibold text-[#1F2320] mb-3">
            Three friendly bears, one calm rhythm
          </h2>
          <p className="text-sm text-[#5B615C] leading-relaxed">
            No complicated calendars, endless chats, or confusing balances. Each character takes care of one clear part of family life.
          </p>
        </div>

        <div className="grid md:grid-cols-3 gap-6">
          <article className="bg-white border border-[#E5E1D8] rounded-2xl overflow-hidden flex flex-col">
            <div className="aspect-[4/3] bg-[#F9F8F5] overflow-hidden">
              <SafeImage
                src={ASSETS.banker}
                alt="The Gummy Banker bear wearing round brass spectacles and holding a gold coin ledger"
                fallbackTitle="The Gummy Banker"
                className="w-full h-full object-cover object-top"
              />
            </div>
            <div className="p-6 flex-1 flex flex-col">
              <p className="text-xs font-medium text-[#1B6F50] mb-1">Money and Progress</p>
              <h3 className="font-display text-xl font-semibold text-[#1F2320] mb-2">
                The Gummy Banker
              </h3>
              <p className="text-sm text-[#5B615C] leading-relaxed">
                Looks after one simple Coin balance, pocket money, Gummy Jobs, recurring Mini-Bills, and patient Star Savings deposits.
              </p>
            </div>
          </article>

          <article className="bg-white border border-[#E5E1D8] rounded-2xl overflow-hidden flex flex-col">
            <div className="aspect-[4/3] bg-[#F9F8F5] overflow-hidden">
              <SafeImage
                src={ASSETS.shopkeeper}
                alt="The Gummy Shopkeeper bear wearing a striped apron and holding a twine-wrapped gift box"
                fallbackTitle="The Gummy Shopkeeper"
                className="w-full h-full object-cover object-top"
              />
            </div>
            <div className="p-6 flex-1 flex flex-col">
              <p className="text-xs font-medium text-[#B8424D] mb-1">Incentives and Wishes</p>
              <h3 className="font-display text-xl font-semibold text-[#1F2320] mb-2">
                The Gummy Shopkeeper
              </h3>
              <p className="text-sm text-[#5B615C] leading-relaxed">
                Runs the Gummy Shop catalog, welcomes wish requests, and shares weekly free Gummy Adventures for the whole family.
              </p>
            </div>
          </article>

          <article className="bg-white border border-[#E5E1D8] rounded-2xl overflow-hidden flex flex-col">
            <div className="aspect-[4/3] bg-[#F9F8F5] overflow-hidden">
              <SafeImage
                src={ASSETS.judge}
                alt="The Gummy Judge bear wearing a slate cardigan and bow tie beside a wooden balance scale"
                fallbackTitle="The Gummy Judge"
                className="w-full h-full object-cover object-top"
              />
            </div>
            <div className="p-6 flex-1 flex flex-col">
              <p className="text-xs font-medium text-[#3C4D7E] mb-1">Consequences and Fairness</p>
              <h3 className="font-display text-xl font-semibold text-[#1F2320] mb-2">
                The Gummy Judge
              </h3>
              <p className="text-sm text-[#5B615C] leading-relaxed">
                Keeps Family Commitments honest and gives children a respectful voice to raise concerns about unfairness or broken promises.
              </p>
            </div>
          </article>
        </div>
      </section>

      {/* Gummy Goodness */}
      <section id="goodness" className="max-w-6xl mx-auto px-6 py-12 border-t border-[#E5E1D8]">
        <div className="grid md:grid-cols-12 gap-8 items-center">
          <div className="md:col-span-4">
            <div className="aspect-square max-w-[260px] mx-auto rounded-2xl overflow-hidden border border-[#E5E1D8] bg-[#F9F8F5]">
              <SafeImage
                src={ASSETS.goodness}
                alt="Woven golden heart emblem surrounded by olive leaves and three brass stars representing Gummy Goodness"
                fallbackTitle="Gummy Goodness"
                className="w-full h-full object-cover"
              />
            </div>
          </div>
          <div className="md:col-span-8">
            <p className="text-xs font-medium text-[#9F6313] mb-2">The connecting system</p>
            <h2 className="font-display text-3xl font-semibold text-[#1F2320] mb-3">
              Gummy Goodness lifts everything gently
            </h2>
            <p className="text-sm text-[#5B615C] leading-relaxed max-w-xl mb-6">
              Goodness is not another currency — children are never paid Coins simply for being kind. Instead, kindness, honesty, helpfulness, and responsibility gradually improve their Goodness score, gently adding value across the bank.
            </p>
            <div className="grid sm:grid-cols-3 gap-6 pt-5 border-t border-[#E5E1D8]">
              <div>
                <p className="font-mono text-lg font-semibold text-[#1B6F50] tabular-nums">Up to +8%</p>
                <p className="text-sm font-medium text-[#1F2320] mt-0.5">Better Star returns</p>
                <p className="text-xs text-[#5B615C] mt-1">Rewards patient saving over time.</p>
              </div>
              <div>
                <p className="font-mono text-lg font-semibold text-[#B8424D] tabular-nums">Up to 10% off</p>
                <p className="text-sm font-medium text-[#1F2320] mt-0.5">Modest Shop discounts</p>
                <p className="text-xs text-[#5B615C] mt-1">Makes hard-earned coins go further.</p>
              </div>
              <div>
                <p className="font-mono text-lg font-semibold text-[#9F6313] tabular-nums">Up to +15%</p>
                <p className="text-sm font-medium text-[#1F2320] mt-0.5">Slightly higher job rewards</p>
                <p className="text-xs text-[#5B615C] mt-1">Celebrates reliable follow-through.</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section id="how-it-works" className="max-w-6xl mx-auto px-6 py-12 border-t border-[#E5E1D8]">
        <div className="grid md:grid-cols-4 gap-8">
          <div>
            <p className="text-xs font-mono text-[#7A807A] mb-2">01</p>
            <h3 className="font-semibold text-base text-[#1F2320] mb-1">Earn Gummy Coins</h3>
            <p className="text-sm text-[#5B615C] leading-relaxed">
              Weekly pocket money and parent-approved Gummy Jobs flow into one clear balance per child.
            </p>
          </div>
          <div>
            <p className="text-xs font-mono text-[#7A807A] mb-2">02</p>
            <h3 className="font-semibold text-base text-[#1F2320] mb-1">Save & pay Mini-Bills</h3>
            <p className="text-sm text-[#5B615C] leading-relaxed">
              Children balance everyday responsibilities with fixed-term Star Savings that grow with patience.
            </p>
          </div>
          <div>
            <p className="text-xs font-mono text-[#7A807A] mb-2">03</p>
            <h3 className="font-semibold text-base text-[#1F2320] mb-1">Dream in the Shop</h3>
            <p className="text-sm text-[#5B615C] leading-relaxed">
              Request toys, treats, experiences, or vote on free weekly Gummy Adventures together.
            </p>
          </div>
          <div>
            <p className="text-xs font-mono text-[#7A807A] mb-2">04</p>
            <h3 className="font-semibold text-base text-[#1F2320] mb-1">Keep things fair</h3>
            <p className="text-sm text-[#5B615C] leading-relaxed">
              Both parents and children keep promises and can talk through fairness calmly with the Judge.
            </p>
          </div>
        </div>
      </section>

      <footer className="max-w-6xl mx-auto px-6 py-8 border-t border-[#E5E1D8] flex flex-wrap items-center justify-between gap-4 text-xs text-[#7A807A]">
        <span>The Bank of Gummy · A little bank that teaches big lessons.</span>
        <span>Built for calm family conversations about money and kindness.</span>
      </footer>
    </div>
  );
};
