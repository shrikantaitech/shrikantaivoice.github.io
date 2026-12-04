import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { ClinicConfig } from '../shared/types.ts';

interface RoiWhiteLabelProps {
  clinic: ClinicConfig;
  onUpdateClinic: (next: ClinicConfig) => void;
  onSwitchToVoice: () => void;
}

export function RoiWhiteLabel({ clinic, onUpdateClinic, onSwitchToVoice }: RoiWhiteLabelProps) {
  // ROI state
  const [missedPerDay, setMissedPerDay] = useState(6);
  const [newPatientPct, setNewPatientPct] = useState(60);
  const [bookingPct, setBookingPct] = useState(50);
  const [visitValue, setVisitValue] = useState(800);
  const [workingDays, setWorkingDays] = useState(26);

  // White-label form state
  const [name, setName] = useState(clinic.clinicName);
  const [waDigits, setWaDigits] = useState(clinic.clinicWhatsApp.replace(/^91/, ''));
  const [fee, setFee] = useState(clinic.consultFee);
  const [address, setAddress] = useState(clinic.address);
  const [openHour, setOpenHour] = useState(clinic.openHour);
  const [closeHour, setCloseHour] = useState(clinic.closeHour);
  const [message, setMessage] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);

  const monthlyMissed = Math.round(
    missedPerDay * workingDays * (newPatientPct / 100) * (bookingPct / 100) * visitValue,
  );

  const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;

  const validateAndBuildClinic = (): ClinicConfig | null => {
    const cleanDigits = waDigits.replace(/\D/g, '');
    const fullWa = cleanDigits.length === 10 ? `91${cleanDigits}` : cleanDigits;
    if (!/^91[6-9]\d{9}$/.test(fullWa)) {
      setMessage('Enter a valid 10-digit Indian mobile number.');
      return null;
    }
    if (closeHour <= openHour) {
      setMessage('Closing hour must be later than opening hour.');
      return null;
    }
    const slug = (name.trim() || 'clinic')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');

    return {
      clinicId: slug || 'clinic-tenant',
      clinicName: name.trim().slice(0, 40) || clinic.clinicName,
      clinicWhatsApp: fullWa,
      clinicPhone: `+91 ${fullWa.slice(2, 7)} ${fullWa.slice(7)}`,
      consultFee: fee.trim().slice(0, 20),
      address: address.trim().slice(0, 60),
      openHour,
      closeHour,
    };
  };

  const handleApply = (e: React.FormEvent) => {
    e.preventDefault();
    const next = validateAndBuildClinic();
    if (!next) return;
    onUpdateClinic(next);
    setMessage(`Updated live receptionist persona for ${next.clinicName}.`);
  };

  const handleCopyLink = () => {
    const next = validateAndBuildClinic();
    if (!next) return;
    onUpdateClinic(next);
    const params = new URLSearchParams({
      clinic: next.clinicName,
      wa: next.clinicWhatsApp.slice(2),
      fee: next.consultFee,
      addr: next.address,
      open: String(next.openHour),
      close: String(next.closeHour),
    });
    const shareUrl = `${window.location.origin}${window.location.pathname}?${params.toString()}`;
    if (navigator.clipboard) {
      void navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      setMessage('Shareable clinic demo link copied.');
      setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  return (
    <div className="space-y-8">
      {/* Missed Call ROI Calculator */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 rounded-2xl bg-[#101C2E] border border-white/10 p-6 sm:p-8">
        <div className="lg:col-span-7 space-y-5">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
              What do missed calls cost your clinic?
            </h1>
            <p className="text-sm text-[#9FB1C4] mt-1">
              Adjust the sliders to match your front-desk phone log. Estimates first-visit revenue only.
            </p>
          </div>

          <div className="space-y-4">
            {[
              {
                id: 'roi-miss',
                label: 'Missed calls per working day',
                val: missedPerDay,
                display: String(missedPerDay),
                min: 1,
                max: 30,
                step: 1,
                onChange: setMissedPerDay,
              },
              {
                id: 'roi-new',
                label: 'New patient share',
                val: newPatientPct,
                display: `${newPatientPct}%`,
                min: 10,
                max: 100,
                step: 5,
                onChange: setNewPatientPct,
              },
              {
                id: 'roi-book',
                label: 'Would have booked if answered',
                val: bookingPct,
                display: `${bookingPct}%`,
                min: 10,
                max: 100,
                step: 5,
                onChange: setBookingPct,
              },
              {
                id: 'roi-val',
                label: 'Average first visit value',
                val: visitValue,
                display: inr(visitValue),
                min: 200,
                max: 5000,
                step: 100,
                onChange: setVisitValue,
              },
              {
                id: 'roi-days',
                label: 'Working days per month',
                val: workingDays,
                display: String(workingDays),
                min: 15,
                max: 31,
                step: 1,
                onChange: setWorkingDays,
              },
            ].map((s) => (
              <div key={s.id}>
                <div className="flex justify-between text-sm mb-1">
                  <label htmlFor={s.id} className="text-[#EAF0F6]">
                    {s.label}
                  </label>
                  <span className="font-mono font-semibold text-white tabular-nums">{s.display}</span>
                </div>
                <input
                  id={s.id}
                  type="range"
                  min={s.min}
                  max={s.max}
                  step={s.step}
                  value={s.val}
                  onChange={(e) => s.onChange(Number(e.target.value))}
                  className="w-full accent-[#F5B83D]"
                />
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 rounded-2xl bg-[#F7F9FB] text-[#0E1B2C] p-6 sm:p-8 flex flex-col justify-between border border-[#D6DFE8]">
          <div>
            <p className="text-sm text-[#5B6B7C]">Estimated monthly revenue missed</p>
            <div className="text-4xl sm:text-5xl font-display font-bold tracking-tight text-[#0E1B2C] mt-2 tabular-nums">
              {inr(monthlyMissed)}
            </div>
            <p className="text-xs text-[#5B6B7C] mt-3 leading-relaxed">
              Conservative estimate counting the first consultation only, excluding repeat dental procedures or family referrals.
            </p>
          </div>

          <div className="mt-6 pt-5 border-t border-[#D6DFE8] flex flex-wrap gap-3">
            <a
              href={`https://wa.me/917066100748?text=${encodeURIComponent(
                `Hello ShrikantAI Innovation, we calculated ${inr(monthlyMissed)}/month in missed calls for ${clinic.clinicName} and would like to deploy Aditi.`,
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              className="px-5 py-3 rounded-xl bg-[#F5B83D] hover:bg-[#E5A82E] text-[#2B1C00] font-semibold text-sm transition-colors whitespace-nowrap shrink-0"
            >
              Recover this with Aditi
            </a>
            <button
              type="button"
              onClick={onSwitchToVoice}
              className="px-5 py-3 rounded-xl bg-[#0E1B2C] hover:bg-[#1B2F4A] text-white font-semibold text-sm transition-colors whitespace-nowrap shrink-0"
            >
              Test Live Call
            </button>
          </div>
        </div>
      </section>

      {/* Clinic White-Label Personalization */}
      <section className="rounded-2xl bg-[#101C2E] border border-white/10 p-6 sm:p-8">
        <div className="max-w-2xl mb-6">
          <h2 className="text-xl font-bold text-white">Show this demo as your clinic</h2>
          <p className="text-sm text-[#9FB1C4] mt-1">
            Type your clinic’s details and Aditi becomes your receptionist instantly. Copy the link to share it with your team.
          </p>
        </div>

        <form onSubmit={handleApply} className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label htmlFor="wl-name" className="block text-xs text-[#9FB1C4] mb-1.5">
              Clinic name
            </label>
            <input
              id="wl-name"
              type="text"
              maxLength={40}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-xl bg-[#09111E] border border-white/10 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#22A699]"
            />
          </div>
          <div>
            <label htmlFor="wl-wa" className="block text-xs text-[#9FB1C4] mb-1.5">
              Clinic WhatsApp number (10 digits)
            </label>
            <input
              id="wl-wa"
              type="tel"
              value={waDigits}
              onChange={(e) => setWaDigits(e.target.value)}
              className="w-full rounded-xl bg-[#09111E] border border-white/10 px-3.5 py-2.5 text-sm text-white font-mono focus:outline-none focus:border-[#22A699]"
            />
          </div>
          <div>
            <label htmlFor="wl-fee" className="block text-xs text-[#9FB1C4] mb-1.5">
              Consultation fee
            </label>
            <input
              id="wl-fee"
              type="text"
              maxLength={20}
              value={fee}
              onChange={(e) => setFee(e.target.value)}
              className="w-full rounded-xl bg-[#09111E] border border-white/10 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#22A699]"
            />
          </div>
          <div>
            <label htmlFor="wl-addr" className="block text-xs text-[#9FB1C4] mb-1.5">
              Area or address
            </label>
            <input
              id="wl-addr"
              type="text"
              maxLength={60}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full rounded-xl bg-[#09111E] border border-white/10 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#22A699]"
            />
          </div>
          <div>
            <label htmlFor="wl-open" className="block text-xs text-[#9FB1C4] mb-1.5">
              Opens at (24h clock)
            </label>
            <input
              id="wl-open"
              type="number"
              min={5}
              max={22}
              value={openHour}
              onChange={(e) => setOpenHour(Number(e.target.value))}
              className="w-full rounded-xl bg-[#09111E] border border-white/10 px-3.5 py-2.5 text-sm text-white font-mono focus:outline-none focus:border-[#22A699]"
            />
          </div>
          <div>
            <label htmlFor="wl-close" className="block text-xs text-[#9FB1C4] mb-1.5">
              Closes at (24h clock)
            </label>
            <input
              id="wl-close"
              type="number"
              min={6}
              max={23}
              value={closeHour}
              onChange={(e) => setCloseHour(Number(e.target.value))}
              className="w-full rounded-xl bg-[#09111E] border border-white/10 px-3.5 py-2.5 text-sm text-white font-mono focus:outline-none focus:border-[#22A699]"
            />
          </div>

          <div className="md:col-span-2 flex flex-wrap items-center gap-3 pt-2">
            <button
              type="submit"
              className="px-5 py-2.5 rounded-xl bg-[#F5B83D] hover:bg-[#E5A82E] text-[#2B1C00] font-semibold text-sm transition-colors whitespace-nowrap shrink-0"
            >
              Apply Branding
            </button>
            <button
              type="button"
              onClick={handleCopyLink}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white hover:bg-[#EAF0F6] text-[#0E1B2C] font-semibold text-sm transition-colors whitespace-nowrap shrink-0"
            >
              {copiedLink ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              <span>{copiedLink ? 'Copied Clinic URL' : 'Copy Shareable Clinic Link'}</span>
            </button>
            {message && <span className="text-xs text-[#3CC9B8]">{message}</span>}
          </div>
        </form>
      </section>
    </div>
  );
}
