import crypto from 'node:crypto';
import type {
  AnalyticsSnapshot,
  FrontDeskTicket,
  LanguageCode,
  TelemetryLogEntry,
} from '../src/shared/types.ts';
import { decryptPii, encryptPii, maskName, maskPhone } from './crypto.ts';

const tickets = new Map<string, FrontDeskTicket>();
const logs: TelemetryLogEntry[] = [];
const latencyRing: Array<{ ts: string; latencyMs: number; ttfbMs: number }> = [];
const languageBreakdown: Record<LanguageCode, number> = { en: 0, hi: 0, mr: 0 };

let activeStreams = 0;
let peakStreams = 0;
let totalSessions = 0;
let totalTurns = 0;
let urgentEscalations = 0;
let confirmedBookings = 0;

export function incrementActiveStreams(): number {
  activeStreams += 1;
  totalSessions += 1;
  if (activeStreams > peakStreams) peakStreams = activeStreams;
  return activeStreams;
}

export function decrementActiveStreams(): number {
  activeStreams = Math.max(0, activeStreams - 1);
  return activeStreams;
}

export function recordTurnTelemetry(params: {
  sessionId: string;
  language: LanguageCode;
  latencyMs: number;
  ttfbMs: number;
  message: string;
}): TelemetryLogEntry {
  totalTurns += 1;
  languageBreakdown[params.language] = (languageBreakdown[params.language] ?? 0) + 1;
  const ts = new Date().toISOString();
  latencyRing.push({ ts, latencyMs: params.latencyMs, ttfbMs: params.ttfbMs });
  if (latencyRing.length > 60) latencyRing.shift();

  return appendTelemetryLog({
    sessionId: params.sessionId,
    eventType: 'voice_turn',
    language: params.language,
    latencyMs: params.latencyMs,
    ttfbMs: params.ttfbMs,
    statusCode: 200,
    message: params.message,
    encrypted: true,
  });
}

export function appendTelemetryLog(entry: Omit<TelemetryLogEntry, 'id' | 'timestamp'>): TelemetryLogEntry {
  const full: TelemetryLogEntry = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    ...entry,
  };
  logs.unshift(full);
  if (logs.length > 150) logs.pop();
  return full;
}

export function upsertTicket(input: {
  id: string;
  clinicId: string;
  clinicName: string;
  industry?: FrontDeskTicket['industry'];
  language: LanguageCode;
  patientName?: string;
  mobile?: string;
  reason?: string;
  preferredSlot?: string;
  customAnswers?: Record<string, string>;
  urgent?: boolean;
  status?: FrontDeskTicket['status'];
  deliveryChannel?: FrontDeskTicket['deliveryChannel'];
  latencyMs: number;
}): FrontDeskTicket {
  const existing = tickets.get(input.id);
  const mergedName = input.patientName ?? existing?.patientName ?? '';
  const mergedMobile = input.mobile ?? existing?.mobile ?? '';
  const mergedReason = input.reason ?? existing?.reason ?? '';
  const mergedSlot = input.preferredSlot ?? existing?.preferredSlot ?? '';
  const mergedCustom =
    existing?.customAnswers || input.customAnswers
      ? { ...(existing?.customAnswers ?? {}), ...(input.customAnswers ?? {}) }
      : undefined;
  const mergedUrgent = Boolean(input.urgent ?? existing?.urgent);
  const mergedStatus: FrontDeskTicket['status'] =
    input.status ?? (mergedUrgent ? 'escalated' : existing?.status ?? 'in_progress');

  if (mergedUrgent && !existing?.urgent) urgentEscalations += 1;
  if (mergedStatus === 'confirmed' && existing?.status !== 'confirmed') confirmedBookings += 1;

  const aad = `${input.clinicId}:${input.id}`;
  const encryptedPii = encryptPii(
    JSON.stringify({
      patientName: mergedName,
      mobile: mergedMobile,
      reason: mergedReason,
    }),
    aad,
  );

  const now = new Date().toISOString();
  const ticket: FrontDeskTicket = {
    id: input.id,
    clinicId: input.clinicId,
    clinicName: input.clinicName,
    industry: input.industry ?? existing?.industry,
    language: input.language,
    patientName: mergedName,
    mobile: mergedMobile,
    reason: mergedReason,
    preferredSlot: mergedSlot,
    customAnswers: mergedCustom,
    urgent: mergedUrgent,
    status: mergedStatus,
    deliveryChannel: input.deliveryChannel ?? existing?.deliveryChannel ?? 'in_app',
    latencyMs: input.latencyMs,
    encryptedPii,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  tickets.set(input.id, ticket);
  return ticket;
}

export function listTickets(authorizedReveal: boolean): FrontDeskTicket[] {
  return Array.from(tickets.values())
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((t) => {
      if (authorizedReveal) {
        if (t.encryptedPii) {
          const aad = `${t.clinicId}:${t.id}`;
          const decoded = JSON.parse(decryptPii(t.encryptedPii, aad)) as {
            patientName: string;
            mobile: string;
            reason: string;
          };
          return {
            ...t,
            patientName: decoded.patientName,
            mobile: decoded.mobile,
            reason: decoded.reason,
            piiMasked: false,
          };
        }
        return { ...t, piiMasked: false };
      }
      return {
        ...t,
        patientName: t.patientName ? maskName(t.patientName) : '',
        mobile: t.mobile ? maskPhone(t.mobile) : '',
        piiMasked: true,
      };
    });
}

export function getTicketById(id: string): FrontDeskTicket | undefined {
  return tickets.get(id);
}

export function listLogs(limit = 50): TelemetryLogEntry[] {
  return logs.slice(0, limit);
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]);
}

export function getAnalyticsSnapshot(): AnalyticsSnapshot {
  const latencies = latencyRing.map((x) => x.latencyMs).sort((a, b) => a - b);
  const ttfbs = latencyRing.map((x) => x.ttfbMs);
  const avgTtfbMs = ttfbs.length ? Math.round(ttfbs.reduce((s, v) => s + v, 0) / ttfbs.length) : 0;
  const sub200 = ttfbs.filter((v) => v <= 200).length;
  const sub200msRatePct = ttfbs.length ? Math.round((sub200 / ttfbs.length) * 100) : 100;

  return {
    activeStreams,
    peakStreams,
    totalSessions,
    totalTurns,
    p50LatencyMs: percentile(latencies, 50),
    p95LatencyMs: percentile(latencies, 95),
    avgTtfbMs,
    sub200msRatePct,
    urgentEscalations,
    confirmedBookings,
    languageBreakdown: { ...languageBreakdown },
    recentLatencySeries: [...latencyRing],
  };
}
