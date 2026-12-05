import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Play, Plus, RotateCcw, Trash2 } from 'lucide-react';
import {
  INDUSTRY_PRESETS,
  cloneWorkflowConfig,
  getEffectiveWorkflow,
  getPresetMeta,
} from '../shared/industryWorkflows.ts';
import type {
  ClinicConfig,
  IndustryId,
  IndustryWorkflowConfig,
  WorkflowStepConfig,
  WorkflowStepKind,
} from '../shared/types.ts';

interface WorkflowBuilderProps {
  clinic: ClinicConfig;
  embeddedSection?: 'all' | 'persona' | 'workflow';
  onSelectIndustry: (industry: IndustryId) => void;
  onSaveConfig: (nextClinic: ClinicConfig) => void;
  onResetIndustry: (industry: IndustryId) => ClinicConfig;
  onTestVoiceBot: () => void;
}

const STEP_KIND_LABELS: Record<WorkflowStepKind, string> = {
  language: 'Language switch',
  reason: 'Primary purpose',
  name: 'Caller name',
  phone: '10-digit mobile',
  slot: 'Date & time',
  custom: 'Custom question',
  confirm: 'Final confirmation',
};

export function WorkflowBuilder({
  clinic,
  embeddedSection = 'all',
  onSelectIndustry,
  onSaveConfig,
  onResetIndustry,
  onTestVoiceBot,
}: WorkflowBuilderProps) {
  const activeIndustry: IndustryId = clinic.industry ?? 'dental';
  const preset = getPresetMeta(activeIndustry);

  const [orgName, setOrgName] = useState(clinic.clinicName);
  const [fee, setFee] = useState(clinic.consultFee);
  const [address, setAddress] = useState(clinic.address);
  const [waDigits, setWaDigits] = useState(clinic.clinicWhatsApp.replace(/^91/, ''));
  const [openHour, setOpenHour] = useState(clinic.openHour);
  const [closeHour, setCloseHour] = useState(clinic.closeHour);

  const [workflow, setWorkflow] = useState<IndustryWorkflowConfig>(() =>
    cloneWorkflowConfig(getEffectiveWorkflow(clinic)),
  );
  const [urgentText, setUrgentText] = useState(() =>
    getEffectiveWorkflow(clinic).urgentKeywords.join(', '),
  );
  const [newStepLabel, setNewStepLabel] = useState('');
  const [newStepPrompt, setNewStepPrompt] = useState('');
  const [newStepChips, setNewStepChips] = useState('');
  const [saveNotice, setSaveNotice] = useState('');
  const [errorNotice, setErrorNotice] = useState('');

  // Re-sync local editor state when industry or clinic changes externally
  useEffect(() => {
    const wf = cloneWorkflowConfig(getEffectiveWorkflow(clinic));
    setOrgName(clinic.clinicName);
    setFee(clinic.consultFee);
    setAddress(clinic.address);
    setWaDigits(clinic.clinicWhatsApp.replace(/^91/, ''));
    setOpenHour(clinic.openHour);
    setCloseHour(clinic.closeHour);
    setWorkflow(wf);
    setUrgentText(wf.urgentKeywords.join(', '));
    setSaveNotice('');
    setErrorNotice('');
  }, [clinic]);

  const updateStep = (id: string, patch: Partial<WorkflowStepConfig>) => {
    setWorkflow((prev) => ({
      ...prev,
      steps: prev.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    }));
  };

  const moveStep = (index: number, delta: -1 | 1) => {
    setWorkflow((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.steps.length) return prev;
      const nextSteps = [...prev.steps];
      const [moved] = nextSteps.splice(index, 1);
      nextSteps.splice(target, 0, moved);
      return { ...prev, steps: nextSteps };
    });
  };

  const removeCustomStep = (id: string) => {
    setWorkflow((prev) => ({
      ...prev,
      steps: prev.steps.filter((s) => s.id !== id),
    }));
  };

  const handleAddCustomStep = () => {
    const label = newStepLabel.trim();
    const promptHint = newStepPrompt.trim();
    if (!label || !promptHint) {
      setErrorNotice('Enter both a step label and the question Aditi should ask.');
      return;
    }
    setErrorNotice('');
    const quickReplies = newStepChips
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);

    const newStep: WorkflowStepConfig = {
      id: `custom_${Date.now().toString(36)}`,
      kind: 'custom',
      enabled: true,
      label: label.slice(0, 40),
      promptHint: promptHint.slice(0, 220),
      quickReplies: quickReplies.length > 0 ? quickReplies.slice(0, 5) : undefined,
    };

    setWorkflow((prev) => {
      const confirmIdx = prev.steps.findIndex((s) => s.kind === 'confirm');
      const nextSteps = [...prev.steps];
      if (confirmIdx >= 0) {
        nextSteps.splice(confirmIdx, 0, newStep);
      } else {
        nextSteps.push(newStep);
      }
      return { ...prev, steps: nextSteps };
    });

    setNewStepLabel('');
    setNewStepPrompt('');
    setNewStepChips('');
    setSaveNotice(`Added "${newStep.label}" to the flow. Click Save Workflow to apply.`);
  };

  const buildValidatedConfig = (): ClinicConfig | null => {
    const cleanDigits = waDigits.replace(/\D/g, '');
    const fullWa = cleanDigits.length === 10 ? `91${cleanDigits}` : cleanDigits;
    if (!/^91[6-9]\d{9}$/.test(fullWa)) {
      setErrorNotice('Enter a valid 10-digit Indian mobile number.');
      return null;
    }
    if (closeHour <= openHour) {
      setErrorNotice('Closing hour must be later than opening hour.');
      return null;
    }
    const enabledCount = workflow.steps.filter((s) => s.enabled).length;
    if (enabledCount === 0) {
      setErrorNotice('Keep at least one workflow step enabled.');
      return null;
    }

    const keywords = urgentText
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);

    const nextWorkflow: IndustryWorkflowConfig = {
      ...workflow,
      industry: activeIndustry,
      agentName: workflow.agentName.trim() || 'Aditi',
      greetingLine:
        workflow.greetingLine.trim() ||
        'Namaste! This is {agentName} from {orgName}. Would you prefer English, Hindi, or Marathi?',
      servicesSummary: workflow.servicesSummary.trim(),
      urgentKeywords: keywords,
      escalationMessage: workflow.escalationMessage.trim(),
      closingNote: workflow.closingNote.trim(),
    };

    const slug = (orgName.trim() || preset.defaultOrgName)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');

    setErrorNotice('');
    return {
      ...clinic,
      clinicId: clinic.agentId ? clinic.clinicId : `${activeIndustry}-${slug || 'org'}`,
      clinicName: orgName.trim().slice(0, 50) || preset.defaultOrgName,
      clinicWhatsApp: fullWa,
      clinicPhone: `+91 ${fullWa.slice(2, 7)} ${fullWa.slice(7)}`,
      consultFee: fee.trim().slice(0, 24) || preset.defaultFeeValue,
      address: address.trim().slice(0, 60) || preset.defaultAddress,
      openHour,
      closeHour,
      industry: activeIndustry,
      workflow: nextWorkflow,
      leadWebhookUrl: clinic.leadWebhookUrl,
      updatedAt: new Date().toISOString(),
    };
  };

  const handleSave = (andTest: boolean) => {
    const next = buildValidatedConfig();
    if (!next) return;
    onSaveConfig(next);
    setSaveNotice(`Saved custom workflow for ${next.clinicName} (${preset.name}).`);
    if (andTest) {
      onTestVoiceBot();
    }
  };

  const handleReset = () => {
    const resetClinic = onResetIndustry(activeIndustry);
    setSaveNotice(`Reset ${preset.name} workflow back to factory preset.`);
    setErrorNotice('');
    setWorkflow(cloneWorkflowConfig(getEffectiveWorkflow(resetClinic)));
    setUrgentText(getEffectiveWorkflow(resetClinic).urgentKeywords.join(', '));
  };

  const activeSteps = workflow.steps.filter((s) => s.enabled);

  const isEmbedded = embeddedSection !== 'all';

  return (
    <div className={isEmbedded ? 'space-y-5' : 'space-y-6 sm:space-y-8'}>
      {/* Header + Industry Switcher (hidden when embedded in Agent Studio) */}
      {!isEmbedded && (
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-1">
          <div>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 [text-wrap:balance]">
              Custom Industry Voice Workflow
            </h1>
            <p className="text-sm text-slate-500 mt-1 max-w-2xl">
              Pick your industry, customize the exact questions and order the agent follows on calls, then launch live.
            </p>
          </div>

          <div
            className="inline-flex items-center p-1 rounded-lg bg-slate-100 border border-slate-200 self-start lg:self-auto"
            role="tablist"
            aria-label="Select industry preset"
          >
            {(['dental', 'dermatologist', 'ngo'] as const).map((ind) => {
              const selected = activeIndustry === ind;
              return (
                <button
                  key={ind}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => onSelectIndustry(ind)}
                  className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    selected
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {INDUSTRY_PRESETS[ind].name}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className={isEmbedded ? 'space-y-5' : 'grid grid-cols-1 lg:grid-cols-12 gap-6 items-start'}>
        {/* Left 8 cols: Editor */}
        <div className={isEmbedded ? 'space-y-5' : 'lg:col-span-8 space-y-6'}>
          {/* Organization & Assistant Profile */}
          {(embeddedSection === 'all' || embeddedSection === 'persona') && (
          <section className="rounded-xl bg-white border border-slate-200 p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-black/[0.06]">
              <div>
                <h2 className="text-base sm:text-lg font-semibold text-[#1D1D1F]">
                  01. {preset.name} Profile & Greeting
                </h2>
                <p className="text-xs text-[#6E6E73] mt-0.5">
                  Customize your organization details, greeting, and services knowledge.
                </p>
              </div>
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-[#F5F5F7] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset preset</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="wf-org" className="block text-xs font-medium text-[#6E6E73] mb-1.5">
                  Organization / Clinic name
                </label>
                <input
                  id="wf-org"
                  type="text"
                  maxLength={50}
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  className="w-full rounded-xl bg-[#F5F5F7] border border-black/[0.06] px-3.5 py-2.5 text-sm text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3]"
                />
              </div>

              <div>
                <label htmlFor="wf-agent" className="block text-xs font-medium text-[#6E6E73] mb-1.5">
                  Voice receptionist name
                </label>
                <input
                  id="wf-agent"
                  type="text"
                  maxLength={24}
                  value={workflow.agentName}
                  onChange={(e) => setWorkflow((p) => ({ ...p, agentName: e.target.value }))}
                  className="w-full rounded-xl bg-[#F5F5F7] border border-black/[0.06] px-3.5 py-2.5 text-sm text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3]"
                />
              </div>

              <div>
                <label htmlFor="wf-fee" className="block text-xs font-medium text-[#6E6E73] mb-1.5">
                  {preset.defaultFeeLabel}
                </label>
                <input
                  id="wf-fee"
                  type="text"
                  maxLength={24}
                  value={fee}
                  onChange={(e) => setFee(e.target.value)}
                  className="w-full rounded-xl bg-[#F5F5F7] border border-black/[0.06] px-3.5 py-2.5 text-sm text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3]"
                />
              </div>

              <div>
                <label htmlFor="wf-wa" className="block text-xs font-medium text-[#6E6E73] mb-1.5">
                  Desk WhatsApp / Escalation number (10 digits)
                </label>
                <input
                  id="wf-wa"
                  type="tel"
                  value={waDigits}
                  onChange={(e) => setWaDigits(e.target.value)}
                  className="w-full rounded-xl bg-[#F5F5F7] border border-black/[0.06] px-3.5 py-2.5 text-sm text-[#1D1D1F] font-mono tabular-nums focus:outline-none focus:bg-white focus:border-[#0071E3]"
                />
              </div>

              <div>
                <label htmlFor="wf-addr" className="block text-xs font-medium text-[#6E6E73] mb-1.5">
                  Area or address
                </label>
                <input
                  id="wf-addr"
                  type="text"
                  maxLength={60}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full rounded-xl bg-[#F5F5F7] border border-black/[0.06] px-3.5 py-2.5 text-sm text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="wf-open" className="block text-xs font-medium text-[#6E6E73] mb-1.5">
                    Opens (24h)
                  </label>
                  <input
                    id="wf-open"
                    type="number"
                    min={5}
                    max={22}
                    value={openHour}
                    onChange={(e) => setOpenHour(Number(e.target.value))}
                    className="w-full rounded-xl bg-[#F5F5F7] border border-black/[0.06] px-3.5 py-2.5 text-sm text-[#1D1D1F] font-mono tabular-nums focus:outline-none focus:bg-white focus:border-[#0071E3]"
                  />
                </div>
                <div>
                  <label htmlFor="wf-close" className="block text-xs font-medium text-[#6E6E73] mb-1.5">
                    Closes (24h)
                  </label>
                  <input
                    id="wf-close"
                    type="number"
                    min={6}
                    max={23}
                    value={closeHour}
                    onChange={(e) => setCloseHour(Number(e.target.value))}
                    className="w-full rounded-xl bg-[#F5F5F7] border border-black/[0.06] px-3.5 py-2.5 text-sm text-[#1D1D1F] font-mono tabular-nums focus:outline-none focus:bg-white focus:border-[#0071E3]"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-3 pt-1">
              <div>
                <label htmlFor="wf-greeting" className="block text-xs font-medium text-[#6E6E73] mb-1.5">
                  Opening greeting (supports {'{agentName}'} and {'{orgName}'})
                </label>
                <input
                  id="wf-greeting"
                  type="text"
                  maxLength={220}
                  value={workflow.greetingLine}
                  onChange={(e) => setWorkflow((p) => ({ ...p, greetingLine: e.target.value }))}
                  className="w-full rounded-xl bg-[#F5F5F7] border border-black/[0.06] px-3.5 py-2.5 text-sm text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3]"
                />
              </div>

              <div>
                <label htmlFor="wf-services" className="block text-xs font-medium text-[#6E6E73] mb-1.5">
                  Services, treatments, or programs knowledge (used when callers ask FAQs)
                </label>
                <textarea
                  id="wf-services"
                  rows={2}
                  maxLength={500}
                  value={workflow.servicesSummary}
                  onChange={(e) => setWorkflow((p) => ({ ...p, servicesSummary: e.target.value }))}
                  className="w-full rounded-xl bg-[#F5F5F7] border border-black/[0.06] px-3.5 py-2.5 text-sm text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3]"
                />
              </div>
            </div>
          </section>
          )}

          {/* Ordered Call Flow Steps */}
          {(embeddedSection === 'all' || embeddedSection === 'workflow') && (
          <section className="rounded-xl bg-white border border-slate-200 p-5 sm:p-6 space-y-4">
            <div className="pb-3 border-b border-black/[0.06]">
              <h2 className="text-base sm:text-lg font-semibold text-[#1D1D1F]">
                02. Conversation Step Order & Custom Questions
              </h2>
              <p className="text-xs text-[#6E6E73] mt-0.5">
                Reorder steps, toggle optional steps off, edit what the voice bot asks, or add custom steps for your workflow.
              </p>
            </div>

            <div className="divide-y divide-black/[0.06]">
              {workflow.steps.map((stepItem, index) => (
                <div
                  key={stepItem.id}
                  className={`py-4 first:pt-1 transition-opacity ${stepItem.enabled ? 'opacity-100' : 'opacity-55'}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="font-mono text-xs font-semibold text-[#0071E3] tabular-nums w-6">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <input
                        type="text"
                        value={stepItem.label}
                        maxLength={40}
                        aria-label={`Label for step ${index + 1}`}
                        onChange={(e) => updateStep(stepItem.id, { label: e.target.value })}
                        className="font-medium text-sm text-[#1D1D1F] bg-transparent border-b border-transparent hover:border-black/15 focus:border-[#0071E3] focus:outline-none py-0.5 min-w-[140px]"
                      />
                      <span className="text-xs text-[#86868B] whitespace-nowrap">
                        · {STEP_KIND_LABELS[stepItem.kind]}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => moveStep(index, -1)}
                        disabled={index === 0}
                        aria-label={`Move ${stepItem.label} up`}
                        className="p-1.5 rounded-lg text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-[#F5F5F7] disabled:opacity-30 cursor-pointer disabled:cursor-default"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveStep(index, 1)}
                        disabled={index === workflow.steps.length - 1}
                        aria-label={`Move ${stepItem.label} down`}
                        className="p-1.5 rounded-lg text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-[#F5F5F7] disabled:opacity-30 cursor-pointer disabled:cursor-default"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={stepItem.enabled}
                        onClick={() => updateStep(stepItem.id, { enabled: !stepItem.enabled })}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          stepItem.enabled
                            ? 'bg-[#0071E3]/10 text-[#0071E3]'
                            : 'bg-[#F5F5F7] text-[#6E6E73]'
                        }`}
                      >
                        {stepItem.enabled ? 'Enabled' : 'Skipped'}
                      </button>
                      {stepItem.kind === 'custom' && (
                        <button
                          type="button"
                          onClick={() => removeCustomStep(stepItem.id)}
                          aria-label={`Remove ${stepItem.label}`}
                          className="p-1.5 rounded-lg text-[#FF3B30] hover:bg-[#FF3B30]/10 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="mt-2.5 pl-8 grid grid-cols-1 md:grid-cols-12 gap-3">
                    <div className="md:col-span-7">
                      <label className="block text-[11px] font-medium text-[#6E6E73] mb-1">
                        What Aditi asks at this step
                      </label>
                      <input
                        type="text"
                        maxLength={220}
                        value={stepItem.promptHint}
                        onChange={(e) => updateStep(stepItem.id, { promptHint: e.target.value })}
                        className="w-full rounded-lg bg-[#F5F5F7] border border-black/[0.06] px-3 py-1.5 text-xs text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3]"
                      />
                    </div>
                    <div className="md:col-span-5">
                      <label className="block text-[11px] font-medium text-[#6E6E73] mb-1">
                        Quick-reply suggestions (comma separated)
                      </label>
                      <input
                        type="text"
                        placeholder="Optional chips…"
                        value={(stepItem.quickReplies ?? []).join(', ')}
                        onChange={(e) => {
                          const list = e.target.value
                            .split(',')
                            .map((x) => x.trim())
                            .filter(Boolean);
                          updateStep(stepItem.id, {
                            quickReplies: list.length > 0 ? list.slice(0, 6) : undefined,
                          });
                        }}
                        className="w-full rounded-lg bg-[#F5F5F7] border border-black/[0.06] px-3 py-1.5 text-xs text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3]"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Add Custom Step Bar */}
            <div className="pt-4 border-t border-black/[0.06] space-y-3">
              <div className="text-xs font-semibold text-[#1D1D1F]">Add a custom step to this workflow</div>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <input
                  type="text"
                  placeholder="Field label (e.g. Email for 80G, Age)"
                  value={newStepLabel}
                  onChange={(e) => setNewStepLabel(e.target.value)}
                  className="sm:col-span-4 rounded-xl bg-[#F5F5F7] border border-black/[0.06] px-3 py-2 text-xs text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3]"
                />
                <input
                  type="text"
                  placeholder="Question for Aditi to ask…"
                  value={newStepPrompt}
                  onChange={(e) => setNewStepPrompt(e.target.value)}
                  className="sm:col-span-5 rounded-xl bg-[#F5F5F7] border border-black/[0.06] px-3 py-2 text-xs text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3]"
                />
                <input
                  type="text"
                  placeholder="Quick chips (opt.)"
                  value={newStepChips}
                  onChange={(e) => setNewStepChips(e.target.value)}
                  className="sm:col-span-3 rounded-xl bg-[#F5F5F7] border border-black/[0.06] px-3 py-2 text-xs text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3]"
                />
              </div>
              <button
                type="button"
                onClick={handleAddCustomStep}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#F5F5F7] hover:bg-[#E8E8ED] text-[#1D1D1F] text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add custom step</span>
              </button>
            </div>
          </section>
          )}

          {/* Escalation & Closing Behavior */}
          {(embeddedSection === 'all' || embeddedSection === 'workflow') && (
          <section className="rounded-xl bg-white border border-slate-200 p-5 sm:p-6 space-y-4">
            <div className="pb-3 border-b border-black/[0.06]">
              <h2 className="text-base sm:text-lg font-semibold text-[#1D1D1F]">
                03. Urgent Triage & Closing Rules
              </h2>
              <p className="text-xs text-[#6E6E73] mt-0.5">
                Define keywords that bypass booking and immediately escalate the call to your desk.
              </p>
            </div>

            <div>
              <label htmlFor="wf-urgent" className="block text-xs font-medium text-[#6E6E73] mb-1.5">
                Urgent escalation keywords (comma separated)
              </label>
              <input
                id="wf-urgent"
                type="text"
                value={urgentText}
                onChange={(e) => setUrgentText(e.target.value)}
                className="w-full rounded-xl bg-[#F5F5F7] border border-black/[0.06] px-3.5 py-2.5 text-sm text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="wf-esc-msg" className="block text-xs font-medium text-[#6E6E73] mb-1.5">
                  Urgent handover guidance (supports {'{phone}'})
                </label>
                <textarea
                  id="wf-esc-msg"
                  rows={2}
                  maxLength={240}
                  value={workflow.escalationMessage}
                  onChange={(e) => setWorkflow((p) => ({ ...p, escalationMessage: e.target.value }))}
                  className="w-full rounded-xl bg-[#F5F5F7] border border-black/[0.06] px-3.5 py-2.5 text-xs text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3]"
                />
              </div>

              <div>
                <label htmlFor="wf-close-note" className="block text-xs font-medium text-[#6E6E73] mb-1.5">
                  Closing confirmation note (spoken before call ends)
                </label>
                <textarea
                  id="wf-close-note"
                  rows={2}
                  maxLength={200}
                  value={workflow.closingNote}
                  onChange={(e) => setWorkflow((p) => ({ ...p, closingNote: e.target.value }))}
                  className="w-full rounded-xl bg-[#F5F5F7] border border-black/[0.06] px-3.5 py-2.5 text-xs text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3]"
                />
              </div>
            </div>
          </section>
          )}
        </div>

        {/* Save Bar / Sequence Preview */}
        {isEmbedded ? (
          <div className="rounded-xl bg-white border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs">
              {errorNotice ? (
                <span className="font-medium text-red-600" role="alert">{errorNotice}</span>
              ) : saveNotice ? (
                <span className="font-medium text-emerald-700" aria-live="polite">{saveNotice}</span>
              ) : (
                <span className="text-slate-500">
                  {activeSteps.length} active workflow steps · Changes apply to live voice calls immediately after saving.
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleSave(false)}
                className="px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-900 font-medium text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Save Changes
              </button>
              <button
                type="button"
                onClick={() => handleSave(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-medium text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Save & Test</span>
              </button>
            </div>
          </div>
        ) : (
          <aside className="lg:col-span-4 rounded-xl bg-white border border-slate-200 p-5 sm:p-6 space-y-5 lg:sticky lg:top-20">
            <div className="pb-3 border-b border-slate-200">
              <div className="text-xs font-medium text-indigo-600">{preset.name}</div>
              <h2 className="text-lg font-semibold text-slate-900 mt-0.5">
                Active Voice Bot Flow
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                {activeSteps.length} active steps · Answers FAQs in English, Hindi, or Marathi at any point.
              </p>
            </div>

            <ol className="space-y-3 text-xs">
              <li className="flex items-start gap-2.5">
                <span className="font-mono text-[11px] text-slate-500 tabular-nums pt-0.5">00</span>
                <div>
                  <div className="font-semibold text-slate-900">Call Connected</div>
                  <div className="text-slate-500 mt-0.5 line-clamp-2">
                    {workflow.greetingLine
                      .replace(/\{agentName\}/gi, workflow.agentName || 'Aditi')
                      .replace(/\{orgName\}/gi, orgName || preset.defaultOrgName)}
                  </div>
                </div>
              </li>
              {activeSteps.map((s, idx) => (
                <li key={s.id} className="flex items-start gap-2.5 pt-2 border-t border-slate-100">
                  <span className="font-mono text-[11px] text-indigo-600 font-semibold tabular-nums pt-0.5">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900">{s.label}</div>
                    <div className="text-slate-500 mt-0.5 leading-relaxed">{s.promptHint}</div>
                  </div>
                </li>
              ))}
              <li className="flex items-start gap-2.5 pt-2 border-t border-slate-100">
                <span className="font-mono text-[11px] text-emerald-700 font-semibold tabular-nums pt-0.5">END</span>
                <div>
                  <div className="font-semibold text-emerald-700">Ticket Ready & Auto-Disconnect</div>
                  <div className="text-slate-500 mt-0.5">
                    {workflow.closingNote || 'Saves request and disconnects automatically after final reply.'}
                  </div>
                </div>
              </li>
            </ol>

            {errorNotice && (
              <p className="text-xs font-medium text-red-600" role="alert">
                {errorNotice}
              </p>
            )}
            {saveNotice && !errorNotice && (
              <p className="text-xs font-medium text-emerald-700" aria-live="polite">
                {saveNotice}
              </p>
            )}

            <div className="pt-3 border-t border-slate-200 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => handleSave(true)}
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-4 h-4" />
                <span>Save & Test Voice Bot</span>
              </button>
              <button
                type="button"
                onClick={() => handleSave(false)}
                className="w-full px-5 py-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-900 font-medium text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Save Workflow Only
              </button>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
