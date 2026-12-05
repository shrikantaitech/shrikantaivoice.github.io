import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Copy,
  Phone,
  PhoneOff,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  Workflow,
  X,
} from 'lucide-react';
import {
  INDUSTRY_PRESETS,
  formatGreetingLine,
  getActiveWorkflowSteps,
  getEffectiveWorkflow,
  getLocalizedDefaultChips,
  getPresetMeta,
} from '../shared/industryWorkflows.ts';
import type {
  CallTranscriptTurn,
  ClinicConfig,
  FrontDeskTicket,
  IndustryId,
  LanguageCode,
  ReceptionistStep,
  VoiceTurnResult,
} from '../shared/types.ts';
import { MicUtteranceCapturer, VoiceAudioPipeline } from '../utils/audioEngine.ts';
import { runStaticClinicTurn } from '../utils/staticDemoEngine.ts';
import { LiquidOrb } from './LiquidOrb.tsx';
import { MicWaveform } from './MicWaveform.tsx';

interface VoiceStudioProps {
  clinic: ClinicConfig;
  backendAvailable: boolean;
  sarvamEnabled?: boolean;
  apiBase: string;
  compact?: boolean;
  vadThreshold?: number;
  onVadThresholdChange?: (value: number) => void;
  onSelectIndustry?: (industry: IndustryId) => void;
  onOpenWorkflow?: () => void;
  onTicketUpdated?: (ticket: FrontDeskTicket) => void;
  onTranscriptUpdated?: (sessionId: string, turns: CallTranscriptTurn[]) => void;
}

interface TranscriptItem {
  id: string;
  who: 'agent' | 'user';
  text: string;
  timestamp?: string;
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
    greet: (c) => `Hi! This is Aditi from ${c}. How can I help you today?`,
    reasons: ['Toothache', 'Teeth cleaning', 'Braces enquiry', 'General checkup'],
    slots: ['Tomorrow 11:00 AM', 'Tomorrow 5:00 PM', 'Today 6:00 PM'],
    yes: 'Yes, confirm',
    no: 'Change slot',
  },
  hi: {
    code: 'hi-IN',
    label: 'हिंदी',
    greet: (c) => `नमस्ते! मैं अदिति बोल रही हूँ ${c} से। बताइए, आज मैं आपकी क्या मदद कर सकती हूँ?`,
    reasons: ['दांत में दर्द', 'दांतों की सफाई', 'ब्रेसेस की जानकारी', 'सामान्य जांच'],
    slots: ['कल सुबह 11:00 AM', 'कल शाम 5:00 PM', 'आज शाम 6:00 PM'],
    yes: 'हाँ, पक्का करें',
    no: 'समय बदलें',
  },
  mr: {
    code: 'mr-IN',
    label: 'मराठी',
    greet: (c) => `नमस्कार! मी अदिती बोलतेय ${c} मधून. सांगा ना, आज दातांचा काही त्रास आहे की अपॉइंटमेंट हवीय?`,
    reasons: ['दात दुखतोय', 'दातांची स्वच्छता', 'ब्रेसेसची माहिती', 'सामान्य तपासणी'],
    slots: ['उद्या सकाळी 11:00 AM', 'उद्या संध्याकाळी 5:00 PM', 'आज संध्याकाळी 6:00 PM'],
    yes: 'होय, निश्चित करा',
    no: 'वेळ बदला',
  },
};

export function VoiceStudio({
  clinic,
  backendAvailable,
  sarvamEnabled = false,
  apiBase,
  compact = false,
  vadThreshold: controlledVad,
  onVadThresholdChange,
  onSelectIndustry,
  onOpenWorkflow,
  onTicketUpdated,
  onTranscriptUpdated,
}: VoiceStudioProps) {
  const activeIndustry: IndustryId = clinic.industry ?? 'dental';
  const preset = getPresetMeta(activeIndustry);
  const activeWorkflow = getEffectiveWorkflow(clinic);
  const agentName = activeWorkflow.agentName?.trim() || 'Aditi';
  const activeWorkflowSteps = getActiveWorkflowSteps(activeWorkflow);

  const [lang, setLang] = useState<LanguageCode>('en');
  const [langConfirmed, setLangConfirmed] = useState(false);
  const [callActive, setCallActive] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  const [orbMode, setOrbMode] = useState<'idle' | 'listening' | 'speaking'>('idle');
  const [bgNoisy, setBgNoisy] = useState(false);
  const [statusText, setStatusText] = useState(`${agentName} at ${clinic.clinicName} is ready.`);
  const [step, setStep] = useState<ReceptionistStep>('idle');
  const [currentStepId, setCurrentStepId] = useState<string>('');
  const [caption, setCaption] = useState<{ who: 'agent' | 'user'; text: string } | null>(null);
  const [transcript, setTranscript] = useState<TranscriptItem[]>([]);
  const [typedInput, setTypedInput] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [copiedSummary, setCopiedSummary] = useState(false);

  const DEFAULT_VAD_THRESHOLD = 0.005;
  const [internalVadThreshold, setInternalVadThreshold] = useState<number>(() => {
    if (typeof window === 'undefined') return DEFAULT_VAD_THRESHOLD;
    try {
      const saved = Number(window.localStorage.getItem('aditi_vad_threshold'));
      return Number.isFinite(saved) && saved >= 0.002 && saved <= 0.028
        ? saved
        : DEFAULT_VAD_THRESHOLD;
    } catch {
      return DEFAULT_VAD_THRESHOLD;
    }
  });
  const vadThreshold = controlledVad ?? internalVadThreshold;
  const setVadThreshold = useCallback(
    (nextVal: number) => {
      setInternalVadThreshold(nextVal);
      onVadThresholdChange?.(nextVal);
    },
    [onVadThresholdChange],
  );
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [ticket, setTicket] = useState<{
    id: string;
    name: string;
    phone: string;
    reason: string;
    slot: string;
    customAnswers: Record<string, string>;
    urgent: boolean;
    status: FrontDeskTicket['status'];
  }>({
    id: '',
    name: '',
    phone: '',
    reason: '',
    slot: '',
    customAnswers: {},
    urgent: false,
    status: 'in_progress',
  });

interface BrowserSpeechRecognitionResult {
  readonly isFinal: boolean;
  readonly [index: number]: { readonly transcript: string };
}

interface BrowserSpeechRecognition extends EventTarget {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  abort: () => void;
  onstart: (() => void) | null;
  onresult: ((event: { resultIndex?: number; results: ArrayLike<BrowserSpeechRecognitionResult> }) => void) | null;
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
  const ttsAbortRef = useRef<AbortController | null>(null);
  const sttAbortRef = useRef<AbortController | null>(null);
  const capturerRef = useRef<MicUtteranceCapturer | null>(null);
  const useServerSttRef = useRef<boolean>(backendAvailable);
  const micLevelRef = useRef<number>(0);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const listenRetryTimerRef = useRef<number | null>(null);
  const isSpeakingRef = useRef(false);
  const micBlockedRef = useRef(false);
  const usingWsVoiceRef = useRef(false);
  const speakTokenRef = useRef(0);
  const activeUtterRef = useRef<SpeechSynthesisUtterance | null>(null);
  const historyRef = useRef<Array<{ role: 'user' | 'model'; text: string }>>([]);
  const soundOnRef = useRef(soundOn);
  soundOnRef.current = soundOn;
  const sarvamEnabledRef = useRef(sarvamEnabled);
  sarvamEnabledRef.current = sarvamEnabled;

  const vadThresholdRef = useRef(vadThreshold);
  vadThresholdRef.current = vadThreshold;

  const langRef = useRef(lang);
  langRef.current = lang;

  const langConfirmedRef = useRef(langConfirmed);
  langConfirmedRef.current = langConfirmed;

  const callActiveRef = useRef(callActive);
  callActiveRef.current = callActive;

  const stepRef = useRef(step);
  stepRef.current = step;

  const currentStepIdRef = useRef(currentStepId);
  currentStepIdRef.current = currentStepId;

  const ticketRef = useRef(ticket);
  ticketRef.current = ticket;

  const sendTurnRef = useRef<(text: string) => Promise<void>>(async () => {});
  const autoDisconnectTimerRef = useRef<number | null>(null);
  const stopCallRef = useRef<(endMessage?: string) => void>(() => {});

  const scheduleAutoDisconnect = useCallback((token: number, delayMs = 350) => {
    if (autoDisconnectTimerRef.current !== null) {
      window.clearTimeout(autoDisconnectTimerRef.current);
    }
    autoDisconnectTimerRef.current = window.setTimeout(() => {
      autoDisconnectTimerRef.current = null;
      if (!callActiveRef.current || token !== speakTokenRef.current) return;
      const msg =
        stepRef.current === 'handover'
          ? 'Handed to desk staff · Call ended.'
          : 'Request confirmed · Call ended.';
      stopCallRef.current(msg);
    }, delayMs);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.speechSynthesis) return;
    const synth = window.speechSynthesis;
    const warmVoices = () => {
      synth.getVoices();
    };
    warmVoices();
    synth.addEventListener?.('voiceschanged', warmVoices);
    return () => {
      synth.removeEventListener?.('voiceschanged', warmVoices);
    };
  }, []);

  useEffect(() => {
    if (!soundOn) {
      speakTokenRef.current += 1;
      isSpeakingRef.current = false;
      ttsAbortRef.current?.abort();
      ttsAbortRef.current = null;
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
      if (audioRef.current) {
        audioRef.current.interruptOutput();
      }
      if (callActiveRef.current) {
        if (stepRef.current === 'done' || stepRef.current === 'handover') {
          stopCallRef.current(
            stepRef.current === 'handover'
              ? 'Handed to desk staff · Call ended.'
              : 'Request confirmed · Call ended.',
          );
        } else {
          setOrbMode('listening');
        }
      }
    }
  }, [soundOn]);

  useEffect(() => {
    if (!callActive && stepRef.current === 'idle') {
      setStatusText(`${agentName} at ${clinic.clinicName} is ready.`);
    }
  }, [agentName, clinic.clinicName, callActive]);

  useEffect(() => {
    if (!callActive) return;
    const id = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [callActive]);

  useEffect(() => {
    if (!callActive || orbMode !== 'listening') {
      setBgNoisy(false);
      return;
    }
    const id = window.setInterval(() => {
      const noisy = Boolean(
        usingWsVoiceRef.current
          ? audioRef.current?.isBackgroundNoisy()
          : capturerRef.current?.isBackgroundNoisy(),
      );
      setBgNoisy((prev) => (prev === noisy ? prev : noisy));
    }, 650);
    return () => window.clearInterval(id);
  }, [callActive, orbMode]);

  useEffect(() => {
    try {
      window.localStorage.setItem('aditi_vad_threshold', String(vadThreshold));
    } catch {
      // Ignore storage errors
    }
    audioRef.current?.setVadThreshold(vadThreshold);
    capturerRef.current?.setVadThreshold(vadThreshold);
  }, [vadThreshold]);

  const appendLog = useCallback(
    (who: 'agent' | 'user', text: string, mergeIfSameTurn = false) => {
      const clean = text.trim();
      if (!clean) return;
      const nowIso = new Date().toISOString();
      if (mergeIfSameTurn) {
        setCaption((prev) =>
          prev && prev.who === who
            ? { who, text: `${prev.text}${prev.text.endsWith(' ') || clean.startsWith(' ') ? '' : ' '}${clean}` }
            : { who, text: clean },
        );
        setTranscript((prev) => {
          const last = prev[prev.length - 1];
          const next =
            last && last.who === who
              ? [
                  ...prev.slice(0, -1),
                  {
                    ...last,
                    text: `${last.text}${last.text.endsWith(' ') || clean.startsWith(' ') ? '' : ' '}${clean}`,
                  },
                ]
              : [...prev, { id: `${Date.now()}-${Math.random()}`, who, text: clean, timestamp: nowIso }];
          if (sessionIdRef.current) onTranscriptUpdated?.(sessionIdRef.current, next);
          return next;
        });
        const lastHist = historyRef.current[historyRef.current.length - 1];
        const expectedRole = who === 'agent' ? 'model' : 'user';
        if (lastHist && lastHist.role === expectedRole) {
          lastHist.text = `${lastHist.text} ${clean}`.trim();
        } else {
          historyRef.current.push({ role: expectedRole, text: clean });
        }
        return;
      }
      setCaption({ who, text: clean });
      setTranscript((prev) => {
        const next = [...prev, { id: `${Date.now()}-${Math.random()}`, who, text: clean, timestamp: nowIso }];
        if (sessionIdRef.current) onTranscriptUpdated?.(sessionIdRef.current, next);
        return next;
      });
      historyRef.current.push({ role: who === 'agent' ? 'model' : 'user', text: clean });
    },
    [onTranscriptUpdated],
  );

  const stopBrowserListening = useCallback(() => {
    if (listenRetryTimerRef.current !== null) {
      window.clearTimeout(listenRetryTimerRef.current);
      listenRetryTimerRef.current = null;
    }
    sttAbortRef.current?.abort();
    sttAbortRef.current = null;
    if (capturerRef.current) {
      capturerRef.current.stop();
      capturerRef.current = null;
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

  const stopBrowserMicMonitor = useCallback((): boolean => {
    const hadMonitor = Boolean(capturerRef.current);
    if (capturerRef.current) {
      capturerRef.current.stop();
      capturerRef.current = null;
    }
    micLevelRef.current = 0;
    return hadMonitor;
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

    // Prefer continuous server STT (Sarvam Saaras v4 or Gemini 2.5 Flash) when backend is connected — avoids Web Speech mic collisions and silence timeouts
    if (backendAvailable && useServerSttRef.current) {
      stopBrowserListening();
      stopBrowserMicMonitor();
      const capturer = new MicUtteranceCapturer();
      capturerRef.current = capturer;
      void capturer
        .start({
          vadThreshold: vadThresholdRef.current,
          onSpeechStart: () => {
            if (callActiveRef.current && capturerRef.current === capturer && !isSpeakingRef.current) {
              setCaption({ who: 'user', text: 'Listening…' });
            }
          },
          onUtteranceWav: (base64Wav) => {
            if (!callActiveRef.current || capturerRef.current !== capturer || isSpeakingRef.current) {
              return;
            }
            capturer.stop();
            capturerRef.current = null;
            setStatusText('Understanding…');

            const sttCtrl = new AbortController();
            sttAbortRef.current = sttCtrl;
            const myToken = ++speakTokenRef.current;

            const pipeline = audioRef.current ?? new VoiceAudioPipeline();
            audioRef.current = pipeline;
            pipeline.unlockOutput();
            pipeline.interruptOutput();

            let streamDone = false;
            let gotAudioChunk = false;
            let shouldListenAfter = true;
            let replyText = '';
            let gotTranscript = false;
            let gotTurnResult = false;

            const finishTurnStream = () => {
              if (myToken !== speakTokenRef.current) return;
              isSpeakingRef.current = false;
              if (!callActiveRef.current) return;
              if (shouldListenAfter && !usingWsVoiceRef.current) {
                startBrowserListening();
              } else {
                setOrbMode('idle');
                scheduleAutoDisconnect(myToken, soundOnRef.current ? 350 : 150);
              }
            };

            pipeline.setOnPlaybackDrain(() => {
              if (streamDone) {
                finishTurnStream();
              }
            });

            void (async () => {
              try {
                const curTicket = ticketRef.current;
                const res = await fetch(`${apiBase}/api/voice/converse`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    audioBase64: base64Wav,
                    sessionId: sessionIdRef.current,
                    lang: langRef.current,
                    step: stepRef.current,
                    currentStepId: currentStepIdRef.current,
                    history: historyRef.current,
                    clinic,
                    wantAudio: soundOnRef.current,
                    currentTicket: {
                      name: curTicket.name,
                      phone: curTicket.phone,
                      reason: curTicket.reason,
                      slotText: curTicket.slot,
                      customAnswers: curTicket.customAnswers,
                    },
                  }),
                  signal: sttCtrl.signal,
                });
                if (!res.ok || !res.body) {
                  throw new Error(`Voice converse ${res.status}`);
                }

                const reader = res.body.getReader();
                const decoder = new TextDecoder();
                let carry = '';
                while (true) {
                  const { value, done } = await reader.read();
                  if (done) break;
                  if (!callActiveRef.current || myToken !== speakTokenRef.current) return;

                  carry += decoder.decode(value, { stream: true });
                  const lines = carry.split('\n');
                  carry = lines.pop() ?? '';
                  for (const line of lines) {
                    const trimmed = line.trim();
                    if (!trimmed) continue;
                    const evt = JSON.parse(trimmed) as {
                      type?: string;
                      transcript?: string;
                      language?: LanguageCode | null;
                      result?: VoiceTurnResult;
                      chunk?: string;
                      error?: string;
                    };

                    if (evt.type === 'transcript') {
                      const cleanTr = (evt.transcript || '').trim();
                      if (cleanTr) {
                        gotTranscript = true;
                        if (evt.language) {
                          langRef.current = evt.language;
                          setLang(evt.language);
                        }
                        appendLog('user', cleanTr);
                        setStatusText('Aditi is replying…');
                        setOrbMode('speaking');
                      }
                    } else if (evt.type === 'turn' && evt.result) {
                      gotTurnResult = true;
                      const data = evt.result;
                      if (data.ticket.language) {
                        langRef.current = data.ticket.language;
                        setLang(data.ticket.language);
                      }
                      if (data.step !== 'language') {
                        langConfirmedRef.current = true;
                        setLangConfirmed(true);
                      }
                      replyText = data.replyText;
                      appendLog('agent', data.replyText);
                      stepRef.current = data.step;
                      setStep(data.step);
                      currentStepIdRef.current = data.currentStepId ?? data.step;
                      setCurrentStepId(data.currentStepId ?? data.step);
                      setTicket({
                        id: data.ticket.id,
                        name: data.ticket.patientName,
                        phone: data.ticket.mobile,
                        reason: data.ticket.reason,
                        slot: data.ticket.preferredSlot,
                        customAnswers: data.ticket.customAnswers ?? {},
                        urgent: data.ticket.urgent,
                        status: data.ticket.status,
                      });
                      onTicketUpdated?.(data.ticket);
                      shouldListenAfter = data.step !== 'done' && data.step !== 'handover';
                      if (!shouldListenAfter) {
                        setStatusText(data.urgent ? 'Handed to desk staff.' : 'Request ready.');
                      } else {
                        setStatusText(`${agentName} is speaking…`);
                      }
                      isSpeakingRef.current = true;
                      setOrbMode('speaking');
                    } else if (evt.type === 'audio' && evt.chunk) {
                      if (soundOnRef.current) {
                        gotAudioChunk = true;
                        setOrbMode('speaking');
                        pipeline.playPcm24kChunk(evt.chunk);
                      }
                    } else if (evt.type === 'error') {
                      throw new Error(evt.error || 'Voice converse stream error');
                    }
                  }
                }

                streamDone = true;
                if (!gotTranscript) {
                  isSpeakingRef.current = false;
                  if (callActiveRef.current) {
                    startBrowserListening();
                  }
                  return;
                }
                if (!gotTurnResult) {
                  throw new Error('No turn result');
                }
                if (!gotAudioChunk) {
                  speakBrowserTts(replyText, shouldListenAfter);
                } else if (!pipeline.isPlayingOutput()) {
                  finishTurnStream();
                }
              } catch (err) {
                if (err instanceof DOMException && err.name === 'AbortError') return;
                isSpeakingRef.current = false;
                if (!gotTranscript) {
                  useServerSttRef.current = false;
                }
                if (callActiveRef.current && !isSpeakingRef.current) {
                  startBrowserListening();
                }
              }
            })();
          },
        })
        .then((ok) => {
          if (!callActiveRef.current || capturerRef.current !== capturer || isSpeakingRef.current) {
            capturer.stop();
            if (capturerRef.current === capturer) capturerRef.current = null;
            return;
          }
          if (ok) {
            setOrbMode('listening');
            setStatusText('Listening… speak anytime.');
          } else {
            capturerRef.current = null;
            useServerSttRef.current = false;
            startBrowserListening();
          }
        });
      return;
    }

    const SR = getSpeechRecognitionCtor();
    if (!SR) {
      setOrbMode('idle');
      setStatusText('Use the quick buttons below or type your answer.');
      return;
    }

    // Do NOT open MicLevelMonitor alongside SpeechRecognition: dual mic streams collide on mobile/Chrome and abort listening
    stopBrowserListening();
    stopBrowserMicMonitor();
    const rec = new SR();
    let gotResult = false;
    let transientDelayMs = 120;
    rec.lang = LANG_COPY[langRef.current].code;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      setOrbMode('listening');
      setStatusText('Listening… speak anytime.');
    };

    rec.onresult = (event) => {
      let finalChunk = '';
      let interimChunk = '';
      const startIdx = event.resultIndex ?? 0;
      for (let i = startIdx; i < event.results.length; i += 1) {
        const res = event.results[i];
        const txt = res?.[0]?.transcript ?? '';
        if (res.isFinal) {
          finalChunk += txt;
        } else {
          interimChunk += txt;
        }
      }
      if (finalChunk.trim()) {
        gotResult = true;
        void sendTurnRef.current(finalChunk);
      } else if (interimChunk.trim()) {
        setCaption({ who: 'user', text: interimChunk.trim() });
      }
    };

    rec.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        micBlockedRef.current = true;
        setOrbMode('idle');
        setStatusText('Microphone blocked. Allow mic access or use buttons and typing.');
      } else if (event.error === 'audio-capture') {
        transientDelayMs = 450;
      } else if (event.error === 'network') {
        transientDelayMs = 650;
      } else if (event.error === 'no-speech' || event.error === 'aborted') {
        transientDelayMs = 150;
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
      }, 280);
    }
  }, [apiBase, backendAvailable, scheduleAutoDisconnect, stopBrowserListening, stopBrowserMicMonitor]);

  const pickBestVoice = (voices: SpeechSynthesisVoice[], langCode: LanguageCode): SpeechSynthesisVoice | undefined => {
    const bcp = LANG_COPY[langCode].code.toLowerCase();
    const short = bcp.slice(0, 2);
    const score = (v: SpeechSynthesisVoice): number => {
      const vl = v.lang.replace('_', '-').toLowerCase();
      const name = v.name.toLowerCase();
      let s = 0;
      if (vl === bcp) s += 130;
      else if (vl.endsWith('-in')) s += 95;
      else if (vl.startsWith(short)) s += 45;
      else if (langCode === 'mr' && vl.startsWith('hi')) s += 70;
      else return -1;

      if (/india|indian|हिन्दी|मराठी/.test(name)) s += 55;
      if (/natural|neural|online|google|enhanced|premium/.test(name)) s += 35;
      if (/neerja|swara|heera|lekha|aditi|veena|kalpana|aarohi|kavya|priya|ananya/.test(name)) s += 45;
      if (/female|woman/.test(name)) s += 10;
      if (/espeak|mbrola/.test(name)) s -= 40;
      return s;
    };
    let best: SpeechSynthesisVoice | undefined;
    let bestScore = -1;
    for (const v of voices) {
      const sc = score(v);
      if (sc > bestScore) {
        bestScore = sc;
        best = v;
      }
    }
    return best;
  };

  const speakBrowserTts = useCallback(
    (text: string, autoListenAfter = true) => {
      stopBrowserListening();
      // Release mic stream during TTS so OS/Bluetooth audio exits quiet call-ducking into loud Hi-Fi speaker mode
      const releasedMic = stopBrowserMicMonitor();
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
          scheduleAutoDisconnect(myToken, soundOnRef.current ? 350 : 150);
        }
      };

      if (!soundOnRef.current || typeof window === 'undefined' || !window.speechSynthesis) {
        setOrbMode('speaking');
        window.setTimeout(finishTurn, 850);
        return;
      }

      const synth = window.speechSynthesis;
      const hadActive = synth.speaking || synth.pending;
      synth.cancel();

      const utter = new SpeechSynthesisUtterance(text);
      activeUtterRef.current = utter;
      const code = LANG_COPY[langRef.current].code;
      const match = pickBestVoice(synth.getVoices(), langRef.current);
      if (match) utter.voice = match;
      utter.lang = match?.lang || code;
      utter.volume = 1;
      utter.rate = 1.02;
      utter.pitch = 1.02;

      let settled = false;
      let fallbackTimer = 0;
      const settle = () => {
        if (settled) return;
        settled = true;
        if (activeUtterRef.current === utter) {
          activeUtterRef.current = null;
        }
        if (fallbackTimer) window.clearTimeout(fallbackTimer);
        finishTurn();
      };

      utter.onstart = () => {
        if (myToken === speakTokenRef.current) {
          setOrbMode('speaking');
        }
      };
      utter.onend = settle;
      utter.onerror = settle;

      const startSpeaking = () => {
        if (myToken !== speakTokenRef.current || !callActiveRef.current) return;
        synth.speak(utter);
        fallbackTimer = window.setTimeout(
          settle,
          Math.max(2600, Math.min(12000, text.length * 95)),
        );
      };

      const settleDelayMs = releasedMic ? 110 : hadActive ? 35 : 0;
      if (settleDelayMs > 0) {
        window.setTimeout(startSpeaking, settleDelayMs);
      } else {
        startSpeaking();
      }
    },
    [scheduleAutoDisconnect, startBrowserListening, stopBrowserListening, stopBrowserMicMonitor],
  );

  const speakNaturalResponse = useCallback(
    (text: string, autoListenAfter = true) => {
      ttsAbortRef.current?.abort();
      ttsAbortRef.current = null;

      if (!backendAvailable || !soundOnRef.current || clinic.voiceProvider === 'browser') {
        speakBrowserTts(text, autoListenAfter);
        return;
      }

      stopBrowserListening();
      stopBrowserMicMonitor();
      isSpeakingRef.current = true;
      const myToken = ++speakTokenRef.current;
      const controller = new AbortController();
      ttsAbortRef.current = controller;

      const pipeline = audioRef.current ?? new VoiceAudioPipeline();
      audioRef.current = pipeline;
      pipeline.unlockOutput();
      pipeline.interruptOutput();

      let streamDone = false;
      let gotAudioChunk = false;

      const finishStreamTurn = () => {
        if (myToken !== speakTokenRef.current) return;
        isSpeakingRef.current = false;
        if (!callActiveRef.current) return;
        if (autoListenAfter && !usingWsVoiceRef.current) {
          startBrowserListening();
        } else {
          setOrbMode('idle');
          scheduleAutoDisconnect(myToken, soundOnRef.current ? 350 : 150);
        }
      };

      pipeline.setOnPlaybackDrain(() => {
        if (streamDone) {
          finishStreamTurn();
        }
      });

      void (async () => {
        try {
          const res = await fetch(`${apiBase}/api/voice/tts`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text,
              lang: langRef.current,
              voiceProvider: clinic.voiceProvider,
              ttsSpeaker: clinic.ttsSpeaker,
            }),
            signal: controller.signal,
          });
          if (!res.ok || !res.body) {
            throw new Error('TTS stream unavailable');
          }

          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let carry = '';
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            if (myToken !== speakTokenRef.current || !callActiveRef.current) return;

            carry += decoder.decode(value, { stream: true });
            const lines = carry.split('\n');
            carry = lines.pop() ?? '';
            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed) continue;
              const parsed = JSON.parse(trimmed) as { chunk?: string; error?: string };
              if (parsed.chunk) {
                gotAudioChunk = true;
                setOrbMode('speaking');
                pipeline.playPcm24kChunk(parsed.chunk);
              }
            }
          }
          streamDone = true;
          if (!gotAudioChunk) {
            speakBrowserTts(text, autoListenAfter);
          } else if (!pipeline.isPlayingOutput()) {
            finishStreamTurn();
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          if (myToken === speakTokenRef.current && callActiveRef.current) {
            speakBrowserTts(text, autoListenAfter);
          }
        }
      })();
    },
    [apiBase, backendAvailable, scheduleAutoDisconnect, speakBrowserTts, startBrowserListening, stopBrowserListening, stopBrowserMicMonitor],
  );

  const sampleMic = useCallback((binsOut: Uint8Array) => {
    if (usingWsVoiceRef.current && audioRef.current) {
      return {
        level: audioRef.current.getInputLevel(),
        hasBins: audioRef.current.fillFrequencyBins(binsOut),
      };
    }
    if (capturerRef.current) {
      return {
        level: capturerRef.current.getInputLevel(),
        hasBins: capturerRef.current.fillFrequencyBins(binsOut),
      };
    }
    return { level: 0, hasBins: false };
  }, []);

  const stopCall = useCallback((endMessage = 'Call ended.') => {
    if (autoDisconnectTimerRef.current !== null) {
      window.clearTimeout(autoDisconnectTimerRef.current);
      autoDisconnectTimerRef.current = null;
    }
    callActiveRef.current = false;
    usingWsVoiceRef.current = false;
    isSpeakingRef.current = false;
    micLevelRef.current = 0;
    speakTokenRef.current += 1;
    ttsAbortRef.current?.abort();
    ttsAbortRef.current = null;
    sttAbortRef.current?.abort();
    sttAbortRef.current = null;
    stopBrowserListening();
    setCallActive(false);
    setOrbMode('idle');
    setStatusText(endMessage);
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
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
  }, [stopBrowserListening]);

  stopCallRef.current = stopCall;

  useEffect(() => {
    return () => {
      stopCall();
    };
  }, [stopCall]);

  const startCall = async () => {
    if (autoDisconnectTimerRef.current !== null) {
      window.clearTimeout(autoDisconnectTimerRef.current);
      autoDisconnectTimerRef.current = null;
    }
    const sid = crypto.randomUUID ? crypto.randomUUID() : `sess-${Date.now()}`;
    sessionIdRef.current = sid;
    historyRef.current = [];
    isSpeakingRef.current = false;
    micBlockedRef.current = false;
    useServerSttRef.current = backendAvailable;
    langRef.current = 'en';
    setLang('en');

    const wf = getEffectiveWorkflow(clinic);
    const activeStepsList = getActiveWorkflowSteps(wf);
    const firstStep = activeStepsList[0];
    const startsWithLanguage = firstStep?.kind === 'language';

    langConfirmedRef.current = !startsWithLanguage;
    setLangConfirmed(!startsWithLanguage);
    setTranscript([]);
    setElapsedSec(0);
    setTicket({
      id: sid,
      name: '',
      phone: '',
      reason: '',
      slot: '',
      customAnswers: {},
      urgent: false,
      status: 'in_progress',
    });
    callActiveRef.current = true;
    setCallActive(true);
    const initialStep: ReceptionistStep = firstStep?.kind ?? 'language';
    const initialStepId = firstStep?.id ?? 'language';
    stepRef.current = initialStep;
    setStep(initialStep);
    currentStepIdRef.current = initialStepId;
    setCurrentStepId(initialStepId);

    const introGreeting = formatGreetingLine(clinic);

    void sarvamEnabled;
    usingWsVoiceRef.current = false;
    const pipeline = audioRef.current ?? new VoiceAudioPipeline();
    audioRef.current = pipeline;
    pipeline.unlockOutput();
    appendLog('agent', introGreeting);
    setStatusText(`${agentName} is speaking…`);
    speakNaturalResponse(introGreeting, true);
  };

  const sendTurn = useCallback(
    async (textToSend: string) => {
      const clean = textToSend.trim();
      if (!clean || !callActiveRef.current) return;
      stopBrowserListening();
      speakTokenRef.current += 1;
      ttsAbortRef.current?.abort();
      ttsAbortRef.current = null;
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
      if (audioRef.current) {
        audioRef.current.interruptOutput();
      }
      setTypedInput('');
      appendLog('user', clean);
      setStatusText(`${agentName} is replying…`);
      setOrbMode('speaking');

      if (usingWsVoiceRef.current && wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'text', text: clean }));
        return;
      }

      const curTicket = ticketRef.current;
      const curStep = stepRef.current;
      const curStepId = currentStepIdRef.current;

      if (!backendAvailable) {
        const data = runStaticClinicTurn({
          sessionId: sessionIdRef.current,
          lang: langRef.current,
          step: curStep,
          currentStepId: curStepId,
          userText: clean,
          clinic,
          currentTicket: {
            name: curTicket.name,
            phone: curTicket.phone,
            reason: curTicket.reason,
            slotText: curTicket.slot,
            customAnswers: curTicket.customAnswers,
          },
        });
        if (data.ticket.language) {
          langRef.current = data.ticket.language;
          setLang(data.ticket.language);
        }
        if (data.step !== 'language') {
          langConfirmedRef.current = true;
          setLangConfirmed(true);
        }
        appendLog('agent', data.replyText);
        stepRef.current = data.step;
        setStep(data.step);
        currentStepIdRef.current = data.currentStepId ?? data.step;
        setCurrentStepId(data.currentStepId ?? data.step);
        setTicket({
          id: data.ticket.id,
          name: data.ticket.patientName,
          phone: data.ticket.mobile,
          reason: data.ticket.reason,
          slot: data.ticket.preferredSlot,
          customAnswers: data.ticket.customAnswers ?? {},
          urgent: data.ticket.urgent,
          status: data.ticket.status,
        });
        onTicketUpdated?.(data.ticket);
        const shouldContinueListening = data.step !== 'done' && data.step !== 'handover';
        if (!shouldContinueListening) {
          setStatusText(data.urgent ? 'Handed to desk staff.' : 'Request ready.');
        }
        speakNaturalResponse(data.replyText, shouldContinueListening);
        return;
      }

      try {
        const useCombinedStream = soundOnRef.current;
        const turnController = new AbortController();
        ttsAbortRef.current = turnController;
        const myToken = ++speakTokenRef.current;

        const res = await fetch(`${apiBase}/api/voice/turn`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: sessionIdRef.current,
            lang: langRef.current,
            step: curStep,
            currentStepId: curStepId,
            userText: clean,
            history: historyRef.current,
            clinic,
            streamAudio: useCombinedStream,
            currentTicket: {
              name: curTicket.name,
              phone: curTicket.phone,
              reason: curTicket.reason,
              slotText: curTicket.slot,
              customAnswers: curTicket.customAnswers,
            },
          }),
          signal: turnController.signal,
        });

        if (!res.ok) {
          isSpeakingRef.current = false;
          setOrbMode('idle');
          setStatusText(`Could not reach ${agentName} just now. Please try again.`);
          if (!usingWsVoiceRef.current && callActiveRef.current) {
            listenRetryTimerRef.current = window.setTimeout(() => {
              listenRetryTimerRef.current = null;
              startBrowserListening();
            }, 900);
          }
          return;
        }

        if (!useCombinedStream || !res.body) {
          const data = (await res.json()) as VoiceTurnResult;
          if (data.ticket.language) {
            langRef.current = data.ticket.language;
            setLang(data.ticket.language);
          }
          if (data.step !== 'language') {
            langConfirmedRef.current = true;
            setLangConfirmed(true);
          }
          appendLog('agent', data.replyText);
          stepRef.current = data.step;
          setStep(data.step);
          currentStepIdRef.current = data.currentStepId ?? data.step;
          setCurrentStepId(data.currentStepId ?? data.step);
          setTicket({
            id: data.ticket.id,
            name: data.ticket.patientName,
            phone: data.ticket.mobile,
            reason: data.ticket.reason,
            slot: data.ticket.preferredSlot,
            customAnswers: data.ticket.customAnswers ?? {},
            urgent: data.ticket.urgent,
            status: data.ticket.status,
          });
          onTicketUpdated?.(data.ticket);
          const shouldContinueListening =
            !usingWsVoiceRef.current && data.step !== 'done' && data.step !== 'handover';
          speakNaturalResponse(data.replyText, shouldContinueListening);
          if (data.step === 'done' || data.step === 'handover') {
            setStatusText(data.urgent ? 'Handed to desk staff.' : 'Request ready.');
          } else {
            setStatusText(`${agentName} is speaking…`);
          }
          return;
        }

        const pipeline = audioRef.current ?? new VoiceAudioPipeline();
        audioRef.current = pipeline;
        pipeline.unlockOutput();
        pipeline.interruptOutput();

        let streamDone = false;
        let gotAudioChunk = false;
        let shouldContinueListening = true;
        let replyText = '';
        let gotTurn = false;

        const finishTurnAudio = () => {
          if (myToken !== speakTokenRef.current) return;
          isSpeakingRef.current = false;
          if (!callActiveRef.current) return;
          if (shouldContinueListening && !usingWsVoiceRef.current) {
            startBrowserListening();
          } else {
            setOrbMode('idle');
            scheduleAutoDisconnect(myToken, soundOnRef.current ? 350 : 150);
          }
        };

        pipeline.setOnPlaybackDrain(() => {
          if (streamDone) {
            finishTurnAudio();
          }
        });

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let carry = '';
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!callActiveRef.current || myToken !== speakTokenRef.current) return;
          carry += decoder.decode(value, { stream: true });
          const lines = carry.split('\n');
          carry = lines.pop() ?? '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            const evt = JSON.parse(trimmed) as {
              type?: string;
              result?: VoiceTurnResult;
              chunk?: string;
              error?: string;
            };
            if (evt.type === 'turn' && evt.result) {
              gotTurn = true;
              const data = evt.result;
              if (data.ticket.language) {
                langRef.current = data.ticket.language;
                setLang(data.ticket.language);
              }
              if (data.step !== 'language') {
                langConfirmedRef.current = true;
                setLangConfirmed(true);
              }
              replyText = data.replyText;
              appendLog('agent', data.replyText);
              stepRef.current = data.step;
              setStep(data.step);
              currentStepIdRef.current = data.currentStepId ?? data.step;
              setCurrentStepId(data.currentStepId ?? data.step);
              setTicket({
                id: data.ticket.id,
                name: data.ticket.patientName,
                phone: data.ticket.mobile,
                reason: data.ticket.reason,
                slot: data.ticket.preferredSlot,
                customAnswers: data.ticket.customAnswers ?? {},
                urgent: data.ticket.urgent,
                status: data.ticket.status,
              });
              onTicketUpdated?.(data.ticket);
              shouldContinueListening =
                !usingWsVoiceRef.current && data.step !== 'done' && data.step !== 'handover';
              isSpeakingRef.current = true;
              setOrbMode('speaking');
              if (data.step === 'done' || data.step === 'handover') {
                setStatusText(data.urgent ? 'Handed to desk staff.' : 'Request ready.');
              } else {
                setStatusText(`${agentName} is speaking…`);
              }
            } else if (evt.type === 'audio' && evt.chunk) {
              if (soundOnRef.current) {
                gotAudioChunk = true;
                setOrbMode('speaking');
                pipeline.playPcm24kChunk(evt.chunk);
              }
            } else if (evt.type === 'error') {
              throw new Error(evt.error || 'Voice turn error');
            }
          }
        }

        streamDone = true;
        if (gotTurn && !gotAudioChunk) {
          speakBrowserTts(replyText, shouldContinueListening);
        } else if (gotTurn && !pipeline.isPlayingOutput()) {
          finishTurnAudio();
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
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
      agentName,
      apiBase,
      appendLog,
      backendAvailable,
      clinic,
      onTicketUpdated,
      scheduleAutoDisconnect,
      speakNaturalResponse,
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

  const customStepRows = activeWorkflowSteps.filter((s) => s.kind === 'custom');
  const nameStep = activeWorkflowSteps.find((s) => s.kind === 'name');
  const phoneStep = activeWorkflowSteps.find((s) => s.kind === 'phone');
  const reasonStep = activeWorkflowSteps.find((s) => s.kind === 'reason');
  const slotStep = activeWorkflowSteps.find((s) => s.kind === 'slot');

  const summaryString = [
    `Hello ${clinic.clinicName} (${preset.name}), request received via ${agentName}.`,
    ticket.urgent ? 'URGENT: caller flagged high-priority situation. Please call back immediately.' : null,
    ticket.name ? `${nameStep?.label || preset.callerTerm}: ${ticket.name}` : null,
    ticket.phone ? `${phoneStep?.label || 'Mobile'}: +91 ${ticket.phone}` : null,
    ticket.reason ? `${reasonStep?.label || preset.reasonTerm}: ${ticket.reason}` : null,
    ...customStepRows
      .filter((cs) => ticket.customAnswers[cs.id])
      .map((cs) => `${cs.label}: ${ticket.customAnswers[cs.id]}`),
    ticket.slot ? `${slotStep?.label || preset.slotTerm}: ${ticket.slot}` : null,
    `Language: ${langConfirmed ? LANG_COPY[lang].label : 'Pending confirmation'}`,
  ]
    .filter(Boolean)
    .join('\n');

  const currentWorkflowStepObj =
    activeWorkflowSteps.find((s) => s.id === currentStepId) ??
    activeWorkflowSteps.find((s) => s.kind === step);

  const chips =
    !callActive || !currentWorkflowStepObj
      ? []
      : getLocalizedDefaultChips(currentWorkflowStepObj, activeIndustry, lang);

  return (
    <div className={compact ? 'space-y-4' : 'space-y-6'}>
      {!compact && (
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white border border-slate-200 rounded-xl p-5">
          <div>
            <div className="text-xs font-medium text-indigo-600">
              {preset.name} · {clinic.clinicName} · {clinic.address} · {clinic.consultFee}
            </div>
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 mt-1">
              Live Voice Test Studio
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Test {agentName} over real-time mic or typed turns in English, Hindi, and Puneri Marathi.
            </p>
          </div>

          {(onSelectIndustry || onOpenWorkflow) && (
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {onSelectIndustry && (
                <div
                  className="inline-flex items-center p-1 rounded-lg bg-slate-100 border border-slate-200"
                  role="tablist"
                  aria-label="Choose industry workflow"
                >
                  {(['dental', 'dermatologist', 'ngo'] as const).map((ind) => {
                    const selected = activeIndustry === ind;
                    return (
                      <button
                        key={ind}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => {
                          if (callActive) stopCall();
                          onSelectIndustry(ind);
                        }}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          selected
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {INDUSTRY_PRESETS[ind].name}
                      </button>
                    );
                  })}
                </div>
              )}

              {onOpenWorkflow && (
                <button
                  type="button"
                  onClick={onOpenWorkflow}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Workflow className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Edit Studio</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Main 2-column Voice Device + Front Desk Ticket */}
      <div className={compact ? 'space-y-4' : 'grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch'}>
        {/* Left: Live Voice Test Simulator */}
        <section
          aria-label="Talk to Voice Agent"
          className={`${compact ? '' : 'lg:col-span-7'} rounded-xl bg-white border border-slate-200 p-5 sm:p-6 flex flex-col justify-between`}
        >
          <div>
            {/* Device top bar */}
            <div className="flex items-center justify-between gap-2 pb-3.5 sm:pb-4 border-b border-black/[0.06]">
              <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-gradient-to-br from-[#0071E3] to-[#5856D6] text-white font-display font-semibold grid place-items-center shrink-0 shadow-[0_2px_8px_rgba(0,113,227,0.28)]">
                  {agentName.charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-[#1D1D1F] leading-tight tracking-[-0.01em] text-sm sm:text-base">{agentName}</div>
                  <div className="text-xs text-[#6E6E73] truncate">{clinic.clinicName} · {preset.name}</div>
                </div>
              </div>

              <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                <div className="flex items-center gap-1.5 sm:gap-2 text-xs font-mono text-[#1D1D1F] tabular-nums">
                  {callActive && (
                    <span className="w-2 h-2 rounded-full bg-[#FF3B30] animate-pulse" aria-hidden="true" />
                  )}
                  <span className={callActive ? 'font-medium text-[#1D1D1F]' : 'text-[#6E6E73]'}>
                    {callActive ? formatTimer(elapsedSec) : 'Ready'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSettingsOpen((v) => !v)}
                  aria-label="Voice settings"
                  aria-expanded={settingsOpen}
                  className={`p-2 rounded-full transition-colors cursor-pointer ${
                    settingsOpen
                      ? 'bg-[#0071E3] text-white'
                      : 'bg-[#F5F5F7] text-[#1D1D1F] hover:bg-[#E8E8ED]'
                  }`}
                >
                  <SlidersHorizontal className="w-4 h-4" />
                </button>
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

            {settingsOpen && (
              <div className="mt-3 rounded-2xl bg-[#F5F5F7] border border-black/[0.06] p-3.5 sm:p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#1D1D1F]">Voice settings</span>
                  <div className="flex items-center gap-2">
                    {vadThreshold !== DEFAULT_VAD_THRESHOLD && (
                      <button
                        type="button"
                        onClick={() => setVadThreshold(DEFAULT_VAD_THRESHOLD)}
                        className="text-[11px] font-medium text-[#0071E3] hover:underline cursor-pointer"
                      >
                        Reset
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSettingsOpen(false)}
                      aria-label="Close voice settings"
                      className="p-1 rounded-full text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-black/[0.06] transition-colors cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <label htmlFor="vad-threshold-slider" className="font-medium text-[#1D1D1F]">
                      Voice trigger threshold (VAD)
                    </label>
                    <span className="font-mono text-[11px] text-[#0071E3] font-medium tabular-nums">
                      {vadThreshold <= 0.004
                        ? 'Quiet room'
                        : vadThreshold <= 0.011
                          ? 'Balanced'
                          : 'Strict filter'}{' '}
                      · {vadThreshold.toFixed(3)}
                    </span>
                  </div>
                  <input
                    id="vad-threshold-slider"
                    type="range"
                    min={0.002}
                    max={0.028}
                    step={0.001}
                    value={vadThreshold}
                    onChange={(e) => setVadThreshold(Number(e.target.value))}
                    className="w-full h-1.5 bg-[#D2D2D7] rounded-full appearance-none cursor-pointer accent-[#0071E3]"
                  />
                  <div className="flex justify-between text-[11px] text-[#6E6E73]">
                    <span>More sensitive</span>
                    <span>Blocks more background noise</span>
                  </div>
                </div>
              </div>
            )}

            {/* Liquid Orb + Real-Time Mic Waveform + Status */}
            <div className="py-2 sm:py-4">
              <LiquidOrb mode={orbMode} size={160} micLevelRef={micLevelRef} />
              <MicWaveform
                mode={orbMode}
                callActive={callActive}
                micLevelRef={micLevelRef}
                sampleMic={sampleMic}
              />
              <p className="text-center text-xs sm:text-sm text-[#6E6E73] mt-1.5" aria-live="polite">
                {orbMode === 'listening' && bgNoisy
                  ? 'Listening (filtering background noise)…'
                  : statusText}
              </p>
            </div>

            {/* Live Caption */}
            <div className="min-h-[44px] sm:min-h-[60px] text-center px-2 sm:px-3" aria-live="polite">
              {caption ? (
                <>
                  <div
                    className={`text-xs font-semibold ${
                      caption.who === 'agent' ? 'text-[#0071E3]' : 'text-[#D97706]'
                    }`}
                  >
                    {caption.who === 'agent' ? agentName : 'You'}
                  </div>
                  <p className="text-base sm:text-[18px] font-medium text-[#1D1D1F] mt-0.5 leading-snug sm:leading-relaxed">
                    {caption.text}
                  </p>
                </>
              ) : (
                <p className="text-xs sm:text-sm text-[#86868B] mt-1">
                  Press Start call — {agentName} will follow your {preset.name} workflow.
                </p>
              )}
            </div>

            {/* Quick Reply Chips */}
            {chips.length > 0 && (
              <div className="flex flex-wrap justify-center gap-2 mt-3">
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
          <div className="mt-3 sm:mt-5 pt-3.5 sm:pt-4 border-t border-black/[0.06] space-y-2.5 sm:space-y-3">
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
                  onClick={() => stopCall()}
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
                  placeholder="Type answer (English, हिंदी, मराठी)…"
                  aria-label="Type your answer"
                  className="flex-1 min-w-0 rounded-full bg-[#F5F5F7] border border-black/[0.06] px-4 sm:px-5 py-2.5 text-sm text-[#1D1D1F] placeholder-[#86868B] focus:outline-none focus:bg-white focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/15"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 sm:px-5 py-2.5 rounded-full bg-[#0071E3] hover:bg-[#0077ED] text-white font-medium text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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

        {/* Right: Extracted Variables / Front Desk Ticket */}
        <aside
          aria-label="Front desk ticket"
          className={`${compact ? '' : 'lg:col-span-5'} rounded-xl bg-white text-slate-900 p-5 sm:p-6 flex flex-col justify-between border border-slate-200`}
        >
          <div>
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-black/[0.06]">
              <div>
                <h2 className="text-xl font-semibold tracking-[-0.02em] text-[#1D1D1F]">Front desk ticket</h2>
                <p className="text-xs text-[#6E6E73] mt-1 leading-relaxed">
                  {preset.ticketHeaderHint}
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
                <dt className="text-[#6E6E73]">Language</dt>
                <dd className={`col-span-2 font-semibold ${langConfirmed ? 'text-[#1D1D1F]' : 'text-[#86868B] italic font-normal'}`}>
                  {langConfirmed ? LANG_COPY[lang].label : callActive ? 'Confirming…' : 'Waiting…'}
                </dd>
              </div>
              {(nameStep || ticket.name) && (
                <div className="py-3.5 grid grid-cols-3 gap-2">
                  <dt className="text-[#6E6E73]">{nameStep?.label || preset.callerTerm}</dt>
                  <dd className={`col-span-2 font-semibold ${ticket.name ? 'text-[#1D1D1F]' : 'text-[#86868B] italic font-normal'}`}>
                    {ticket.name || 'Waiting…'}
                  </dd>
                </div>
              )}
              {(phoneStep || ticket.phone) && (
                <div className="py-3.5 grid grid-cols-3 gap-2">
                  <dt className="text-[#6E6E73]">{phoneStep?.label || 'Mobile'}</dt>
                  <dd className={`col-span-2 font-mono ${ticket.phone ? 'text-[#1D1D1F] font-semibold' : 'text-[#86868B] italic font-sans'}`}>
                    {ticket.phone ? `+91 ${ticket.phone}` : 'Waiting…'}
                  </dd>
                </div>
              )}
              {(reasonStep || ticket.reason) && (
                <div className="py-3.5 grid grid-cols-3 gap-2">
                  <dt className="text-[#6E6E73]">{reasonStep?.label || preset.reasonTerm}</dt>
                  <dd className={`col-span-2 break-words font-semibold ${ticket.reason ? 'text-[#1D1D1F]' : 'text-[#86868B] italic font-normal'}`}>
                    {ticket.reason || 'Waiting…'}
                  </dd>
                </div>
              )}
              {customStepRows.map((cs) => {
                const val = ticket.customAnswers[cs.id];
                return (
                  <div key={cs.id} className="py-3.5 grid grid-cols-3 gap-2">
                    <dt className="text-[#6E6E73]">{cs.label}</dt>
                    <dd className={`col-span-2 break-words font-semibold ${val ? 'text-[#1D1D1F]' : 'text-[#86868B] italic font-normal'}`}>
                      {val || 'Waiting…'}
                    </dd>
                  </div>
                );
              })}
              {(slotStep || ticket.slot) && (
                <div className="py-3.5 grid grid-cols-3 gap-2">
                  <dt className="text-[#6E6E73]">{slotStep?.label || preset.slotTerm}</dt>
                  <dd className={`col-span-2 font-semibold ${ticket.slot ? 'text-[#1D1D1F]' : 'text-[#86868B] italic font-normal'}`}>
                    {ticket.slot || 'Waiting…'}
                  </dd>
                </div>
              )}
              <div className="py-3.5 grid grid-cols-3 gap-2">
                <dt className="text-[#6E6E73]">Safety</dt>
                <dd className={`col-span-2 font-medium ${ticket.urgent ? 'text-[#FF3B30] font-semibold flex items-center gap-1.5' : 'text-[#1D1D1F]'}`}>
                  {ticket.urgent && <ShieldAlert className="w-4 h-4 shrink-0" />}
                  <span>
                    {ticket.urgent
                      ? 'Urgent situation flagged. Handed straight to staff.'
                      : 'No medical advice is ever given.'}
                  </span>
                </dd>
              </div>
            </dl>
          </div>

          <div className="mt-6 pt-5 border-t border-black/[0.06] space-y-3">
            <p className="text-xs text-[#6E6E73]">
              {preset.urgentNote}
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
