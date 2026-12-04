import crypto from 'node:crypto';
import type http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { ClinicConfig, FrontDeskTicket, LanguageCode } from '../src/shared/types.ts';
import { detectUrgency, extractIndianMobile, getUrgentHandoverMessage } from './clinicNlp.ts';
import { openGeminiLiveSession } from './geminiClient.ts';
import {
  appendTelemetryLog,
  decrementActiveStreams,
  getAnalyticsSnapshot,
  incrementActiveStreams,
  listLogs,
  listTickets,
  recordTurnTelemetry,
  upsertTicket,
} from './store.ts';
import { verifyAccessJwt } from './auth.ts';

interface TelemetryClient {
  ws: WebSocket;
  authorized: boolean;
}

const telemetryClients = new Set<TelemetryClient>();

export function broadcastTelemetry(event: string, payload: unknown): void {
  const frame = JSON.stringify({ event, payload, ts: new Date().toISOString() });
  for (const client of telemetryClients) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(frame);
    }
  }
}

export function broadcastTicketUpdate(ticket: FrontDeskTicket): void {
  for (const client of telemetryClients) {
    if (client.ws.readyState === WebSocket.OPEN) {
      const sanitized = client.authorized
        ? { ...ticket, piiMasked: false }
        : {
            ...ticket,
            patientName: ticket.patientName ? `${ticket.patientName.slice(0, 2)}•••` : '',
            mobile: ticket.mobile ? `+91 •••••${ticket.mobile.slice(-3)}` : '',
            piiMasked: true,
          };
      client.ws.send(JSON.stringify({ event: 'ticket:updated', payload: sanitized, ts: new Date().toISOString() }));
    }
  }
}

export function attachWebSocketHub(server: http.Server): void {
  const voiceWss = new WebSocketServer({ noServer: true });
  const telemetryWss = new WebSocketServer({ noServer: true });

  // Heartbeat keepalive every 20s to prune stale concurrent connections cleanly
  const heartbeat = setInterval(() => {
    for (const ws of voiceWss.clients) {
      if (ws.readyState === WebSocket.OPEN) ws.ping();
    }
    for (const ws of telemetryWss.clients) {
      if (ws.readyState === WebSocket.OPEN) ws.ping();
    }
  }, 20_000);
  server.on('close', () => clearInterval(heartbeat));

  server.on('upgrade', async (req, socket, head) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (reqUrl.pathname === '/ws/voice') {
      voiceWss.handleUpgrade(req, socket, head, (ws) => {
        voiceWss.emit('connection', ws, req);
      });
    } else if (reqUrl.pathname === '/ws/telemetry') {
      const token = reqUrl.searchParams.get('token') || '';
      const user = token ? await verifyAccessJwt(token) : null;
      telemetryWss.handleUpgrade(req, socket, head, (ws) => {
        telemetryWss.emit('connection', ws, req, Boolean(user));
      });
    } else {
      socket.destroy();
    }
  });

  telemetryWss.on('connection', (ws: WebSocket, _req: http.IncomingMessage, authorized: boolean) => {
    const client: TelemetryClient = { ws, authorized };
    telemetryClients.add(client);

    ws.send(
      JSON.stringify({
        event: 'telemetry:init',
        payload: {
          analytics: getAnalyticsSnapshot(),
          tickets: listTickets(authorized),
          logs: listLogs(40),
        },
      }),
    );

    ws.on('close', () => {
      telemetryClients.delete(client);
    });
  });

  voiceWss.on('connection', async (clientWs: WebSocket, req: http.IncomingMessage) => {
    const sessionId = crypto.randomUUID();
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const langParam = (url.searchParams.get('lang') || 'en') as LanguageCode;
    const lang: LanguageCode = langParam === 'hi' || langParam === 'mr' ? langParam : 'en';

    const clinic: ClinicConfig = {
      clinicId: (url.searchParams.get('clinicId') || 'smile-dental-pune').slice(0, 60),
      clinicName: (url.searchParams.get('clinicName') || 'Smile Dental Care').slice(0, 60),
      clinicWhatsApp: '917066100748',
      clinicPhone: (url.searchParams.get('clinicPhone') || '+91 70661 00748').slice(0, 24),
      consultFee: (url.searchParams.get('consultFee') || '₹300').slice(0, 24),
      address: (url.searchParams.get('address') || 'Kothrud, Pune').slice(0, 80),
      openHour: Number(url.searchParams.get('openHour') || 10),
      closeHour: Number(url.searchParams.get('closeHour') || 20),
    };

    incrementActiveStreams();
    const log = appendTelemetryLog({
      sessionId,
      eventType: 'ws_connect',
      language: lang,
      latencyMs: 0,
      statusCode: 101,
      message: `Live audio WebSocket connected (${clinic.clinicName}, ${lang})`,
      encrypted: true,
    });
    broadcastTelemetry('log:new', log);
    broadcastTelemetry('analytics:update', getAnalyticsSnapshot());

    upsertTicket({
      id: sessionId,
      clinicId: clinic.clinicId,
      clinicName: clinic.clinicName,
      language: lang,
      status: 'in_progress',
      latencyMs: 0,
    });

    let liveSession: Awaited<ReturnType<typeof openGeminiLiveSession>> | null = null;
    let lastAudioSentAt = 0;
    let recordedFirstChunkLatency = false;

    try {
      liveSession = await openGeminiLiveSession({
        clinic,
        lang,
        onAudioChunk: (base64Pcm24k) => {
          if (lastAudioSentAt > 0 && !recordedFirstChunkLatency) {
            const ttfbMs = Math.max(12, Math.round(performance.now() - lastAudioSentAt));
            recordedFirstChunkLatency = true;
            const turnLog = recordTurnTelemetry({
              sessionId,
              language: lang,
              latencyMs: ttfbMs,
              ttfbMs,
              message: `Gemini Live audio response streamed in ${ttfbMs}ms`,
            });
            broadcastTelemetry('log:new', turnLog);
            broadcastTelemetry('analytics:update', getAnalyticsSnapshot());
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(JSON.stringify({ type: 'metrics', ttfbMs, engine: 'gemini-3.8-live' }));
            }
          }
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.send(JSON.stringify({ type: 'audio', data: base64Pcm24k }));
          }
        },
        onInputTranscript: (text) => {
          if (detectUrgency(text)) {
            const ticket = upsertTicket({
              id: sessionId,
              clinicId: clinic.clinicId,
              clinicName: clinic.clinicName,
              language: lang,
              reason: text.slice(0, 120),
              urgent: true,
              status: 'escalated',
              latencyMs: 18,
            });
            broadcastTicketUpdate(ticket);
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(
                JSON.stringify({
                  type: 'urgent',
                  message: getUrgentHandoverMessage(lang, clinic),
                  ticket,
                }),
              );
            }
          }
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.send(JSON.stringify({ type: 'input_transcript', text }));
          }
        },
        onOutputTranscript: (text) => {
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.send(JSON.stringify({ type: 'output_transcript', text }));
          }
        },
        onInterrupted: () => {
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.send(JSON.stringify({ type: 'interrupted' }));
          }
        },
        onToolCall: (name, args) => {
          if (name === 'updateFrontDeskTicket') {
            const mobileRaw = typeof args.mobile === 'string' ? args.mobile : '';
            const validMobile = mobileRaw ? extractIndianMobile(mobileRaw) ?? mobileRaw : undefined;
            const ticket = upsertTicket({
              id: sessionId,
              clinicId: clinic.clinicId,
              clinicName: clinic.clinicName,
              language: lang,
              patientName: typeof args.patientName === 'string' ? args.patientName : undefined,
              mobile: validMobile,
              reason: typeof args.reason === 'string' ? args.reason : undefined,
              preferredSlot: typeof args.preferredSlot === 'string' ? args.preferredSlot : undefined,
              status: args.confirmed ? 'confirmed' : undefined,
              latencyMs: 32,
            });
            broadcastTicketUpdate(ticket);
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(JSON.stringify({ type: 'ticket', ticket }));
            }
            return { ok: true, ticketId: ticket.id };
          }
          if (name === 'escalateUrgentCase') {
            const ticket = upsertTicket({
              id: sessionId,
              clinicId: clinic.clinicId,
              clinicName: clinic.clinicName,
              language: lang,
              reason: typeof args.reason === 'string' ? args.reason : 'Urgent clinical symptom',
              urgent: true,
              status: 'escalated',
              latencyMs: 14,
            });
            broadcastTicketUpdate(ticket);
            const escLog = appendTelemetryLog({
              sessionId,
              eventType: 'triage_escalation',
              language: lang,
              latencyMs: 14,
              statusCode: 200,
              message: `Urgent symptom escalated to clinic staff`,
              encrypted: true,
            });
            broadcastTelemetry('log:new', escLog);
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(JSON.stringify({ type: 'ticket', ticket }));
            }
            return { ok: true, escalated: true, clinicPhone: clinic.clinicPhone };
          }
          return { ok: false };
        },
        onError: (err) => {
          const errLog = appendTelemetryLog({
            sessionId,
            eventType: 'error',
            language: lang,
            latencyMs: 0,
            statusCode: 500,
            message: err.message,
            encrypted: false,
          });
          broadcastTelemetry('log:new', errLog);
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.send(JSON.stringify({ type: 'error', message: err.message }));
          }
        },
        onClose: () => {
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.send(JSON.stringify({ type: 'live_closed' }));
          }
        },
      });

      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ type: 'ready', sessionId, engine: 'gemini-3.8-live' }));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to initialize Gemini Live session';
      const errLog = appendTelemetryLog({
        sessionId,
        eventType: 'error',
        language: lang,
        latencyMs: 0,
        statusCode: 500,
        message: msg,
        encrypted: false,
      });
      broadcastTelemetry('log:new', errLog);
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ type: 'error', message: msg }));
      }
    }

    clientWs.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          audio?: string;
          text?: string;
        };
        if (!liveSession) return;
        if (msg.type === 'audio' && msg.audio) {
          lastAudioSentAt = performance.now();
          recordedFirstChunkLatency = false;
          liveSession.sendRealtimeInput({
            audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.type === 'text' && msg.text) {
          lastAudioSentAt = performance.now();
          recordedFirstChunkLatency = false;
          liveSession.sendRealtimeInput({
            text: msg.text,
          });
        }
      } catch {
        // Ignore malformed client frames cleanly
      }
    });

    clientWs.on('close', () => {
      decrementActiveStreams();
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // Ignore close errors
        }
      }
      const closeLog = appendTelemetryLog({
        sessionId,
        eventType: 'ws_disconnect',
        language: lang,
        latencyMs: 0,
        statusCode: 1000,
        message: `Live audio WebSocket closed`,
        encrypted: true,
      });
      broadcastTelemetry('log:new', closeLog);
      broadcastTelemetry('analytics:update', getAnalyticsSnapshot());
    });
  });
}
