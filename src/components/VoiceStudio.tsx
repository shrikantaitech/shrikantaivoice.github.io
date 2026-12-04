import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Copy,
  Phone,
  PhoneOff,
  Send,
  ShieldAlert,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  ClinicConfig,
  FrontDeskTicket,
  LanguageCode,
  ReceptionistStep,
  VoiceTurnResult,
} from '../shared/types.ts';
import { MicLevelMonitor, VoiceAudioPipeline } from '../utils/audioEngine.ts';
import { runStaticClinicTurn } from '../utils/staticDemoEngine.ts';
import { LiquidOrb } from './LiquidOrb.tsx';
import { MicWaveform } from './MicWaveform.tsx';

interface VoiceStudioProps {
  clinic: ClinicConfig;
  backendAvailable: boolean;
  apiBase: string;
  onTicketUpdated?: (ticket: FrontDeskTicket) => void;
}

interface TranscriptItem {
  id: string;
  who: 'agent' | 'user';
  text: string;
}

const LANG_COPY: Record<
  LanguageCode,
  {
    code: string;
    label: string;
    greet: (c: string) => string;
    reasons: string[];
    slots: string[];
    yes: string;
    no: string;
  }
> = {
  en: {
    code: 'en-IN',
    label: 'English',
    greet: (c) => `Hello, this is Aditi, the AI receptionist at ${c}. How can I help you today?`,
    reasons: ['Toothache', 'Teeth cleaning', 'Braces enquiry', 'General checkup'],
    slots: ['Tomorrow 11:00 AM', 'Tomorrow 5:00 PM', 'Today 6:00 PM'],
    yes: 'Yes, confirm',
    no: 'Change slot',
  },
  hi: {
    code: 'hi-IN',
    label: 'हिंदी',
    greet: (c) => `नमस्ते, मैं अदिति हूँ, ${c} की AI रिसेप्शनिस्ट। मैं आपकी क्या मदद कर सकती हूँ?`,
    reasons: ['दांत में दर्द', 'दांतों की सफाई', 'ब्रेसेस की जानकारी', 'सामान्य जांच'],
    slots: ['कल सुबह 11:00 AM', 'कल शाम 5:00 PM', 'आज शाम 6:00 PM'],
    yes: 'हाँ, पक्का करें',
    no: 'समय बदलें',
  },
  mr: {
    code: 'mr-IN',
    label: 'मराठी',
    greet: (c) => `नमस्कार, मी अदिती, ${c} ची AI रिसेप्शनिस्ट. मी तुम्हाला कशी मदत करू?`,
    reasons: ['दात दुखतोय', 'दातांची स्वच्छता', 'ब्रेसेसची माहिती', 'सामान्य तपासणी'],
    slots: ['उद्या सकाळी 11:00 AM', 'उद्या संध्याकाळी 5:00 PM', 'आज संध्याकाळी 6:00 PM'],
    yes: 'होय, निश्चित करा',
    no: 'वेळ बदला',
  },
};

export function VoiceStudio({ clinic, backendAvailable, apiBase, onTicketUpdated }: VoiceStudioProps) {
  const [lang, setLang] = useState<LanguageCode>('en');
  const [callActive, setCallActive] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  const [orbMode, setOrbMode] = useState<'idle' | 'listening' | 'speaking'>('idle');
  const [statusText, setStatusText] = useState(`Aditi at ${clinic.clinicName} is ready.`);
  const [step, setStep] = useState<ReceptionistStep>('idle');
  const [caption, setCaption] = useState<{ who: 'agent' | 'user'; text: string } | null>(null);
  const [transcript, setTranscript] = useState<TranscriptItem[]>([]);
  const [typedInput, setTypedInput] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [copiedSummary, setCopiedSummary] = useState(false);

  const [ticket, setTicket] = useState<{
    id: string;
    name: string;
    phone: string;
    reason: string;
    slot: string;
    urgent: boolean;
    status: FrontDeskTicket['status'];
  }>({
    id: '',
    name: '',
    phone: '',
    reason: '',
    slot: '',
    urgent: false,
    status: 'in_progress',
  });

interface BrowserSpeechRecognition extends EventTarget {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  abort: () => void;
  onstart: (() => void) | null;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}

function getSpeechRecognitionCtor(): (new () => BrowserSpeechRecognition) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRecognition;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

  const sessionIdRef = useRef<string>('');
  const wsRef = useRef<WebSocket | null>(null);
  const audioRef = useRef<VoiceAudioPipeline | null>(null);
  const micMonitorRef = useRef<MicLevelMonitor | null>(null);
  const micLevelRef = useRef<number>(0);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const listenRetryTimerRef = useRef<number | null>(null);
  const isSpeakingRef = useRef(false);
  const micBlockedRef = useRef(false);
  const usingWsVoiceRef = useRef(false);
  const speakTokenRef = useRef(0);
  const historyRef = useRef<Array<{ role: 'user' | 'model'; text: string }>>([]);
  const soundOnRef = useRef(soundOn);
  soundOnRef.current = soundOn;

  const langRef = useRef(lang);
  langRef.current = lang;

  const callActiveRef = useRef(callActive);
  callActiveRef.current = callActive;

  const stepRef = useRef(step);
  stepRef.current = step;

  const ticketRef = useRef(ticket);
  ticketRef.current = ticket;

  const sendTurnRef = useRef<(text: string) => Promise<void>>(async () => {});

  useEffect(() => {
    if (!callActive) {
      setStatusText(`Aditi at ${clinic.clinicName} is ready.`);
    }
  }, [clinic.clinicName, callActive]);

  useEffect(() => {
    if (!callActive) return;
    const id = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [callActive]);

  const appendLog = useCallback((who: 'agent' | 'user', text: string) => {
    setCaption({ who, text });
    setTranscript((prev) => [...prev, { id: `${Date.now()}-${Math.random()}`, who, text }]);
    historyRef.current.push({ role: who === 'agent' ? 'model' : 'user', text });
  }, []);

  const stopBrowserListening = useCallback(() => {
    if (listenRetryTimerRef.current !== null) {
      window.clearTimeout(listenRetryTimerRef.current);
      listenRetryTimerRef.current = null;
    }
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        // Ignore abort errors
      }
    }
  }, []);

  const startBrowserListening = useCallback(() => {
    if (
      !callActiveRef.current ||
      usingWsVoiceRef.current ||
      isSpeakingRef.current ||
      micBlockedRef.current
    ) {
      return;
    }
    const SR = getSpeechRecognitionCtor();
    if (!SR) {
      setOrbMode('idle');
      setStatusText('Use the quick buttons below or type your answer.');
      return;
    }

    stopBrowserListening();
    const rec = new SR();
    let gotResult = false;
    let transientDelayMs = 260;
    rec.lang = LANG_COPY[langRef.current].code;
    rec.interimResults = false;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      setOrbMode('listening');
      setStatusText('Listening… speak anytime.');
    };

    rec.onresult = (event) => {
      gotResult = true;
      const spoken = event.results?.[0]?.[0]?.transcript ?? '';
      if (spoken.trim()) {
        void sendTurnRef.current(spoken);
      }
    };

    rec.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        micBlockedRef.current = true;
        setOrbMode('idle');
        setStatusText('Microphone blocked. Allow mic access or use buttons and typing.');
      } else if (event.error === 'audio-capture') {
        micBlockedRef.current = true;
        setOrbMode('idle');
        setStatusText('No microphone detected. Use buttons or type your answer.');
      } else if (event.error === 'network') {
        transientDelayMs = 900;
      }
    };

    rec.onend = () => {
      if (recognitionRef.current !== rec) return;
      recognitionRef.current = null;
      if (
        gotResult ||
        !callActiveRef.current ||
        micBlockedRef.current ||
        usingWsVoiceRef.current ||
        isSpeakingRef.current
      ) {
        return;
      }
      listenRetryTimerRef.current = window.setTimeout(() => {
        listenRetryTimerRef.current = null;
        startBrowserListening();
      }, transientDelayMs);
    };

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      recognitionRef.current = null;
      listenRetryTimerRef.current = window.setTimeout(() => {
        listenRetryTimerRef.current = null;
        startBrowserListening();
      }, 450);
    }
  }, [stopBrowserListening]);

  const speakBrowserTts = useCallback(
    (text: string, autoListenAfter = true) => {
      stopBrowserListening();
      isSpeakingRef.current = true;
      const myToken = ++speakTokenRef.current;

      const finishTurn = () => {
        if (myToken !== speakTokenRef.current) return;
        isSpeakingRef.current = false;
        if (!callActiveRef.current) return;
        if (autoListenAfter && !usingWsVoiceRef.current) {
          startBrowserListening();
        } else {
          setOrbMode('idle');
        }
      };

      if (!soundOnRef.current || typeof window === 'undefined' || !window.speechSynthesis) {
        setOrbMode('speaking');
        window.setTimeout(finishTurn, 850);
        return;
      }

      const synth = window.speechSynthesis;
      synth.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      const code = LANG_COPY[langRef.current].code;
      const voices = synth.getVoices();
      const match =
        voices.find((v) => v.lang.replace('_', '-').toLowerCase() === code.toLowerCase()) ||
        voices.find((v) => v.lang.toLowerCase().startsWith(code.slice(0, 2))) ||
        (langRef.current === 'mr' ? voices.find((v) => v.lang.toLowerCase().startsWith('hi')) : undefined);
      if (match) utter.voice = match;
      utter.lang = match?.lang || code;

      let settled = false;
      const settle = () => {
        if (settled) return;
        settled = true;
        finishTurn();
      };

      utter.onstart = () => setOrbMode('speaking');
      utter.onend = settle;
      utter.onerror = settle;
      synth.speak(utter);

      // Safety fallback in case a browser pauses TTS without firing onend
      window.setTimeout(settle, Math.max(2500, Math.min(12000, text.length * 95)));
    },
    [startBrowserListening, stopBrowserListening],
  );

  const sampleMic = useCallback((binsOut: Uint8Array) => {
    if (usingWsVoiceRef.current && audioRef.current) {
      return {
        level: audioRef.current.getInputLevel(),
        hasBins: audioRef.current.fillFrequencyBins(binsOut),
      };
    }
    if (micMonitorRef.current) {
      return {
        level: micMonitorRef.current.getInputLevel(),
        hasBins: micMonitorRef.current.fillFrequencyBins(binsOut),
      };
    }
    return { level: 0, hasBins: false };
  }, []);

  const stopCall = useCallback(() => {
    callActiveRef.current = false;
    usingWsVoiceRef.current = false;
    isSpeakingRef.current = false;
    micLevelRef.current = 0;
    speakTokenRef.current += 1;
    stopBrowserListening();
    setCallActive(false);
    setOrbMode('idle');
    setStatusText('Call ended.');
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // Ignore
      }
      wsRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.stopAll();
      audioRef.current = null;
    }
    if (micMonitorRef.current) {
      micMonitorRef.current.stop();
      micMonitorRef.current = null;
    }
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
  }, [stopBrowserListening]);

  useEffect(() => {
    return () => {
      stopCall();
    };
  }, [stopCall]);

  const startCall = async () => {
    const sid = crypto.randomUUID ? crypto.randomUUID() : `sess-${Date.now()}`;
    sessionIdRef.current = sid;
    historyRef.current = [];
    isSpeakingRef.current = false;
    micBlockedRef.current = false;
    setTranscript([]);
    setElapsedSec(0);
    setTicket({
      id: sid,
      name: '',
      phone: '',
      reason: '',
      slot: '',
      urgent: false,
      status: 'in_progress',
    });
    callActiveRef.current = true;
    setCallActive(true);
    stepRef.current = 'reason';
    setStep('reason');

    const startBrowserMicMonitor = () => {
      if (micMonitorRef.current) {
        micMonitorRef.current.stop();
      }
      const monitor = new MicLevelMonitor();
      micMonitorRef.current = monitor;
      void monitor.start().then((ok) => {
        if (!ok || !callActiveRef.current || micMonitorRef.current !== monitor || usingWsVoiceRef.current) {
          monitor.stop();
          if (micMonitorRef.current === monitor) {
            micMonitorRef.current = null;
          }
        }
      });
    };

    const greeting = LANG_COPY[lang].greet(clinic.clinicName);
    appendLog('agent', greeting);

    if (!backendAvailable) {
      usingWsVoiceRef.current = false;
      setStatusText('Aditi is speaking…');
      startBrowserMicMonitor();
      speakBrowserTts(greeting, true);
      return;
    }

    usingWsVoiceRef.current = true;
    setStatusText('Connecting to Aditi…');

    const wsOrigin = apiBase
      ? apiBase.replace(/^http/, 'ws')
      : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`;
    const params = new URLSearchParams({
      lang,
      clinicId: clinic.clinicId,
      clinicName: clinic.clinicName,
      clinicPhone: clinic.clinicPhone,
      consultFee: clinic.consultFee,
      address: clinic.address,
      openHour: String(clinic.openHour),
      closeHour: String(clinic.closeHour),
    });
    const ws = new WebSocket(`${wsOrigin}/ws/voice?${params.toString()}`);
    wsRef.current = ws;

    const audio = new VoiceAudioPipeline();
    audioRef.current = audio;

    const switchToBrowserTwoWayFallback = () => {
      if (!usingWsVoiceRef.current || !callActiveRef.current) return;
      usingWsVoiceRef.current = false;
      audio.stopAll();
      audioRef.current = null;
      startBrowserMicMonitor();
      speakBrowserTts(greeting, true);
    };

    ws.onmessage = (evt) => {
      const msg = JSON.parse(evt.data) as {
        type?: string;
        data?: string;
        text?: string;
        message?: string;
        ticket?: FrontDeskTicket;
      };

      if (msg.type === 'ready') {
        setStatusText('Listening… speak anytime, tap a button, or type.');
        setOrbMode('listening');
      } else if (msg.type === 'audio' && msg.data) {
        if (soundOnRef.current) {
          setOrbMode('speaking');
          audio.playPcm24kChunk(msg.data);
        }
      } else if (msg.type === 'interrupted') {
        audio.interruptOutput();
        setOrbMode('listening');
        setStatusText('Listening… speak anytime.');
      } else if (msg.type === 'input_transcript' && msg.text) {
        appendLog('user', msg.text);
      } else if (msg.type === 'output_transcript' && msg.text) {
        appendLog('agent', msg.text);
        setOrbMode('listening');
        setStatusText('Listening… speak anytime, tap a button, or type.');
      } else if (msg.type === 'ticket' && msg.ticket) {
        const t = msg.ticket;
        setTicket({
          id: t.id,
          name: t.patientName,
          phone: t.mobile,
          reason: t.reason,
          slot: t.preferredSlot,
          urgent: t.urgent,
          status: t.status,
        });
        onTicketUpdated?.(t);
      } else if (msg.type === 'urgent' && msg.message) {
        appendLog('agent', msg.message);
        if (msg.ticket) {
          setTicket((prev) => ({
            ...prev,
            urgent: true,
            status: 'escalated',
            reason: msg.ticket?.reason || prev.reason,
          }));
          onTicketUpdated?.(msg.ticket);
        }
      } else if (msg.type === 'error') {
        switchToBrowserTwoWayFallback();
      }
    };

    ws.onerror = () => {
      switchToBrowserTwoWayFallback();
    };

    ws.onclose = () => {
      if (callActiveRef.current && usingWsVoiceRef.current) {
        switchToBrowserTwoWayFallback();
      }
    };

    try {
      await audio.startMic((b64) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'audio', audio: b64 }));
        }
      });
    } catch {
      switchToBrowserTwoWayFallback();
    }
  };

  const sendTurn = useCallback(
    async (textToSend: string) => {
      const clean = textToSend.trim();
      if (!clean || !callActiveRef.current) return;
      stopBrowserListening();
      speakTokenRef.current += 1;
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
      if (audioRef.current) {
        audioRef.current.interruptOutput();
      }
      setTypedInput('');
      appendLog('user', clean);
      setStatusText('Aditi is replying…');
      setOrbMode('speaking');

      const curTicket = ticketRef.current;
      const curStep = stepRef.current;

      if (!backendAvailable) {
        const data = runStaticClinicTurn({
          sessionId: sessionIdRef.current,
          lang: langRef.current,
          step: curStep,
          userText: clean,
          clinic,
          currentTicket: {
            name: curTicket.name,
            phone: curTicket.phone,
            reason: curTicket.reason,
            slotText: curTicket.slot,
          },
        });
        appendLog('agent', data.replyText);
        stepRef.current = data.step;
        setStep(data.step);
        setTicket({
          id: data.ticket.id,
          name: data.ticket.patientName,
          phone: data.ticket.mobile,
          reason: data.ticket.reason,
          slot: data.ticket.preferredSlot,
          urgent: data.ticket.urgent,
          status: data.ticket.status,
        });
        onTicketUpdated?.(data.ticket);
        const shouldContinueListening = data.step !== 'done' && data.step !== 'handover';
        if (!shouldContinueListening) {
          setStatusText(data.urgent ? 'Handed to clinic staff.' : 'Booking request ready.');
        }
        speakBrowserTts(data.replyText, shouldContinueListening);
        return;
      }

      try {
        const res = await fetch(`${apiBase}/api/voice/turn`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: sessionIdRef.current,
            lang: langRef.current,
            step: curStep,
            userText: clean,
            history: historyRef.current,
            clinic,
            currentTicket: {
              name: curTicket.name,
              phone: curTicket.phone,
              reason: curTicket.reason,
              slotText: curTicket.slot,
            },
          }),
        });
        const data = (await res.json()) as VoiceTurnResult;
        if (!res.ok) {
          isSpeakingRef.current = false;
          setOrbMode('idle');
          setStatusText('Could not reach Aditi just now. Please try again.');
          if (!usingWsVoiceRef.current && callActiveRef.current) {
            listenRetryTimerRef.current = window.setTimeout(() => {
              listenRetryTimerRef.current = null;
              startBrowserListening();
            }, 900);
          }
          return;
        }

        appendLog('agent', data.replyText);
        stepRef.current = data.step;
        setStep(data.step);

        setTicket({
          id: data.ticket.id,
          name: data.ticket.patientName,
          phone: data.ticket.mobile,
          reason: data.ticket.reason,
          slot: data.ticket.preferredSlot,
          urgent: data.ticket.urgent,
          status: data.ticket.status,
        });
        onTicketUpdated?.(data.ticket);

        const shouldContinueListening =
          !usingWsVoiceRef.current && data.step !== 'done' && data.step !== 'handover';
        speakBrowserTts(data.replyText, shouldContinueListening);

        if (data.step === 'done' || data.step === 'handover') {
          setStatusText(data.urgent ? 'Handed to clinic staff.' : 'Booking request ready.');
        } else {
          setStatusText('Aditi is speaking…');
        }
      } catch {
        isSpeakingRef.current = false;
        setOrbMode('idle');
        setStatusText('Connection lost. Please try again.');
        if (!usingWsVoiceRef.current && callActiveRef.current) {
          listenRetryTimerRef.current = window.setTimeout(() => {
            listenRetryTimerRef.current = null;
            startBrowserListening();
          }, 900);
        }
      }
    },
    [
      apiBase,
      appendLog,
      backendAvailable,
      clinic,
      onTicketUpdated,
      speakBrowserTts,
      startBrowserListening,
      stopBrowserListening,
    ],
  );

  sendTurnRef.current = sendTurn;

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
  };

  const summaryString = [
    `Hello ${clinic.clinicName}, request received via Aditi (AI receptionist).`,
    ticket.urgent ? 'URGENT: patient mentioned severe symptoms. Please call back immediately.' : null,
    ticket.name ? `Patient: ${ticket.name}` : null,
    ticket.phone ? `Mobile: +91 ${ticket.phone}` : null,
    ticket.reason ? `Reason: ${ticket.reason}` : null,
    ticket.slot ? `Preferred slot: ${ticket.slot}` : null,
    `Language: ${LANG_COPY[lang].label}`,
  ]
    .filter(Boolean)
    .join('\n');

  const chips =
    !callActive
      ? []
      : step === 'reason'
        ? LANG_COPY[lang].reasons
        : step === 'slot'
          ? LANG_COPY[lang].slots
          : step === 'confirm'
            ? [LANG_COPY[lang].yes, LANG_COPY[lang].no]
            : [];

  return (
    <div className="space-y-10">
      {/* Apple-Style Minimal Hero */}
      <div className="pb-2">
        <p className="text-sm font-medium text-[#0071E3] mb-2">
          {clinic.clinicName} · {clinic.address} · {clinic.consultFee} consultation
        </p>
        <h1 className="text-3xl sm:text-5xl font-semibold tracking-[-0.03em] text-[#1D1D1F] [text-wrap:balance] leading-[1.06] max-w-3xl">
          Meet Aditi, the receptionist who never misses a patient.
        </h1>
        <p className="text-[#6E6E73] mt-3 text-base sm:text-xl font-normal leading-relaxed max-w-2xl">
          She answers in Marathi, Hindi, or English, takes the appointment booking, and hands your front desk a ready ticket.
        </p>
        <div className="flex flex-wrap gap-x-5 gap-y-2 mt-4 text-sm text-[#6E6E73]">
          <span>Marathi, Hindi & English</span>
          <span className="text-[#AEAEB2]" aria-hidden="true">·</span>
          <span>Severe pain goes straight to staff</span>
          <span className="text-[#AEAEB2]" aria-hidden="true">·</span>
          <span>No medical advice, ever</span>
        </div>
      </div>

      {/* Main 2-column Voice Device + Front Desk Ticket */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Siri / FaceTime Inspired Voice Console */}
        <section
          aria-label="Talk to Aditi"
          className="lg:col-span-7 rounded-[28px] bg-white border border-black/[0.06] shadow-[0_12px_36px_rgba(0,0,0,0.04)] p-6 sm:p-8 flex flex-col justify-between"
        >
          <div>
            {/* Device top bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-5 border-b border-black/[0.06]">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-gradient-to-br from-[#0071E3] to-[#5856D6] text-white font-display font-semibold grid place-items-center shrink-0 shadow-[0_2px_8px_rgba(0,113,227,0.28)]">
                  A
                </div>
                <div>
                  <div className="font-semibold text-[#1D1D1F] leading-tight tracking-[-0.01em]">Aditi</div>
                  <div className="text-xs text-[#6E6E73]">{clinic.clinicName} · AI receptionist</div>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2 text-xs font-mono text-[#1D1D1F] tabular-nums">
                  {callActive && (
                    <span className="w-2 h-2 rounded-full bg-[#FF3B30] animate-pulse" aria-hidden="true" />
                  )}
                  <span className={callActive ? 'font-medium text-[#1D1D1F]' : 'text-[#6E6E73]'}>
                    {callActive ? formatTimer(elapsedSec) : 'Ready'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSoundOn((v) => !v)}
                  aria-label={soundOn ? 'Turn sound off' : 'Turn sound on'}
                  className="p-2 rounded-full bg-[#F5F5F7] text-[#1D1D1F] hover:bg-[#E8E8ED] transition-colors cursor-pointer"
                >
                  {soundOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4 text-[#86868B]" />}
                </button>
              </div>
            </div>

            {/* Apple Segmented Language Control */}
            <div className="flex justify-center mt-5">
              <div className="inline-flex items-center gap-1 p-1 rounded-full bg-[#F5F5F7] border border-black/[0.04]" role="group" aria-label="Language">
                {(['en', 'hi', 'mr'] as LanguageCode[]).map((code) => (
                  <button
                    key={code}
                    type="button"
                    disabled={callActive}
                    onClick={() => setLang(code)}
                    aria-pressed={lang === code}
                    className={`px-4 py-1.5 text-[13px] font-medium rounded-full transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                      lang === code
                        ? 'bg-white text-[#1D1D1F] shadow-[0_1px_4px_rgba(0,0,0,0.08)]'
                        : 'text-[#6E6E73] hover:text-[#1D1D1F] disabled:opacity-50'
                    }`}
                  >
                    {LANG_COPY[code].label}
                  </button>
                ))}
              </div>
            </div>

            {/* Liquid Orb + Real-Time Mic Waveform + Status */}
            <div className="py-5">
              <LiquidOrb mode={orbMode} size={196} micLevelRef={micLevelRef} />
              <MicWaveform
                mode={orbMode}
                callActive={callActive}
                micLevelRef={micLevelRef}
                sampleMic={sampleMic}
              />
              <p className="text-center text-sm text-[#6E6E73] mt-2.5" aria-live="polite">
                {statusText}
              </p>
            </div>

            {/* Live Caption */}
            <div className="min-h-[84px] text-center px-3" aria-live="polite">
              {caption ? (
                <>
                  <div
                    className={`text-xs font-semibold ${
                      caption.who === 'agent' ? 'text-[#0071E3]' : 'text-[#D97706]'
                    }`}
                  >
                    {caption.who === 'agent' ? 'Aditi' : 'You'}
                  </div>
                  <p className="text-lg sm:text-[19px] font-medium text-[#1D1D1F] mt-1 leading-relaxed">
                    {caption.text}
                  </p>
                </>
              ) : (
                <p className="text-sm text-[#86868B] mt-4">
                  Press Start call and speak like a patient would. Captions appear here.
                </p>
              )}
            </div>

            {/* Quick Reply Chips */}
            {chips.length > 0 && (
              <div className="flex flex-wrap justify-center gap-2 mt-4">
                {chips.map((label) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => void sendTurn(label)}
                    className="px-4 py-2 text-xs sm:text-sm font-medium rounded-full bg-[#0071E3]/[0.08] text-[#0071E3] hover:bg-[#0071E3]/[0.15] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Dial & Text Input Footer */}
          <div className="mt-6 pt-5 border-t border-black/[0.06] space-y-4">
            <div className="flex justify-center items-center gap-4">
              {!callActive ? (
                <button
                  type="button"
                  onClick={() => void startCall()}
                  className="inline-flex items-center gap-2.5 px-7 py-3.5 rounded-full bg-[#34C759] hover:bg-[#2DB84E] text-white font-semibold text-sm shadow-[0_6px_18px_rgba(52,199,89,0.28)] transition-all whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Phone className="w-4 h-4" />
                  <span>{transcript.length > 0 ? 'Call again' : 'Start call'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopCall}
                  className="inline-flex items-center gap-2 px-7 py-3 rounded-full bg-[#FF3B30] hover:bg-[#E6352B] text-white font-semibold text-sm shadow-[0_6px_18px_rgba(255,59,48,0.24)] transition-all whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <PhoneOff className="w-4 h-4" />
                  <span>End call</span>
                </button>
              )}
            </div>

            {callActive && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendTurn(typedInput);
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={typedInput}
                  onChange={(e) => setTypedInput(e.target.value)}
                  placeholder="Or type your answer in English, हिंदी, or मराठी…"
                  aria-label="Type your answer"
                  className="flex-1 min-w-0 rounded-full bg-[#F5F5F7] border border-black/[0.06] px-5 py-2.5 text-sm text-[#1D1D1F] placeholder-[#86868B] focus:outline-none focus:bg-white focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/15"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-[#0071E3] hover:bg-[#0077ED] text-white font-medium text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  <span>Send</span>
                </button>
              </form>
            )}

            <p className="text-center text-xs text-[#86868B]">
              By starting a call you agree that the clinic receives your name, mobile number, and reason for visit.
            </p>

            {transcript.length > 0 && (
              <details className="text-xs text-[#6E6E73]">
                <summary className="cursor-pointer hover:text-[#1D1D1F] font-medium select-none">
                  Full transcript ({transcript.length})
                </summary>
                <div className="mt-2.5 max-h-36 overflow-y-auto space-y-1.5 pr-1">
                  {transcript.map((item) => (
                    <div key={item.id}>
                      <span className="font-semibold text-[#1D1D1F]">
                        {item.who === 'agent' ? 'Aditi: ' : 'You: '}
                      </span>
                      <span>{item.text}</span>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>
        </section>

        {/* Right: Apple Health / Wallet Inspired Front Desk Ticket */}
        <aside
          aria-label="Front desk ticket"
          className="lg:col-span-5 rounded-[28px] bg-[#FBFBFD] text-[#1D1D1F] p-6 sm:p-8 flex flex-col justify-between border border-black/[0.06] shadow-[0_12px_36px_rgba(0,0,0,0.04)]"
        >
          <div>
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-black/[0.06]">
              <div>
                <h2 className="text-xl font-semibold tracking-[-0.02em] text-[#1D1D1F]">Front desk ticket</h2>
                <p className="text-xs text-[#6E6E73] mt-1 leading-relaxed">
                  Created while the patient talks. Try asking Aditi about fees, timings, or address too.
                </p>
              </div>
              <span
                className={`text-xs font-semibold whitespace-nowrap shrink-0 ${
                  ticket.urgent
                    ? 'text-[#FF3B30]'
                    : ticket.status === 'confirmed'
                      ? 'text-[#248A3D]'
                      : 'text-[#6E6E73]'
                }`}
              >
                {ticket.urgent
                  ? 'Urgent handover'
                  : ticket.status === 'confirmed'
                    ? 'Confirmed'
                    : callActive
                      ? 'Call in progress'
                      : 'Waiting for call'}
              </span>
            </div>

            <dl className="divide-y divide-black/[0.06] mt-2 text-sm">
              <div className="py-3.5 grid grid-cols-3 gap-2">
                <dt className="text-[#6E6E73]">Patient</dt>
                <dd className={`col-span-2 font-semibold ${ticket.name ? 'text-[#1D1D1F]' : 'text-[#86868B] italic font-normal'}`}>
                  {ticket.name || 'Waiting…'}
                </dd>
              </div>
              <div className="py-3.5 grid grid-cols-3 gap-2">
                <dt className="text-[#6E6E73]">Mobile</dt>
                <dd className={`col-span-2 font-mono ${ticket.phone ? 'text-[#1D1D1F] font-semibold' : 'text-[#86868B] italic font-sans'}`}>
                  {ticket.phone ? `+91 ${ticket.phone}` : 'Waiting…'}
                </dd>
              </div>
              <div className="py-3.5 grid grid-cols-3 gap-2">
                <dt className="text-[#6E6E73]">Reason</dt>
                <dd className={`col-span-2 font-semibold ${ticket.reason ? 'text-[#1D1D1F]' : 'text-[#86868B] italic font-normal'}`}>
                  {ticket.reason || 'Waiting…'}
                </dd>
              </div>
              <div className="py-3.5 grid grid-cols-3 gap-2">
                <dt className="text-[#6E6E73]">Preferred slot</dt>
                <dd className={`col-span-2 font-semibold ${ticket.slot ? 'text-[#1D1D1F]' : 'text-[#86868B] italic font-normal'}`}>
                  {ticket.slot || 'Waiting…'}
                </dd>
              </div>
              <div className="py-3.5 grid grid-cols-3 gap-2">
                <dt className="text-[#6E6E73]">Safety</dt>
                <dd className={`col-span-2 font-medium ${ticket.urgent ? 'text-[#FF3B30] font-semibold flex items-center gap-1.5' : 'text-[#1D1D1F]'}`}>
                  {ticket.urgent && <ShieldAlert className="w-4 h-4 shrink-0" />}
                  <span>
                    {ticket.urgent
                      ? 'Urgent symptoms heard. Handed straight to staff.'
                      : 'No medical advice is ever given.'}
                  </span>
                </dd>
              </div>
            </dl>
          </div>

          <div className="mt-6 pt-5 border-t border-black/[0.06] space-y-3">
            <p className="text-xs text-[#6E6E73]">
              Severe pain, bleeding, swelling, or fever goes straight to your front desk staff.
            </p>
            <div className="flex flex-wrap gap-2.5">
              <a
                href={`https://wa.me/${clinic.clinicWhatsApp}?text=${encodeURIComponent(summaryString)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2.5 rounded-full bg-[#1D1D1F] hover:bg-black text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
              >
                Preview WhatsApp message
              </a>
              {ticket.urgent && (
                <a
                  href={`tel:${clinic.clinicPhone.replace(/[^\d+]/g, '')}`}
                  className="px-4 py-2.5 rounded-full bg-[#FF3B30] hover:bg-[#E6352B] text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                >
                  Call {clinic.clinicPhone}
                </a>
              )}
              <button
                type="button"
                onClick={() => {
                  if (navigator.clipboard) {
                    void navigator.clipboard.writeText(summaryString);
                    setCopiedSummary(true);
                    setTimeout(() => setCopiedSummary(false), 1800);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-[#E8E8ED] hover:bg-[#D2D2D7] text-[#1D1D1F] text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{copiedSummary ? 'Copied' : 'Copy summary'}</span>
              </button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
