import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { BackupVerificationResult } from '../types';
import { db, handleFirestoreError, OperationType } from './firebase';

const BACKUP_SUBCOLLECTIONS = [
  'children',
  'transactions',
  'jobs',
  'bills',
  'savings',
  'shopItems',
  'shopRequests',
  'adventures',
  'commitments',
  'concerns',
  'goodnessEvents',
  'heroEvents',
] as const;

const FORBIDDEN_SECRET_KEYS = new Set(['pinHash', 'pinSalt', 'parentPin', 'pinCredentials']);

function serializeFirestoreValue(val: unknown): unknown {
  if (val === null || val === undefined) return val;
  if (typeof val === 'object') {
    const maybeTs = val as { toDate?: () => Date };
    if (typeof maybeTs.toDate === 'function') {
      return { __type: 'timestamp', iso: maybeTs.toDate().toISOString() };
    }
    if (Array.isArray(val)) {
      return val.map(serializeFirestoreValue);
    }
    const obj: Record<string, unknown> = {};
    Object.entries(val as Record<string, unknown>).forEach(([k, v]) => {
      if (FORBIDDEN_SECRET_KEYS.has(k)) return;
      obj[k] = serializeFirestoreValue(v);
    });
    return obj;
  }
  return val;
}

export function assertNoSecretKeys(value: unknown, path = 'root'): void {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoSecretKeys(item, `${path}[${idx}]`));
    return;
  }
  Object.entries(value as Record<string, unknown>).forEach(([k, v]) => {
    if (FORBIDDEN_SECRET_KEYS.has(k)) {
      throw new Error(`Backup verification failed: forbidden secret field "${k}" found at ${path}.`);
    }
    assertNoSecretKeys(v, `${path}.${k}`);
  });
}

export interface FamilyBackupPayload {
  format: 'bank-of-gummy-backup';
  backupVersion: 1;
  exportedAt: string;
  familyId: string;
  secretsExcluded: true;
  family: Record<string, unknown>;
  collections: Record<string, Array<{ id: string } & Record<string, unknown>>>;
  counts: Record<string, number>;
}

/**
 * Pure serializer & validator (exported for automated unit testing).
 */
export function buildAndValidateBackupPayload(
  familyId: string,
  familyData: Record<string, unknown>,
  rawCollections: Record<string, Array<{ id: string } & Record<string, unknown>>>,
  exportedAt = new Date().toISOString()
): { json: string; payload: FamilyBackupPayload; counts: Record<string, number>; totalRecords: number } {
  const sanitizedFamily = serializeFirestoreValue(familyData) as Record<string, unknown>;
  const collections: Record<string, Array<{ id: string } & Record<string, unknown>>> = {};
  const counts: Record<string, number> = {};
  let totalRecords = 0;

  BACKUP_SUBCOLLECTIONS.forEach((name) => {
    const rows = (rawCollections[name] || []).map((row) => ({
      id: row.id,
      ...(serializeFirestoreValue(row) as Record<string, unknown>),
    }));
    collections[name] = rows;
    counts[name] = rows.length;
    totalRecords += rows.length;
  });

  const payload: FamilyBackupPayload = {
    format: 'bank-of-gummy-backup',
    backupVersion: 1,
    exportedAt,
    familyId,
    secretsExcluded: true,
    family: sanitizedFamily,
    collections,
    counts,
  };

  assertNoSecretKeys(payload);
  const json = JSON.stringify(payload, null, 2);

  // Round-trip integrity verification
  const reparsed = JSON.parse(json) as FamilyBackupPayload;
  if (reparsed.format !== 'bank-of-gummy-backup' || reparsed.familyId !== familyId) {
    throw new Error('Backup verification failed: invalid envelope after JSON round-trip.');
  }
  assertNoSecretKeys(reparsed);
  for (const name of BACKUP_SUBCOLLECTIONS) {
    if (!Array.isArray(reparsed.collections[name]) || reparsed.collections[name].length !== counts[name]) {
      throw new Error(`Backup verification failed: count mismatch in "${name}".`);
    }
  }

  return { json, payload, counts, totalRecords };
}

export async function exportFamilyBackup(
  familyId: string,
  ownerId: string
): Promise<BackupVerificationResult> {
  const familyPath = `families/${familyId}`;
  let familyData: Record<string, unknown>;

  try {
    const famSnap = await getDoc(doc(db, 'families', familyId));
    if (!famSnap.exists()) {
      throw new Error('Family document was not found.');
    }
    familyData = famSnap.data() as Record<string, unknown>;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, familyPath);
  }

  const rawCollections: Record<string, Array<{ id: string } & Record<string, unknown>>> = {};
  for (const subName of BACKUP_SUBCOLLECTIONS) {
    const subPath = `families/${familyId}/${subName}`;
    try {
      const q = query(collection(db, subPath), where('ownerId', '==', ownerId));
      const snap = await getDocs(q);
      rawCollections[subName] = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Record<string, unknown>),
      }));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, subPath);
    }
  }

  const exportedAt = new Date().toISOString();
  const { json, counts, totalRecords } = buildAndValidateBackupPayload(
    familyId,
    familyData,
    rawCollections,
    exportedAt
  );

  const safeStamp = exportedAt.replace(/[:.]/g, '-').slice(0, 19);
  const fileName = `bank-of-gummy-backup-${safeStamp}.json`;
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);

  return {
    fileName,
    exportedAt,
    totalRecords,
    counts,
    byteSize: blob.size,
    verified: true,
  };
}
