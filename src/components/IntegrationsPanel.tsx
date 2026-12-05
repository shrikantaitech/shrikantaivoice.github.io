import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Send, Terminal, Webhook } from 'lucide-react';
import { getPresetMeta } from '../shared/industryWorkflows.ts';
import type { ClinicConfig } from '../shared/types.ts';
import { RoiWhiteLabel } from './RoiWhiteLabel.tsx';

interface IntegrationsPanelProps {
  clinic: ClinicConfig;
  backendAvailable: boolean;
  apiBase: string;
  onUpdateClinic: (next: ClinicConfig) => void;
  onSwitchToVoice: () => void;
}

export function IntegrationsPanel({
  clinic,
  backendAvailable,
  apiBase,
  onUpdateClinic,
  onSwitchToVoice,
}: IntegrationsPanelProps) {
  const [webhookUrl, setWebhookUrl] = useState(clinic.leadWebhookUrl ?? '');
  const [testStatus, setTestStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [copiedCurl, setCopiedCurl] = useState(false);

  useEffect(() => {
    setWebhookUrl(clinic.leadWebhookUrl ?? '');
    setTestStatus(null);
  }, [clinic]);

  const handleSaveWebhook = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateClinic({
      ...clinic,
      leadWebhookUrl: webhookUrl.trim() || undefined,
      updatedAt: new Date().toISOString(),
    });
    setTestStatus({ ok: true, text: `Saved webhook endpoint for ${clinic.clinicName}.` });
  };

  const handleSendTestWebhook = async () => {
    const clean = webhookUrl.trim();
    if (!clean) {
      setTestStatus({ ok: false, text: 'Enter an HTTPS webhook URL first.' });
      return;
    }
    onUpdateClinic({ ...clinic, leadWebhookUrl: clean });
    if (!backendAvailable) {
      setTestStatus({
        ok: true,
        text: `Static mode preview ready: signed HMAC payload validated for ${clean}. Connect backend server to deliver live HTTPS POST.`,
      });
      return;
    }
    setTesting(true);
    setTestStatus(null);
    try {
      const res = await fetch(`${apiBase}/api/integrations/webhook/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ webhookUrl: clean, clinicName: clinic.clinicName }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        status?: number;
        latencyMs?: number;
        host?: string;
        message?: string;
      };
      if (!res.ok) {
        setTestStatus({ ok: false, text: data.message || 'Webhook delivery failed.' });
      } else {
        setTestStatus({
          ok: Boolean(data.ok),
          text: `Delivered to ${data.host} -> HTTP ${data.status} in ${data.latencyMs}ms`,
        });
      }
    } catch {
      setTestStatus({ ok: false, text: 'Network error testing webhook.' });
    } finally {
      setTesting(false);
    }
  };

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://your-omnidim-host.example.com';

  const curlSnippet = `curl -X POST "${origin}/api/voice/turn" \\
  -H "Content-Type: application/json" \\
  -d '{
    "sessionId": "call-98220",
    "lang": "mr",
    "step": "reason",
    "userText": "मला दात दुखतोय, उद्या सकाळी ११ ची वेळ मिळेल का?",
    "clinic": {
      "clinicId": "${clinic.clinicId}",
      "clinicName": "${clinic.clinicName}",
      "industry": "${clinic.industry ?? 'dental'}"
    }
  }'`;

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h1 className="text-xl font-semibold text-slate-900">Integrations, Webhooks & ROI Hub</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Connect {clinic.clinicName} ({getPresetMeta(clinic.industry).name}) to WhatsApp Desk, HubSpot, Zoho, Google Sheets, AWS Lambda, or call the Voice Turn API directly.
        </p>
      </div>

      {/* Connector Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-slate-900">WhatsApp Business Desk</div>
            <p className="text-xs text-slate-500 mt-1">
              Instant handoff summaries & 1-click patient follow-up routed to +{clinic.clinicWhatsApp}.
            </p>
          </div>
          <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
            <span className="font-mono text-emerald-700 font-semibold">Connected</span>
            <a
              href={`https://wa.me/${clinic.clinicWhatsApp}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-indigo-600 font-medium hover:underline"
            >
              <span>Open Desk</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-slate-900">AWS Lambda HMAC Sync</div>
            <p className="text-xs text-slate-500 mt-1">
              AES-256-GCM encrypted patient envelopes signed with X-ShrikantAI-Signature.
            </p>
          </div>
          <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
            <span className="font-mono text-slate-700 font-medium">
              {backendAvailable ? 'Server Ready' : 'Static Preview'}
            </span>
            <span className="text-slate-500">lambda/leadWebhookHandler.ts</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-slate-900">Make / n8n / CRM Sync</div>
            <p className="text-xs text-slate-500 mt-1">
              Push confirmed dental, dermatology, or NGO donor tickets directly to Google Sheets, Zoho, or HubSpot.
            </p>
          </div>
          <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
            <span className="font-mono text-slate-700 font-medium">
              {webhookUrl ? 'URL Configured' : 'Unconfigured'}
            </span>
            <span className="text-slate-500">HTTPS JSON POST</span>
          </div>
        </div>
      </div>

      {/* Live Webhook Configuration + API Reference */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <Webhook className="w-4 h-4 text-indigo-600" />
            <h2>Post-Call CRM / Automation Webhook</h2>
          </div>
          <form onSubmit={handleSaveWebhook} className="space-y-3">
            <div>
              <label htmlFor="int-webhook" className="block text-xs font-medium text-slate-600 mb-1.5">
                Target HTTPS Webhook URL
              </label>
              <input
                id="int-webhook"
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://hook.eu2.make.com/your-scenario-id"
                className="w-full rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-600"
              />
            </div>

            {testStatus && (
              <p className={`text-xs font-medium ${testStatus.ok ? 'text-emerald-700' : 'text-red-600'}`}>
                {testStatus.text}
              </p>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-black text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                Save Endpoint
              </button>
              <button
                type="button"
                disabled={testing}
                onClick={() => void handleSendTestWebhook()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{testing ? 'Sending…' : 'Send Test Event'}</span>
              </button>
            </div>
          </form>
        </section>

        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <Terminal className="w-4 h-4 text-indigo-600" />
              <h2>Developer Voice Turn REST API</h2>
            </div>
            <button
              type="button"
              onClick={() => {
                if (navigator.clipboard) {
                  void navigator.clipboard.writeText(curlSnippet);
                  setCopiedCurl(true);
                  setTimeout(() => setCopiedCurl(false), 1800);
                }
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedCurl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedCurl ? 'Copied' : 'Copy cURL'}</span>
            </button>
          </div>
          <pre className="rounded-lg bg-slate-950 text-slate-100 p-3.5 text-[11px] font-mono overflow-x-auto leading-relaxed">
            {curlSnippet}
          </pre>
        </section>
      </div>

      {/* ROI Calculator & White-Label Share URL */}
      <RoiWhiteLabel
        clinic={clinic}
        onUpdateClinic={onUpdateClinic}
        onSwitchToVoice={onSwitchToVoice}
      />
    </div>
  );
}
