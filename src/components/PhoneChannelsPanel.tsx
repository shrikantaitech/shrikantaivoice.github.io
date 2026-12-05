import { useEffect, useState } from 'react';
import { Check, Code2, Copy, Phone, Plus } from 'lucide-react';
import { getEffectiveWorkflow, getPresetMeta } from '../shared/industryWorkflows.ts';
import type { ClinicConfig, VirtualPhoneNumber } from '../shared/types.ts';

interface PhoneChannelsPanelProps {
  agents: ClinicConfig[];
  activeAgent: ClinicConfig;
  onSaveAgent: (next: ClinicConfig) => void;
}

const STORAGE_KEY = 'shrikantai_virtual_numbers_v1';

const DEFAULT_NUMBERS: VirtualPhoneNumber[] = [
  {
    id: 'num-pune-1',
    number: '+91 20 7117 8420',
    region: 'Pune (MH)',
    provider: 'Exotel / SIP Trunk',
    assignedAgentId: 'agent-dental-default',
    inboundEnabled: true,
    outboundEnabled: true,
    whatsappLinked: true,
  },
  {
    id: 'num-pune-2',
    number: '+91 20 7117 8421',
    region: 'Pune (MH)',
    provider: 'Exotel / SIP Trunk',
    assignedAgentId: 'agent-dermatologist-default',
    inboundEnabled: true,
    outboundEnabled: false,
    whatsappLinked: true,
  },
  {
    id: 'num-pune-3',
    number: '+91 20 7117 8422',
    region: 'Pune / National Toll',
    provider: 'Twilio / Plivo IN',
    assignedAgentId: 'agent-ngo-default',
    inboundEnabled: true,
    outboundEnabled: true,
    whatsappLinked: true,
  },
];

function loadNumbers(): VirtualPhoneNumber[] {
  if (typeof window === 'undefined') return DEFAULT_NUMBERS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_NUMBERS;
    const parsed = JSON.parse(raw) as VirtualPhoneNumber[];
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_NUMBERS;
  } catch {
    return DEFAULT_NUMBERS;
  }
}

export function PhoneChannelsPanel({
  agents,
  activeAgent,
  onSaveAgent,
}: PhoneChannelsPanelProps) {
  const [numbers, setNumbers] = useState<VirtualPhoneNumber[]>(loadNumbers);
  const [newCity, setNewCity] = useState<'20' | '22' | '80' | '11'>('20');
  const [copiedWidget, setCopiedWidget] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(numbers));
    } catch {
      // Ignore storage error
    }
  }, [numbers]);

  const handleAssignAgent = (numId: string, nextAgentId: string) => {
    setNumbers((prev) =>
      prev.map((n) => (n.id === numId ? { ...n, assignedAgentId: nextAgentId } : n)),
    );
    const numObj = numbers.find((n) => n.id === numId);
    const agentObj = agents.find((a) => (a.agentId || a.clinicId) === nextAgentId);
    if (numObj && agentObj) {
      onSaveAgent({ ...agentObj, assignedNumber: numObj.number });
    }
  };

  const handleToggleFlag = (
    numId: string,
    field: 'inboundEnabled' | 'outboundEnabled' | 'whatsappLinked',
  ) => {
    setNumbers((prev) =>
      prev.map((n) => (n.id === numId ? { ...n, [field]: !n[field] } : n)),
    );
  };

  const handleProvisionNumber = () => {
    const cityMap: Record<string, string> = {
      '20': 'Pune (MH)',
      '22': 'Mumbai (MH)',
      '80': 'Bengaluru (KA)',
      '11': 'Delhi NCR',
    };
    const suffix1 = Math.floor(1000 + Math.random() * 8999);
    const suffix2 = Math.floor(1000 + Math.random() * 8999);
    const num: VirtualPhoneNumber = {
      id: `num-${Date.now().toString(36)}`,
      number: `+91 ${newCity} ${suffix1} ${suffix2}`,
      region: cityMap[newCity] || 'India SIP',
      provider: 'ShrikantAI SIP Cloud',
      assignedAgentId: activeAgent.agentId || activeAgent.clinicId,
      inboundEnabled: true,
      outboundEnabled: true,
      whatsappLinked: false,
    };
    setNumbers((prev) => [num, ...prev]);
  };

  const shareOrigin =
    typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : 'https://app.example.com';
  const widgetParams = new URLSearchParams({
    industry: activeAgent.industry ?? 'dental',
    clinic: activeAgent.clinicName,
    wa: activeAgent.clinicWhatsApp.replace(/^91/, ''),
    fee: activeAgent.consultFee,
    addr: activeAgent.address,
  });
  const widgetUrl = `${shareOrigin}?${widgetParams.toString()}`;
  const embedSnippet = `<iframe\n  src="${widgetUrl}"\n  title="${getEffectiveWorkflow(activeAgent).agentName || 'Aditi'} Voice Receptionist"\n  allow="microphone"\n  style="width:100%;max-width:440px;height:680px;border:1px solid #E2E8F0;border-radius:16px;"\n></iframe>`;

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Phone Numbers & Channels</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Route Indian virtual numbers, WhatsApp Business desks, and embeddable web voice widgets to any agent.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <select
            aria-label="Select city area code"
            value={newCity}
            onChange={(e) => setNewCity(e.target.value as '20' | '22' | '80' | '11')}
            className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-900"
          >
            <option value="20">Pune (+91 20)</option>
            <option value="22">Mumbai (+91 22)</option>
            <option value="80">Bengaluru (+91 80)</option>
            <option value="11">Delhi NCR (+91 11)</option>
          </select>
          <button
            type="button"
            onClick={handleProvisionNumber}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Provision Number</span>
          </button>
        </div>
      </div>

      {/* Virtual Numbers Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                <th className="py-3 px-4 font-medium">Virtual Number</th>
                <th className="py-3 px-4 font-medium">Region & SIP Provider</th>
                <th className="py-3 px-4 font-medium">Routed Voice Agent</th>
                <th className="py-3 px-4 font-medium">Inbound</th>
                <th className="py-3 px-4 font-medium">Outbound</th>
                <th className="py-3 px-4 font-medium">WhatsApp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {numbers.map((num) => (
                <tr key={num.id} className="hover:bg-slate-50">
                  <td className="py-3.5 px-4 font-mono font-semibold text-slate-900 tabular-nums">
                    <span className="inline-flex items-center gap-2">
                      <Phone className="w-3.5 h-3.5 text-indigo-600" />
                      {num.number}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-slate-600">
                    <div>{num.region}</div>
                    <div className="text-[11px] text-slate-400">{num.provider}</div>
                  </td>
                  <td className="py-3.5 px-4">
                    <select
                      aria-label={`Assign agent for ${num.number}`}
                      value={num.assignedAgentId}
                      onChange={(e) => handleAssignAgent(num.id, e.target.value)}
                      className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-indigo-600"
                    >
                      {agents.map((ag) => {
                        const id = ag.agentId || ag.clinicId;
                        return (
                          <option key={id} value={id}>
                            {getEffectiveWorkflow(ag).agentName || 'Aditi'} · {ag.clinicName} ({getPresetMeta(ag.industry).name})
                          </option>
                        );
                      })}
                    </select>
                  </td>
                  <td className="py-3.5 px-4">
                    <button
                      type="button"
                      onClick={() => handleToggleFlag(num.id, 'inboundEnabled')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                        num.inboundEnabled ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {num.inboundEnabled ? 'Active' : 'Off'}
                    </button>
                  </td>
                  <td className="py-3.5 px-4">
                    <button
                      type="button"
                      onClick={() => handleToggleFlag(num.id, 'outboundEnabled')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                        num.outboundEnabled ? 'bg-indigo-50 text-indigo-700' : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {num.outboundEnabled ? 'Active' : 'Off'}
                    </button>
                  </td>
                  <td className="py-3.5 px-4">
                    <button
                      type="button"
                      onClick={() => handleToggleFlag(num.id, 'whatsappLinked')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                        num.whatsappLinked ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {num.whatsappLinked ? 'Linked' : 'Unlinked'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Embeddable Web Voice Widget */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 inline-flex items-center gap-2">
              <Code2 className="w-4 h-4 text-indigo-600" />
              <span>Embeddable Web Voice Widget ({activeAgent.clinicName})</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Drop this microphone-enabled embed onto your clinic or NGO website to run live web voice calls directly.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (navigator.clipboard) {
                void navigator.clipboard.writeText(embedSnippet);
                setCopiedWidget(true);
                setTimeout(() => setCopiedWidget(false), 1800);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-black text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedWidget ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedWidget ? 'Snippet Copied' : 'Copy Embed Code'}</span>
          </button>
        </div>

        <pre className="rounded-lg bg-slate-950 text-slate-100 p-4 text-xs font-mono overflow-x-auto leading-relaxed">
          {embedSnippet}
        </pre>
      </section>
    </div>
  );
}
