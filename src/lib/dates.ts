import { AllowanceDay, AvatarColor, BillCadence } from '../types';

export function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysIso(baseIso: string, days: number): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + days);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function daysInMonth(year: number, month1Based: number): number {
  return new Date(year, month1Based, 0).getDate();
}

export function advanceMonthlyClamped(currentIso: string, anchorDayOfMonth?: number): string {
  const [y, m, d] = currentIso.split('-').map(Number);
  const baseYear = y || 2026;
  const baseMonth = m || 1;
  const anchor = Math.max(1, Math.min(31, Math.round(anchorDayOfMonth ?? (d || 1))));
  const nextMonth = baseMonth === 12 ? 1 : baseMonth + 1;
  const nextYear = baseMonth === 12 ? baseYear + 1 : baseYear;
  const clampedDay = Math.min(anchor, daysInMonth(nextYear, nextMonth));
  return `${nextYear}-${String(nextMonth).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export function advanceBillDate(
  currentIso: string,
  cadence: BillCadence,
  anchorDayOfMonth?: number
): string {
  return cadence === 'Weekly'
    ? addDaysIso(currentIso, 7)
    : advanceMonthlyClamped(currentIso, anchorDayOfMonth);
}

const DAY_INDEX: Record<AllowanceDay, number> = {
  Sunday: 0,
  Monday: 1,
  Tuesday: 2,
  Wednesday: 3,
  Thursday: 4,
  Friday: 5,
  Saturday: 6,
};

export function nextAllowanceIso(day: AllowanceDay): string {
  const now = new Date();
  const target = DAY_INDEX[day];
  const diff = (target - now.getDay() + 7) % 7 || 7;
  return addDaysIso(todayIso(), diff);
}

export function formatShortDate(iso: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  const today = todayIso();
  if (iso === today) return 'Today';
  if (iso === addDaysIso(today, 1)) return 'Tomorrow';
  if (iso === addDaysIso(today, -1)) return 'Yesterday';
  return dt.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

export function daysUntil(iso: string): number {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return 0;
  const [y1, m1, d1] = todayIso().split('-').map(Number);
  const [y2, m2, d2] = iso.split('-').map(Number);
  const a = Date.UTC(y1, (m1 || 1) - 1, d1 || 1);
  const b = Date.UTC(y2, (m2 || 1) - 1, d2 || 1);
  return Math.round((b - a) / 86400000);
}

export function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const time = Date.now().toString(36);
  return `${prefix}_${time}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export const AVATAR_SWATCHES: Record<AvatarColor, { bg: string; text: string; ring: string; label: string }> = {
  emerald: { bg: 'bg-[#1B6F50]', text: 'text-white', ring: 'ring-[#1B6F50]/20', label: 'Mint Bear' },
  coral: { bg: 'bg-[#B8424D]', text: 'text-white', ring: 'ring-[#B8424D]/20', label: 'Berry Bear' },
  indigo: { bg: 'bg-[#3C4D7E]', text: 'text-white', ring: 'ring-[#3C4D7E]/20', label: 'Blueberry Bear' },
  amber: { bg: 'bg-[#B46E18]', text: 'text-white', ring: 'ring-[#B46E18]/20', label: 'Honey Bear' },
  teal: { bg: 'bg-[#1F6E78]', text: 'text-white', ring: 'ring-[#1F6E78]/20', label: 'Lagoon Bear' },
  plum: { bg: 'bg-[#6F4470]', text: 'text-white', ring: 'ring-[#6F4470]/20', label: 'Plum Bear' },
};

export function safeTimestampMs(ts?: { toMillis?: () => number } | null): number {
  if (ts && typeof ts.toMillis === 'function') return ts.toMillis();
  return 0;
}
