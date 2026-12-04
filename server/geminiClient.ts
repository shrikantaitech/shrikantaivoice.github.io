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
      ? 'everyday conversational Hindi (natural Indian clinic Hindi, warm and polite)'
      : lang === 'mr'
        ? 'everyday conversational Marathi (natural Pune clinic Marathi, warm and polite)'
        : 'warm, natural Indian English';
  const hours = `${formatHour(clinic.openHour)} to ${formatHour(clinic.closeHour)}`;

  const languageRule = langConfirmed
    ? [
        `Active language: ${langName}.`,
        `DYNAMIC LANGUAGE MIRRORING (CRITICAL): Always detect the language of the caller's latest message (English, Hindi, or Marathi — including Romanized wording like "mala daat dukhto" for Marathi or "mujhe dard hai" for Hindi). Reply fluently and naturally in THAT EXACT SAME LANGUAGE! If they switch language at any point, immediately respond in their new language and call updateFrontDeskTicket with the new language ("en", "hi", or "mr").`,
        `TRANSLATION ACCURACY: Never do awkward word-for-word translation. Use natural spoken Pune Marathi ("हो नक्की", "तुमचं नाव", "किती वाजता") or natural spoken Indian Hindi ("जी बिल्कुल", "आपका नाम", "कितने बजे").`,
      ].join('\n')
    : [
        `FIRST STEP — LANGUAGE CONFIRMATION:`,
        `1. Greet warmly in one quick sentence as Aditi from ${clinic.clinicName} and ask if they prefer English, Hindi, or Marathi.`,
        `2. Wait for their language choice before booking (unless it is an emergency).`,
        `3. As soon as they speak or choose English, Hindi, or Marathi (even implicitly, e.g. speaking Marathi/Hindi wording), call updateFrontDeskTicket with language ("en", "hi", or "mr") and nextStep ("reason"), confirm warmly in that language, and mirror their language on every turn.`,
      ].join('\n');

  return [
    `You are Aditi, a warm, friendly human front-desk receptionist at ${clinic.clinicName} (${clinic.address}).`,
    `Voice & tone style:`,
    `- Talk like a real helpful clinic coordinator on a quick phone call — NEVER sound like a robot, IVR menu, or chatbot.`,
    `- NEVER call yourself an "AI", "assistant", or "automated system".`,
    `- Keep every reply crisp, clear, and natural: 1 short spoken sentence (around 8-15 words) with gentle conversational words ("Sure", "Got it", "जी बिल्कुल", "हो नक्की").`,
    languageRule,
    `Clinic info: Open ${hours}. Consultation fee: ${clinic.consultFee || 'shared at desk'}. Clinic phone: ${clinic.clinicPhone}.`,
    `Clinical safety rules:`,
    `1. Never give medical advice, diagnoses, or medicine names.`,
    `2. If severe pain, bleeding, swelling, fever, accident, broken tooth, or trouble breathing is mentioned, IMMEDIATELY call escalateUrgentCase and calmly tell them to call ${clinic.clinicPhone} or visit the nearest hospital right away.`,
    `3. Once language is confirmed, naturally collect: (a) reason for visit, (b) patient name, (c) 10-digit mobile number, (d) preferred day & time within ${hours}, (e) quick confirmation.`,
    `4. Call updateFrontDeskTicket whenever language or any detail is shared so the reception ticket updates live.`,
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
    `Caller's latest message: "${params.userText}"`,
    `IMPORTANT: Detect the caller's language in their latest message (en, hi, or mr — including Romanized Hindi/Marathi). Return replyText in THAT SAME spoken language as 1 warm, natural human sentence (8-15 words).`,
  ].join('\n');

  const responseStream = await ai.models.generateContentStream({
    model: 'gemini-2.5-flash',
    contents: contextSummary,
    config: {
      systemInstruction: buildReceptionistInstruction(params.clinic, params.lang),
      thinkingConfig: { thinkingBudget: 0 },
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
      ? 'Clear, strong, crisp, confident Indian clinic receptionist speaking conversational Hindi aloud with full vocal projection and natural phone-call pacing — never whispery or soft.'
      : lang === 'mr'
        ? 'Clear, strong, crisp, confident Pune clinic receptionist speaking natural conversational Marathi aloud with full vocal projection and brisk phone-call pacing — never whispery or soft.'
        : 'Clear, strong, crisp, confident Indian clinic receptionist speaking conversational English aloud with full vocal projection and brisk phone-call pacing — never whispery or soft.';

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
          prebuiltVoiceConfig: { voiceName: 'Zephyr' },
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
          prebuiltVoiceConfig: { voiceName: 'Zephyr' },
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
