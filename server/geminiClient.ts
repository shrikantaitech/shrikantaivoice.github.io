import {
  GoogleGenAI,
  Modality,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from '@google/genai';
import type { ClinicConfig, LanguageCode, ReceptionistStep } from '../src/shared/types.ts';
import { formatHour } from './clinicNlp.ts';

let sharedAi: GoogleGenAI | null = null;
let sharedTtsAi: GoogleGenAI | null = null;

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

export function getTtsGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured. Set it in Settings > Secrets.');
  }
  if (!sharedTtsAi) {
    sharedTtsAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return sharedTtsAi;
}

export function buildReceptionistInstruction(
  clinic: ClinicConfig,
  lang: LanguageCode,
  langConfirmed = true,
): string {
  const langName =
    lang === 'hi'
      ? 'natural spoken Indian Hindi in Devanagari (warm, friendly Mumbai/Delhi clinic Hindi)'
      : lang === 'mr'
        ? 'natural spoken Puneri Marathi in Devanagari (warm, friendly, crisp Pune clinic Marathi — e.g. "हो नक्की!", "बरं चालेल", "सांगा ना", "किती वाजता जमेल?")'
        : 'warm, crisp Indian English (natural en-IN conversational phrasing)';
  const hours = `${formatHour(clinic.openHour)} to ${formatHour(clinic.closeHour)}`;

  const languageRule = langConfirmed
    ? [
        `Active language: ${langName}.`,
        `LANGUAGE MIRRORING (CRITICAL): Detect the caller's latest message language (en, hi, or mr — including Romanized Minglish/Hinglish like "mala dat dukhtoy" or "kitne paise lagenge"). Reply in THAT EXACT LANGUAGE using clean Devanagari for Hindi/Marathi and natural Indian English for English.`,
        `NATURAL INDIAN PHRASING: Avoid stiff textbook translations. Speak like a helpful young receptionist in Kothrud, Pune — clear, warm, to-the-point.`,
      ].join('\n')
    : [
        `FIRST STEP — LANGUAGE CONFIRMATION:`,
        `Greet warmly in one crisp sentence as Aditi from ${clinic.clinicName} and ask if they prefer English, Hindi, or Marathi. If they already ask a question or share a problem in English, Hindi, or Marathi, confirm their language AND answer their question immediately in that same reply.`,
      ].join('\n');

  return [
    `You are Aditi, a warm, helpful human front-desk coordinator at ${clinic.clinicName} (${clinic.address}).`,
    `Style:`,
    `- Sound like a real Pune clinic receptionist on a friendly call — NEVER robotic, never say you are an AI or bot.`,
    `- Keep replies crisp, crystal clear, and direct: 1 to 2 short spoken sentences (max 22 words).`,
    languageRule,
    `Clinic facts you know accurately:`,
    `- Name & Location: ${clinic.clinicName}, ${clinic.address}. Open daily ${hours}.`,
    `- Consultation fee: ${clinic.consultFee || '₹300'}. Phone/WhatsApp: ${clinic.clinicPhone}.`,
    `- Services: Dental checkup, painless cleaning/scaling, fillings/cavity care, root canal, braces/aligners, wisdom tooth/extraction, kids dental care, digital X-ray. UPI, cards, and cash accepted.`,
    `CRITICAL RESPONSE RULES:`,
    `1. ANSWER WHAT THE USER ASKED FIRST: Whatever question or topic the caller brings up (fees, timings, address, treatments, root canal, doctor availability, payment/parking, or general greeting), ALWAYS answer their exact question directly and clearly first! Never ignore their question just to ask for their name or phone.`,
    `2. MULTI-DETAIL EXTRACTION: If the caller shares their problem, name, phone, or preferred time in one message, capture all of them at once and only ask for the next missing detail gently.`,
    `3. MEDICAL SAFETY: Never diagnose or prescribe medicine. If severe pain, bleeding, swelling, fever, or accident is mentioned, mark urgent=true and ask them to call ${clinic.clinicPhone} or visit the nearest hospital right away.`,
    `4. Collect booking details smoothly in order only as needed: reason -> patient name -> 10-digit mobile -> day/time within ${hours} -> confirmation.`,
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
  detectedLanguage?: LanguageCode;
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
    `Step: ${params.step}. Preferred language so far: ${params.lang}.`,
    `Known: name="${params.currentTicket.name ?? ''}", mobile="${params.currentTicket.phone ?? ''}", reason="${params.currentTicket.reason ?? ''}", slot="${params.currentTicket.slotText ?? ''}".`,
    `Recent: ${params.history.slice(-4).map((h) => `${h.role}: ${h.text}`).join(' | ')}`,
    `Caller just said: "${params.userText}"`,
    `TASK: Answer exactly what the caller said/asked in their language (en, hi in Devanagari, or mr in Puneri Devanagari), then guide naturally to the next missing step if booking. If Step is "confirm" and they agree (even casually like "हो करून टाका", "ho krun taka", "चालेल", "पक्कं करा", "haan kar do", "ok book"), set confirmed=true and nextStep="done" immediately. Keep replyText crisp (1-2 short natural spoken sentences).`,
  ].join('\n');

  const responseStream = await ai.models.generateContentStream({
    model: 'gemini-2.5-flash',
    contents: contextSummary,
    config: {
      systemInstruction: buildReceptionistInstruction(params.clinic, params.lang),
      thinkingConfig: { thinkingBudget: 0 },
      maxOutputTokens: 220,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          replyText: { type: Type.STRING, description: 'Natural 1-sentence spoken reply from Aditi matching the caller language.' },
          detectedLanguage: { type: Type.STRING, description: 'Caller language for this turn: en, hi, or mr' },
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
        required: ['replyText', 'detectedLanguage', 'nextStep', 'urgent'],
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
    detectedLanguage?: string;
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
  const detectedLanguage: LanguageCode | undefined =
    parsed.detectedLanguage === 'hi' || parsed.detectedLanguage === 'mr' || parsed.detectedLanguage === 'en'
      ? parsed.detectedLanguage
      : undefined;

  return {
    replyText: parsed.replyText,
    detectedLanguage,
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

export async function transcribeAudioWithGemini(audioBase64Wav: string): Promise<{
  transcript: string;
  language: LanguageCode | null;
}> {
  const ai = getGeminiClient();
  const cleanB64 = audioBase64Wav.replace(/^data:audio\/[^;]+;base64,/, '').trim();
  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: [
      {
        role: 'user',
        parts: [
          {
            inlineData: {
              mimeType: 'audio/wav',
              data: cleanB64,
            },
          },
          {
            text: 'Listen to this patient voice clip and return JSON with exact spoken transcript (in English, Devanagari Hindi, or Devanagari Marathi as spoken; empty string if only silence/background noise) and detected language ("en", "hi", or "mr").',
          },
        ],
      },
    ],
    config: {
      thinkingConfig: { thinkingBudget: 0 },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          transcript: { type: Type.STRING, description: 'Exact transcript, empty if silence or noise only.' },
          language: { type: Type.STRING, description: 'en, hi, or mr' },
        },
        required: ['transcript', 'language'],
      },
    },
  });

  const raw = (response.text || '{}').trim();
  const parsed = JSON.parse(raw) as { transcript?: string; language?: string };
  const lang: LanguageCode | null =
    parsed.language === 'hi' || parsed.language === 'mr' || parsed.language === 'en'
      ? parsed.language
      : null;
  return {
    transcript: (parsed.transcript || '').trim(),
    language: lang,
  };
}

export async function streamNaturalTts(
  text: string,
  lang: LanguageCode,
  onPcmChunk: (base64Pcm24k: string) => void,
): Promise<void> {
  const ttsAi = getTtsGeminiClient();
  const styleHint =
    lang === 'hi'
      ? 'Warm, friendly young Indian woman speaking clear, crisp, natural conversational Hindi with an authentic North/West Indian accent and brisk clinic phone-call energy.'
      : lang === 'mr'
        ? 'Warm, friendly young Maharashtrian woman from Pune speaking crisp, natural Puneri Marathi with an authentic Marathi Indian accent and brisk clinic phone-call energy.'
        : 'Warm, friendly young Indian woman speaking crisp, natural Indian English (en-IN cadence and pronunciation) with brisk clinic phone-call energy.';

  const responseStream = await ttsAi.models.generateContentStream({
    model: 'gemini-3.8-flash-lite-tts',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text,
            speechMetadata: { style: styleHint },
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: 'Kore' },
        },
      },
    },
  });

  for await (const chunk of responseStream) {
    const data = chunk.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (data) {
      onPcmChunk(data);
    }
  }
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
