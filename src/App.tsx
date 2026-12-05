import { useCallback, useEffect, useState } from 'react';
import {
  buildClinicConfigForIndustry,
  getPresetMeta,
} from './shared/industryWorkflows.ts';
import type {
  AnalyticsSnapshot,
  AuthUser,
  ClinicConfig,
  FrontDeskTicket,
  IndustryId,
  TelemetryLogEntry,
} from './shared/types.ts';
import { AuthModal } from './components/AuthModal.tsx';
import { VoiceStudio } from './components/VoiceStudio.tsx';
import { AnalyticsConsole } from './components/AnalyticsConsole.tsx';
import { RoiWhiteLabel } from './components/RoiWhiteLabel.tsx';
import { WorkflowBuilder } from './components/WorkflowBuilder.tsx';

type WorkspaceTab = 'voice' | 'workflow' | 'analytics' | 'roi';

const STORAGE_KEY = 'aditi_industry_configs_v1';

function loadSavedIndustryConfigs(): Partial<Record<IndustryId, ClinicConfig>> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<Record<IndustryId, ClinicConfig>>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveIndustryConfigs(map: Partial<Record<IndustryId, ClinicConfig>>) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

function getInitialIndustryConfigs(): {
  activeIndustry: IndustryId;
  configs: Record<IndustryId, ClinicConfig>;
} {
  const saved = loadSavedIndustryConfigs();
  const configs: Record<IndustryId, ClinicConfig> = {
    dental: saved.dental?.workflow ? saved.dental : buildClinicConfigForIndustry('dental'),
    dermatologist: saved.dermatologist?.workflow
      ? saved.dermatologist
      : buildClinicConfigForIndustry('dermatologist'),
    ngo: saved.ngo?.workflow ? saved.ngo : buildClinicConfigForIndustry('ngo'),
  };

  let activeIndustry: IndustryId = 'dental';
  if (typeof window !== 'undefined') {
    try {
      const savedActive = window.localStorage.getItem('aditi_active_industry_v1');
      if (savedActive === 'dental' || savedActive === 'dermatologist' || savedActive === 'ngo') {
        activeIndustry = savedActive;
      }

      const q = new URLSearchParams(window.location.search);
      const indParam = q.get('industry');
      if (indParam === 'dental' || indParam === 'dermatologist' || indParam === 'ngo') {
        activeIndustry = indParam;
      }

      const target = { ...configs[activeIndustry] };
      const clinicParam = q.get('clinic');
      if (clinicParam) {
        target.clinicName = clinicParam.slice(0, 50);
        target.clinicId =
          `${activeIndustry}-${target.clinicName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` ||
          target.clinicId;
      }
      const feeParam = q.get('fee');
      if (feeParam) target.consultFee = feeParam.slice(0, 24);
      const addrParam = q.get('addr');
      if (addrParam) target.address = addrParam.slice(0, 60);
      const openParam = Number(q.get('open'));
      if (openParam >= 5 && openParam <= 22) target.openHour = openParam;
      const closeParam = Number(q.get('close'));
      if (closeParam >= 6 && closeParam <= 23 && closeParam > target.openHour) {
        target.closeHour = closeParam;
      }
      const waParam = q.get('wa');
      if (waParam) {
        let digits = waParam.replace(/\D/g, '');
        if (digits.length === 10) digits = `91${digits}`;
        if (/^91[6-9]\d{9}$/.test(digits)) {
          target.clinicWhatsApp = digits;
          target.clinicPhone = `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
        }
      }
      configs[activeIndustry] = target;
    } catch {
      // Ignore malformed query string
    }
  }

  return { activeIndustry, configs };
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
  const [initialState] = useState(getInitialIndustryConfigs);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('voice');
  const [activeIndustry, setActiveIndustry] = useState<IndustryId>(initialState.activeIndustry);
  const [industryConfigs, setIndustryConfigs] =
    useState<Record<IndustryId, ClinicConfig>>(initialState.configs);
  const clinic = industryConfigs[activeIndustry];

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

  const handleSelectIndustry = useCallback((industry: IndustryId) => {
    setActiveIndustry(industry);
    try {
      window.localStorage.setItem('aditi_active_industry_v1', industry);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleSaveClinicConfig = useCallback((nextClinic: ClinicConfig) => {
    const ind: IndustryId = nextClinic.industry ?? activeIndustry;
    setIndustryConfigs((prev) => {
      const updated = { ...prev, [ind]: { ...nextClinic, industry: ind } };
      saveIndustryConfigs(updated);
      return updated;
    });
    setActiveIndustry(ind);
    try {
      window.localStorage.setItem('aditi_active_industry_v1', ind);
    } catch {
      // Ignore storage errors
    }
  }, [activeIndustry]);

  const handleResetIndustry = useCallback((industry: IndustryId): ClinicConfig => {
    const fresh = buildClinicConfigForIndustry(industry);
    setIndustryConfigs((prev) => {
      const updated = { ...prev, [industry]: fresh };
      saveIndustryConfigs(updated);
      return updated;
    });
    return fresh;
  }, []);

  useEffect(() => {
    const agent = clinic.workflow?.agentName?.trim() || 'Aditi';
    const preset = getPresetMeta(clinic.industry);
    document.title = `${agent}, ${preset.name} AI receptionist for ${clinic.clinicName} | ShrikantAI Innovation`;
  }, [clinic.clinicName, clinic.industry, clinic.workflow?.agentName]);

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
      {/* Apple-Style Frosted 3-Zone Top Bar */}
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
            aria-label="Workspace navigation"
          >
            {(
              [
                { id: 'voice', label: 'Receptionist' },
                { id: 'workflow', label: 'Workflow' },
                { id: 'analytics', label: 'Requests' },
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
                WhatsApp Desk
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
            onSelectIndustry={handleSelectIndustry}
            onOpenWorkflow={() => setActiveTab('workflow')}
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

        {activeTab === 'workflow' && (
          <WorkflowBuilder
            clinic={clinic}
            onSelectIndustry={handleSelectIndustry}
            onSaveConfig={handleSaveClinicConfig}
            onResetIndustry={handleResetIndustry}
            onTestVoiceBot={() => setActiveTab('voice')}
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
            onUpdateClinic={handleSaveClinicConfig}
            onSwitchToVoice={() => setActiveTab('voice')}
          />
        )}
      </main>

      {/* Quiet Apple-Style Footer */}
      <footer className="max-w-7xl mx-auto px-4 sm:px-6 py-8 border-t border-black/[0.08] text-xs text-[#6E6E73] flex flex-col sm:flex-row justify-between gap-4">
        <span>ShrikantAI Innovation · Aditi AI Receptionist</span>
        <a
          href={`https://wa.me/917066100748?text=${encodeURIComponent(
            `Hello ShrikantAI Innovation, I would like to set up Aditi for ${clinic.clinicName} (${getPresetMeta(clinic.industry).name}).`,
          )}`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#0071E3] font-medium hover:underline whitespace-nowrap"
        >
          Get Aditi for my organization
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
