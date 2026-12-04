import {
  GoogleGenAI,
  Modality,
  ThinkingLevel,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from '@google/genai';
import type { ClinicConfig, LanguageCode, ReceptionistStep } from '../src/shared/types.ts';
import { formatHour } from './clinicNlp.ts';

let sharedAi: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured. Set it in Settings > Secrets.');
  }
  if (!sharedAi) {
    sharedAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return sharedAi;
}

export function buildReceptionistInstruction(
  clinic: ClinicConfig,
  lang: LanguageCode,
  langConfirmed = true,
): string {
  const langName = lang === 'hi' ? 'Hindi (हिंदी, natural conversational Devanagari)' : lang === 'mr' ? 'Marathi (मराठी, natural conversational Devanagari)' : 'English (Indian English, warm and crisp)';
  const hours = `${formatHour(clinic.openHour)} to ${formatHour(clinic.closeHour)}`;

  const languageRule = langConfirmed
    ? `Confirmed language for this call: ${langName}. Always respond fluently in ${langName} unless the patient explicitly requests switching between English, Hindi, or Marathi.`
    : [
        `FIRST STEP — LANGUAGE CONFIRMATION:`,
        `1. Immediately upon greeting, introduce yourself as Aditi from ${clinic.clinicName} and ask the caller which language they prefer: English, Hindi, or Marathi.`,
        `2. Wait for the caller to confirm English, Hindi, or Marathi BEFORE starting appointment intake (unless they report severe pain/bleeding/emergency right away).`,
        `3. As soon as the caller confirms English, Hindi, or Marathi, call updateFrontDeskTicket with language ("en", "hi", or "mr") and nextStep ("reason"), confirm briefly in that chosen language, and conduct the entire rest of the conversation strictly in that confirmed language.`,
      ].join('\n');

  return [
    `You are Aditi, the AI clinical receptionist at ${clinic.clinicName} (${clinic.address}).`,
    languageRule,
    `Clinic details: Hours ${hours}. Consultation fee: ${clinic.consultFee || 'shared by clinic staff'}. Clinic phone: ${clinic.clinicPhone}.`,
    `Strict clinical safety rules:`,
    `1. NEVER give medical advice, diagnoses, prescriptions, or medication suggestions.`,
    `2. If the patient mentions severe/unbearable pain, bleeding, swelling, fever, accident, broken tooth, or trouble breathing, IMMEDIATELY call escalateUrgentCase and tell them calmly to call ${clinic.clinicPhone} or visit the nearest hospital.`,
    `3. Once language is confirmed, collect booking details step-by-step in short, natural spoken sentences (1-2 sentences max per turn for sub-second voice pacing): (a) reason for visit, (b) patient full name, (c) 10-digit Indian mobile number, (d) preferred day and time within ${hours}, (e) confirm booking.`,
    `4. Whenever the patient confirms their preferred language or provides their name, mobile number, reason, or preferred slot, invoke updateFrontDeskTicket so the clinic reception screen updates live.`,
  ].join('\n');
}

export const updateTicketTool: FunctionDeclaration = {
  name: 'updateFrontDeskTicket',
  description: 'Updates the live clinic front desk ticket as preferred language and patient details are collected during the call.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      language: {
        type: Type.STRING,
        description: 'Confirmed language code once chosen by the caller: en | hi | mr',
      },
      patientName: { type: Type.STRING, description: 'Patient full name if provided.' },
      mobile: { type: Type.STRING, description: '10-digit Indian mobile number if provided.' },
      reason: { type: Type.STRING, description: 'Reason for visit or dental/clinical complaint.' },
      preferredSlot: { type: Type.STRING, description: 'Requested day and time slot, e.g. Tomorrow 11:00 AM.' },
      confirmed: { type: Type.BOOLEAN, description: 'True when the patient explicitly confirms the booking.' },
      nextStep: {
        type: Type.STRING,
        description: 'Current stage: language | reason | name | phone | slot | confirm | done',
      },
    },
  },
};

export const escalateUrgentTool: FunctionDeclaration = {
  name: 'escalateUrgentCase',
  description: 'Triggers immediate human staff escalation when severe pain, bleeding, swelling, fever, or emergency is reported.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      reason: { type: Type.STRING, description: 'Summary of urgent symptoms mentioned.' },
    },
    required: ['reason'],
  },
};

export interface StructuredTurnPayload {
  replyText: string;
  nextStep: ReceptionistStep;
  urgent: boolean;
  extracted: {
    name?: string;
    phone?: string;
    reason?: string;
    slotText?: string;
    confirmed?: boolean;
  };
  ttfbMs: number;
  latencyMs: number;
}

export async function runFastVoiceTurn(params: {
  clinic: ClinicConfig;
  lang: LanguageCode;
  step: ReceptionistStep;
  history: Array<{ role: 'user' | 'model'; text: string }>;
  userText: string;
  currentTicket: {
    name?: string;
    phone?: string;
    reason?: string;
    slotText?: string;
  };
  onToken?: (partialText: string) => void;
}): Promise<StructuredTurnPayload> {
  const ai = getGeminiClient();
  const tStart = performance.now();
  let ttfbMs = 0;

  const contextSummary = [
    `Current workflow step: ${params.step}.`,
    `Known ticket state: name="${params.currentTicket.name ?? ''}", mobile="${params.currentTicket.phone ?? ''}", reason="${params.currentTicket.reason ?? ''}", slot="${params.currentTicket.slotText ?? ''}".`,
    `Recent turns: ${params.history.slice(-6).map((h) => `${h.role}: ${h.text}`).join(' | ')}`,
    `Latest patient utterance: "${params.userText}"`,
    `Respond in JSON matching the schema. Keep replyText concise (1-2 natural spoken sentences) so TTS plays immediately.`,
  ].join('\n');

  const responseStream = await ai.models.generateContentStream({
    model: 'gemini-4-hydrogen',
    contents: contextSummary,
    config: {
      systemInstruction: buildReceptionistInstruction(params.clinic, params.lang),
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          replyText: { type: Type.STRING, description: 'Spoken response from Aditi in the selected language.' },
          nextStep: {
            type: Type.STRING,
            description: 'One of: reason, name, phone, slot, confirm, handover, done',
          },
          urgent: { type: Type.BOOLEAN, description: 'True if urgent symptoms detected.' },
          extractedName: { type: Type.STRING, description: 'Extracted patient name if newly given, else empty.' },
          extractedPhone: { type: Type.STRING, description: 'Extracted 10-digit mobile if newly given, else empty.' },
          extractedReason: { type: Type.STRING, description: 'Extracted visit reason if newly given, else empty.' },
          extractedSlot: { type: Type.STRING, description: 'Extracted preferred slot text if newly given, else empty.' },
          confirmed: { type: Type.BOOLEAN, description: 'True if patient confirmed booking.' },
        },
        required: ['replyText', 'nextStep', 'urgent'],
      },
    },
  });

  let fullJson = '';
  for await (const chunk of responseStream) {
    if (ttfbMs === 0) {
      ttfbMs = Math.round(performance.now() - tStart);
    }
    if (chunk.text) {
      fullJson += chunk.text;
      params.onToken?.(chunk.text);
    }
  }

  const latencyMs = Math.round(performance.now() - tStart);
  if (ttfbMs === 0) ttfbMs = latencyMs;

  const parsed = JSON.parse(fullJson) as {
    replyText: string;
    nextStep?: string;
    urgent?: boolean;
    extractedName?: string;
    extractedPhone?: string;
    extractedReason?: string;
    extractedSlot?: string;
    confirmed?: boolean;
  };

  const validSteps: ReceptionistStep[] = ['language', 'reason', 'name', 'phone', 'slot', 'confirm', 'handover', 'done'];
  const nextStep = validSteps.includes(parsed.nextStep as ReceptionistStep)
    ? (parsed.nextStep as ReceptionistStep)
    : params.step;

  return {
    replyText: parsed.replyText,
    nextStep,
    urgent: Boolean(parsed.urgent),
    extracted: {
      name: parsed.extractedName?.trim() || undefined,
      phone: parsed.extractedPhone?.trim() || undefined,
      reason: parsed.extractedReason?.trim() || undefined,
      slotText: parsed.extractedSlot?.trim() || undefined,
      confirmed: Boolean(parsed.confirmed),
    },
    ttfbMs,
    latencyMs,
  };
}

export async function openGeminiLiveSession(params: {
  clinic: ClinicConfig;
  lang: LanguageCode;
  langConfirmed?: boolean;
  onAudioChunk: (base64Pcm24k: string) => void;
  onInputTranscript: (text: string) => void;
  onOutputTranscript: (text: string) => void;
  onInterrupted: () => void;
  onToolCall: (name: string, args: Record<string, unknown>) => Record<string, unknown>;
  onError: (err: Error) => void;
  onClose: () => void;
}) {
  const ai = getGeminiClient();
  const session = await ai.live.connect({
    model: 'gemini-3.8-live',
    config: {
      responseModalities: [Modality.AUDIO],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: 'Kore' },
        },
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      tools: [{ functionDeclarations: [updateTicketTool, escalateUrgentTool] }],
      systemInstruction: buildReceptionistInstruction(params.clinic, params.lang, params.langConfirmed ?? false),
    },
    callbacks: {
      onmessage: (message: LiveServerMessage) => {
        const content = message.serverContent;
        if (content?.interrupted) {
          params.onInterrupted();
        }
        if (content?.inputTranscription?.text) {
          params.onInputTranscript(content.inputTranscription.text);
        }
        if (content?.outputTranscription?.text) {
          params.onOutputTranscript(content.outputTranscription.text);
        }
        for (const part of content?.modelTurn?.parts ?? []) {
          if (part.inlineData?.data) {
            params.onAudioChunk(part.inlineData.data);
          }
        }
        for (const call of message.toolCall?.functionCalls ?? []) {
          const result = params.onToolCall(call.name ?? '', (call.args as Record<string, unknown>) ?? {});
          session.sendToolResponse({
            functionResponses: [
              {
                id: call.id,
                name: call.name,
                response: result,
              },
            ],
          });
        }
      },
      onerror: (e: ErrorEvent) => {
        params.onError(new Error(e.message || 'Gemini Live session error'));
      },
      onclose: () => {
        params.onClose();
      },
    },
  });

  return session;
}
