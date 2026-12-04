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
  const [sarvamEnabled, setSarvamEnabled] = useState<boolean>(false);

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
        return r.json() as Promise<{ sarvamConfigured?: boolean }>;
      })
      .then((health) => {
        if (cancelled) return;
        setBackendAvailable(true);
        setSarvamEnabled(Boolean(health?.sarvamConfigured));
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
    <div className="min-h-screen bg-[#F5F5F7] text-[#1D1D1F]">
      {/* Apple-Style Frosted 3-Zone Top Bar (2-row clean stack on mobile, single row on md+) */}
      <header className="sticky top-0 z-30 bg-[#F5F5F7]/85 backdrop-blur-xl border-b border-black/[0.08]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-wrap md:flex-nowrap items-center justify-between gap-x-4 md:gap-x-8">
          <button
            type="button"
            onClick={() => setActiveTab('voice')}
            className="order-1 h-12 md:h-14 flex items-center font-display text-[15px] sm:text-[17px] font-semibold tracking-[-0.02em] text-[#1D1D1F] whitespace-nowrap shrink-0 cursor-pointer"
          >
            ShrikantAI Innovation
          </button>

          <nav
            className="order-3 md:order-2 w-full md:w-auto flex items-center justify-between md:justify-center gap-2 sm:gap-8 border-t border-black/[0.06] md:border-t-0 text-[13px] font-medium"
            aria-label="Clinic navigation"
          >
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
                className={`flex-1 md:flex-none text-center py-2.5 md:py-4 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b-2 ${
                  activeTab === tab.id
                    ? 'text-[#1D1D1F] font-semibold border-[#0071E3]'
                    : 'text-[#6E6E73] hover:text-[#1D1D1F] border-transparent'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          <div className="order-2 md:order-3 h-12 md:h-14 flex items-center shrink-0">
            {backendAvailable ? (
              authUser ? (
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="px-3.5 sm:px-4 py-1.5 rounded-full border border-black/15 bg-white text-xs font-medium text-[#1D1D1F] hover:bg-[#E8E8ED] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Sign Out
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(true)}
                  className="px-3.5 sm:px-4 py-1.5 rounded-full bg-[#0071E3] hover:bg-[#0077ED] text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Staff Login
                </button>
              )
            ) : (
              <a
                href={`https://wa.me/${clinic.clinicWhatsApp}`}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3.5 sm:px-4 py-1.5 rounded-full bg-[#0071E3] hover:bg-[#0077ED] text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0 inline-block"
              >
                WhatsApp Clinic
              </a>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-12">
        {activeTab === 'voice' && (
          <VoiceStudio
            clinic={clinic}
            backendAvailable={backendAvailable}
            sarvamEnabled={sarvamEnabled}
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

      {/* Quiet Apple-Style Footer */}
      <footer className="max-w-7xl mx-auto px-4 sm:px-6 py-8 border-t border-black/[0.08] text-xs text-[#6E6E73] flex flex-col sm:flex-row justify-between gap-4">
        <span>ShrikantAI Innovation · Aditi AI Receptionist</span>
        <a
          href={`https://wa.me/917066100748?text=${encodeURIComponent(
            `Hello ShrikantAI Innovation, I would like to set up Aditi for ${clinic.clinicName}.`,
          )}`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#0071E3] font-medium hover:underline whitespace-nowrap"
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
