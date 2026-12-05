import { useEffect, useState } from 'react';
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

  useEffect(() => {
    setName(clinic.clinicName);
    setWaDigits(clinic.clinicWhatsApp.replace(/^91/, ''));
    setFee(clinic.consultFee);
    setAddress(clinic.address);
    setOpenHour(clinic.openHour);
    setCloseHour(clinic.closeHour);
  }, [clinic]);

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
      industry: clinic.industry,
      workflow: clinic.workflow,
      leadWebhookUrl: clinic.leadWebhookUrl,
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
      industry: next.industry ?? 'dental',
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
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 rounded-[28px] bg-white border border-black/[0.06] shadow-[0_8px_30px_rgba(0,0,0,0.04)] p-6 sm:p-8">
        <div className="lg:col-span-7 space-y-5">
          <div>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-[#1D1D1F]">
              What do missed calls cost your clinic?
            </h1>
            <p className="text-sm text-[#6E6E73] mt-1.5">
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
                <div className="flex justify-between text-sm mb-1.5">
                  <label htmlFor={s.id} className="text-[#1D1D1F] font-medium">
                    {s.label}
                  </label>
                  <span className="font-mono font-semibold text-[#1D1D1F] tabular-nums">{s.display}</span>
                </div>
                <input
                  id={s.id}
                  type="range"
                  min={s.min}
                  max={s.max}
                  step={s.step}
                  value={s.val}
                  onChange={(e) => s.onChange(Number(e.target.value))}
                  className="w-full accent-[#0071E3] cursor-pointer"
                />
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 rounded-[22px] bg-[#1D1D1F] text-white p-6 sm:p-8 flex flex-col justify-between">
          <div>
            <p className="text-sm text-[#A1A1A6]">Estimated monthly revenue missed</p>
            <div className="text-4xl sm:text-5xl font-display font-semibold tracking-[-0.03em] text-white mt-2 tabular-nums">
              {inr(monthlyMissed)}
            </div>
            <p className="text-xs text-[#A1A1A6] mt-3 leading-relaxed">
              Conservative estimate counting the first consultation only, excluding repeat dental procedures or family referrals.
            </p>
          </div>

          <div className="mt-6 pt-5 border-t border-white/10 flex flex-wrap gap-3">
            <a
              href={`https://wa.me/917066100748?text=${encodeURIComponent(
                `Hello ShrikantAI Innovation, we calculated ${inr(monthlyMissed)}/month in missed calls for ${clinic.clinicName} and would like to deploy Aditi.`,
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              className="px-5 py-2.5 rounded-full bg-[#0071E3] hover:bg-[#0077ED] text-white font-medium text-sm transition-colors whitespace-nowrap shrink-0"
            >
              Recover this with Aditi
            </a>
            <button
              type="button"
              onClick={onSwitchToVoice}
              className="px-5 py-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white font-medium text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Test Live Call
            </button>
          </div>
        </div>
      </section>

      {/* Clinic White-Label Personalization */}
      <section className="rounded-[28px] bg-white border border-black/[0.06] shadow-[0_8px_30px_rgba(0,0,0,0.04)] p-6 sm:p-8">
        <div className="max-w-2xl mb-6">
          <h2 className="text-xl font-semibold tracking-[-0.02em] text-[#1D1D1F]">Show this demo as your clinic</h2>
          <p className="text-sm text-[#6E6E73] mt-1">
            Type your clinic’s details and Aditi becomes your receptionist instantly. Copy the link to share it with your team.
          </p>
        </div>

        <form onSubmit={handleApply} className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label htmlFor="wl-name" className="block text-xs font-medium text-[#6E6E73] mb-1.5">
              Clinic name
            </label>
            <input
              id="wl-name"
              type="text"
              maxLength={40}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-xl bg-[#F5F5F7] border border-black/[0.06] px-3.5 py-2.5 text-sm text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/15"
            />
          </div>
          <div>
            <label htmlFor="wl-wa" className="block text-xs font-medium text-[#6E6E73] mb-1.5">
              Clinic WhatsApp number (10 digits)
            </label>
            <input
              id="wl-wa"
              type="tel"
              value={waDigits}
              onChange={(e) => setWaDigits(e.target.value)}
              className="w-full rounded-xl bg-[#F5F5F7] border border-black/[0.06] px-3.5 py-2.5 text-sm text-[#1D1D1F] font-mono focus:outline-none focus:bg-white focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/15"
            />
          </div>
          <div>
            <label htmlFor="wl-fee" className="block text-xs font-medium text-[#6E6E73] mb-1.5">
              Consultation fee
            </label>
            <input
              id="wl-fee"
              type="text"
              maxLength={20}
              value={fee}
              onChange={(e) => setFee(e.target.value)}
              className="w-full rounded-xl bg-[#F5F5F7] border border-black/[0.06] px-3.5 py-2.5 text-sm text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/15"
            />
          </div>
          <div>
            <label htmlFor="wl-addr" className="block text-xs font-medium text-[#6E6E73] mb-1.5">
              Area or address
            </label>
            <input
              id="wl-addr"
              type="text"
              maxLength={60}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full rounded-xl bg-[#F5F5F7] border border-black/[0.06] px-3.5 py-2.5 text-sm text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/15"
            />
          </div>
          <div>
            <label htmlFor="wl-open" className="block text-xs font-medium text-[#6E6E73] mb-1.5">
              Opens at (24h clock)
            </label>
            <input
              id="wl-open"
              type="number"
              min={5}
              max={22}
              value={openHour}
              onChange={(e) => setOpenHour(Number(e.target.value))}
              className="w-full rounded-xl bg-[#F5F5F7] border border-black/[0.06] px-3.5 py-2.5 text-sm text-[#1D1D1F] font-mono focus:outline-none focus:bg-white focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/15"
            />
          </div>
          <div>
            <label htmlFor="wl-close" className="block text-xs font-medium text-[#6E6E73] mb-1.5">
              Closes at (24h clock)
            </label>
            <input
              id="wl-close"
              type="number"
              min={6}
              max={23}
              value={closeHour}
              onChange={(e) => setCloseHour(Number(e.target.value))}
              className="w-full rounded-xl bg-[#F5F5F7] border border-black/[0.06] px-3.5 py-2.5 text-sm text-[#1D1D1F] font-mono focus:outline-none focus:bg-white focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/15"
            />
          </div>

          <div className="md:col-span-2 flex flex-wrap items-center gap-3 pt-2">
            <button
              type="submit"
              className="px-6 py-2.5 rounded-full bg-[#0071E3] hover:bg-[#0077ED] text-white font-medium text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Apply Branding
            </button>
            <button
              type="button"
              onClick={handleCopyLink}
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-[#1D1D1F] hover:bg-black text-white font-medium text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedLink ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              <span>{copiedLink ? 'Copied Clinic URL' : 'Copy Shareable Clinic Link'}</span>
            </button>
            {message && <span className="text-xs font-medium text-[#248A3D]">{message}</span>}
          </div>
        </form>
      </section>
    </div>
  );
}
