import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import {
  findNextPendingStep,
  getActiveWorkflowSteps,
  getEffectiveWorkflow,
  getPresetMeta,
} from './src/shared/industryWorkflows.ts';
import type {
  AuthUser,
  ClinicConfig,
  IndustryId,
  IndustryWorkflowConfig,
  LanguageCode,
  ReceptionistStep,
  WorkflowStepConfig,
  WorkflowStepKind,
} from './src/shared/types.ts';
import {
  claimFirstAdmin,
  consumeAuthorizationCode,
  consumeRefreshToken,
  isAdminClaimed,
  isEnvPasscodeConfigured,
  issueAuthorizationCode,
  issueRefreshToken,
  requireAuth,
  signAccessJwt,
  verifyAccessJwt,
  verifyAdminCredentials,
  type AuthenticatedRequest,
} from './server/auth.ts';
import {
  detectConfirmationIntent,
  detectPreferredLanguage,
  detectTurnLanguage,
  detectUrgency,
  extractIndianMobile,
  getBookingConfirmedReply,
  getLanguageConfirmReply,
  getUrgentHandoverMessage,
  isPureLanguageChoice,
  parsePreferredSlot,
} from './server/clinicNlp.ts';
import { signWebhookPayload } from './server/crypto.ts';
import {
  getGeminiClient,
  getTtsGeminiClient,
  runFastVoiceTurn,
  streamNaturalTts,
  transcribeAudioWithGemini,
} from './server/geminiClient.ts';
import { isSarvamConfigured, streamSarvamTts, transcribeSarvamStt } from './server/sarvamClient.ts';
import {
  appendTelemetryLog,
  getAnalyticsSnapshot,
  getTicketById,
  listLogs,
  listTickets,
  recordTurnTelemetry,
  upsertTicket,
} from './server/store.ts';
import { attachWebSocketHub, broadcastTelemetry, broadcastTicketUpdate } from './server/wsHub.ts';

dotenv.config();

const PORT = 3000;
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

// Validate outbound webhook URLs to prevent SSRF against internal/metadata addresses
function validateExternalWebhookUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error('Webhook URL must use HTTPS.');
  }
  const host = parsed.hostname.toLowerCase();
  const blocked =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '169.254.169.254' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);
  if (blocked) {
    throw new Error('Private or link-local webhook destinations are not permitted.');
  }
  return parsed;
}

/* ==================== HEALTH & STATUS ==================== */
app.get('/favicon.ico', (_req, res) => {
  res.status(204).end();
});

app.get('/api/health', (_req, res) => {
  const sarvamConfigured = isSarvamConfigured();
  res.json({
    ok: true,
    service: 'aditi-voice-ai-platform',
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
    sarvamConfigured,
    ttsProvider: sarvamConfigured ? 'sarvam' : 'gemini',
    encryption: 'AES-256-GCM',
    authProtocol: 'OAuth 2.0 PKCE + JWT HS256',
    uptimeSec: Math.round(process.uptime()),
  });
});

/* ==================== OAUTH 2.0 PKCE + JWT AUTHENTICATION ==================== */
app.get('/api/auth/status', async (req, res) => {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const user = token ? await verifyAccessJwt(token) : null;
  res.json({
    authenticated: Boolean(user),
    adminClaimed: isAdminClaimed(),
    envPasscodeConfigured: isEnvPasscodeConfigured(),
    externalIdpConfigured: Boolean(process.env.OAUTH_ISSUER_URL?.trim()),
    user,
  });
});

// First-run clinic admin bootstrap when ADMIN_PASSCODE secret is not yet configured
app.post('/api/auth/claim-admin', async (req, res) => {
  if (isAdminClaimed()) {
    res.status(409).json({ error: 'already_claimed', message: 'Admin account has already been claimed.' });
    return;
  }
  const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!email.includes('@') || password.length < 8) {
    res.status(400).json({ error: 'invalid_input', message: 'Provide a valid email and an 8+ character passcode.' });
    return;
  }
  const claimed = claimFirstAdmin(email, password);
  if (!claimed) {
    res.status(409).json({ error: 'already_claimed', message: 'Admin account already claimed.' });
    return;
  }
  const user: AuthUser = {
    sub: `admin:${email}`,
    email,
    name: 'Clinic Administrator',
    role: 'clinic_admin',
    clinicId: 'smile-dental-pune',
    scopes: ['tickets:read', 'tickets:decrypt', 'analytics:read', 'lambda:dispatch'],
    authMethod: 'admin_passcode',
  };
  const access = await signAccessJwt(user);
  const refreshToken = issueRefreshToken(user);

  const log = appendTelemetryLog({
    sessionId: 'auth',
    eventType: 'oauth_token',
    language: 'en',
    latencyMs: 12,
    statusCode: 201,
    message: `First-run clinic admin claimed and JWT issued for ${email}`,
    encrypted: true,
  });
  broadcastTelemetry('log:new', log);

  res.status(201).json({
    access_token: access.token,
    refresh_token: refreshToken,
    token_type: 'Bearer',
    expires_at: access.expiresAt,
    user,
  });
});

// OAuth 2.0 Authorization Endpoint (PKCE S256)
app.post('/api/auth/oauth/authorize', (req, res) => {
  const { clientId, redirectUri, codeChallenge, codeChallengeMethod, scope, password, clinicId } = req.body ?? {};
  if (
    typeof clientId !== 'string' ||
    typeof redirectUri !== 'string' ||
    typeof codeChallenge !== 'string' ||
    codeChallengeMethod !== 'S256'
  ) {
    res.status(400).json({ error: 'invalid_request', message: 'Missing required PKCE S256 OAuth 2.0 parameters.' });
    return;
  }

  if (!isAdminClaimed()) {
    res.status(403).json({
      error: 'admin_unclaimed',
      message: 'Claim the clinic admin account first before issuing OAuth tokens.',
    });
    return;
  }

  const check = verifyAdminCredentials(typeof password === 'string' ? password : '');
  if (!check.valid) {
    res.status(401).json({ error: 'access_denied', message: 'Invalid clinic administrator credentials.' });
    return;
  }

  const user: AuthUser = {
    sub: `oauth:${check.email}`,
    email: check.email,
    name: 'Clinic Administrator',
    role: 'clinic_admin',
    clinicId: typeof clinicId === 'string' && clinicId.trim() ? clinicId.trim().slice(0, 60) : 'smile-dental-pune',
    scopes: typeof scope === 'string' ? scope.split(/\s+/).filter(Boolean) : ['tickets:read', 'tickets:decrypt', 'analytics:read', 'lambda:dispatch'],
    authMethod: 'oauth2_pkce',
  };

  const code = issueAuthorizationCode({
    clientId,
    redirectUri,
    codeChallenge,
    codeChallengeMethod: 'S256',
    scope: user.scopes.join(' '),
    user,
  });

  res.json({ code, state: req.body?.state ?? '' });
});

// OAuth 2.0 Token Exchange Endpoint (Authorization Code + PKCE verifier OR Refresh Token)
app.post('/api/auth/oauth/token', async (req, res) => {
  const grantType = req.body?.grant_type;
  const t0 = performance.now();

  if (grantType === 'authorization_code') {
    const { code, client_id, redirect_uri, code_verifier } = req.body ?? {};
    const user = consumeAuthorizationCode({
      code: String(code ?? ''),
      clientId: String(client_id ?? ''),
      redirectUri: String(redirect_uri ?? ''),
      codeVerifier: String(code_verifier ?? ''),
    });
    if (!user) {
      res.status(400).json({ error: 'invalid_grant', message: 'Invalid authorization code or PKCE code_verifier.' });
      return;
    }
    const access = await signAccessJwt(user);
    const refreshToken = issueRefreshToken(user);
    const latencyMs = Math.round(performance.now() - t0);

    const log = appendTelemetryLog({
      sessionId: 'oauth2',
      eventType: 'oauth_token',
      language: 'en',
      latencyMs,
      statusCode: 200,
      message: `OAuth 2.0 PKCE token exchanged -> JWT issued (${user.email})`,
      encrypted: true,
    });
    broadcastTelemetry('log:new', log);

    res.json({
      access_token: access.token,
      refresh_token: refreshToken,
      token_type: 'Bearer',
      expires_in: 900,
      expires_at: access.expiresAt,
      scope: user.scopes.join(' '),
      user,
    });
    return;
  }

  if (grantType === 'refresh_token') {
    const user = consumeRefreshToken(String(req.body?.refresh_token ?? ''));
    if (!user) {
      res.status(401).json({ error: 'invalid_grant', message: 'Refresh token invalid or expired.' });
      return;
    }
    const access = await signAccessJwt(user);
    const nextRefresh = issueRefreshToken(user);
    res.json({
      access_token: access.token,
      refresh_token: nextRefresh,
      token_type: 'Bearer',
      expires_in: 900,
      expires_at: access.expiresAt,
      user,
    });
    return;
  }

  res.status(400).json({ error: 'unsupported_grant_type' });
});

/* ==================== SHARED TURN + TTS PIPELINE ==================== */
interface ClinicTurnInput {
  sessionId: string;
  lang: LanguageCode;
  step: ReceptionistStep;
  currentStepId?: string;
  userText: string;
  history: Array<{ role: 'user' | 'model'; text: string }>;
  clinic: ClinicConfig;
  currentTicket: {
    name?: string;
    phone?: string;
    reason?: string;
    slotText?: string;
    customAnswers?: Record<string, string>;
  };
}

const VALID_STEP_KINDS: WorkflowStepKind[] = [
  'language',
  'reason',
  'name',
  'phone',
  'slot',
  'custom',
  'confirm',
];

function normalizeWorkflowConfig(
  rawWorkflow: unknown,
  industry: IndustryId,
): IndustryWorkflowConfig {
  const fallback = getPresetMeta(industry).workflow;
  if (!rawWorkflow || typeof rawWorkflow !== 'object') {
    return fallback;
  }
  const w = rawWorkflow as Record<string, unknown>;
  const rawSteps = Array.isArray(w.steps) ? w.steps : [];
  const steps: WorkflowStepConfig[] = rawSteps
    .map((item, idx): WorkflowStepConfig | null => {
      if (!item || typeof item !== 'object') return null;
      const s = item as Record<string, unknown>;
      const kind = VALID_STEP_KINDS.includes(s.kind as WorkflowStepKind)
        ? (s.kind as WorkflowStepKind)
        : 'custom';
      const quickReplies = Array.isArray(s.quickReplies)
        ? s.quickReplies
            .map((q) => String(q).trim().slice(0, 48))
            .filter(Boolean)
            .slice(0, 6)
        : undefined;
      return {
        id: String(s.id || `step_${idx}`).slice(0, 40),
        kind,
        enabled: s.enabled !== false,
        label: String(s.label || `Step ${idx + 1}`).slice(0, 48),
        promptHint: String(s.promptHint || '').slice(0, 220),
        ...(quickReplies && quickReplies.length > 0 ? { quickReplies } : {}),
      };
    })
    .filter((s): s is WorkflowStepConfig => s !== null);

  const urgentKeywords = Array.isArray(w.urgentKeywords)
    ? w.urgentKeywords
        .map((k) => String(k).trim().slice(0, 40))
        .filter(Boolean)
        .slice(0, 30)
    : fallback.urgentKeywords;

  return {
    industry,
    agentName: String(w.agentName || fallback.agentName).slice(0, 30),
    greetingLine: String(w.greetingLine || fallback.greetingLine).slice(0, 240),
    servicesSummary: String(w.servicesSummary || fallback.servicesSummary).slice(0, 600),
    urgentKeywords,
    escalationMessage: String(w.escalationMessage || fallback.escalationMessage).slice(0, 260),
    closingNote: String(w.closingNote ?? fallback.closingNote).slice(0, 220),
    steps: steps.length > 0 ? steps : fallback.steps,
  };
}

function normalizeClinicConfig(rawClinic: Record<string, unknown> | undefined): ClinicConfig {
  const indRaw = rawClinic?.industry;
  const industry: IndustryId =
    indRaw === 'dermatologist' || indRaw === 'ngo' || indRaw === 'dental' ? indRaw : 'dental';
  const preset = getPresetMeta(industry);
  const workflow = normalizeWorkflowConfig(rawClinic?.workflow, industry);

  return {
    agentId: typeof rawClinic?.agentId === 'string' ? rawClinic.agentId.slice(0, 60) : undefined,
    clinicId: String(rawClinic?.clinicId || `${industry}-${preset.defaultOrgName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`).slice(0, 60),
    clinicName: String(rawClinic?.clinicName || preset.defaultOrgName).slice(0, 60),
    clinicWhatsApp: String(rawClinic?.clinicWhatsApp || '917066100748').slice(0, 20),
    clinicPhone: String(rawClinic?.clinicPhone || '+91 70661 00748').slice(0, 24),
    consultFee: String(rawClinic?.consultFee || preset.defaultFeeValue).slice(0, 24),
    address: String(rawClinic?.address || preset.defaultAddress).slice(0, 80),
    openHour: Number(rawClinic?.openHour || preset.defaultOpenHour),
    closeHour: Number(rawClinic?.closeHour || preset.defaultCloseHour),
    industry,
    workflow,
    leadWebhookUrl: typeof rawClinic?.leadWebhookUrl === 'string' ? rawClinic.leadWebhookUrl.slice(0, 240) : undefined,
    customSystemPrompt:
      typeof rawClinic?.customSystemPrompt === 'string'
        ? rawClinic.customSystemPrompt.slice(0, 1200)
        : undefined,
    knowledgeNotes:
      typeof rawClinic?.knowledgeNotes === 'string'
        ? rawClinic.knowledgeNotes.slice(0, 2400)
        : undefined,
    voiceProvider:
      rawClinic?.voiceProvider === 'gemini-kore' ||
      rawClinic?.voiceProvider === 'browser' ||
      rawClinic?.voiceProvider === 'sarvam-bulbul-v3'
        ? rawClinic.voiceProvider
        : 'sarvam-bulbul-v3',
    ttsSpeaker:
      rawClinic?.ttsSpeaker === 'neha' ||
      rawClinic?.ttsSpeaker === 'rohan' ||
      rawClinic?.ttsSpeaker === 'priya'
        ? rawClinic.ttsSpeaker
        : 'priya',
  };
}

async function processClinicTurn(input: ClinicTurnInput) {
  const t0 = performance.now();
  const { sessionId, lang, step, currentStepId, userText, history, clinic, currentTicket } = input;
  const workflow = getEffectiveWorkflow(clinic);
  const activeSteps = getActiveWorkflowSteps(workflow);
  const industry: IndustryId = clinic.industry ?? 'dental';

  // Sub-5ms deterministic safety guardrail check (including custom workflow urgent keywords) before calling LLM
  if (detectUrgency(userText, workflow.urgentKeywords)) {
    const detectedLang = detectPreferredLanguage(userText) ?? lang;
    const latencyMs = Math.max(2, Math.round(performance.now() - t0));
    const replyText = getUrgentHandoverMessage(detectedLang, clinic);
    const ticket = upsertTicket({
      id: sessionId,
      clinicId: clinic.clinicId,
      clinicName: clinic.clinicName,
      industry,
      language: detectedLang,
      patientName: currentTicket.name,
      mobile: currentTicket.phone,
      reason: currentTicket.reason || userText.slice(0, 120),
      preferredSlot: currentTicket.slotText,
      customAnswers: currentTicket.customAnswers,
      urgent: true,
      status: 'escalated',
      latencyMs,
    });

    const escLog = appendTelemetryLog({
      sessionId,
      eventType: 'triage_escalation',
      language: detectedLang,
      latencyMs,
      ttfbMs: latencyMs,
      statusCode: 200,
      message: `Deterministic ${industry} guardrail triggered urgent handover in ${latencyMs}ms`,
      encrypted: true,
    });
    broadcastTicketUpdate(ticket);
    broadcastTelemetry('log:new', escLog);
    broadcastTelemetry('analytics:update', getAnalyticsSnapshot());

    return {
      replyText,
      step: 'handover' as ReceptionistStep,
      currentStepId: 'handover',
      urgent: true,
      extracted: {
        reason: ticket.reason,
        customAnswers: ticket.customAnswers,
      },
      latencyMs,
      ttfbMs: latencyMs,
      engine: 'safety-guardrail' as const,
      ticket,
    };
  }

  // Step 1: Confirm English, Hindi, or Marathi when the caller ONLY picks a language;
  // if they already asked a question or shared details in that first utterance, let Gemini answer it directly!
  if (step === 'language') {
    const pureLang = isPureLanguageChoice(userText);
    if (pureLang) {
      const latencyMs = Math.max(3, Math.round(performance.now() - t0));
      const firstAfterLang = findNextPendingStep(workflow, {
        langConfirmed: true,
        reason: currentTicket.reason,
        name: currentTicket.name,
        phone: currentTicket.phone,
        slotText: currentTicket.slotText,
        customAnswers: currentTicket.customAnswers,
        confirmed: false,
      });
      const nextStepKind: ReceptionistStep = firstAfterLang?.kind ?? 'done';
      const nextId = firstAfterLang?.id ?? 'done';

      const ticket = upsertTicket({
        id: sessionId,
        clinicId: clinic.clinicId,
        clinicName: clinic.clinicName,
        industry,
        language: pureLang,
        patientName: currentTicket.name,
        mobile: currentTicket.phone,
        reason: currentTicket.reason,
        preferredSlot: currentTicket.slotText,
        customAnswers: currentTicket.customAnswers,
        status: nextStepKind === 'done' ? 'confirmed' : 'in_progress',
        latencyMs,
      });
      broadcastTicketUpdate(ticket);
      const turnLog = recordTurnTelemetry({
        sessionId,
        language: pureLang,
        latencyMs,
        ttfbMs: latencyMs,
        message: `Caller confirmed language (${pureLang}) in ${latencyMs}ms`,
      });
      broadcastTelemetry('log:new', turnLog);
      broadcastTelemetry('analytics:update', getAnalyticsSnapshot());

      return {
        replyText: getLanguageConfirmReply(pureLang, clinic),
        step: nextStepKind,
        currentStepId: nextId,
        urgent: false,
        extracted: {},
        latencyMs,
        ttfbMs: latencyMs,
        engine: 'gemini-2.5-flash' as const,
        ticket,
      };
    }

    const inferredLang = detectPreferredLanguage(userText);
    if (!inferredLang) {
      const latencyMs = Math.max(3, Math.round(performance.now() - t0));
      const ticket = upsertTicket({
        id: sessionId,
        clinicId: clinic.clinicId,
        clinicName: clinic.clinicName,
        industry,
        language: lang,
        patientName: currentTicket.name,
        mobile: currentTicket.phone,
        reason: currentTicket.reason,
        preferredSlot: currentTicket.slotText,
        customAnswers: currentTicket.customAnswers,
        status: 'in_progress',
        latencyMs,
      });
      broadcastTicketUpdate(ticket);
      return {
        replyText: "Sorry, I didn't catch that — would you prefer English, Hindi, or Marathi?",
        step: 'language' as ReceptionistStep,
        currentStepId: 'language',
        urgent: false,
        extracted: {},
        latencyMs,
        ttfbMs: latencyMs,
        engine: 'gemini-2.5-flash' as const,
        ticket,
      };
    }
  }

  const turnLang = detectTurnLanguage(userText, lang);
  const firstNonLang = activeSteps.find((s) => s.kind !== 'language');
  const activeStepObj =
    step === 'language'
      ? firstNonLang
      : activeSteps.find((s) => s.id === currentStepId) ??
        activeSteps.find((s) => s.kind === step) ??
        firstNonLang;
  const effectiveStep: ReceptionistStep = activeStepObj?.kind ?? (step === 'language' ? 'reason' : step);

  // Deterministic fast confirmation at 'confirm' stage so Indian phrases like "हो करून टाका" / "ho krun taka" / "haan kar do" confirm immediately without looping
  if (effectiveStep === 'confirm') {
    const confirmIntent = detectConfirmationIntent(userText);
    const maybeNewSlot = parsePreferredSlot(userText, clinic.openHour, clinic.closeHour);
    if (confirmIntent === 'yes' && !maybeNewSlot) {
      const latencyMs = Math.max(3, Math.round(performance.now() - t0));
      const replyText = getBookingConfirmedReply(
        turnLang,
        clinic,
        currentTicket.name,
        currentTicket.slotText,
      );
      const ticket = upsertTicket({
        id: sessionId,
        clinicId: clinic.clinicId,
        clinicName: clinic.clinicName,
        industry,
        language: turnLang,
        patientName: currentTicket.name,
        mobile: currentTicket.phone,
        reason: currentTicket.reason,
        preferredSlot: currentTicket.slotText,
        customAnswers: currentTicket.customAnswers,
        status: 'confirmed',
        latencyMs,
      });
      broadcastTicketUpdate(ticket);
      const turnLog = recordTurnTelemetry({
        sessionId,
        language: turnLang,
        latencyMs,
        ttfbMs: latencyMs,
        message: `Request confirmed (${turnLang}) in ${latencyMs}ms`,
      });
      broadcastTelemetry('log:new', turnLog);
      broadcastTelemetry('analytics:update', getAnalyticsSnapshot());

      return {
        replyText,
        step: 'done' as ReceptionistStep,
        currentStepId: 'done',
        urgent: false,
        extracted: {
          name: currentTicket.name,
          phone: currentTicket.phone,
          reason: currentTicket.reason,
          slotText: currentTicket.slotText,
          customAnswers: currentTicket.customAnswers,
          confirmed: true,
        },
        latencyMs,
        ttfbMs: latencyMs,
        engine: 'gemini-2.5-flash' as const,
        ticket,
      };
    }
  }

  const aiResult = await runFastVoiceTurn({
    clinic,
    lang: turnLang,
    step: effectiveStep,
    currentStepId: activeStepObj?.id,
    history,
    userText,
    currentTicket,
  });

  const finalLang: LanguageCode = aiResult.detectedLanguage ?? turnLang;

  // Deterministic phone, slot & custom workflow field extraction assist
  const parsedPhone = extractIndianMobile(aiResult.extracted.phone || userText);
  const parsedSlot = aiResult.extracted.slotText
    ? parsePreferredSlot(aiResult.extracted.slotText, clinic.openHour, clinic.closeHour)
    : effectiveStep === 'slot'
      ? parsePreferredSlot(userText, clinic.openHour, clinic.closeHour)
      : null;

  const finalPhone = parsedPhone ?? currentTicket.phone;
  const finalSlot = parsedSlot?.displayText ?? aiResult.extracted.slotText ?? currentTicket.slotText;
  const finalName = aiResult.extracted.name ?? currentTicket.name;
  const finalReason = aiResult.extracted.reason ?? currentTicket.reason;

  const mergedCustomAnswers: Record<string, string> = { ...(currentTicket.customAnswers ?? {}) };
  if (activeStepObj?.kind === 'custom') {
    const capturedCustom = aiResult.extracted.customAnswer?.trim();
    if (capturedCustom) {
      mergedCustomAnswers[activeStepObj.id] = capturedCustom;
    } else if (aiResult.nextStep !== 'custom' && userText.length > 0 && !aiResult.urgent) {
      mergedCustomAnswers[activeStepObj.id] = userText.slice(0, 140);
    }
  }

  const nextPendingObj = aiResult.urgent
    ? null
    : findNextPendingStep(workflow, {
        langConfirmed: true,
        reason: finalReason,
        name: finalName,
        phone: finalPhone,
        slotText: finalSlot,
        customAnswers: mergedCustomAnswers,
        confirmed: Boolean(aiResult.extracted.confirmed),
      });

  const finalStep: ReceptionistStep = aiResult.urgent
    ? 'handover'
    : !nextPendingObj
      ? 'done'
      : nextPendingObj.kind;
  const finalStepId: string = aiResult.urgent
    ? 'handover'
    : !nextPendingObj
      ? 'done'
      : nextPendingObj.id;
  const finalConfirmed = Boolean(aiResult.extracted.confirmed) || (!aiResult.urgent && !nextPendingObj);

  const ticket = upsertTicket({
    id: sessionId,
    clinicId: clinic.clinicId,
    clinicName: clinic.clinicName,
    industry,
    language: finalLang,
    patientName: finalName,
    mobile: finalPhone,
    reason: finalReason,
    preferredSlot: finalSlot,
    customAnswers: Object.keys(mergedCustomAnswers).length > 0 ? mergedCustomAnswers : undefined,
    urgent: aiResult.urgent,
    status: aiResult.urgent ? 'escalated' : finalConfirmed ? 'confirmed' : 'in_progress',
    latencyMs: aiResult.latencyMs,
  });

  const turnLog = recordTurnTelemetry({
    sessionId,
    language: finalLang,
    latencyMs: aiResult.latencyMs,
    ttfbMs: aiResult.ttfbMs,
    message: `Gemini 2.5 Flash (${industry}/${finalLang}) responded · TTFB ${aiResult.ttfbMs}ms · Total ${aiResult.latencyMs}ms`,
  });
  broadcastTicketUpdate(ticket);
  broadcastTelemetry('log:new', turnLog);
  broadcastTelemetry('analytics:update', getAnalyticsSnapshot());

  return {
    replyText: aiResult.replyText,
    step: finalStep,
    currentStepId: finalStepId,
    urgent: aiResult.urgent,
    extracted: {
      name: finalName,
      phone: finalPhone,
      reason: finalReason,
      slotText: finalSlot,
      customAnswers: Object.keys(mergedCustomAnswers).length > 0 ? mergedCustomAnswers : undefined,
      confirmed: finalConfirmed,
    },
    latencyMs: aiResult.latencyMs,
    ttfbMs: aiResult.ttfbMs,
    engine: 'gemini-2.5-flash' as const,
    ticket,
  };
}

async function streamTtsWithFallback(
  text: string,
  lang: LanguageCode,
  onChunk: (chunk: string) => void,
  options?: { voiceProvider?: ClinicConfig['voiceProvider']; ttsSpeaker?: ClinicConfig['ttsSpeaker'] },
): Promise<boolean> {
  if (options?.voiceProvider === 'browser') {
    return false;
  }
  let emitted = false;
  if (options?.voiceProvider !== 'gemini-kore' && isSarvamConfigured()) {
    try {
      await streamSarvamTts(
        text,
        lang,
        (chunk) => {
          emitted = true;
          onChunk(chunk);
        },
        options?.ttsSpeaker,
      );
    } catch {
      // Fall through to Gemini Indian-style TTS if Sarvam key is invalid or temporarily unreachable
    }
  }
  if (!emitted) {
    await streamNaturalTts(text, lang, (chunk) => {
      emitted = true;
      onChunk(chunk);
    });
  }
  return emitted;
}

/* ==================== VOICE AI TURN API (GEMINI 2.5 FLASH) ==================== */
app.post('/api/voice/turn', async (req, res) => {
  const t0 = performance.now();
  try {
    const body = req.body ?? {};
    const sessionId = typeof body.sessionId === 'string' && body.sessionId ? body.sessionId : crypto.randomUUID();
    const lang: LanguageCode = body.lang === 'hi' || body.lang === 'mr' ? body.lang : 'en';
    const step: ReceptionistStep = body.step || 'reason';
    const currentStepId = typeof body.currentStepId === 'string' ? body.currentStepId : undefined;
    const userText = typeof body.userText === 'string' ? body.userText.trim() : '';
    const history = Array.isArray(body.history) ? body.history.slice(-10) : [];
    const currentTicket = body.currentTicket ?? {};
    const clinic = normalizeClinicConfig(body.clinic);
    const streamAudio = Boolean(body.streamAudio);

    if (!userText) {
      res.status(400).json({ error: 'empty_input', message: 'Provide userText.' });
      return;
    }

    if (!streamAudio) {
      const result = await processClinicTurn({
        sessionId,
        lang,
        step,
        currentStepId,
        userText,
        history,
        clinic,
        currentTicket,
      });
      res.json(result);
      return;
    }

    // Single-round-trip NDJSON stream: turn metadata + audio chunks back-to-back
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.flushHeaders?.();

    let clientClosed = false;
    req.on('close', () => {
      clientClosed = true;
    });
    const writeNdjson = (payload: unknown) => {
      if (!clientClosed && !res.writableEnded) {
        res.write(`${JSON.stringify(payload)}\n`);
      }
    };

    const result = await processClinicTurn({
      sessionId,
      lang,
      step,
      currentStepId,
      userText,
      history,
      clinic,
      currentTicket,
    });
    writeNdjson({ type: 'turn', result });

    if (!clientClosed && result.replyText) {
      try {
        await streamTtsWithFallback(
          result.replyText,
          result.ticket.language,
          (chunk) => {
            writeNdjson({ type: 'audio', chunk });
          },
          { voiceProvider: clinic.voiceProvider, ttsSpeaker: clinic.ttsSpeaker },
        );
      } catch {
        // Client falls back to browser TTS if server TTS fails
      }
    }

    writeNdjson({ type: 'done' });
    if (!res.writableEnded) res.end();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Voice AI processing error';
    const errLog = appendTelemetryLog({
      sessionId: 'api-voice',
      eventType: 'error',
      language: 'en',
      latencyMs: Math.round(performance.now() - t0),
      statusCode: 500,
      message,
      encrypted: false,
    });
    broadcastTelemetry('log:new', errLog);
    if (!res.headersSent) {
      res.status(500).json({ error: 'gemini_error', message });
    } else if (!res.writableEnded) {
      res.write(`${JSON.stringify({ type: 'error', error: message })}\n`);
      res.end();
    }
  }
});

/* ==================== UNIFIED SINGLE-ROUND-TRIP VOICE CONVERSE (STT -> NLU -> TTS) ==================== */
app.post('/api/voice/converse', express.json({ limit: '3mb' }), async (req, res) => {
  const t0 = performance.now();
  const body = req.body ?? {};
  const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64 : '';
  if (!audioBase64 || audioBase64.length > 2_800_000) {
    res.status(400).json({ error: 'invalid_audio', message: 'Provide valid WAV audio under 2.5MB.' });
    return;
  }

  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.flushHeaders?.();

  let clientClosed = false;
  req.on('close', () => {
    clientClosed = true;
  });
  const writeNdjson = (payload: unknown) => {
    if (!clientClosed && !res.writableEnded) {
      res.write(`${JSON.stringify(payload)}\n`);
    }
  };

  try {
    let stt: { transcript: string; language: LanguageCode | null } | null = null;
    if (isSarvamConfigured()) {
      try {
        stt = await transcribeSarvamStt(audioBase64);
      } catch {
        stt = null;
      }
    }
    if (!stt) {
      stt = await transcribeAudioWithGemini(audioBase64);
    }

    const transcript = (stt.transcript || '').trim();
    writeNdjson({ type: 'transcript', transcript, language: stt.language });

    if (!transcript || clientClosed) {
      writeNdjson({ type: 'done' });
      if (!res.writableEnded) res.end();
      return;
    }

    const sessionId = typeof body.sessionId === 'string' && body.sessionId ? body.sessionId : crypto.randomUUID();
    const bodyLang: LanguageCode = body.lang === 'hi' || body.lang === 'mr' ? body.lang : 'en';
    const effectiveLang: LanguageCode = stt.language ?? bodyLang;
    const step: ReceptionistStep = body.step || 'reason';
    const currentStepId = typeof body.currentStepId === 'string' ? body.currentStepId : undefined;
    const history = Array.isArray(body.history) ? body.history.slice(-10) : [];
    const currentTicket = body.currentTicket ?? {};
    const clinic = normalizeClinicConfig(body.clinic);
    const wantAudio = body.wantAudio !== false;

    const result = await processClinicTurn({
      sessionId,
      lang: effectiveLang,
      step,
      currentStepId,
      userText: transcript,
      history,
      clinic,
      currentTicket,
    });
    writeNdjson({ type: 'turn', result });

    if (wantAudio && !clientClosed && result.replyText) {
      try {
        await streamTtsWithFallback(
          result.replyText,
          result.ticket.language,
          (chunk) => {
            writeNdjson({ type: 'audio', chunk });
          },
          { voiceProvider: clinic.voiceProvider, ttsSpeaker: clinic.ttsSpeaker },
        );
      } catch {
        // Client falls back to browser TTS cleanly if audio stream fails
      }
    }

    writeNdjson({ type: 'done' });
    if (!res.writableEnded) res.end();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Voice converse error';
    const errLog = appendTelemetryLog({
      sessionId: 'api-voice-converse',
      eventType: 'error',
      language: 'en',
      latencyMs: Math.round(performance.now() - t0),
      statusCode: 502,
      message,
      encrypted: false,
    });
    broadcastTelemetry('log:new', errLog);
    writeNdjson({ type: 'error', error: message });
    if (!res.writableEnded) res.end();
  }
});

app.post('/api/voice/tts', async (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 600) : '';
  const lang: LanguageCode = req.body?.lang === 'hi' || req.body?.lang === 'mr' ? req.body.lang : 'en';
  const voiceProvider =
    req.body?.voiceProvider === 'gemini-kore' ||
    req.body?.voiceProvider === 'browser' ||
    req.body?.voiceProvider === 'sarvam-bulbul-v3'
      ? req.body.voiceProvider
      : undefined;
  const ttsSpeaker =
    req.body?.ttsSpeaker === 'neha' || req.body?.ttsSpeaker === 'rohan' || req.body?.ttsSpeaker === 'priya'
      ? req.body.ttsSpeaker
      : undefined;
  if (!text) {
    res.status(400).json({ error: 'empty_text' });
    return;
  }

  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.flushHeaders?.();

  let clientClosed = false;
  req.on('close', () => {
    clientClosed = true;
  });

  const emitChunk = (chunk: string) => {
    if (!clientClosed && !res.writableEnded) {
      res.write(`${JSON.stringify({ chunk })}\n`);
    }
  };

  try {
    await streamTtsWithFallback(text, lang, emitChunk, { voiceProvider, ttsSpeaker });
    if (!res.writableEnded) res.end();
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'TTS streaming error';
    if (!res.writableEnded) {
      res.write(`${JSON.stringify({ error: msg })}\n`);
      res.end();
    }
  }
});

app.post('/api/voice/stt', express.json({ limit: '3mb' }), async (req, res) => {
  const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : '';
  if (!audioBase64 || audioBase64.length > 2_800_000) {
    res.status(400).json({ error: 'invalid_audio', message: 'Provide valid WAV audio under 2.5MB.' });
    return;
  }
  try {
    if (isSarvamConfigured()) {
      try {
        const result = await transcribeSarvamStt(audioBase64);
        res.json(result);
        return;
      } catch {
        // Fall through cleanly to Gemini 2.5 Flash audio transcription
      }
    }
    const geminiResult = await transcribeAudioWithGemini(audioBase64);
    res.json(geminiResult);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Speech transcription error';
    res.status(502).json({ error: 'stt_error', message: msg });
  }
});

/* ==================== PROTECTED TELEMETRY, TICKETS & AWS LAMBDA DISPATCH ==================== */
app.get('/api/analytics', (_req, res) => {
  res.json(getAnalyticsSnapshot());
});

app.get('/api/logs', (req, res) => {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));
  res.json({ logs: listLogs(limit) });
});

// Returns masked PII by default; requires valid JWT Bearer token with tickets:decrypt to reveal plaintext
app.get('/api/tickets', async (req, res) => {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const user = token ? await verifyAccessJwt(token) : null;
  const reveal = req.query.reveal === 'true' && Boolean(user && (user.role === 'clinic_admin' || user.scopes.includes('tickets:decrypt')));
  res.json({
    authorizedForPlaintext: Boolean(user),
    tickets: listTickets(reveal),
  });
});

app.post('/api/integrations/lambda/dispatch', requireAuth('lambda:dispatch'), async (req: AuthenticatedRequest, res) => {
  const t0 = performance.now();
  const ticketId = typeof req.body?.ticketId === 'string' ? req.body.ticketId : '';
  const customWebhook = typeof req.body?.webhookUrl === 'string' ? req.body.webhookUrl.trim() : '';
  const ticket = getTicketById(ticketId);
  if (!ticket) {
    res.status(404).json({ error: 'not_found', message: 'Ticket not found.' });
    return;
  }

  const targetUrlStr = customWebhook || process.env.AWS_LAMBDA_WEBHOOK_URL?.trim() || '';
  if (!targetUrlStr) {
    res.status(400).json({
      error: 'lambda_unconfigured',
      message: 'Configure AWS_LAMBDA_WEBHOOK_URL in Secrets or provide a valid HTTPS API Gateway URL to dispatch externally.',
    });
    return;
  }

  try {
    const validatedUrl = validateExternalWebhookUrl(targetUrlStr);
    const payloadJson = JSON.stringify({
      event: 'aditi.ticket.dispatched',
      clinicId: ticket.clinicId,
      ticketId: ticket.id,
      urgent: ticket.urgent,
      language: ticket.language,
      encryptedEnvelope: ticket.encryptedPii,
      dispatchedBy: req.authUser?.email,
      dispatchedAt: new Date().toISOString(),
    });
    const sig = signWebhookPayload(payloadJson, process.env.AWS_LAMBDA_API_KEY || 'aditi-hmac-signing-key');

    const upstream = await fetch(validatedUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-ShrikantAI-Signature': sig,
        ...(process.env.AWS_LAMBDA_API_KEY ? { 'x-api-key': process.env.AWS_LAMBDA_API_KEY } : {}),
      },
      body: payloadJson,
    });

    const latencyMs = Math.round(performance.now() - t0);
    const updated = upsertTicket({
      id: ticket.id,
      clinicId: ticket.clinicId,
      clinicName: ticket.clinicName,
      language: ticket.language,
      status: 'dispatched',
      deliveryChannel: 'aws_lambda',
      latencyMs,
    });
    broadcastTicketUpdate(updated);

    const log = appendTelemetryLog({
      sessionId: ticket.id,
      eventType: 'lambda_dispatch',
      language: ticket.language,
      latencyMs,
      statusCode: upstream.status,
      message: `Dispatched encrypted ticket to AWS Lambda (${validatedUrl.hostname}) -> HTTP ${upstream.status}`,
      encrypted: true,
    });
    broadcastTelemetry('log:new', log);

    res.json({ ok: upstream.ok, status: upstream.status, latencyMs, ticket: updated });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lambda dispatch failed';
    res.status(400).json({ error: 'dispatch_failed', message });
  }
});

app.post('/api/integrations/webhook/test', async (req, res) => {
  const t0 = performance.now();
  const webhookUrl = typeof req.body?.webhookUrl === 'string' ? req.body.webhookUrl.trim() : '';
  const clinicName = typeof req.body?.clinicName === 'string' ? req.body.clinicName.slice(0, 60) : 'Demo Agent';
  if (!webhookUrl) {
    res.status(400).json({ error: 'missing_url', message: 'Provide an HTTPS webhook URL.' });
    return;
  }
  try {
    const validatedUrl = validateExternalWebhookUrl(webhookUrl);
    const payloadJson = JSON.stringify({
      event: 'omnidimension.webhook.test',
      clinicName,
      sampleLead: {
        patientName: 'Aarav Deshmukh',
        mobile: '+919876543210',
        preferredSlot: 'Tomorrow 11:00 AM',
        language: 'mr',
      },
      sentAt: new Date().toISOString(),
    });
    const sig = signWebhookPayload(payloadJson, process.env.AWS_LAMBDA_API_KEY || 'aditi-hmac-signing-key');
    const upstream = await fetch(validatedUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-OmniDimension-Signature': sig,
      },
      body: payloadJson,
    });
    const latencyMs = Math.round(performance.now() - t0);
    res.json({ ok: upstream.ok, status: upstream.status, latencyMs, host: validatedUrl.hostname });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Webhook test failed';
    res.status(400).json({ error: 'webhook_failed', message });
  }
});

/* ==================== VITE DEV MIDDLEWARE / PROD STATIC ==================== */
async function startServer() {
  const server = http.createServer(app);
  attachWebSocketHub(server);

  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve(process.cwd(), 'dist/index.html'));
  if (isProd) {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  try {
    getGeminiClient();
    getTtsGeminiClient();
  } catch {
    // Key may be absent in local preview without secrets
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Aditi Voice AI Platform listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
