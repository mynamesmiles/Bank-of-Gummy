import { DevicePreferences, DeviceRole } from '../types';

const PREF_PREFIX = 'gummy_device_prefs_v1_';
const DRAFT_PREFIX = 'gummy_parent_drafts_v1_';

export const DEFAULT_INACTIVITY_MINUTES = 15;
export const INACTIVITY_OPTIONS = [5, 10, 15, 30] as const;

export const COMMON_TIMEZONES = [
  'Europe/London',
  'Europe/Dublin',
  'Europe/Paris',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Toronto',
  'Australia/Sydney',
  'Pacific/Auckland',
  'UTC',
] as const;

export function detectDefaultTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && tz.length > 0 && tz.length <= 64) {
      return tz;
    }
  } catch {
    // Fallback to UK default
  }
  return 'Europe/London';
}

export function loadDevicePreferences(familyId: string): DevicePreferences {
  const fallback: DevicePreferences = {
    deviceRole: 'unset',
    preferredChildId: null,
    updatedAt: 0,
  };
  try {
    const raw = window.localStorage.getItem(`${PREF_PREFIX}${familyId}`);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<DevicePreferences>;
    const role: DeviceRole =
      parsed.deviceRole === 'parent' || parsed.deviceRole === 'child'
        ? parsed.deviceRole
        : 'unset';
    return {
      deviceRole: role,
      preferredChildId: typeof parsed.preferredChildId === 'string' ? parsed.preferredChildId : null,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
    };
  } catch {
    return fallback;
  }
}

export function saveDevicePreferences(
  familyId: string,
  prefs: Pick<DevicePreferences, 'deviceRole' | 'preferredChildId'>
): DevicePreferences {
  const next: DevicePreferences = {
    deviceRole: prefs.deviceRole,
    preferredChildId: prefs.preferredChildId || null,
    updatedAt: Date.now(),
  };
  try {
    window.localStorage.setItem(`${PREF_PREFIX}${familyId}`, JSON.stringify(next));
  } catch {
    // Storage may be unavailable in strict private modes; caller keeps in-memory state.
  }
  return next;
}

export function loadParentDrafts(familyId: string): Record<string, string> {
  try {
    const raw = window.sessionStorage.getItem(`${DRAFT_PREFIX}${familyId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, string> = {};
    Object.entries(parsed).forEach(([k, v]) => {
      // Never allow PIN fields in drafts
      if (k.toLowerCase().includes('pin')) return;
      if (typeof v === 'string') out[k] = v;
    });
    return out;
  } catch {
    return {};
  }
}

export function saveParentDraft(familyId: string, key: string, value: string): void {
  if (key.toLowerCase().includes('pin')) return;
  try {
    const drafts = loadParentDrafts(familyId);
    if (value) {
      drafts[key] = value;
    } else {
      delete drafts[key];
    }
    if (Object.keys(drafts).length === 0) {
      window.sessionStorage.removeItem(`${DRAFT_PREFIX}${familyId}`);
    } else {
      window.sessionStorage.setItem(`${DRAFT_PREFIX}${familyId}`, JSON.stringify(drafts));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function clearParentDraftKeys(familyId: string, keys: string[]): void {
  try {
    const drafts = loadParentDrafts(familyId);
    keys.forEach((k) => {
      delete drafts[k];
    });
    if (Object.keys(drafts).length === 0) {
      window.sessionStorage.removeItem(`${DRAFT_PREFIX}${familyId}`);
    } else {
      window.sessionStorage.setItem(`${DRAFT_PREFIX}${familyId}`, JSON.stringify(drafts));
    }
  } catch {
    // Ignore storage errors
  }
}

export function countParentDrafts(familyId: string): number {
  return Object.keys(loadParentDrafts(familyId)).length;
}
