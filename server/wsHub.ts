import crypto from 'node:crypto';
import type http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { ClinicConfig, FrontDeskTicket, LanguageCode } from '../src/shared/types.ts';
import { detectPreferredLanguage, detectUrgency, extractIndianMobile, getUrgentHandoverMessage } from './clinicNlp.ts';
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
    let activeLang: LanguageCode = langParam === 'hi' || langParam === 'mr' ? langParam : 'en';
    let langConfirmed = url.searchParams.get('langConfirmed') === 'true';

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
      language: activeLang,
      latencyMs: 0,
      statusCode: 101,
      message: `Live audio WebSocket connected (${clinic.clinicName}, awaiting language confirmation)`,
      encrypted: true,
    });
    broadcastTelemetry('log:new', log);
    broadcastTelemetry('analytics:update', getAnalyticsSnapshot());

    upsertTicket({
      id: sessionId,
      clinicId: clinic.clinicId,
      clinicName: clinic.clinicName,
      language: activeLang,
      status: 'in_progress',
      latencyMs: 0,
    });

    let liveSession: Awaited<ReturnType<typeof openGeminiLiveSession>> | null = null;
    let lastAudioSentAt = 0;
    let recordedFirstChunkLatency = false;

    const applyConfirmedLangFromText = (spokenText: string) => {
      const detected = detectPreferredLanguage(spokenText);
      if (!detected) return;
      const wasFirstConfirm = !langConfirmed;
      if (langConfirmed && detected === activeLang) return;
      activeLang = detected;
      langConfirmed = true;
      const updated = upsertTicket({
        id: sessionId,
        clinicId: clinic.clinicId,
        clinicName: clinic.clinicName,
        language: activeLang,
        latencyMs: 12,
      });
      broadcastTicketUpdate(updated);
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(
          JSON.stringify({
            type: 'ticket',
            ticket: updated,
            ...(wasFirstConfirm ? { nextStep: 'reason' } : {}),
            langConfirmed: true,
          }),
        );
      }
    };

    try {
      liveSession = await openGeminiLiveSession({
        clinic,
        lang: activeLang,
        langConfirmed,
        onAudioChunk: (base64Pcm24k) => {
          if (lastAudioSentAt > 0 && !recordedFirstChunkLatency) {
            const ttfbMs = Math.max(12, Math.round(performance.now() - lastAudioSentAt));
            recordedFirstChunkLatency = true;
            const turnLog = recordTurnTelemetry({
              sessionId,
              language: activeLang,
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
          applyConfirmedLangFromText(text);
          if (detectUrgency(text)) {
            const urgentLang = detectPreferredLanguage(text) ?? activeLang;
            const ticket = upsertTicket({
              id: sessionId,
              clinicId: clinic.clinicId,
              clinicName: clinic.clinicName,
              language: urgentLang,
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
                  message: getUrgentHandoverMessage(urgentLang, clinic),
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
            if (args.language === 'en' || args.language === 'hi' || args.language === 'mr') {
              activeLang = args.language;
              langConfirmed = true;
            }
            const mobileRaw = typeof args.mobile === 'string' ? args.mobile : '';
            const validMobile = mobileRaw ? extractIndianMobile(mobileRaw) ?? mobileRaw : undefined;
            const ticket = upsertTicket({
              id: sessionId,
              clinicId: clinic.clinicId,
              clinicName: clinic.clinicName,
              language: activeLang,
              patientName: typeof args.patientName === 'string' ? args.patientName : undefined,
              mobile: validMobile,
              reason: typeof args.reason === 'string' ? args.reason : undefined,
              preferredSlot: typeof args.preferredSlot === 'string' ? args.preferredSlot : undefined,
              status: args.confirmed ? 'confirmed' : undefined,
              latencyMs: 32,
            });
            broadcastTicketUpdate(ticket);
            if (clientWs.readyState === WebSocket.OPEN) {
              const nextStep = typeof args.nextStep === 'string' ? args.nextStep : undefined;
              clientWs.send(JSON.stringify({ type: 'ticket', ticket, nextStep, langConfirmed }));
            }
            return { ok: true, ticketId: ticket.id, language: activeLang };
          }
          if (name === 'escalateUrgentCase') {
            const ticket = upsertTicket({
              id: sessionId,
              clinicId: clinic.clinicId,
              clinicName: clinic.clinicName,
              language: activeLang,
              reason: typeof args.reason === 'string' ? args.reason : 'Urgent clinical symptom',
              urgent: true,
              status: 'escalated',
              latencyMs: 14,
            });
            broadcastTicketUpdate(ticket);
            const escLog = appendTelemetryLog({
              sessionId,
              eventType: 'triage_escalation',
              language: activeLang,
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
            language: activeLang,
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
      const greetInstruction = `Hi! This is Aditi from ${clinic.clinicName}. Would you prefer English, Hindi, or Marathi?`;
      liveSession.sendClientContent({
        turns: [
          {
            role: 'user',
            parts: [{ text: `Call connected. Greet the caller warmly aloud in one crisp sentence: "${greetInstruction}"` }],
          },
        ],
        turnComplete: true,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to initialize Gemini Live session';
      const errLog = appendTelemetryLog({
        sessionId,
        eventType: 'error',
        language: activeLang,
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
          applyConfirmedLangFromText(msg.text);
          lastAudioSentAt = performance.now();
          recordedFirstChunkLatency = false;
          liveSession.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: msg.text }] }],
            turnComplete: true,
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
        language: activeLang,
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
