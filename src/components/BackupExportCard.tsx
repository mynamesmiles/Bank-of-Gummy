import React, { useState } from 'react';
import { CheckCircle2, Download } from 'lucide-react';
import { exportFamilyBackup } from '../lib/backupService';
import { BackupVerificationResult } from '../types';

interface BackupExportCardProps {
  familyId: string;
  ownerId: string;
  onNotice?: (msg: string) => void;
}

export const BackupExportCard: React.FC<BackupExportCardProps> = ({
  familyId,
  ownerId,
  onNotice,
}) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BackupVerificationResult | null>(null);

  const handleExport = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await exportFamilyBackup(familyId, ownerId);
      setResult(res);
      onNotice?.(`Verified backup saved (${res.totalRecords} records).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backup export failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-4">
      <div>
        <h2 className="font-display text-xl font-semibold text-[#1F2320]">
          Verified family backup
        </h2>
        <p className="text-sm text-[#5B615C] mt-1">
          Download a JSON snapshot of your family profile, children, ledger, jobs, bills, savings, shop items, requests, adventures, commitments, concerns, Hero Score events, and historical Goodness records. PIN hashes and secrets are never included.
        </p>
      </div>

      <button
        type="button"
        disabled={busy}
        onClick={() => void handleExport()}
        className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-[#1B6F50] text-[#1B6F50] bg-[#E7F3EE]/60 text-sm font-semibold hover:bg-[#E7F3EE] transition-colors disabled:opacity-60 cursor-pointer"
      >
        <Download className="w-4 h-4" aria-hidden="true" />
        {busy ? 'Exporting & verifying...' : 'Export family backup (JSON)'}
      </button>

      {error && (
        <p className="text-xs text-[#B8424D] bg-[#FCECEE] border border-[#B8424D]/25 rounded-lg px-3.5 py-2" role="alert">
          {error}
        </p>
      )}

      {result && result.verified && (
        <div className="rounded-xl border border-[#1B6F50]/25 bg-[#E7F3EE]/50 p-4 space-y-2.5 text-xs text-[#13523B]">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Backup verified and downloaded</span>
          </div>
          <p className="tabular-nums">
            File: <span className="font-mono">{result.fileName}</span>
            <br />
            Exported: {new Date(result.exportedAt).toLocaleString()}
            <br />
            Records: {result.totalRecords} total · {(result.byteSize / 1024).toFixed(1)} KB
            <br />
            Secrets excluded: PIN hashes, salts, and legacy PIN fields were stripped and verified absent.
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1 pt-2 border-t border-[#1B6F50]/15 tabular-nums">
            {Object.entries(result.counts).map(([name, count]) => (
              <div key={name} className="flex items-center justify-between gap-2">
                <span className="text-[#3C5E50]">{name}</span>
                <span className="font-semibold">{count}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
