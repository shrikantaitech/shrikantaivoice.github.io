import type { ClinicConfig, FrontDeskTicket, LanguageCode, ReceptionistStep, VoiceTurnResult } from '../shared/types.ts';

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, 'शून्य': 0, 'जीरो': 0,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  'एक': 1, 'दो': 2, 'दोन': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाच': 5, 'छह': 6, 'छः': 6, 'सहा': 6, 'सात': 7, 'आठ': 8,
  'नौ': 9, 'नऊ': 9, 'दस': 10, 'दहा': 10, 'ग्यारह': 11, 'अकरा': 11, 'बारह': 12, 'बारा': 12,
};

const URGENT_RE =
  /(severe|unbearable|bleeding|swelling|swollen|fever|accident|emergency|broken|knocked|pus\b|can'?t breathe|cannot breathe|बहुत दर्द|तेज़? दर्द|असहनीय|खून|सूजन|बुखार|आपातकाल|इमरजेंसी|एक्सीडेंट|सांस|खूप दुखत|असह्य|रक्त|सूज|ताप|आणीबाणी|अपघात|श्वास|bahut dard|tej dard|khoon|sujan|khup dukh|rakt)/i;

const FAQ_HOURS = /(timings?|opening hours|working hours|clinic hours|when (do|are) you open|कब खुल|टाइमिंग|वेळ काय|कधी उघड)/i;
const FAQ_FEE = /(\bfees?\b|\bprice\b|\bcost\b|charges|कितने पैसे|फीस|शुल्क|किती पैसे|\bफी\b)/i;
const FAQ_ADDR = /(address|location|where are you|directions|कहाँ|पता|लोकेशन|कुठे|पत्ता)/i;

function normalizeText(s: string): string {
  const dev = '०१२३४५६७८९';
  return s
    .toLowerCase()
    .replace(/[०-९]/g, (d) => String(dev.indexOf(d)))
    .split(/\s+/)
    .map((w) => (Object.prototype.hasOwnProperty.call(NUMBER_WORDS, w) ? String(NUMBER_WORDS[w]) : w))
    .join(' ');
}

function fmtHour(h: number, min = 0): string {
  const ap = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return min ? `${h12}:${min < 10 ? '0' : ''}${min} ${ap}` : `${h12} ${ap}`;
}

function extractPhone(raw: string): string | null {
  let digits = normalizeText(raw).replace(/\D/g, '');
  if (digits.length >= 12 && digits.startsWith('91')) digits = digits.slice(-10);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

function extractName(raw: string): string {
  let s = raw.trim();
  const m =
    s.match(/(?:my name is|name is|i am|i'm|this is|mera naam|my name)\s+([^\d,.]{2,30})/i) ||
    s.match(/(?:मेरा नाम|माझे नाव|नाम|नाव)\s+([^\d,.]{2,30})/);
  if (m) s = m[1];
  s = s.replace(/\s+(hai|है|आहे|ahe|hoon|हूँ|हूं)\s*$/i, '').trim().split(/\s+/).slice(0, 3).join(' ');
  return s.replace(/\b([a-z])/g, (c) => c.toUpperCase()) || 'Patient';
}

function parseSlot(raw: string, openHour: number, closeHour: number): string | null {
  const t = normalizeText(raw);
  let day = 'Tomorrow';
  if (/(day after|परसों|परवा|parso|parva)/.test(t)) day = 'Day after tomorrow';
  else if (/(today|\baaj\b|आज|aaj)/.test(t)) day = 'Today';

  let period: 'morning' | 'afternoon' | 'evening' | null = null;
  if (/(morning|सुबह|सकाळी|subah|sakali)/.test(t)) period = 'morning';
  else if (/(afternoon|दोपहर|दुपारी|dopahar|dupari)/.test(t)) period = 'afternoon';
  else if (/(evening|शाम|संध्याकाळी|sham|sandhya)/.test(t)) period = 'evening';

  let hour: number | null = null;
  let min = 0;
  const m = t.match(/(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?/i);
  if (m) {
    hour = Number(m[1]);
    min = m[2] ? Number(m[2]) : 0;
    const ap = m[3] ? m[3][0].toLowerCase() : '';
    if (ap === 'p' && hour < 12) hour += 12;
    else if (ap === 'a' && hour === 12) hour = 0;
    else if (!ap) {
      if ((period === 'evening' || period === 'afternoon') && hour < 12) hour += 12;
      else if (!period && hour >= 1 && hour <= 8) hour += 12;
    }
  } else if (period) {
    hour = { morning: Math.max(openHour, 11), afternoon: 15, evening: Math.min(closeHour - 1, 18) }[period];
  }
  if (hour === null || min > 59 || hour < openHour || hour >= closeHour) return null;
  return `${day} at ${fmtHour(hour, min)}`;
}

function isYes(t: string): boolean {
  return /(\byes\b|\byeah\b|\bok(ay)?\b|\bsure\b|confirm|\bhaan\b|\bha\b|हाँ|हां|होय|\bho\b|ठीक|बरोबर|चालेल)/i.test(t);
}

function isNo(t: string): boolean {
  return /(\bno\b|nahi|nahin|नहीं|नाही|नको|change)/i.test(t);
}

function detectLanguageSelection(raw: string): LanguageCode | null {
  const t = raw.trim().toLowerCase();
  if (!t) return null;
  if (/(\bmarathi\b|मराठी)/i.test(t)) return 'mr';
  if (/(\bhindi\b|\bhindee\b|हिंदी|हिन्दी)/i.test(t)) return 'hi';
  if (/(\benglish\b|\binglish\b|अंग्रेजी|इंग्रजी|इंग्लिश)/i.test(t)) return 'en';
  if (/(मला|माझे|माझं|तुम्ही|दुखत|दुखतोय|उद्या|सकाळी|होय|आहेत|कधी)/.test(t)) return 'mr';
  if (/(मुझे|मेरा|मेरी|आप|हूँ|हूं|दर्द|कल|सुबह|हाँ|नहीं|चाहिए)/.test(t)) return 'hi';
  return null;
}

export function runStaticClinicTurn(params: {
  sessionId: string;
  lang: LanguageCode;
  step: ReceptionistStep;
  userText: string;
  clinic: ClinicConfig;
  currentTicket: { name?: string; phone?: string; reason?: string; slotText?: string };
}): VoiceTurnResult {
  const t0 = performance.now();
  const { step, userText, clinic, currentTicket } = params;
  let activeLang: LanguageCode = params.lang;
  const norm = normalizeText(userText);
  const hours = `${fmtHour(clinic.openHour)} to ${fmtHour(clinic.closeHour)}`;

  const copyFor = (l: LanguageCode) =>
    ({
      en: {
        langConfirm: 'Thank you! We will continue in English. How can I help you today?',
        askLanguage: 'Please confirm your preferred language: English, Hindi, or Marathi.',
        askName: 'Sure, I can help with that. May I have your name, please?',
        askPhone: (n: string) => `Thank you, ${n}. What is your 10-digit mobile number?`,
        phoneAgain: 'Please share a valid 10-digit Indian mobile number.',
        askSlot: `Which day and time would you prefer? We are open ${hours}.`,
        slotAgain: `Sorry, we are open ${hours}. Please pick a day and time like Tomorrow 11 AM.`,
        confirm: (s: string) => `Shall I request ${s} for you?`,
        done: (n: string, s: string) => `Done, ${n}. I have noted ${s} for ${clinic.clinicName}.`,
        urgent: `I am sorry you are in discomfort. I cannot give medical advice, so please call ${clinic.clinicPhone} immediately or visit the nearest hospital.`,
        retry: 'Sorry, could you please say yes or no?',
      },
      hi: {
        langConfirm: 'धन्यवाद! हम हिंदी में बात करेंगे। बताइए, मैं आपकी क्या मदद कर सकती हूँ?',
        askLanguage: 'कृपया अपनी भाषा चुनें: English, हिंदी, या मराठी।',
        askName: 'ज़रूर, मैं मदद करूँगी। कृपया अपना नाम बताइए।',
        askPhone: (n: string) => `धन्यवाद ${n}। आपका 10 अंकों का मोबाइल नंबर क्या है?`,
        phoneAgain: 'कृपया सही 10 अंकों का मोबाइल नंबर बताइए।',
        askSlot: `आप किस दिन और समय आना चाहेंगे? हम ${hours} खुले हैं।`,
        slotAgain: `माफ़ कीजिए, हम ${hours} खुले हैं। कृपया कल सुबह 11 बजे जैसा समय चुनें।`,
        confirm: (s: string) => `क्या मैं ${s} के लिए अनुरोध दर्ज कर दूँ?`,
        done: (n: string, s: string) => `हो गया ${n}। मैंने ${s} नोट कर लिया है।`,
        urgent: `आपको तकलीफ़ हो रही है, इसका मुझे खेद है। कृपया अभी ${clinic.clinicPhone} पर कॉल करें या नज़दीकी अस्पताल जाइए।`,
        retry: 'कृपया हाँ या नहीं में बताइए।',
      },
      mr: {
        langConfirm: 'धन्यवाद! आपण मराठीतून बोलूया. सांगा, मी तुम्हाला कशी मदत करू शकते?',
        askLanguage: 'कृपया तुमची भाषा निवडा: English, हिंदी, किंवा मराठी.',
        askName: 'नक्कीच, मी मदत करते. कृपया तुमचे नाव सांगा.',
        askPhone: (n: string) => `धन्यवाद ${n}. तुमचा 10 अंकी मोबाइल नंबर काय आहे?`,
        phoneAgain: 'कृपया अचूक 10 अंकी मोबाइल नंबर सांगा.',
        askSlot: `तुम्हाला कोणत्या दिवशी आणि वेळी यायला आवडेल? आम्ही ${hours} उघडे असतो.`,
        slotAgain: `माफ करा, आम्ही ${hours} उघडे असतो. कृपया उद्या सकाळी 11 वाजता अशी वेळ सांगा.`,
        confirm: (s: string) => `मी ${s} साठी विनंती नोंदवू का?`,
        done: (n: string, s: string) => `झाले ${n}. मी ${s} नोंदवले आहे.`,
        urgent: `तुम्हाला त्रास होत आहे, याबद्दल मला खेद आहे. कृपया आत्ता ${clinic.clinicPhone} वर कॉल करा किंवा जवळच्या रुग्णालयात जा.`,
        retry: 'कृपया होय किंवा नाही सांगा.',
      },
    })[l];

  let replyText = '';
  let nextStep: ReceptionistStep = step;
  let urgent = false;
  const extracted = { ...currentTicket, confirmed: false };

  if (URGENT_RE.test(userText) || URGENT_RE.test(norm)) {
    const inferredLang = detectLanguageSelection(userText);
    if (inferredLang) activeLang = inferredLang;
    urgent = true;
    extracted.reason = extracted.reason || userText.slice(0, 120);
    nextStep = 'handover';
    replyText = copyFor(activeLang).urgent;
  } else if (step === 'language') {
    const chosen = detectLanguageSelection(userText);
    if (chosen) {
      activeLang = chosen;
      nextStep = 'reason';
      replyText = copyFor(activeLang).langConfirm;
    } else {
      nextStep = 'language';
      replyText = copyFor(activeLang).askLanguage;
    }
  } else if (step !== 'phone' && !/\d/.test(norm) && (FAQ_HOURS.test(userText) || FAQ_FEE.test(userText) || FAQ_ADDR.test(userText))) {
    if (FAQ_HOURS.test(userText)) replyText = `We are open ${hours}.`;
    else if (FAQ_FEE.test(userText)) replyText = `The consultation fee is ${clinic.consultFee}.`;
    else replyText = `We are located at ${clinic.address}.`;
  } else if (step === 'reason') {
    extracted.reason = userText.slice(0, 120);
    nextStep = 'name';
    replyText = copyFor(activeLang).askName;
  } else if (step === 'name') {
    extracted.name = extractName(userText);
    nextStep = 'phone';
    replyText = copyFor(activeLang).askPhone(extracted.name);
  } else if (step === 'phone') {
    const p = extractPhone(userText);
    if (!p) {
      replyText = copyFor(activeLang).phoneAgain;
    } else {
      extracted.phone = p;
      nextStep = 'slot';
      replyText = copyFor(activeLang).askSlot;
    }
  } else if (step === 'slot') {
    const s = parseSlot(userText, clinic.openHour, clinic.closeHour);
    if (!s) {
      replyText = copyFor(activeLang).slotAgain;
    } else {
      extracted.slotText = s;
      nextStep = 'confirm';
      replyText = copyFor(activeLang).confirm(s);
    }
  } else if (step === 'confirm') {
    if (isNo(norm)) {
      nextStep = 'slot';
      replyText = copyFor(activeLang).slotAgain;
    } else if (isYes(norm)) {
      extracted.confirmed = true;
      nextStep = 'done';
      replyText = copyFor(activeLang).done(extracted.name || 'Patient', extracted.slotText || 'your slot');
    } else {
      replyText = copyFor(activeLang).retry;
    }
  }

  const latencyMs = Math.max(4, Math.round(performance.now() - t0));
  const now = new Date().toISOString();
  const ticket: FrontDeskTicket = {
    id: params.sessionId,
    clinicId: clinic.clinicId,
    clinicName: clinic.clinicName,
    language: activeLang,
    patientName: extracted.name || '',
    mobile: extracted.phone || '',
    reason: extracted.reason || '',
    preferredSlot: extracted.slotText || '',
    urgent,
    status: urgent ? 'escalated' : extracted.confirmed ? 'confirmed' : 'in_progress',
    deliveryChannel: 'in_app',
    latencyMs,
    createdAt: now,
    updatedAt: now,
  };

  return {
    replyText,
    step: nextStep,
    urgent,
    extracted,
    latencyMs,
    ttfbMs: latencyMs,
    engine: 'safety-guardrail',
    ticket,
  };
}
