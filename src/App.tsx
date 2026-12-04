import { useCallback, useEffect, useState } from 'react';
import type {
  AnalyticsSnapshot,
  AuthUser,
  ClinicConfig,
  FrontDeskTicket,
  TelemetryLogEntry,
} from './shared/types.ts';
import { AuthModal } from './components/AuthModal.tsx';
import { VoiceStudio } from './components/VoiceStudio.tsx';
import { AnalyticsConsole } from './components/AnalyticsConsole.tsx';
import { RoiWhiteLabel } from './components/RoiWhiteLabel.tsx';

type WorkspaceTab = 'voice' | 'analytics' | 'roi';

function getInitialClinicFromUrl(): ClinicConfig {
  const base: ClinicConfig = {
    clinicId: 'smile-dental-pune',
    clinicName: 'Smile Dental Care',
    clinicWhatsApp: '917066100748',
    clinicPhone: '+91 70661 00748',
    consultFee: '₹300',
    address: 'Kothrud, Pune',
    openHour: 10,
    closeHour: 20,
  };

  if (typeof window === 'undefined') return base;
  try {
    const q = new URLSearchParams(window.location.search);
    const clinicParam = q.get('clinic');
    if (clinicParam) {
      base.clinicName = clinicParam.slice(0, 40);
      base.clinicId = base.clinicName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || base.clinicId;
    }
    const feeParam = q.get('fee');
    if (feeParam) base.consultFee = feeParam.slice(0, 20);
    const addrParam = q.get('addr');
    if (addrParam) base.address = addrParam.slice(0, 60);
    const openParam = Number(q.get('open'));
    if (openParam >= 5 && openParam <= 22) base.openHour = openParam;
    const closeParam = Number(q.get('close'));
    if (closeParam >= 6 && closeParam <= 23 && closeParam > base.openHour) base.closeHour = closeParam;
    const waParam = q.get('wa');
    if (waParam) {
      let digits = waParam.replace(/\D/g, '');
      if (digits.length === 10) digits = `91${digits}`;
      if (/^91[6-9]\d{9}$/.test(digits)) {
        base.clinicWhatsApp = digits;
        base.clinicPhone = `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
      }
    }
  } catch {
    // Ignore malformed query string
  }
  return base;
}

const EMPTY_ANALYTICS: AnalyticsSnapshot = {
  activeStreams: 0,
  peakStreams: 0,
  totalSessions: 0,
  totalTurns: 0,
  p50LatencyMs: 0,
  p95LatencyMs: 0,
  avgTtfbMs: 0,
  sub200msRatePct: 100,
  urgentEscalations: 0,
  confirmedBookings: 0,
  languageBreakdown: { en: 0, hi: 0, mr: 0 },
  recentLatencySeries: [],
};

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('voice');
  const [clinic, setClinic] = useState<ClinicConfig>(getInitialClinicFromUrl);
  const [analytics, setAnalytics] = useState<AnalyticsSnapshot>(EMPTY_ANALYTICS);
  const [tickets, setTickets] = useState<FrontDeskTicket[]>([]);
  const [logs, setLogs] = useState<TelemetryLogEntry[]>([]);

  // In-memory JWT session
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [adminClaimed, setAdminClaimed] = useState<boolean>(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [backendAvailable, setBackendAvailable] = useState<boolean>(false);

  const apiBase = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') || '';

  useEffect(() => {
    document.title = `Aditi, AI receptionist for ${clinic.clinicName} | ShrikantAI Innovation`;
  }, [clinic.clinicName]);

  useEffect(() => {
    const isStaticHost =
      !apiBase &&
      typeof window !== 'undefined' &&
      (window.location.hostname.endsWith('.github.io') || window.location.protocol === 'file:');
    if (isStaticHost) {
      setBackendAvailable(false);
      return;
    }

    let cancelled = false;
    fetch(`${apiBase}/api/health`)
      .then((r) => {
        if (!r.ok) throw new Error('No backend');
        return r.json();
      })
      .then(() => {
        if (cancelled) return;
        setBackendAvailable(true);
        return fetch(`${apiBase}/api/auth/status`)
          .then((r) => r.json())
          .then((d: { adminClaimed?: boolean }) => {
            if (!cancelled) setAdminClaimed(Boolean(d.adminClaimed));
          });
      })
      .catch(() => {
        if (!cancelled) setBackendAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apiBase]);

  const refreshTickets = useCallback(
    async (revealPlaintext: boolean) => {
      if (!backendAvailable) return;
      const headers: Record<string, string> = {};
      if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
      const res = await fetch(`${apiBase}/api/tickets?reveal=${revealPlaintext ? 'true' : 'false'}`, { headers });
      if (res.ok) {
        const data = (await res.json()) as { tickets: FrontDeskTicket[] };
        setTickets(data.tickets);
      }
    },
    [accessToken, apiBase, backendAvailable],
  );

  // Background real-time WebSocket stream when backend is active
  useEffect(() => {
    if (!backendAvailable) return;
    const wsOrigin = apiBase
      ? apiBase.replace(/^http/, 'ws')
      : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`;
    const query = accessToken ? `?token=${encodeURIComponent(accessToken)}` : '';
    const ws = new WebSocket(`${wsOrigin}/ws/telemetry${query}`);

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data) as {
          event: string;
          payload: unknown;
        };
        if (msg.event === 'telemetry:init') {
          const init = msg.payload as {
            analytics: AnalyticsSnapshot;
            tickets: FrontDeskTicket[];
            logs: TelemetryLogEntry[];
          };
          setAnalytics(init.analytics);
          setTickets(init.tickets);
          setLogs(init.logs);
        } else if (msg.event === 'analytics:update') {
          setAnalytics(msg.payload as AnalyticsSnapshot);
        } else if (msg.event === 'log:new') {
          const logEntry = msg.payload as TelemetryLogEntry;
          setLogs((prev) => [logEntry, ...prev.filter((l) => l.id !== logEntry.id)].slice(0, 120));
        } else if (msg.event === 'ticket:updated') {
          const updated = msg.payload as FrontDeskTicket;
          setTickets((prev) => {
            const exists = prev.some((t) => t.id === updated.id);
            if (!exists) return [updated, ...prev];
            return prev.map((t) => (t.id === updated.id ? updated : t));
          });
        }
      } catch {
        // Ignore malformed frame
      }
    };

    return () => {
      ws.close();
    };
  }, [accessToken, apiBase, backendAvailable]);

  const handleAuthenticated = (
    token: string,
    _refreshToken: string,
    _expiresAt: number,
    user: AuthUser,
  ) => {
    setAccessToken(token);
    setAuthUser(user);
    setAdminClaimed(true);
  };

  const handleSignOut = () => {
    setAccessToken(null);
    setAuthUser(null);
  };

  return (
    <div className="min-h-screen bg-[#09111E] text-[#EAF0F6]">
      {/* Clean 3-Zone Clinic Top Bar */}
      <header className="sticky top-0 z-30 bg-[#09111E]/90 backdrop-blur-md border-b border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveTab('voice')}
            className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            ShrikantAI Innovation
          </button>

          <nav className="flex items-center gap-5 sm:gap-8 overflow-x-auto text-sm font-medium" aria-label="Clinic navigation">
            {(
              [
                { id: 'voice', label: 'Receptionist' },
                { id: 'analytics', label: 'Appointments' },
                { id: 'roi', label: 'ROI & Branding' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  activeTab === tab.id
                    ? 'text-white border-b-2 border-[#22A699]'
                    : 'text-[#9FB1C4] hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          <div className="shrink-0">
            {backendAvailable ? (
              authUser ? (
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="px-4 py-2 rounded-lg border border-white/15 text-xs font-semibold text-white hover:bg-white/5 transition-colors whitespace-nowrap shrink-0"
                >
                  Sign Out
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(true)}
                  className="px-4 py-2 rounded-lg bg-[#22A699] hover:bg-[#3CC9B8] text-[#04201D] text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                >
                  Staff Login
                </button>
              )
            ) : (
              <a
                href={`https://wa.me/${clinic.clinicWhatsApp}`}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 rounded-lg bg-[#22A699] hover:bg-[#3CC9B8] text-[#04201D] text-xs font-semibold transition-colors whitespace-nowrap shrink-0 inline-block"
              >
                WhatsApp Clinic
              </a>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8 sm:py-10">
        {activeTab === 'voice' && (
          <VoiceStudio
            clinic={clinic}
            backendAvailable={backendAvailable}
            apiBase={apiBase}
            onTicketUpdated={(t) => {
              setTickets((prev) => {
                const exists = prev.some((item) => item.id === t.id);
                const next = exists ? prev.map((item) => (item.id === t.id ? t : item)) : [t, ...prev];
                if (!backendAvailable) {
                  setAnalytics((prevA) => ({
                    ...prevA,
                    totalSessions: next.length,
                    confirmedBookings: next.filter((x) => x.status === 'confirmed').length,
                    urgentEscalations: next.filter((x) => x.urgent).length,
                    languageBreakdown: {
                      en: next.filter((x) => x.language === 'en').length,
                      hi: next.filter((x) => x.language === 'hi').length,
                      mr: next.filter((x) => x.language === 'mr').length,
                    },
                  }));
                }
                return next;
              });
            }}
          />
        )}

        {activeTab === 'analytics' && (
          <AnalyticsConsole
            analytics={analytics}
            tickets={tickets}
            logs={logs}
            accessToken={accessToken}
            onRequestAuth={() => setAuthModalOpen(true)}
            onRefreshTickets={refreshTickets}
          />
        )}

        {activeTab === 'roi' && (
          <RoiWhiteLabel
            clinic={clinic}
            onUpdateClinic={setClinic}
            onSwitchToVoice={() => setActiveTab('voice')}
          />
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="max-w-7xl mx-auto px-4 sm:px-6 py-8 border-t border-white/10 text-xs text-[#7F93A8] flex flex-col sm:flex-row justify-between gap-4">
        <span>ShrikantAI Innovation · Aditi AI Receptionist</span>
        <a
          href={`https://wa.me/917066100748?text=${encodeURIComponent(
            `Hello ShrikantAI Innovation, I would like to set up Aditi for ${clinic.clinicName}.`,
          )}`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#F5B83D] font-semibold hover:underline whitespace-nowrap"
        >
          Get Aditi for my clinic
        </a>
      </footer>

      <AuthModal
        open={authModalOpen}
        adminClaimed={adminClaimed}
        clinicId={clinic.clinicId}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={handleAuthenticated}
      />
    </div>
  );
}
