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
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/10 pb-5">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Clinic Appointments & Call Summary
          </h1>
          <p className="text-sm text-[#9FB1C4] mt-1">
            Live patient requests captured by Aditi, call outcomes, and language breakdown.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleToggleReveal()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-white/15 text-xs font-semibold text-white hover:bg-white/5 transition-colors whitespace-nowrap shrink-0"
        >
          {revealPii ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          <span>{revealPii ? 'Hide Patient Numbers' : accessToken ? 'Show Patient Numbers' : 'Staff Sign In to View Numbers'}</span>
        </button>
      </div>

      {/* Clinic Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="rounded-xl bg-[#101C2E] border border-white/10 p-4">
          <div className="text-xs text-[#9FB1C4]">Active Calls Now</div>
          <div className="text-2xl font-mono font-semibold text-white mt-1 tabular-nums">
            {analytics.activeStreams}
          </div>
          <div className="text-xs text-[#7F93A8] mt-1 tabular-nums">
            {analytics.totalSessions} total calls handled
          </div>
        </div>

        <div className="rounded-xl bg-[#101C2E] border border-white/10 p-4">
          <div className="text-xs text-[#9FB1C4]">Confirmed Appointments</div>
          <div className="text-2xl font-mono font-semibold text-[#3CC9B8] mt-1 tabular-nums">
            {analytics.confirmedBookings}
          </div>
          <div className="text-xs text-[#7F93A8] mt-1">Ready for front desk</div>
        </div>

        <div className="rounded-xl bg-[#101C2E] border border-white/10 p-4">
          <div className="text-xs text-[#9FB1C4]">Urgent Handovers</div>
          <div className="text-2xl font-mono font-semibold text-amber-300 mt-1 tabular-nums">
            {analytics.urgentEscalations}
          </div>
          <div className="text-xs text-[#7F93A8] mt-1">Escalated to clinic phone</div>
        </div>

        <div className="rounded-xl bg-[#101C2E] border border-white/10 p-4">
          <div className="text-xs text-[#9FB1C4]">Response Speed</div>
          <div className="text-2xl font-mono font-semibold text-white mt-1 tabular-nums">
            {analytics.avgTtfbMs > 0 ? `${analytics.avgTtfbMs} ms` : 'Instant'}
          </div>
          <div className="text-xs text-[#7F93A8] mt-1">Zero hold time for patients</div>
        </div>
      </div>

      {/* Patient Requests Table + Language Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-8 rounded-xl bg-[#101C2E] border border-white/10 p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/10">
            <h2 className="text-base font-semibold text-white">Patient Appointment Requests</h2>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#7F93A8] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search patient or reason…"
                  aria-label="Search patient requests"
                  className="pl-8 pr-3 py-1.5 rounded-lg bg-[#09111E] border border-white/10 text-xs text-white placeholder-[#7F93A8] focus:outline-none focus:border-[#22A699]"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter by status"
                className="px-3 py-1.5 rounded-lg bg-[#09111E] border border-white/10 text-xs text-white focus:outline-none focus:border-[#22A699]"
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
              <div className="py-12 text-center text-sm text-[#7F93A8]">
                No patient requests yet. Start a demo call in Receptionist to see requests appear live.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/10 text-[#9FB1C4]">
                    <th className="py-2.5 pr-3 font-medium">Patient</th>
                    <th className="py-2.5 px-3 font-medium">Mobile</th>
                    <th className="py-2.5 px-3 font-medium">Reason</th>
                    <th className="py-2.5 px-3 font-medium">Preferred Slot</th>
                    <th className="py-2.5 px-3 font-medium">Language</th>
                    <th className="py-2.5 pl-3 text-right font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {filteredTickets.map((t) => (
                    <tr key={t.id} className="hover:bg-white/[0.02]">
                      <td className="py-3 pr-3 text-white font-medium">
                        {t.patientName || 'Waiting…'}
                        {t.piiMasked && (
                          <Lock className="inline w-3 h-3 ml-1.5 text-[#7F93A8]" aria-label="Protected" />
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono text-[#EAF0F6]">{t.mobile || '—'}</td>
                      <td className="py-3 px-3 text-[#EAF0F6] max-w-[180px] truncate">{t.reason || '—'}</td>
                      <td className="py-3 px-3 text-[#EAF0F6]">{t.preferredSlot || '—'}</td>
                      <td className="py-3 px-3 text-[#9FB1C4]">{LANGUAGE_LABELS[t.language] || t.language}</td>
                      <td className="py-3 pl-3 text-right">
                        <span
                          className={
                            t.urgent
                              ? 'text-rose-400 font-semibold'
                              : t.status === 'confirmed'
                                ? 'text-emerald-400 font-semibold'
                                : 'text-amber-300'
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
        <div className="lg:col-span-4 rounded-xl bg-[#101C2E] border border-white/10 p-5 flex flex-col justify-between">
          <div>
            <h2 className="text-base font-semibold text-white mb-4">Languages Spoken</h2>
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
                      <span className="text-[#EAF0F6]">{item.label}</span>
                      <span className="font-mono text-[#9FB1C4] tabular-nums">
                        {count} ({pct}%)
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-white/5 overflow-hidden">
                      <div
                        className="h-full bg-[#22A699] transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-white/10">
            <h3 className="text-xs font-semibold text-white mb-2">Recent Clinic Activity</h3>
            <div className="space-y-2 max-h-44 overflow-y-auto text-xs">
              {clinicEvents.length === 0 ? (
                <p className="text-[#7F93A8]">Call activity will appear here automatically.</p>
              ) : (
                clinicEvents.slice(0, 8).map((entry) => {
                  const formatted = formatHumanEvent(entry);
                  return (
                    <div key={entry.id} className="flex items-start justify-between gap-2 text-[#9FB1C4]">
                      <span className="truncate">{formatted.detail}</span>
                      <span className="font-mono text-[11px] text-[#7F93A8] shrink-0">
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
