import { useState } from 'react';
import { ChevronRight, Eye, EyeOff, Lock, MessageSquareText, Search, X } from 'lucide-react';
import { getPresetMeta } from '../shared/industryWorkflows.ts';
import type {
  AnalyticsSnapshot,
  CallTranscriptTurn,
  FrontDeskTicket,
  TelemetryLogEntry,
} from '../shared/types.ts';

interface AnalyticsConsoleProps {
  analytics: AnalyticsSnapshot;
  tickets: FrontDeskTicket[];
  logs: TelemetryLogEntry[];
  transcriptsBySession?: Record<string, CallTranscriptTurn[]>;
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
    return { label: 'Urgent Call', detail: 'Urgent symptom reported — handed to staff' };
  }
  if (entry.eventType === 'voice_turn') {
    return { label: 'Agent Reply', detail: `Responded in ${LANGUAGE_LABELS[entry.language] || 'English'}` };
  }
  if (entry.eventType === 'ws_connect') {
    return { label: 'Call Started', detail: 'Incoming call answered by agent' };
  }
  if (entry.eventType === 'ws_disconnect') {
    return { label: 'Call Ended', detail: 'Call session completed' };
  }
  if (entry.eventType === 'oauth_token') {
    return { label: 'Staff Access', detail: 'Admin authenticated to decrypt contacts' };
  }
  if (entry.eventType === 'lambda_dispatch') {
    return { label: 'Webhook Sync', detail: 'Ticket forwarded to external system' };
  }
  return { label: 'Notice', detail: entry.message };
}

export function AnalyticsConsole({
  analytics,
  tickets,
  logs,
  transcriptsBySession = {},
  accessToken,
  onRequestAuth,
  onRefreshTickets,
}: AnalyticsConsoleProps) {
  const [revealPii, setRevealPii] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);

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
        t.preferredSlot.toLowerCase().includes(q) ||
        t.clinicName.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const selectedTicket = tickets.find((t) => t.id === selectedTicketId) ?? null;
  const selectedTranscript = selectedTicket ? transcriptsBySession[selectedTicket.id] ?? [] : [];

  const totalLangCount =
    analytics.languageBreakdown.en + analytics.languageBreakdown.hi + analytics.languageBreakdown.mr;

  const clinicEvents = logs.filter((e) => e.eventType !== 'error');

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">
            Call Logs, Transcripts & Analytics
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Audit live calls, extracted custom workflow variables, language splits, and conversation transcripts.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleToggleReveal()}
          className="self-start sm:self-auto inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {revealPii ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          <span>{revealPii ? 'Hide Caller Numbers' : accessToken ? 'Decrypt Caller Numbers' : 'Staff Sign In to Decrypt'}</span>
        </button>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="rounded-xl bg-white border border-slate-200 p-4">
          <div className="text-xs font-medium text-slate-500">Active Streams</div>
          <div className="text-2xl font-display font-semibold text-slate-900 mt-1 tabular-nums">
            {analytics.activeStreams}
          </div>
          <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {analytics.totalSessions} total calls logged
          </div>
        </div>

        <div className="rounded-xl bg-white border border-slate-200 p-4">
          <div className="text-xs font-medium text-slate-500">Confirmed Bookings</div>
          <div className="text-2xl font-display font-semibold text-emerald-700 mt-1 tabular-nums">
            {analytics.confirmedBookings}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Synced to front desk</div>
        </div>

        <div className="rounded-xl bg-white border border-slate-200 p-4">
          <div className="text-xs font-medium text-slate-500">Urgent Escalations</div>
          <div className="text-2xl font-display font-semibold text-amber-600 mt-1 tabular-nums">
            {analytics.urgentEscalations}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Routed to desk phone</div>
        </div>

        <div className="rounded-xl bg-white border border-slate-200 p-4">
          <div className="text-xs font-medium text-slate-500">Avg Response TTFB</div>
          <div className="text-2xl font-display font-semibold text-indigo-600 mt-1 tabular-nums">
            {analytics.avgTtfbMs > 0 ? `${analytics.avgTtfbMs} ms` : 'Instant'}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Sub-200ms streaming</div>
        </div>
      </div>

      {/* Call Logs Table + Inspector / Language Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-8 rounded-xl bg-white border border-slate-200 p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">Call History & Extracted Leads</h2>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:flex-none min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search caller, org, reason…"
                  aria-label="Search call logs"
                  className="w-full sm:w-52 pl-8 pr-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-indigo-600"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter by status"
                className="px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-600"
              >
                <option value="all">All outcomes</option>
                <option value="confirmed">Confirmed</option>
                <option value="escalated">Urgent</option>
                <option value="in_progress">In progress</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto mt-3">
            {filteredTickets.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">
                No call logs yet. Start a live voice call in Agents Studio or Call Studio to inspect transcripts and extracted details here.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2.5 pr-3 font-medium">Caller</th>
                    <th className="py-2.5 px-3 font-medium">Agent / Org</th>
                    <th className="py-2.5 px-3 font-medium">Mobile</th>
                    <th className="py-2.5 px-3 font-medium">Captured Intent</th>
                    <th className="py-2.5 px-3 font-medium">Slot</th>
                    <th className="py-2.5 px-3 font-medium">Lang</th>
                    <th className="py-2.5 pl-3 text-right font-medium">Outcome</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredTickets.map((t) => {
                    const isSelected = t.id === selectedTicketId;
                    return (
                      <tr
                        key={t.id}
                        onClick={() => setSelectedTicketId(isSelected ? null : t.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-indigo-50/50' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="py-3 pr-3 text-slate-900 font-medium">
                          <span className="inline-flex items-center gap-1">
                            {t.patientName || 'Waiting…'}
                            {t.piiMasked && (
                              <Lock className="inline w-3 h-3 text-slate-400" aria-label="Encrypted" />
                            )}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-slate-600">
                          <div className="truncate max-w-[140px]">{t.clinicName}</div>
                          <div className="text-[11px] text-slate-400">{getPresetMeta(t.industry).name}</div>
                        </td>
                        <td className="py-3 px-3 font-mono text-slate-700 tabular-nums">{t.mobile || '—'}</td>
                        <td className="py-3 px-3 text-slate-700 max-w-[160px] truncate">{t.reason || '—'}</td>
                        <td className="py-3 px-3 text-slate-700">{t.preferredSlot || '—'}</td>
                        <td className="py-3 px-3 text-slate-600">{LANGUAGE_LABELS[t.language] || t.language}</td>
                        <td className="py-3 pl-3 text-right">
                          <span className="inline-flex items-center gap-1">
                            <span
                              className={
                                t.urgent
                                  ? 'text-red-600 font-semibold'
                                  : t.status === 'confirmed'
                                    ? 'text-emerald-700 font-semibold'
                                    : 'text-amber-700 font-medium'
                              }
                            >
                              {t.urgent ? 'Urgent' : t.status === 'confirmed' ? 'Confirmed' : 'In progress'}
                            </span>
                            <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>

        {/* Right Column: Transcript Inspector when row selected, or Language Breakdown */}
        <div className="lg:col-span-4 space-y-5">
          {selectedTicket ? (
            <section className="rounded-xl bg-white border border-slate-200 p-5 space-y-4">
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-200">
                <div>
                  <div className="text-xs font-medium text-indigo-600 inline-flex items-center gap-1.5">
                    <MessageSquareText className="w-3.5 h-3.5" />
                    <span>Call Transcript & Extraction</span>
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 mt-0.5">
                    {selectedTicket.patientName || 'Active Session'}
                  </h3>
                  <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                    {selectedTicket.clinicName} · {selectedTicket.latencyMs} ms
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedTicketId(null)}
                  aria-label="Close transcript inspector"
                  className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-2 text-xs">
                <div className="font-semibold text-slate-700">Extracted Variables</div>
                <dl className="divide-y divide-slate-100 rounded-lg bg-slate-50 border border-slate-200 px-3">
                  <div className="py-2 flex justify-between gap-2">
                    <dt className="text-slate-500">Mobile</dt>
                    <dd className="font-mono text-slate-900">{selectedTicket.mobile || '—'}</dd>
                  </div>
                  <div className="py-2 flex justify-between gap-2">
                    <dt className="text-slate-500">Purpose</dt>
                    <dd className="text-slate-900 text-right">{selectedTicket.reason || '—'}</dd>
                  </div>
                  <div className="py-2 flex justify-between gap-2">
                    <dt className="text-slate-500">Preferred Slot</dt>
                    <dd className="text-slate-900 text-right">{selectedTicket.preferredSlot || '—'}</dd>
                  </div>
                  {selectedTicket.customAnswers &&
                    Object.entries(selectedTicket.customAnswers).map(([k, v]) => (
                      <div key={k} className="py-2 flex justify-between gap-2">
                        <dt className="text-slate-500 font-mono text-[11px]">{k}</dt>
                        <dd className="text-slate-900 text-right">{v}</dd>
                      </div>
                    ))}
                </dl>
              </div>

              <div className="space-y-2 text-xs">
                <div className="font-semibold text-slate-700">Conversation Transcript</div>
                {selectedTranscript.length === 0 ? (
                  <p className="text-slate-500">
                    Transcript recording is stored per live call session in this browser.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                    {selectedTranscript.map((turn) => (
                      <div
                        key={turn.id}
                        className={`rounded-lg p-2.5 ${
                          turn.who === 'agent'
                            ? 'bg-indigo-50/60 text-slate-900'
                            : 'bg-slate-100 text-slate-900'
                        }`}
                      >
                        <div className="text-[11px] font-semibold text-slate-600 mb-0.5">
                          {turn.who === 'agent' ? 'Voice Agent' : 'Caller'}
                        </div>
                        <div className="leading-relaxed">{turn.text}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          ) : (
            <div className="rounded-xl bg-white border border-slate-200 p-5 flex flex-col justify-between">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 mb-4">Languages Spoken</h2>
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
                          <span className="text-slate-900 font-medium">{item.label}</span>
                          <span className="font-mono text-slate-600 tabular-nums">
                            {count} ({pct}%)
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className="h-full bg-indigo-600 rounded-full transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="mt-6 pt-4 border-t border-slate-200">
                <h3 className="text-xs font-semibold text-slate-900 mb-2">Recent Platform Events</h3>
                <div className="space-y-2 max-h-44 overflow-y-auto text-xs">
                  {clinicEvents.length === 0 ? (
                    <p className="text-slate-500">Click any call row to inspect transcript & extracted variables.</p>
                  ) : (
                    clinicEvents.slice(0, 8).map((entry) => {
                      const formatted = formatHumanEvent(entry);
                      return (
                        <div key={entry.id} className="flex items-start justify-between gap-2 text-slate-600">
                          <span className="truncate">{formatted.detail}</span>
                          <span className="font-mono text-[11px] text-slate-400 shrink-0 tabular-nums">
                            {new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
