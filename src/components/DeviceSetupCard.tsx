import React, { useState } from 'react';
import { Shield, Smartphone, UserCog } from 'lucide-react';
import { ChildProfile, DevicePreferences, DeviceRole } from '../types';

interface DeviceSetupCardProps {
  childrenList: ChildProfile[];
  initialPrefs?: DevicePreferences;
  mode?: 'onboarding' | 'settings';
  onSave: (prefs: { deviceRole: Exclude<DeviceRole, 'unset'>; preferredChildId: string | null }) => void;
}

export const DeviceSetupCard: React.FC<DeviceSetupCardProps> = ({
  childrenList,
  initialPrefs,
  mode = 'onboarding',
  onSave,
}) => {
  const [role, setRole] = useState<'parent' | 'child'>(
    initialPrefs?.deviceRole === 'child' ? 'child' : 'parent'
  );
  const [preferredChildId, setPreferredChildId] = useState<string>(
    initialPrefs?.preferredChildId || ''
  );

  const activeChildren = childrenList.filter((c) => c.status !== 'archived');

  return (
    <section
      className={
        mode === 'onboarding'
          ? 'max-w-lg mx-auto bg-white border border-[#E5E1D8] rounded-2xl p-6 sm:p-8 space-y-5'
          : 'bg-white border border-[#E5E1D8] rounded-2xl p-6 space-y-4'
      }
    >
      <div>
        <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#1F2320]">
          {mode === 'onboarding' ? 'How is this device used?' : 'This device'}
        </h2>
        <p className="text-sm text-[#5B615C] mt-1">
          {mode === 'onboarding'
            ? 'Choose who mainly uses this phone, tablet, or computer. You can change this anytime in Parent settings.'
            : 'Saved only on this device so each family member opens straight to the right screen.'}
        </p>
      </div>

      <div className="grid sm:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => setRole('parent')}
          className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
            role === 'parent'
              ? 'border-[#1B6F50] bg-[#E7F3EE]/60'
              : 'border-[#E5E1D8] bg-[#F9F8F5] hover:bg-[#F3F1EC]'
          }`}
        >
          <UserCog
            className={`w-5 h-5 mb-2 ${role === 'parent' ? 'text-[#1B6F50]' : 'text-[#5B615C]'}`}
            aria-hidden="true"
          />
          <p className="text-sm font-semibold text-[#1F2320]">Parent device</p>
          <p className="text-xs text-[#5B615C] mt-0.5">
            Opens to Parent PIN entry and the Parent dashboard.
          </p>
        </button>

        <button
          type="button"
          onClick={() => setRole('child')}
          className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
            role === 'child'
              ? 'border-[#3C4D7E] bg-[#ECEFF7]/80'
              : 'border-[#E5E1D8] bg-[#F9F8F5] hover:bg-[#F3F1EC]'
          }`}
        >
          <Smartphone
            className={`w-5 h-5 mb-2 ${role === 'child' ? 'text-[#3C4D7E]' : 'text-[#5B615C]'}`}
            aria-hidden="true"
          />
          <p className="text-sm font-semibold text-[#1F2320]">Child device</p>
          <p className="text-xs text-[#5B615C] mt-0.5">
            Opens to child selection followed by that child’s PIN.
          </p>
        </button>
      </div>

      {role === 'child' && activeChildren.length > 0 && (
        <label className="block">
          <span className="block text-xs font-medium text-[#5B615C] mb-1.5">
            Main child on this device (optional)
          </span>
          <select
            value={preferredChildId}
            onChange={(e) => setPreferredChildId(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-[#D4CEC2] bg-white text-sm text-[#1F2320]"
          >
            <option value="">Ask each time</option>
            {activeChildren.map((ch) => (
              <option key={ch.id} value={ch.id}>
                {ch.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="flex items-start gap-2 text-xs text-[#7A807A] bg-[#F9F8F5] border border-[#E5E1D8] rounded-xl px-3.5 py-2.5">
        <Shield className="w-4 h-4 shrink-0 mt-0.5 text-[#1B6F50]" aria-hidden="true" />
        <p>
          Family PINs are household safeguards for shared devices — not separate Google accounts or database-level roles.
        </p>
      </div>

      <button
        type="button"
        onClick={() =>
          onSave({
            deviceRole: role,
            preferredChildId: role === 'child' && preferredChildId ? preferredChildId : null,
          })
        }
        className="w-full px-4 py-2.5 rounded-lg bg-[#1B6F50] text-white text-sm font-semibold hover:bg-[#13523B] transition-colors cursor-pointer"
      >
        {mode === 'onboarding' ? 'Save device setup' : 'Update this device'}
      </button>
    </section>
  );
};
