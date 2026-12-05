import { useEffect, useState } from 'react';
import { CheckCircle2, MessageSquare, PhoneCall, Play, Plus, Trash2, Upload } from 'lucide-react';
import { getEffectiveWorkflow, getPresetMeta } from '../shared/industryWorkflows.ts';
import type { BulkCampaign, CampaignContact, ClinicConfig, LanguageCode } from '../shared/types.ts';

interface CampaignsPanelProps {
  agents: ClinicConfig[];
  onLaunchVoiceTestForAgent: (agentId: string) => void;
}

const STORAGE_KEY = 'shrikantai_campaigns_v1';

const DEFAULT_CAMPAIGNS: BulkCampaign[] = [
  {
    id: 'camp-dental-recall',
    name: 'Pune 6-Month Dental Scaling Recall',
    agentId: 'agent-dental-default',
    agentName: 'Aditi · Smile Dental Care',
    industry: 'dental',
    status: 'draft',
    createdAt: new Date().toISOString(),
    contacts: [
      {
        id: 'c1',
        name: 'Snehal Joshi',
        phone: '9822045120',
        language: 'mr',
        note: '6-month scaling follow-up',
        status: 'queued',
      },
      {
        id: 'c2',
        name: 'Rohan Mehta',
        phone: '9890123456',
        language: 'hi',
        note: 'Braces checkup reminder',
        status: 'queued',
      },
      {
        id: 'c3',
        name: 'Ananya Kulkarni',
        phone: '9765432109',
        language: 'en',
        note: 'Missed inquiry callback',
        status: 'completed',
        outcome: 'Confirmed Tomorrow 11:00 AM',
      },
    ],
  },
];

function loadCampaigns(): BulkCampaign[] {
  if (typeof window === 'undefined') return DEFAULT_CAMPAIGNS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_CAMPAIGNS;
    const parsed = JSON.parse(raw) as BulkCampaign[];
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_CAMPAIGNS;
  } catch {
    return DEFAULT_CAMPAIGNS;
  }
}

export function CampaignsPanel({ agents, onLaunchVoiceTestForAgent }: CampaignsPanelProps) {
  const [campaigns, setCampaigns] = useState<BulkCampaign[]>(loadCampaigns);
  const [selectedId, setSelectedId] = useState<string>(() => campaigns[0]?.id || DEFAULT_CAMPAIGNS[0].id);

  // Create campaign form
  const [creating, setCreating] = useState(false);
  const [newCampName, setNewCampName] = useState('');
  const [newCampAgentId, setNewCampAgentId] = useState(agents[0]?.agentId || agents[0]?.clinicId || 'agent-dental-default');
  const [bulkLines, setBulkLines] = useState('');

  // Single contact add
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactLang, setContactLang] = useState<LanguageCode>('mr');
  const [contactNote, setContactNote] = useState('');

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(campaigns));
    } catch {
      // Ignore storage error
    }
  }, [campaigns]);

  const activeCampaign = campaigns.find((c) => c.id === selectedId) ?? campaigns[0];
  const linkedAgent =
    agents.find((a) => (a.agentId || a.clinicId) === activeCampaign?.agentId) ?? agents[0];

  const handleCreateCampaign = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCampName.trim()) return;
    const agent = agents.find((a) => (a.agentId || a.clinicId) === newCampAgentId) ?? agents[0];
    const wf = getEffectiveWorkflow(agent);
    const parsedContacts: CampaignContact[] = bulkLines
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line, i) => {
        const parts = line.split(',').map((p) => p.trim());
        const name = parts[0] || `Caller ${i + 1}`;
        const phone = (parts[1] || '9876543210').replace(/\D/g, '').slice(-10) || '9876543210';
        const langRaw = (parts[2] || 'mr').toLowerCase();
        const language: LanguageCode = langRaw === 'hi' || langRaw === 'en' ? langRaw : 'mr';
        const note = parts[3] || `${getPresetMeta(agent.industry).name} follow-up`;
        return {
          id: `cc-${Date.now()}-${i}`,
          name,
          phone,
          language,
          note,
          status: 'queued',
        };
      });

    const created: BulkCampaign = {
      id: `camp-${Date.now().toString(36)}`,
      name: newCampName.trim(),
      agentId: agent.agentId || agent.clinicId,
      agentName: `${wf.agentName || 'Aditi'} · ${agent.clinicName}`,
      industry: agent.industry ?? 'dental',
      status: 'draft',
      createdAt: new Date().toISOString(),
      contacts: parsedContacts,
    };

    setCampaigns((prev) => [created, ...prev]);
    setSelectedId(created.id);
    setCreating(false);
    setNewCampName('');
    setBulkLines('');
  };

  const handleAddContact = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCampaign || !contactName.trim()) return;
    const cleanPhone = contactPhone.replace(/\D/g, '').slice(-10);
    if (!/^[6-9]\d{9}$/.test(cleanPhone)) return;
    const entry: CampaignContact = {
      id: `cc-${Date.now().toString(36)}`,
      name: contactName.trim(),
      phone: cleanPhone,
      language: contactLang,
      note: contactNote.trim() || 'Follow-up call',
      status: 'queued',
    };
    setCampaigns((prev) =>
      prev.map((c) => (c.id === activeCampaign.id ? { ...c, contacts: [entry, ...c.contacts] } : c)),
    );
    setContactName('');
    setContactPhone('');
    setContactNote('');
  };

  const handleRunQueueSimulation = () => {
    if (!activeCampaign) return;
    setCampaigns((prev) =>
      prev.map((c) => {
        if (c.id !== activeCampaign.id) return c;
        return {
          ...c,
          status: 'completed',
          contacts: c.contacts.map((row) =>
            row.status === 'queued'
              ? {
                  ...row,
                  status: 'completed',
                  outcome: `Confirmed slot · Dispatched to ${linkedAgent?.clinicName || 'Desk'}`,
                }
              : row,
          ),
        };
      }),
    );
  };

  const handleRemoveContact = (contactId: string) => {
    if (!activeCampaign) return;
    setCampaigns((prev) =>
      prev.map((c) =>
        c.id === activeCampaign.id
          ? { ...c, contacts: c.contacts.filter((r) => r.id !== contactId) }
          : c,
      ),
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Bulk Outbound Campaigns</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Run speed-to-lead, appointment recall, or NGO donor outreach queues powered by your configured Voice Agents.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New Campaign</span>
        </button>
      </div>

      {creating && (
        <form onSubmit={handleCreateCampaign} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="text-sm font-semibold text-slate-900">Create Outbound Voice Campaign</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Campaign Name</label>
              <input
                type="text"
                required
                value={newCampName}
                onChange={(e) => setNewCampName(e.target.value)}
                placeholder="e.g. Weekend Skin Consultation Recall"
                className="w-full rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Assigned Voice Agent</label>
              <select
                value={newCampAgentId}
                onChange={(e) => setNewCampAgentId(e.target.value)}
                className="w-full rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-600"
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
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Paste Contacts (CSV: Name, 10-digit Mobile, Language [en/hi/mr], Purpose)
            </label>
            <textarea
              rows={3}
              value={bulkLines}
              onChange={(e) => setBulkLines(e.target.value)}
              placeholder={`Priya Deshmukh, 9822011223, mr, Root canal recall\nVikram Sharma, 9811223344, hi, Skin checkup`}
              className="w-full rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-600"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="px-3.5 py-1.5 rounded-lg bg-slate-100 text-xs font-medium text-slate-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-xs font-medium text-white cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Create Campaign</span>
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Campaign list */}
        <div className="lg:col-span-4 space-y-2.5">
          {campaigns.map((camp) => {
            const active = camp.id === activeCampaign?.id;
            const completedCount = camp.contacts.filter((c) => c.status === 'completed').length;
            return (
              <button
                key={camp.id}
                type="button"
                onClick={() => setSelectedId(camp.id)}
                className={`w-full text-left rounded-xl border p-4 transition-colors cursor-pointer ${
                  active
                    ? 'bg-indigo-50/50 border-indigo-600'
                    : 'bg-white border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="font-semibold text-sm text-slate-900">{camp.name}</div>
                <div className="text-xs text-slate-500 mt-1">{camp.agentName}</div>
                <div className="mt-2.5 flex items-center justify-between text-[11px] font-mono text-slate-600 tabular-nums">
                  <span>{camp.contacts.length} contacts</span>
                  <span>
                    {completedCount}/{camp.contacts.length} completed
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Right: Campaign Queue Table & Actions */}
        {activeCampaign && (
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
              <div>
                <h2 className="text-base font-semibold text-slate-900">{activeCampaign.name}</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Agent: {activeCampaign.agentName} · {getPresetMeta(activeCampaign.industry).name}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onLaunchVoiceTestForAgent(activeCampaign.agentId)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <PhoneCall className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Preview Agent Call</span>
                </button>
                <button
                  type="button"
                  onClick={handleRunQueueSimulation}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-xs font-medium text-white whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Dispatch Queued Batch</span>
                </button>
              </div>
            </div>

            {/* Add single contact */}
            <form onSubmit={handleAddContact} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <input
                type="text"
                required
                placeholder="Contact name"
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                className="sm:col-span-3 rounded-lg bg-slate-50 border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-600"
              />
              <input
                type="tel"
                required
                placeholder="10-digit mobile"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                className="sm:col-span-3 rounded-lg bg-slate-50 border border-slate-200 px-3 py-1.5 text-xs font-mono text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-600"
              />
              <select
                value={contactLang}
                onChange={(e) => setContactLang(e.target.value as LanguageCode)}
                className="sm:col-span-2 rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="mr">मराठी</option>
                <option value="hi">हिंदी</option>
                <option value="en">English</option>
              </select>
              <input
                type="text"
                placeholder="Purpose / note"
                value={contactNote}
                onChange={(e) => setContactNote(e.target.value)}
                className="sm:col-span-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-600"
              />
              <button
                type="submit"
                className="sm:col-span-2 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-black text-white text-xs font-medium whitespace-nowrap cursor-pointer"
              >
                Add Lead
              </button>
            </form>

            {/* Contacts Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3 font-medium">Lead Name</th>
                    <th className="py-2 px-3 font-medium">Mobile</th>
                    <th className="py-2 px-3 font-medium">Lang</th>
                    <th className="py-2 px-3 font-medium">Purpose / Outcome</th>
                    <th className="py-2 px-3 font-medium">Status</th>
                    <th className="py-2 pl-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {activeCampaign.contacts.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50">
                      <td className="py-3 pr-3 font-medium text-slate-900">{row.name}</td>
                      <td className="py-3 px-3 font-mono text-slate-700 tabular-nums">+91 {row.phone}</td>
                      <td className="py-3 px-3 text-slate-600 uppercase font-mono">{row.language}</td>
                      <td className="py-3 px-3 text-slate-600 max-w-[200px] truncate">
                        {row.outcome || row.note}
                      </td>
                      <td className="py-3 px-3">
                        {row.status === 'completed' ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Completed</span>
                          </span>
                        ) : (
                          <span className="text-amber-700 font-medium capitalize">{row.status}</span>
                        )}
                      </td>
                      <td className="py-3 pl-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <a
                            href={`https://wa.me/91${row.phone}?text=${encodeURIComponent(
                              `Namaste ${row.name}, following up from ${linkedAgent?.clinicName || 'our desk'} regarding ${row.note}.`,
                            )}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Open WhatsApp Follow-up"
                            className="p-1.5 rounded-lg text-indigo-600 hover:bg-indigo-50"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                          </a>
                          <button
                            type="button"
                            onClick={() => handleRemoveContact(row.id)}
                            aria-label={`Remove ${row.name}`}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
