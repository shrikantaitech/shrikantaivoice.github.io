import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AudioWaveform,
  BarChart3,
  Bot,
  Megaphone,
  Menu,
  Phone,
  PhoneCall,
  Plug,
  Plus,
  X,
} from 'lucide-react';
import {
  buildClinicConfigForIndustry,
  getEffectiveWorkflow,
  getPresetMeta,
} from './shared/industryWorkflows.ts';
import type {
  AnalyticsSnapshot,
  AuthUser,
  CallTranscriptTurn,
  ClinicConfig,
  FrontDeskTicket,
  IndustryId,
  TelemetryLogEntry,
} from './shared/types.ts';
import { AgentsHub } from './components/AgentsHub.tsx';
import { AnalyticsConsole } from './components/AnalyticsConsole.tsx';
import { AuthModal } from './components/AuthModal.tsx';
import { CampaignsPanel } from './components/CampaignsPanel.tsx';
import { IntegrationsPanel } from './components/IntegrationsPanel.tsx';
import { PhoneChannelsPanel } from './components/PhoneChannelsPanel.tsx';
import { VoiceStudio } from './components/VoiceStudio.tsx';

type PlatformSection =
  | 'agents'
  | 'call_studio'
  | 'call_logs'
  | 'campaigns'
  | 'phone_numbers'
  | 'integrations';

const AGENTS_STORAGE_KEY = 'shrikantai_agents_v1';
const LEGACY_AGENTS_STORAGE_KEY = 'omnidim_agents_v1';
const LEGACY_INDUSTRY_STORAGE_KEY = 'aditi_industry_configs_v1';
const ACTIVE_AGENT_STORAGE_KEY = 'shrikantai_active_agent_v1';

const NAV_ITEMS: Array<{
  id: PlatformSection;
  label: string;
  icon: typeof Bot;
}> = [
  { id: 'agents', label: 'Agents Studio', icon: Bot },
  { id: 'call_studio', label: 'Call Studio', icon: PhoneCall },
  { id: 'call_logs', label: 'Call Logs', icon: BarChart3 },
  { id: 'campaigns', label: 'Campaigns', icon: Megaphone },
  { id: 'phone_numbers', label: 'Phone Numbers', icon: Phone },
  { id: 'integrations', label: 'Integrations & API', icon: Plug },
];

const SECTION_TITLES: Record<PlatformSection, string> = {
  agents: 'Agents Studio',
  call_studio: 'Call Studio',
  call_logs: 'Call Logs & Analytics',
  campaigns: 'Bulk Campaigns',
  phone_numbers: 'Phone Numbers & Channels',
  integrations: 'Integrations & API',
};

function loadInitialAgentsState(): {
  agents: ClinicConfig[];
  activeAgentId: string;
} {
  let baseAgents: ClinicConfig[] = [
    buildClinicConfigForIndustry('dental'),
    buildClinicConfigForIndustry('dermatologist'),
    buildClinicConfigForIndustry('ngo'),
  ];

  if (typeof window !== 'undefined') {
    try {
      const savedListRaw =
        window.localStorage.getItem(AGENTS_STORAGE_KEY) ??
        window.localStorage.getItem(LEGACY_AGENTS_STORAGE_KEY);
      if (savedListRaw) {
        const parsed = JSON.parse(savedListRaw) as ClinicConfig[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          baseAgents = parsed.map((ag) => ({
            ...buildClinicConfigForIndustry(ag.industry ?? 'dental', ag, ag.workflow),
            ...ag,
            agentId: ag.agentId || ag.clinicId,
          }));
        }
      } else {
        const legacyRaw = window.localStorage.getItem(LEGACY_INDUSTRY_STORAGE_KEY);
        if (legacyRaw) {
          const legacy = JSON.parse(legacyRaw) as Partial<Record<IndustryId, ClinicConfig>>;
          baseAgents = (['dental', 'dermatologist', 'ngo'] as const).map((ind) => {
            const item = legacy?.[ind];
            return item?.workflow
              ? buildClinicConfigForIndustry(ind, { ...item, agentId: `agent-${ind}-default` }, item.workflow)
              : buildClinicConfigForIndustry(ind);
          });
        }
      }
    } catch {
      // Fallback cleanly to presets
    }
  }

  let activeAgentId = baseAgents[0].agentId || baseAgents[0].clinicId;

  if (typeof window !== 'undefined') {
    try {
      const savedActive = window.localStorage.getItem(ACTIVE_AGENT_STORAGE_KEY);
      if (savedActive && baseAgents.some((a) => (a.agentId || a.clinicId) === savedActive)) {
        activeAgentId = savedActive;
      } else {
        const legacyInd = window.localStorage.getItem('aditi_active_industry_v1');
        if (legacyInd === 'dental' || legacyInd === 'dermatologist' || legacyInd === 'ngo') {
          const match = baseAgents.find((a) => a.industry === legacyInd);
          if (match) activeAgentId = match.agentId || match.clinicId;
        }
      }

      const q = new URLSearchParams(window.location.search);
      const indParam = q.get('industry');
      if (indParam === 'dental' || indParam === 'dermatologist' || indParam === 'ngo') {
        const match = baseAgents.find((a) => a.industry === indParam);
        if (match) activeAgentId = match.agentId || match.clinicId;
      }

      const idx = baseAgents.findIndex((a) => (a.agentId || a.clinicId) === activeAgentId);
      if (idx >= 0) {
        const target = { ...baseAgents[idx] };
        const clinicParam = q.get('clinic');
        if (clinicParam) {
          target.clinicName = clinicParam.slice(0, 50);
          target.clinicId =
            `${target.industry ?? 'dental'}-${target.clinicName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` ||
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
        baseAgents[idx] = target;
      }
    } catch {
      // Ignore malformed query string
    }
  }

  return { agents: baseAgents, activeAgentId };
}

function saveAgents(list: ClinicConfig[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AGENTS_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage errors
  }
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
  const [initialState] = useState(loadInitialAgentsState);
  const [section, setSection] = useState<PlatformSection>('agents');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [createAgentOpen, setCreateAgentOpen] = useState(false);

  const [agents, setAgents] = useState<ClinicConfig[]>(initialState.agents);
  const [activeAgentId, setActiveAgentId] = useState<string>(initialState.activeAgentId);

  const clinic = useMemo(
    () => agents.find((a) => (a.agentId || a.clinicId) === activeAgentId) ?? agents[0],
    [agents, activeAgentId],
  );

  const [vadThreshold, setVadThreshold] = useState<number>(() => {
    if (typeof window === 'undefined') return 0.005;
    try {
      const saved = Number(window.localStorage.getItem('aditi_vad_threshold'));
      return Number.isFinite(saved) && saved >= 0.002 && saved <= 0.028 ? saved : 0.005;
    } catch {
      return 0.005;
    }
  });

  const [analytics, setAnalytics] = useState<AnalyticsSnapshot>(EMPTY_ANALYTICS);
  const [tickets, setTickets] = useState<FrontDeskTicket[]>([]);
  const [logs, setLogs] = useState<TelemetryLogEntry[]>([]);
  const [transcriptsBySession, setTranscriptsBySession] = useState<Record<string, CallTranscriptTurn[]>>({});

  // In-memory JWT session
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [adminClaimed, setAdminClaimed] = useState<boolean>(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [backendAvailable, setBackendAvailable] = useState<boolean>(false);
  const [sarvamEnabled, setSarvamEnabled] = useState<boolean>(false);

  const apiBase = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') || '';

  const handleSelectAgent = useCallback((agentId: string) => {
    setActiveAgentId(agentId);
    try {
      window.localStorage.setItem(ACTIVE_AGENT_STORAGE_KEY, agentId);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleSelectIndustry = useCallback(
    (industry: IndustryId) => {
      const match = agents.find((a) => (a.industry ?? 'dental') === industry);
      if (match) {
        handleSelectAgent(match.agentId || match.clinicId);
      }
    },
    [agents, handleSelectAgent],
  );

  const handleSaveAgent = useCallback((nextAgent: ClinicConfig) => {
    const id = nextAgent.agentId || nextAgent.clinicId;
    setAgents((prev) => {
      const exists = prev.some((a) => (a.agentId || a.clinicId) === id);
      const updated = exists
        ? prev.map((a) => ((a.agentId || a.clinicId) === id ? { ...nextAgent, agentId: id } : a))
        : [{ ...nextAgent, agentId: id }, ...prev];
      saveAgents(updated);
      return updated;
    });
    handleSelectAgent(id);
  }, [handleSelectAgent]);

  const handleCreateAgent = useCallback((newAgent: ClinicConfig) => {
    const id = newAgent.agentId || newAgent.clinicId;
    setAgents((prev) => {
      const updated = [{ ...newAgent, agentId: id }, ...prev];
      saveAgents(updated);
      return updated;
    });
    handleSelectAgent(id);
  }, [handleSelectAgent]);

  const handleDeleteAgent = useCallback(
    (agentId: string) => {
      setAgents((prev) => {
        if (prev.length <= 1) return prev;
        const updated = prev.filter((a) => (a.agentId || a.clinicId) !== agentId);
        saveAgents(updated);
        if (activeAgentId === agentId && updated[0]) {
          handleSelectAgent(updated[0].agentId || updated[0].clinicId);
        }
        return updated;
      });
    },
    [activeAgentId, handleSelectAgent],
  );

  const handleResetAgent = useCallback(
    (agentId: string, industry: IndustryId): ClinicConfig => {
      const fresh = buildClinicConfigForIndustry(industry, { agentId });
      setAgents((prev) => {
        const updated = prev.map((a) => ((a.agentId || a.clinicId) === agentId ? fresh : a));
        saveAgents(updated);
        return updated;
      });
      return fresh;
    },
    [],
  );

  const handleTranscriptUpdated = useCallback((sessionId: string, turns: CallTranscriptTurn[]) => {
    setTranscriptsBySession((prev) => ({ ...prev, [sessionId]: turns }));
  }, []);

  const handleTicketUpdated = useCallback(
    (t: FrontDeskTicket) => {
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
    },
    [backendAvailable],
  );

  useEffect(() => {
    const agent = getEffectiveWorkflow(clinic).agentName?.trim() || 'Aditi';
    const preset = getPresetMeta(clinic.industry);
    document.title = `${agent} · ${clinic.clinicName} (${preset.name}) — ShrikantAI Voice Cloud`;
  }, [clinic]);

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

  const activeAgentLabel = `${getEffectiveWorkflow(clinic).agentName || 'Aditi'} · ${clinic.clinicName}`;

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full bg-white border-r border-slate-200">
      {/* Brand Lockup */}
      <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200 shrink-0">
        <button
          type="button"
          onClick={() => {
            setSection('agents');
            setMobileNavOpen(false);
          }}
          className="flex items-center gap-2.5 text-left cursor-pointer"
        >
          <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white grid place-items-center shrink-0">
            <AudioWaveform className="w-4 h-4" />
          </div>
          <div className="leading-tight">
            <div className="font-display font-semibold text-sm text-slate-900 tracking-tight">
              ShrikantAI
            </div>
            <div className="text-[11px] text-slate-500">Aditi Voice Cloud</div>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          aria-label="Close navigation"
          className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Primary Navigation */}
      <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Platform navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setSection(item.id);
                setMobileNavOpen(false);
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'bg-indigo-50 text-indigo-700 font-semibold'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-indigo-600' : 'text-slate-400'}`} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Active Workspace & Auth Footer */}
      <div className="p-3 border-t border-slate-200 space-y-2.5 shrink-0 bg-slate-50/60">
        <div className="rounded-lg bg-white border border-slate-200 p-2.5">
          <div className="text-[11px] text-slate-500">Active Agent</div>
          <div className="text-xs font-semibold text-slate-900 truncate mt-0.5">
            {activeAgentLabel}
          </div>
          <div className="text-[11px] text-slate-500 font-mono mt-0.5 truncate">
            {clinic.assignedNumber || '+91 20 7117 8420'}
          </div>
        </div>

        {backendAvailable ? (
          authUser ? (
            <button
              type="button"
              onClick={handleSignOut}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 hover:bg-slate-100 transition-colors whitespace-nowrap cursor-pointer"
            >
              Sign Out ({authUser.role === 'clinic_admin' ? 'Admin' : 'Staff'})
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="w-full px-3 py-2 rounded-lg bg-slate-900 hover:bg-black text-white text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
            >
              Staff Login
            </button>
          )
        ) : (
          <a
            href={`https://wa.me/${clinic.clinicWhatsApp}`}
            target="_blank"
            rel="noopener noreferrer"
            className="block w-full text-center px-3 py-2 rounded-lg bg-slate-900 hover:bg-black text-white text-xs font-medium transition-colors whitespace-nowrap"
          >
            WhatsApp Desk
          </a>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex">
      {/* Desktop Persistent Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Slide-Over Sidebar */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-64 max-w-[80vw] h-full shadow-xl">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Sticky Top Breadcrumb Bar */}
        <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 min-w-0">
              <span className="font-semibold text-slate-900 hidden sm:inline">ShrikantAI</span>
              <span className="hidden sm:inline">/</span>
              <span className="font-medium text-slate-800 whitespace-nowrap">{SECTION_TITLES[section]}</span>
              <span className="hidden md:inline">/</span>
              <span className="hidden md:inline truncate text-slate-500">{activeAgentLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setSection('agents');
                setCreateAgentOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-indigo-600" />
              <span>Create Agent</span>
            </button>
            {section !== 'call_studio' && (
              <button
                type="button"
                onClick={() => setSection('call_studio')}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                <PhoneCall className="w-3.5 h-3.5" />
                <span>Launch Test Call</span>
              </button>
            )}
          </div>
        </header>

        {/* Active Workspace Canvas */}
        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6">
          {section === 'agents' && (
            <AgentsHub
              agents={agents}
              activeAgentId={clinic.agentId || clinic.clinicId}
              analytics={analytics}
              backendAvailable={backendAvailable}
              sarvamEnabled={sarvamEnabled}
              apiBase={apiBase}
              vadThreshold={vadThreshold}
              onVadThresholdChange={setVadThreshold}
              onSelectAgent={handleSelectAgent}
              onSaveAgent={handleSaveAgent}
              onCreateAgent={handleCreateAgent}
              onDeleteAgent={handleDeleteAgent}
              onResetAgent={handleResetAgent}
              onOpenFullCallStudio={() => setSection('call_studio')}
              onTicketUpdated={handleTicketUpdated}
              onTranscriptUpdated={handleTranscriptUpdated}
              createModalOpen={createAgentOpen}
              onSetCreateModalOpen={setCreateAgentOpen}
            />
          )}

          {section === 'call_studio' && (
            <VoiceStudio
              clinic={clinic}
              backendAvailable={backendAvailable}
              sarvamEnabled={sarvamEnabled}
              apiBase={apiBase}
              vadThreshold={vadThreshold}
              onVadThresholdChange={setVadThreshold}
              onSelectIndustry={handleSelectIndustry}
              onOpenWorkflow={() => setSection('agents')}
              onTicketUpdated={handleTicketUpdated}
              onTranscriptUpdated={handleTranscriptUpdated}
            />
          )}

          {section === 'call_logs' && (
            <AnalyticsConsole
              analytics={analytics}
              tickets={tickets}
              logs={logs}
              transcriptsBySession={transcriptsBySession}
              accessToken={accessToken}
              onRequestAuth={() => setAuthModalOpen(true)}
              onRefreshTickets={refreshTickets}
            />
          )}

          {section === 'campaigns' && (
            <CampaignsPanel
              agents={agents}
              onLaunchVoiceTestForAgent={(agentId) => {
                handleSelectAgent(agentId);
                setSection('call_studio');
              }}
            />
          )}

          {section === 'phone_numbers' && (
            <PhoneChannelsPanel
              agents={agents}
              activeAgent={clinic}
              onSaveAgent={handleSaveAgent}
            />
          )}

          {section === 'integrations' && (
            <IntegrationsPanel
              clinic={clinic}
              backendAvailable={backendAvailable}
              apiBase={apiBase}
              onUpdateClinic={handleSaveAgent}
              onSwitchToVoice={() => setSection('call_studio')}
            />
          )}
        </main>
      </div>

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
