export type LanguageCode = 'en' | 'hi' | 'mr';

export type IndustryId = 'dental' | 'dermatologist' | 'ngo';

export type WorkflowStepKind =
  | 'language'
  | 'reason'
  | 'name'
  | 'phone'
  | 'slot'
  | 'custom'
  | 'confirm';

export type ReceptionistStep =
  | 'idle'
  | 'language'
  | 'reason'
  | 'name'
  | 'phone'
  | 'slot'
  | 'custom'
  | 'confirm'
  | 'handover'
  | 'done';

export interface WorkflowStepConfig {
  id: string;
  kind: WorkflowStepKind;
  enabled: boolean;
  label: string;
  promptHint: string;
  quickReplies?: string[];
}

export interface IndustryWorkflowConfig {
  industry: IndustryId;
  agentName: string;
  greetingLine: string;
  servicesSummary: string;
  urgentKeywords: string[];
  escalationMessage: string;
  closingNote: string;
  steps: WorkflowStepConfig[];
}

export type VoiceProviderId = 'sarvam-bulbul-v3' | 'gemini-kore' | 'browser';
export type SarvamSpeakerId = 'priya' | 'neha' | 'rohan';

export interface ClinicConfig {
  clinicId: string;
  agentId?: string;
  clinicName: string;
  clinicWhatsApp: string;
  clinicPhone: string;
  consultFee: string;
  address: string;
  openHour: number;
  closeHour: number;
  industry?: IndustryId;
  workflow?: IndustryWorkflowConfig;
  leadWebhookUrl?: string;
  customSystemPrompt?: string;
  knowledgeNotes?: string;
  voiceProvider?: VoiceProviderId;
  ttsSpeaker?: SarvamSpeakerId;
  llmModel?: string;
  assignedNumber?: string;
  channels?: {
    webWidget?: boolean;
    whatsapp?: boolean;
    inboundPhone?: boolean;
    outboundCampaign?: boolean;
  };
  agentStatus?: 'live' | 'draft';
  updatedAt?: string;
}

export interface CallTranscriptTurn {
  id: string;
  who: 'agent' | 'user';
  text: string;
  timestamp?: string;
}

export interface CampaignContact {
  id: string;
  name: string;
  phone: string;
  language: LanguageCode;
  note: string;
  status: 'queued' | 'calling' | 'completed' | 'scheduled';
  outcome?: string;
}

export interface BulkCampaign {
  id: string;
  name: string;
  agentId: string;
  agentName: string;
  industry: IndustryId;
  status: 'draft' | 'running' | 'completed';
  createdAt: string;
  contacts: CampaignContact[];
}

export interface VirtualPhoneNumber {
  id: string;
  number: string;
  region: string;
  provider: string;
  assignedAgentId: string;
  inboundEnabled: boolean;
  outboundEnabled: boolean;
  whatsappLinked: boolean;
}

export interface PreferredSlot {
  day: 'today' | 'tomorrow' | 'dayafter';
  hour: number;
  minute: number;
  displayText: string;
}

export interface EncryptedEnvelope {
  alg: 'AES-256-GCM';
  iv: string;
  tag: string;
  ciphertext: string;
  keyVersion: string;
}

export interface FrontDeskTicket {
  id: string;
  clinicId: string;
  clinicName: string;
  industry?: IndustryId;
  language: LanguageCode;
  patientName: string;
  mobile: string;
  reason: string;
  preferredSlot: string;
  customAnswers?: Record<string, string>;
  urgent: boolean;
  status: 'in_progress' | 'confirmed' | 'escalated' | 'dispatched';
  deliveryChannel: 'aws_lambda' | 'webhook' | 'in_app';
  latencyMs: number;
  encryptedPii?: EncryptedEnvelope;
  piiMasked?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TelemetryLogEntry {
  id: string;
  timestamp: string;
  sessionId: string;
  eventType: 'ws_connect' | 'ws_disconnect' | 'voice_turn' | 'ticket_upsert' | 'triage_escalation' | 'oauth_token' | 'lambda_dispatch' | 'error';
  language: LanguageCode;
  latencyMs: number;
  ttfbMs?: number;
  statusCode: number;
  message: string;
  encrypted: boolean;
}

export interface AnalyticsSnapshot {
  activeStreams: number;
  peakStreams: number;
  totalSessions: number;
  totalTurns: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  avgTtfbMs: number;
  sub200msRatePct: number;
  urgentEscalations: number;
  confirmedBookings: number;
  languageBreakdown: Record<LanguageCode, number>;
  recentLatencySeries: Array<{ ts: string; latencyMs: number; ttfbMs: number }>;
}

export interface AuthUser {
  sub: string;
  email: string;
  name: string;
  role: 'clinic_admin' | 'operator';
  clinicId: string;
  scopes: string[];
  authMethod: 'oauth2_pkce' | 'admin_passcode';
}

export interface OAuthSessionState {
  authenticated: boolean;
  adminClaimed: boolean;
  envPasscodeConfigured: boolean;
  externalIdpConfigured: boolean;
  user: AuthUser | null;
  accessToken: string | null;
  expiresAt: number | null;
}

export interface VoiceTurnResult {
  replyText: string;
  step: ReceptionistStep;
  currentStepId?: string;
  urgent: boolean;
  extracted: {
    name?: string;
    phone?: string;
    reason?: string;
    slotText?: string;
    customAnswers?: Record<string, string>;
    confirmed?: boolean;
  };
  latencyMs: number;
  ttfbMs: number;
  engine: 'gemini-3.8-live' | 'gemini-2.5-flash' | 'gemini-4-hydrogen' | 'safety-guardrail';
  ticket: FrontDeskTicket;
}
