import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Copy,
  FileUp,
  Layers,
  Mic,
  PhoneCall,
  Plus,
  Search,
  Sliders,
  Trash2,
  Webhook,
  Workflow,
  X,
} from 'lucide-react';
import {
  INDUSTRY_PRESETS,
  buildClinicConfigForIndustry,
  getActiveWorkflowSteps,
  getEffectiveWorkflow,
  getPresetMeta,
} from '../shared/industryWorkflows.ts';
import type {
  AnalyticsSnapshot,
  CallTranscriptTurn,
  ClinicConfig,
  FrontDeskTicket,
  IndustryId,
  SarvamSpeakerId,
  VoiceProviderId,
} from '../shared/types.ts';
import { VoiceStudio } from './VoiceStudio.tsx';
import { WorkflowBuilder } from './WorkflowBuilder.tsx';

type StudioTab = 'persona' | 'voice' | 'workflow' | 'knowledge';

interface AgentsHubProps {
  agents: ClinicConfig[];
  activeAgentId: string;
  analytics: AnalyticsSnapshot;
  backendAvailable: boolean;
  sarvamEnabled: boolean;
  apiBase: string;
  vadThreshold: number;
  onVadThresholdChange: (value: number) => void;
  onSelectAgent: (agentId: string) => void;
  onSaveAgent: (nextAgent: ClinicConfig) => void;
  onCreateAgent: (agent: ClinicConfig) => void;
  onDeleteAgent: (agentId: string) => void;
  onResetAgent: (agentId: string, industry: IndustryId) => ClinicConfig;
  onOpenFullCallStudio: () => void;
  onTicketUpdated: (ticket: FrontDeskTicket) => void;
  onTranscriptUpdated: (sessionId: string, turns: CallTranscriptTurn[]) => void;
  createModalOpen: boolean;
  onSetCreateModalOpen: (open: boolean) => void;
}

const VOICE_PROVIDER_LABELS: Record<VoiceProviderId, string> = {
  'sarvam-bulbul-v3': 'Sarvam Bulbul v3 (Indian Natural)',
  'gemini-kore': 'Gemini Live Kore (Studio)',
  browser: 'Browser Native Speech',
};

const SPEAKER_OPTIONS: Array<{ id: SarvamSpeakerId; label: string; tone: string }> = [
  { id: 'priya', label: 'Priya', tone: 'Warm · Pune / Mumbai conversational' },
  { id: 'neha', label: 'Neha', tone: 'Crisp · Front-desk professional' },
  { id: 'rohan', label: 'Rohan', tone: 'Calm · Male coordinator voice' },
];

export function AgentsHub({
  agents,
  activeAgentId,
  analytics,
  backendAvailable,
  sarvamEnabled,
  apiBase,
  vadThreshold,
  onVadThresholdChange,
  onSelectAgent,
  onSaveAgent,
  onCreateAgent,
  onDeleteAgent,
  onResetAgent,
  onOpenFullCallStudio,
  onTicketUpdated,
  onTranscriptUpdated,
  createModalOpen,
  onSetCreateModalOpen,
}: AgentsHubProps) {
  const [viewMode, setViewMode] = useState<'list' | 'studio'>('studio');
  const [studioTab, setStudioTab] = useState<StudioTab>('persona');
  const [searchQuery, setSearchQuery] = useState('');
  const [industryFilter, setIndustryFilter] = useState<'all' | IndustryId>('all');

  const activeAgent = useMemo(
    () => agents.find((a) => (a.agentId || a.clinicId) === activeAgentId) ?? agents[0],
    [agents, activeAgentId],
  );

  // Studio extra fields state
  const [customPrompt, setCustomPrompt] = useState(activeAgent?.customSystemPrompt ?? '');
  const [knowledgeNotes, setKnowledgeNotes] = useState(activeAgent?.knowledgeNotes ?? '');
  const [webhookUrl, setWebhookUrl] = useState(activeAgent?.leadWebhookUrl ?? '');
  const [voiceProvider, setVoiceProvider] = useState<VoiceProviderId>(
    activeAgent?.voiceProvider ?? 'sarvam-bulbul-v3',
  );
  const [ttsSpeaker, setTtsSpeaker] = useState<SarvamSpeakerId>(activeAgent?.ttsSpeaker ?? 'priya');
  const [studioSavedMsg, setStudioSavedMsg] = useState('');

  // Create Agent modal fields
  const [newIndustry, setNewIndustry] = useState<IndustryId>('dental');
  const [newAgentName, setNewAgentName] = useState('Aditi');
  const [newOrgName, setNewOrgName] = useState('');
  const [newServices, setNewServices] = useState('');
  const [newPromptGoal, setNewPromptGoal] = useState('');

  useEffect(() => {
    if (!activeAgent) return;
    setCustomPrompt(activeAgent.customSystemPrompt ?? '');
    setKnowledgeNotes(activeAgent.knowledgeNotes ?? '');
    setWebhookUrl(activeAgent.leadWebhookUrl ?? '');
    setVoiceProvider(activeAgent.voiceProvider ?? 'sarvam-bulbul-v3');
    setTtsSpeaker(activeAgent.ttsSpeaker ?? 'priya');
    setStudioSavedMsg('');
  }, [activeAgent]);

  const filteredAgents = agents.filter((ag) => {
    if (industryFilter !== 'all' && (ag.industry ?? 'dental') !== industryFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const wf = getEffectiveWorkflow(ag);
      return (
        ag.clinicName.toLowerCase().includes(q) ||
        wf.agentName.toLowerCase().includes(q) ||
        (ag.assignedNumber ?? '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const handleSaveStudioMeta = (sectionName: string) => {
    if (!activeAgent) return;
    onSaveAgent({
      ...activeAgent,
      customSystemPrompt: customPrompt.trim() || undefined,
      knowledgeNotes: knowledgeNotes.trim() || undefined,
      leadWebhookUrl: webhookUrl.trim() || undefined,
      voiceProvider,
      ttsSpeaker,
      updatedAt: new Date().toISOString(),
    });
    setStudioSavedMsg(`${sectionName} saved to ${activeAgent.clinicName}.`);
  };

  const handleKnowledgeFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const snippet = text.trim().slice(0, 2200);
    setKnowledgeNotes((prev) => (prev ? `${prev}\n\n[${file.name}]\n${snippet}` : `[${file.name}]\n${snippet}`).slice(0, 2400));
    e.target.value = '';
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const meta = INDUSTRY_PRESETS[newIndustry];
    const org = newOrgName.trim() || `${meta.defaultOrgName} Branch`;
    const base = buildClinicConfigForIndustry(newIndustry, {
      agentId: `agent-${newIndustry}-${Date.now().toString(36)}`,
      clinicId: `${newIndustry}-${org.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36).slice(-3)}`,
      clinicName: org,
      customSystemPrompt: newPromptGoal.trim() || undefined,
    });
    const wf = getEffectiveWorkflow(base);
    base.workflow = {
      ...wf,
      agentName: newAgentName.trim() || 'Aditi',
      servicesSummary: newServices.trim() || wf.servicesSummary,
    };
    onCreateAgent(base);
    onSetCreateModalOpen(false);
    setNewOrgName('');
    setNewServices('');
    setNewPromptGoal('');
    setViewMode('studio');
    setStudioTab('persona');
  };

  const activeWorkflow = activeAgent ? getEffectiveWorkflow(activeAgent) : null;
  const activeMeta = getPresetMeta(activeAgent?.industry);
  const activeSteps = activeWorkflow ? getActiveWorkflowSteps(activeWorkflow) : [];

  return (
    <div className="space-y-6">
      {/* Platform Overview Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-white border border-slate-200 p-4">
          <div className="text-xs font-medium text-slate-500">Configured Voice Agents</div>
          <div className="text-2xl font-display font-semibold text-slate-900 mt-1 tabular-nums">
            {agents.length}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Dental · Dermatologist · NGO</div>
        </div>
        <div className="rounded-xl bg-white border border-slate-200 p-4">
          <div className="text-xs font-medium text-slate-500">Total Sessions</div>
          <div className="text-2xl font-display font-semibold text-slate-900 mt-1 tabular-nums">
            {analytics.totalSessions}
          </div>
          <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {analytics.activeStreams} active now
          </div>
        </div>
        <div className="rounded-xl bg-white border border-slate-200 p-4">
          <div className="text-xs font-medium text-slate-500">Confirmed Bookings</div>
          <div className="text-2xl font-display font-semibold text-emerald-700 mt-1 tabular-nums">
            {analytics.confirmedBookings}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Auto-closed & logged</div>
        </div>
        <div className="rounded-xl bg-white border border-slate-200 p-4">
          <div className="text-xs font-medium text-slate-500">Avg Response TTFB</div>
          <div className="text-2xl font-display font-semibold text-indigo-600 mt-1 tabular-nums">
            {analytics.avgTtfbMs > 0 ? `${analytics.avgTtfbMs} ms` : 'Gemini 2.5 Flash'}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            {sarvamEnabled ? 'Sarvam Bulbul v3 + Saaras v4' : 'EN / HI / Puneri MR'}
          </div>
        </div>
      </div>

      {/* Mode Switcher Bar: Agents Directory vs Agent Studio */}
      {viewMode === 'list' ? (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl p-4">
            <div>
              <h1 className="text-lg font-semibold text-slate-900">Voice Agent Fleet</h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Select any agent to open the OmniDimension Studio or create a custom voice workflow.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search agents…"
                  className="pl-8 pr-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-indigo-600"
                />
              </div>
              <select
                value={industryFilter}
                onChange={(e) => setIndustryFilter(e.target.value as 'all' | IndustryId)}
                className="px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-indigo-600"
              >
                <option value="all">All industries</option>
                <option value="dental">Dental Clinic</option>
                <option value="dermatologist">Dermatologist</option>
                <option value="ngo">NGO</option>
              </select>
              <button
                type="button"
                onClick={() => onSetCreateModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create Agent</span>
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                    <th className="py-3 px-4 font-medium">Agent & Organization</th>
                    <th className="py-3 px-4 font-medium">Industry</th>
                    <th className="py-3 px-4 font-medium">Models & Voice</th>
                    <th className="py-3 px-4 font-medium">Virtual Number</th>
                    <th className="py-3 px-4 font-medium">Flow Steps</th>
                    <th className="py-3 px-4 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredAgents.map((ag) => {
                    const id = ag.agentId || ag.clinicId;
                    const wf = getEffectiveWorkflow(ag);
                    const meta = getPresetMeta(ag.industry);
                    const isSelected = id === (activeAgent?.agentId || activeAgent?.clinicId);
                    const stepCount = getActiveWorkflowSteps(wf).length;
                    const isDefault =
                      id === 'agent-dental-default' ||
                      id === 'agent-dermatologist-default' ||
                      id === 'agent-ngo-default';
                    return (
                      <tr
                        key={id}
                        className={`hover:bg-slate-50 transition-colors ${isSelected ? 'bg-indigo-50/40' : ''}`}
                      >
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-slate-900">
                            {wf.agentName || 'Aditi'} · {ag.clinicName}
                          </div>
                          <div className="text-[11px] text-slate-500">{ag.address}</div>
                        </td>
                        <td className="py-3.5 px-4 text-slate-700">{meta.name}</td>
                        <td className="py-3.5 px-4 text-slate-700">
                          <div>{ag.llmModel || 'gemini-2.5-flash'}</div>
                          <div className="text-[11px] text-slate-500">
                            {VOICE_PROVIDER_LABELS[ag.voiceProvider || 'sarvam-bulbul-v3']}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-slate-700 tabular-nums">
                          {ag.assignedNumber || '+91 20 7117 8420'}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-slate-700 tabular-nums">
                          {stepCount} steps
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                onSelectAgent(id);
                                setViewMode('studio');
                              }}
                              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-medium whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              Open Studio
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onSelectAgent(id);
                                onOpenFullCallStudio();
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-medium whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              Test Call
                            </button>
                            {!isDefault && agents.length > 1 && (
                              <button
                                type="button"
                                onClick={() => onDeleteAgent(id)}
                                aria-label={`Delete ${ag.clinicName}`}
                                className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        /* OmniDimension Studio View for Active Agent */
        activeAgent &&
        activeWorkflow && (
          <div className="space-y-5">
            {/* Agent Selector & Studio Sub-Header */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>All Agents ({agents.length})</span>
                </button>
                <div className="h-5 w-px bg-slate-200 hidden sm:block" />
                <div>
                  <div className="flex items-center gap-2">
                    <h1 className="text-base sm:text-lg font-semibold text-slate-900">
                      {activeWorkflow.agentName || 'Aditi'} · {activeAgent.clinicName}
                    </h1>
                    <span className="text-xs text-slate-500">· {activeMeta.name}</span>
                  </div>
                  <div className="text-xs text-slate-500">
                    {activeSteps.length} workflow steps · {activeAgent.assignedNumber || '+91 20 7117 8420'} · EN / HI / MR
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Switch active agent"
                  value={activeAgent.agentId || activeAgent.clinicId}
                  onChange={(e) => onSelectAgent(e.target.value)}
                  className="px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-900 focus:outline-none focus:border-indigo-600"
                >
                  {agents.map((ag) => {
                    const id = ag.agentId || ag.clinicId;
                    const wf = getEffectiveWorkflow(ag);
                    return (
                      <option key={id} value={id}>
                        {wf.agentName || 'Aditi'} — {ag.clinicName} ({getPresetMeta(ag.industry).name})
                      </option>
                    );
                  })}
                </select>
                <button
                  type="button"
                  onClick={() => onSetCreateModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-indigo-600" />
                  <span>New Agent</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenFullCallStudio}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <PhoneCall className="w-3.5 h-3.5" />
                  <span>Full Call Workbench</span>
                </button>
              </div>
            </div>

            {/* 2-Column Studio Workspace: Config Tabs (7 cols) + Live Interactive Voice Test (5 cols) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-7 space-y-4">
                {/* Studio Tabs */}
                <div
                  className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-white border border-slate-200"
                  role="tablist"
                  aria-label="Agent Studio configuration tabs"
                >
                  {(
                    [
                      { id: 'persona', label: 'Persona & Prompt', icon: Layers },
                      { id: 'voice', label: 'Voice & Models', icon: Sliders },
                      { id: 'workflow', label: 'Workflow Steps', icon: Workflow },
                      { id: 'knowledge', label: 'Knowledge & Webhook', icon: BookOpen },
                    ] as const
                  ).map((t) => {
                    const Icon = t.icon;
                    const active = studioTab === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setStudioTab(t.id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          active
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{t.label}</span>
                      </button>
                    );
                  })}
                </div>

                {studioTab === 'persona' && (
                  <div className="space-y-4">
                    <WorkflowBuilder
                      clinic={activeAgent}
                      embeddedSection="persona"
                      onSelectIndustry={(ind) => {
                        const match = agents.find((a) => (a.industry ?? 'dental') === ind);
                        if (match) onSelectAgent(match.agentId || match.clinicId);
                      }}
                      onSaveConfig={onSaveAgent}
                      onResetIndustry={(ind) =>
                        onResetAgent(activeAgent.agentId || activeAgent.clinicId, ind)
                      }
                      onTestVoiceBot={onOpenFullCallStudio}
                    />

                    <section className="rounded-xl bg-white border border-slate-200 p-5 space-y-3">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">
                          System Prompt Override & Behavioral Guardrails
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Extra instructions appended directly to Gemini 2.5 Flash for this agent (tone, Puneri Marathi idioms, discount rules).
                        </p>
                      </div>
                      <textarea
                        rows={4}
                        maxLength={1200}
                        value={customPrompt}
                        onChange={(e) => setCustomPrompt(e.target.value)}
                        placeholder="Example: Always speak warmly in Puneri Marathi when greeted in Marathi. Mention zero-cost EMI for dental braces above ₹15,000."
                        className="w-full rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-indigo-600"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-emerald-700 font-medium">{studioSavedMsg}</span>
                        <button
                          type="button"
                          onClick={() => handleSaveStudioMeta('System prompt')}
                          className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Save Prompt Override
                        </button>
                      </div>
                    </section>
                  </div>
                )}

                {studioTab === 'voice' && (
                  <section className="rounded-xl bg-white border border-slate-200 p-5 sm:p-6 space-y-5">
                    <div className="pb-3 border-b border-slate-200">
                      <h2 className="text-base font-semibold text-slate-900">
                        Voice Synthesis, Speech Recognition & VAD
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Configure LLM, STT, Indian TTS speaker, and microphone Voice Activity Detection noise floor.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1.5">
                          Reasoning LLM
                        </label>
                        <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-900">
                          Gemini 2.5 Flash · Sub-200ms Streaming
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1.5">
                          Speech-to-Text (STT)
                        </label>
                        <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-900">
                          {sarvamEnabled
                            ? 'Sarvam Saaras v4 · EN / HI / MR Auto-Detect'
                            : 'Gemini Audio + Browser SpeechFallback'}
                        </div>
                      </div>
                      <div>
                        <label htmlFor="studio-voice-provider" className="block text-xs font-medium text-slate-600 mb-1.5">
                          TTS Voice Provider
                        </label>
                        <select
                          id="studio-voice-provider"
                          value={voiceProvider}
                          onChange={(e) => setVoiceProvider(e.target.value as VoiceProviderId)}
                          className="w-full rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-600"
                        >
                          <option value="sarvam-bulbul-v3">Sarvam Bulbul v3 (Natural Indian)</option>
                          <option value="gemini-kore">Gemini Kore (Indian Style)</option>
                          <option value="browser">Browser SpeechSynthesis (Local)</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="studio-tts-speaker" className="block text-xs font-medium text-slate-600 mb-1.5">
                          Voice Persona (Sarvam Bulbul v3)
                        </label>
                        <select
                          id="studio-tts-speaker"
                          value={ttsSpeaker}
                          disabled={voiceProvider !== 'sarvam-bulbul-v3'}
                          onChange={(e) => setTtsSpeaker(e.target.value as SarvamSpeakerId)}
                          className="w-full rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-600 disabled:opacity-50"
                        >
                          {SPEAKER_OPTIONS.map((sp) => (
                            <option key={sp.id} value={sp.id}>
                              {sp.label} — {sp.tone}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <label htmlFor="studio-vad-slider" className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
                          <Mic className="w-3.5 h-3.5 text-indigo-600" />
                          <span>Voice Activity Detection (VAD) Noise Gate</span>
                        </label>
                        <span className="font-mono text-xs text-indigo-600 font-semibold tabular-nums">
                          {vadThreshold <= 0.004
                            ? 'Quiet room'
                            : vadThreshold <= 0.011
                              ? 'Balanced'
                              : 'Strict filter'}{' '}
                          · {vadThreshold.toFixed(3)}
                        </span>
                      </div>
                      <input
                        id="studio-vad-slider"
                        type="range"
                        min={0.002}
                        max={0.028}
                        step={0.001}
                        value={vadThreshold}
                        onChange={(e) => onVadThresholdChange(Number(e.target.value))}
                        className="w-full h-1.5 bg-slate-300 rounded-full appearance-none cursor-pointer accent-indigo-600"
                      />
                      <div className="flex justify-between text-[11px] text-slate-500">
                        <span>0.002 (Picks up soft whispers)</span>
                        <span>0.028 (Filters clinic lobby / traffic noise)</span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200">
                      <span className="text-xs text-emerald-700 font-medium">{studioSavedMsg}</span>
                      <button
                        type="button"
                        onClick={() => handleSaveStudioMeta('Voice & model settings')}
                        className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Save Voice Settings
                      </button>
                    </div>
                  </section>
                )}

                {studioTab === 'workflow' && (
                  <WorkflowBuilder
                    clinic={activeAgent}
                    embeddedSection="workflow"
                    onSelectIndustry={(ind) => {
                      const match = agents.find((a) => (a.industry ?? 'dental') === ind);
                      if (match) onSelectAgent(match.agentId || match.clinicId);
                    }}
                    onSaveConfig={onSaveAgent}
                    onResetIndustry={(ind) =>
                      onResetAgent(activeAgent.agentId || activeAgent.clinicId, ind)
                    }
                    onTestVoiceBot={onOpenFullCallStudio}
                  />
                )}

                {studioTab === 'knowledge' && (
                  <section className="rounded-xl bg-white border border-slate-200 p-5 sm:p-6 space-y-5">
                    <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200">
                      <div>
                        <h2 className="text-base font-semibold text-slate-900">
                          Knowledge Base & Post-Call Webhook
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Upload FAQs, fee schedules, or NGO policy notes. Callers can ask about anything listed here mid-call.
                        </p>
                      </div>
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-800 cursor-pointer whitespace-nowrap shrink-0">
                        <FileUp className="w-3.5 h-3.5 text-indigo-600" />
                        <span>Upload .txt / .md</span>
                        <input
                          type="file"
                          accept=".txt,.md,.csv"
                          onChange={(e) => void handleKnowledgeFileUpload(e)}
                          className="sr-only"
                        />
                      </label>
                    </div>

                    <div>
                      <label htmlFor="kb-notes" className="block text-xs font-medium text-slate-600 mb-1.5">
                        Organization Knowledge Snippets (Pricing, Doctors, Parking, 80G / Policy Rules)
                      </label>
                      <textarea
                        id="kb-notes"
                        rows={7}
                        maxLength={2400}
                        value={knowledgeNotes}
                        onChange={(e) => setKnowledgeNotes(e.target.value)}
                        placeholder={`Example:\nRoot canal starts at ₹3,500 with digital X-ray included.\nSunday morning emergency slots available from 10 AM to 1 PM.\nTwo-wheeler and car parking available in basement B1.`}
                        className="w-full rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-indigo-600 font-mono leading-relaxed"
                      />
                    </div>

                    <div>
                      <label htmlFor="kb-webhook" className="block text-xs font-medium text-slate-600 mb-1.5 inline-flex items-center gap-1.5">
                        <Webhook className="w-3.5 h-3.5 text-indigo-600" />
                        <span>Post-Call HTTPS Webhook URL (CRM / AWS Lambda / Make / n8n)</span>
                      </label>
                      <input
                        id="kb-webhook"
                        type="url"
                        value={webhookUrl}
                        onChange={(e) => setWebhookUrl(e.target.value)}
                        placeholder="https://api.yourcrm.com/webhooks/omnidimension"
                        className="w-full rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2 text-xs font-mono text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-indigo-600"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200">
                      <span className="text-xs text-emerald-700 font-medium">{studioSavedMsg}</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            if (navigator.clipboard && knowledgeNotes) {
                              void navigator.clipboard.writeText(knowledgeNotes);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy KB</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSaveStudioMeta('Knowledge & webhook')}
                          className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Save Knowledge & Webhook
                        </button>
                      </div>
                    </div>
                  </section>
                )}
              </div>

              {/* Right 5 cols: Sticky Live Voice Simulator */}
              <div className="lg:col-span-5 lg:sticky lg:top-20">
                <VoiceStudio
                  clinic={activeAgent}
                  backendAvailable={backendAvailable}
                  sarvamEnabled={sarvamEnabled}
                  apiBase={apiBase}
                  compact
                  vadThreshold={vadThreshold}
                  onVadThresholdChange={onVadThresholdChange}
                  onTicketUpdated={onTicketUpdated}
                  onTranscriptUpdated={onTranscriptUpdated}
                />
              </div>
            </div>
          </div>
        )
      )}

      {/* Create Agent Modal */}
      {createModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Create new voice agent"
        >
          <div className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-xl p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Create Voice AI Agent</h2>
                <p className="text-xs text-slate-500">
                  Start from an industry workflow template and tailor the prompt immediately.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onSetCreateModalOpen(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Industry Workflow Template
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(['dental', 'dermatologist', 'ngo'] as const).map((ind) => (
                    <button
                      key={ind}
                      type="button"
                      onClick={() => setNewIndustry(ind)}
                      className={`px-3 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                        newIndustry === ind
                          ? 'bg-indigo-50 border-indigo-600 text-indigo-700'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {INDUSTRY_PRESETS[ind].name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="new-agent-name" className="block text-xs font-medium text-slate-700 mb-1">
                    Agent Persona Name
                  </label>
                  <input
                    id="new-agent-name"
                    type="text"
                    required
                    maxLength={24}
                    value={newAgentName}
                    onChange={(e) => setNewAgentName(e.target.value)}
                    placeholder="Aditi"
                    className="w-full rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-600"
                  />
                </div>
                <div>
                  <label htmlFor="new-org-name" className="block text-xs font-medium text-slate-700 mb-1">
                    Clinic / NGO Name
                  </label>
                  <input
                    id="new-org-name"
                    type="text"
                    required
                    maxLength={50}
                    value={newOrgName}
                    onChange={(e) => setNewOrgName(e.target.value)}
                    placeholder={INDUSTRY_PRESETS[newIndustry].defaultOrgName}
                    className="w-full rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-600"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="new-services" className="block text-xs font-medium text-slate-700 mb-1">
                  Services or Programs Summary (optional)
                </label>
                <input
                  id="new-services"
                  type="text"
                  maxLength={320}
                  value={newServices}
                  onChange={(e) => setNewServices(e.target.value)}
                  placeholder="Leave blank to use industry default services…"
                  className="w-full rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-600"
                />
              </div>

              <div>
                <label htmlFor="new-prompt-goal" className="block text-xs font-medium text-slate-700 mb-1">
                  Custom Prompt Instructions (optional)
                </label>
                <textarea
                  id="new-prompt-goal"
                  rows={2}
                  maxLength={500}
                  value={newPromptGoal}
                  onChange={(e) => setNewPromptGoal(e.target.value)}
                  placeholder="e.g. Speak politely in Puneri Marathi when greeted in Marathi and remind callers about weekend hours."
                  className="w-full rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-600"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => onSetCreateModalOpen(false)}
                  className="px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-xs font-medium text-white cursor-pointer"
                >
                  Create & Open Studio
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
