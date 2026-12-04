import { useState } from 'react';
import { Eye, EyeOff, Lock, Search } from 'lucide-react';
import type { AnalyticsSnapshot, FrontDeskTicket, TelemetryLogEntry } from '../shared/types.ts';

interface AnalyticsConsoleProps {
  analytics: AnalyticsSnapshot;
  tickets: FrontDeskTicket[];
  logs: TelemetryLogEntry[];
  accessToken: string | null;
  onRequestAuth: () => void;
  onRefreshTickets: (revealPlaintext: boolean) => Promise<void>;
}

const LANGUAGE_LABELS: Record<string, string> = {
  en: 'English',
  hi: 'हिंदी',
  mr: 'मराठी',
};

function formatHumanEvent(entry: TelemetryLogEntry): { label: string; detail: string } {
  if (entry.eventType === 'triage_escalation') {
    return { label: 'Urgent Call', detail: 'Urgent symptom reported — handed to clinic staff' };
  }
  if (entry.eventType === 'voice_turn') {
    return { label: 'Patient Reply', detail: `Aditi replied in ${LANGUAGE_LABELS[entry.language] || 'English'}` };
  }
  if (entry.eventType === 'ws_connect') {
    return { label: 'Call Started', detail: 'New patient call answered by Aditi' };
  }
  if (entry.eventType === 'ws_disconnect') {
    return { label: 'Call Ended', detail: 'Patient call completed' };
  }
  if (entry.eventType === 'oauth_token') {
    return { label: 'Staff Access', detail: 'Clinic staff signed in to view patient contacts' };
  }
  if (entry.eventType === 'lambda_dispatch') {
    return { label: 'Clinic Sync', detail: 'Appointment request forwarded to clinic system' };
  }
  return { label: 'Notice', detail: entry.message };
}

export function AnalyticsConsole({
  analytics,
  tickets,
  logs,
  accessToken,
  onRequestAuth,
  onRefreshTickets,
}: AnalyticsConsoleProps) {
  const [revealPii, setRevealPii] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const handleToggleReveal = async () => {
    if (!accessToken) {
      onRequestAuth();
      return;
    }
    const next = !revealPii;
    setRevealPii(next);
    await onRefreshTickets(next);
  };

  const filteredTickets = tickets.filter((t) => {
    if (statusFilter !== 'all' && t.status !== statusFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        t.patientName.toLowerCase().includes(q) ||
        t.reason.toLowerCase().includes(q) ||
        t.preferredSlot.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const totalLangCount =
    analytics.languageBreakdown.en + analytics.languageBreakdown.hi + analytics.languageBreakdown.mr;

  const clinicEvents = logs.filter((e) => e.eventType !== 'error');

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-2">
        <div>
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-[-0.03em] text-[#1D1D1F]">
            Clinic Appointments & Call Summary
          </h1>
          <p className="text-sm sm:text-base text-[#6E6E73] mt-1.5">
            Live patient requests captured by Aditi, call outcomes, and language breakdown.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleToggleReveal()}
          className="self-start sm:self-auto inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white border border-black/[0.08] shadow-[0_1px_4px_rgba(0,0,0,0.04)] text-xs font-medium text-[#1D1D1F] hover:bg-[#E8E8ED] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {revealPii ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          <span>{revealPii ? 'Hide Patient Numbers' : accessToken ? 'Show Patient Numbers' : 'Staff Sign In to View Numbers'}</span>
        </button>
      </div>

      {/* Apple Health Style Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="rounded-[22px] bg-white border border-black/[0.06] shadow-[0_4px_20px_rgba(0,0,0,0.03)] p-5">
          <div className="text-xs font-medium text-[#6E6E73]">Active Calls Now</div>
          <div className="text-3xl font-display font-semibold text-[#1D1D1F] mt-1.5 tabular-nums">
            {analytics.activeStreams}
          </div>
          <div className="text-xs text-[#86868B] mt-1 tabular-nums">
            {analytics.totalSessions} total calls handled
          </div>
        </div>

        <div className="rounded-[22px] bg-white border border-black/[0.06] shadow-[0_4px_20px_rgba(0,0,0,0.03)] p-5">
          <div className="text-xs font-medium text-[#6E6E73]">Confirmed Appointments</div>
          <div className="text-3xl font-display font-semibold text-[#248A3D] mt-1.5 tabular-nums">
            {analytics.confirmedBookings}
          </div>
          <div className="text-xs text-[#86868B] mt-1">Ready for front desk</div>
        </div>

        <div className="rounded-[22px] bg-white border border-black/[0.06] shadow-[0_4px_20px_rgba(0,0,0,0.03)] p-5">
          <div className="text-xs font-medium text-[#6E6E73]">Urgent Handovers</div>
          <div className="text-3xl font-display font-semibold text-[#D97706] mt-1.5 tabular-nums">
            {analytics.urgentEscalations}
          </div>
          <div className="text-xs text-[#86868B] mt-1">Escalated to clinic phone</div>
        </div>

        <div className="rounded-[22px] bg-white border border-black/[0.06] shadow-[0_4px_20px_rgba(0,0,0,0.03)] p-5">
          <div className="text-xs font-medium text-[#6E6E73]">Response Speed</div>
          <div className="text-3xl font-display font-semibold text-[#0071E3] mt-1.5 tabular-nums">
            {analytics.avgTtfbMs > 0 ? `${analytics.avgTtfbMs} ms` : 'Instant'}
          </div>
          <div className="text-xs text-[#86868B] mt-1">Zero hold time for patients</div>
        </div>
      </div>

      {/* Patient Requests Table + Language Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-8 rounded-[24px] bg-white border border-black/[0.06] shadow-[0_4px_20px_rgba(0,0,0,0.03)] p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-black/[0.06]">
            <h2 className="text-base font-semibold text-[#1D1D1F]">Patient Appointment Requests</h2>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:flex-none min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-[#86868B] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search patient or reason…"
                  aria-label="Search patient requests"
                  className="w-full sm:w-52 pl-8 pr-3.5 py-1.5 rounded-full bg-[#F5F5F7] border border-black/[0.05] text-xs text-[#1D1D1F] placeholder-[#86868B] focus:outline-none focus:bg-white focus:border-[#0071E3]"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter by status"
                className="px-3.5 py-1.5 rounded-full bg-[#F5F5F7] border border-black/[0.05] text-xs text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3]"
              >
                <option value="all">All statuses</option>
                <option value="confirmed">Confirmed</option>
                <option value="escalated">Urgent</option>
                <option value="in_progress">In progress</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto mt-3">
            {filteredTickets.length === 0 ? (
              <div className="py-12 text-center text-sm text-[#86868B]">
                No patient requests yet. Start a demo call in Receptionist to see requests appear live.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-black/[0.06] text-[#6E6E73]">
                    <th className="py-2.5 pr-3 font-medium">Patient</th>
                    <th className="py-2.5 px-3 font-medium">Mobile</th>
                    <th className="py-2.5 px-3 font-medium">Reason</th>
                    <th className="py-2.5 px-3 font-medium">Preferred Slot</th>
                    <th className="py-2.5 px-3 font-medium">Language</th>
                    <th className="py-2.5 pl-3 text-right font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.05]">
                  {filteredTickets.map((t) => (
                    <tr key={t.id} className="hover:bg-[#F5F5F7]/70 transition-colors">
                      <td className="py-3 pr-3 text-[#1D1D1F] font-medium">
                        {t.patientName || 'Waiting…'}
                        {t.piiMasked && (
                          <Lock className="inline w-3 h-3 ml-1.5 text-[#86868B]" aria-label="Protected" />
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono text-[#1D1D1F]">{t.mobile || '—'}</td>
                      <td className="py-3 px-3 text-[#1D1D1F] max-w-[180px] truncate">{t.reason || '—'}</td>
                      <td className="py-3 px-3 text-[#1D1D1F]">{t.preferredSlot || '—'}</td>
                      <td className="py-3 px-3 text-[#6E6E73]">{LANGUAGE_LABELS[t.language] || t.language}</td>
                      <td className="py-3 pl-3 text-right">
                        <span
                          className={
                            t.urgent
                              ? 'text-[#FF3B30] font-semibold'
                              : t.status === 'confirmed'
                                ? 'text-[#248A3D] font-semibold'
                                : 'text-[#B25000] font-medium'
                          }
                        >
                          {t.urgent ? 'Urgent' : t.status === 'confirmed' ? 'Confirmed' : 'In progress'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>

        {/* Languages Spoken */}
        <div className="lg:col-span-4 rounded-[24px] bg-white border border-black/[0.06] shadow-[0_4px_20px_rgba(0,0,0,0.03)] p-6 flex flex-col justify-between">
          <div>
            <h2 className="text-base font-semibold text-[#1D1D1F] mb-4">Languages Spoken</h2>
            <div className="space-y-4 text-sm">
              {(
                [
                  { code: 'en', label: 'English' },
                  { code: 'hi', label: 'हिंदी (Hindi)' },
                  { code: 'mr', label: 'मराठी (Marathi)' },
                ] as const
              ).map((item) => {
                const count = analytics.languageBreakdown[item.code];
                const pct = totalLangCount > 0 ? Math.round((count / totalLangCount) * 100) : 0;
                return (
                  <div key={item.code}>
                    <div className="flex justify-between text-xs mb-1.5">
                      <span className="text-[#1D1D1F] font-medium">{item.label}</span>
                      <span className="font-mono text-[#6E6E73] tabular-nums">
                        {count} ({pct}%)
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-[#F5F5F7] overflow-hidden">
                      <div
                        className="h-full bg-[#0071E3] rounded-full transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-black/[0.06]">
            <h3 className="text-xs font-semibold text-[#1D1D1F] mb-2">Recent Clinic Activity</h3>
            <div className="space-y-2 max-h-44 overflow-y-auto text-xs">
              {clinicEvents.length === 0 ? (
                <p className="text-[#86868B]">Call activity will appear here automatically.</p>
              ) : (
                clinicEvents.slice(0, 8).map((entry) => {
                  const formatted = formatHumanEvent(entry);
                  return (
                    <div key={entry.id} className="flex items-start justify-between gap-2 text-[#6E6E73]">
                      <span className="truncate">{formatted.detail}</span>
                      <span className="font-mono text-[11px] text-[#86868B] shrink-0">
                        {new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
