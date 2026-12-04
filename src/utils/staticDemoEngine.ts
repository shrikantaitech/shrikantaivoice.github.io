import type { ClinicConfig, FrontDeskTicket, LanguageCode, ReceptionistStep, VoiceTurnResult } from '../shared/types.ts';

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, 'शून्य': 0, 'जीरो': 0,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  'एक': 1, 'दो': 2, 'दोन': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाच': 5, 'छह': 6, 'छः': 6, 'सहा': 6, 'सात': 7, 'आठ': 8,
  'नौ': 9, 'नऊ': 9, 'दस': 10, 'दहा': 10, 'ग्यारह': 11, 'अकरा': 11, 'बारह': 12, 'बारा': 12,
};

const URGENT_RE =
  /(severe|unbearable|bleeding|swelling|swollen|fever|accident|emergency|broken|knocked|pus\b|can'?t breathe|cannot breathe|बहुत दर्द|तेज़? दर्द|असहनीय|खून|सूजन|बुखार|आपातकाल|इमरजेंसी|एक्सीडेंट|सांस|खूप दुखत|असह्य|रक्त|सूज|ताप|आणीबाणी|अपघात|श्वास|bahut dard|tej dard|khoon|sujan|khup dukh|rakt)/i;

const FAQ_HOURS = /(timings?|opening hours|working hours|clinic hours|when (do|are) you open|कब खुल|टाइमिंग|वेळ काय|कधी उघड|किती वाजेपर्यंत|kitti vajeparyant|vel kay|kab khul|timing kay)/i;
const FAQ_FEE = /(\bfees?\b|\bprice\b|\bcost\b|charges|कितने पैसे|फीस|शुल्क|किती पैसे|\bफी\b|kitne paise|kiti paise|charges kiti|fee kiti|fee kitni)/i;
const FAQ_ADDR = /(address|location|where are you|directions|कहाँ|पता|लोकेशन|कुठे|पत्ता|kaha hai|kuthe aahe|patta kay)/i;

const MARATHI_WORDING_RE =
  /(\bmarathi\b|\bmarathit\b|मराठी|\bmala\b|\bmaza\b|\bmazha\b|\bmazi\b|\btumhi\b|\baahe\b|\baahet\b|\bdukh(at|to|toy|ta)\b|\bdaat\b|\budya\b|\bsakali\b|\bsandhyakali\b|\bdupari\b|\bhoy\b|\bnako\b|\bkadhi\b|\bkevha\b|\bpahije\b|\bhavi\b|\bhavay\b|\bboluya\b|\bsanga\b|\bkrupaya\b|\bmadhe\b|\bmadhye\b|\bkiti\b|\bkuthe\b|मला|माझे|माझं|तुम्ही|दुखत|दुखतोय|उद्या|सकाळी|संध्याकाळी|दुपारी|होय|नाही|आहे|आहेत|कधी|केव्हा|पाहिजे|हवी|बोला|बोलूया|किती|कुठे)/i;

const HINDI_WORDING_RE =
  /(\bhindi\b|\bhindee\b|हिंदी|हिन्दी|\bmujhe\b|\bmera\b|\bmeri\b|\baap\b|\bhoon\b|\bhun\b|\bdard\b|\bdaant\b|\bsubah\b|\bshaam\b|\bdopahar\b|\bhaan\b|\bnahin\b|\bchahiye\b|\bkaro\b|\bbatao\b|\bboliye\b|\bbataiye\b|\bkripya\b|\bkitna\b|\bkitni\b|\bkitne\b|\bkab\b|\bkahan\b|\bbaje\b|\bmein\b|मुझे|मेरा|मेरी|आप|हूँ|हूं|दर्द|कल|सुबह|शाम|दोपहर|हाँ|हां|नहीं|चाहिए|बताइए|बताओ|बोलिए|कितना|कितने|कब|कहाँ|बजे)/i;

const ENGLISH_EXPLICIT_RE = /(\benglish\b|\binglish\b|अंग्रेजी|इंग्रजी|इंग्लिश)/i;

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

function fmtHourLocalized(h: number, min: number, lang: LanguageCode): string {
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const timeNum = min ? `${h12}:${min < 10 ? '0' : ''}${min}` : `${h12}`;
  if (lang === 'hi') {
    const tod = h < 12 ? 'सुबह' : h < 17 ? 'दोपहर' : 'शाम';
    return `${tod} ${timeNum} बजे`;
  }
  if (lang === 'mr') {
    const tod = h < 12 ? 'सकाळी' : h < 17 ? 'दुपारी' : 'संध्याकाळी';
    return `${tod} ${timeNum} वाजता`;
  }
  return fmtHour(h, min);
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
    s.match(/(?:my name is|name is|i am|i'm|this is|mera naam|maza naav|majhe naav|my name)\s+([^\d,.]{2,30})/i) ||
    s.match(/(?:मेरा नाम|माझे नाव|माझं नाव|नाम|नाव)\s+([^\d,.]{2,30})/);
  if (m) s = m[1];
  s = s.replace(/\s+(hai|है|आहे|ahe|hoon|हूँ|हूं)\s*$/i, '').trim().split(/\s+/).slice(0, 3).join(' ');
  return s.replace(/\b([a-z])/g, (c) => c.toUpperCase()) || 'Patient';
}

function parseSlot(raw: string, openHour: number, closeHour: number, lang: LanguageCode): string | null {
  const t = normalizeText(raw);
  let dayKey: 'today' | 'tomorrow' | 'dayafter' = 'tomorrow';
  if (/(day after|परसों|परवा|parso|parva)/.test(t)) dayKey = 'dayafter';
  else if (/(today|\baaj\b|आज|aaj)/.test(t)) dayKey = 'today';

  let period: 'morning' | 'afternoon' | 'evening' | null = null;
  if (/(morning|सुबह|सकाळी|subah|sakali)/.test(t)) period = 'morning';
  else if (/(afternoon|दोपहर|दुपारी|dopahar|dupari)/.test(t)) period = 'afternoon';
  else if (/(evening|शाम|संध्याकाळी|sham|shaam|sandhya|sandhyakali)/.test(t)) period = 'evening';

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

  if (lang === 'hi') {
    const dayHi = dayKey === 'today' ? 'आज' : dayKey === 'dayafter' ? 'परसों' : 'कल';
    return `${dayHi} ${fmtHourLocalized(hour, min, 'hi')}`;
  }
  if (lang === 'mr') {
    const dayMr = dayKey === 'today' ? 'आज' : dayKey === 'dayafter' ? 'परवा' : 'उद्या';
    return `${dayMr} ${fmtHourLocalized(hour, min, 'mr')}`;
  }
  const dayEn = dayKey === 'today' ? 'Today' : dayKey === 'dayafter' ? 'Day after tomorrow' : 'Tomorrow';
  return `${dayEn} at ${fmtHour(hour, min)}`;
}

function isYes(t: string): boolean {
  return /(\byes\b|\byeah\b|\bok(ay)?\b|\bsure\b|confirm|\bhaan\b|\bha\b|\bhoy\b|\bchalel\b|\bbarobar\b|\btheek\b|हाँ|हां|होय|\bho\b|ठीक|बरोबर|चालेल)/i.test(t);
}

function isNo(t: string): boolean {
  return /(\bno\b|nahi|nahin|naahi|nako|नहीं|नाही|नको|change|badlo|badla)/i.test(t);
}

function detectLanguageSelection(raw: string): LanguageCode | null {
  const t = raw.trim().toLowerCase();
  if (!t) return null;
  if (/(\bmarathi\b|\bmarathit\b|मराठी)/i.test(t)) return 'mr';
  if (/(\bhindi\b|\bhindee\b|हिंदी|हिन्दी)/i.test(t)) return 'hi';
  if (ENGLISH_EXPLICIT_RE.test(t)) return 'en';
  if (MARATHI_WORDING_RE.test(t)) return 'mr';
  if (HINDI_WORDING_RE.test(t)) return 'hi';
  if (
    /[a-z]{2,}/i.test(t) &&
    /\b(pain|tooth|toothache|ache|teeth|clean|cleaning|braces|checkup|appointment|book|slot|today|tomorrow|morning|evening|afternoon|fee|fees|timings|hours|open|address|location|please|need|want)\b/i.test(
      t,
    )
  ) {
    return 'en';
  }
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
  const inferredLang = detectLanguageSelection(userText);
  let activeLang: LanguageCode = inferredLang ?? params.lang;
  const norm = normalizeText(userText);
  const hoursEn = `${fmtHour(clinic.openHour)} to ${fmtHour(clinic.closeHour)}`;
  const hoursHi = `${fmtHourLocalized(clinic.openHour, 0, 'hi')} से ${fmtHourLocalized(clinic.closeHour, 0, 'hi')}`;
  const hoursMr = `${fmtHourLocalized(clinic.openHour, 0, 'mr')} ते ${fmtHourLocalized(clinic.closeHour, 0, 'mr')}`;

  const copyFor = (l: LanguageCode) =>
    ({
      en: {
        langConfirm: "Of course, let's speak in English! Tell me, what brings you in today?",
        askLanguage: "Sorry, I didn't catch that — would you prefer English, Hindi, or Marathi?",
        askName: 'Got it! And may I ask your good name?',
        askPhone: (n: string) => `Thanks, ${n}. What's your 10-digit mobile number?`,
        phoneAgain: "Could you share a 10-digit mobile number so we can reach you?",
        askSlot: `Which day and time works best for you? We're open ${hoursEn}.`,
        slotAgain: `We're open between ${hoursEn} — would Tomorrow at 11 AM work for you?`,
        confirm: (s: string) => `Great, shall I go ahead and note ${s} for you?`,
        done: (n: string, s: string) => `All set, ${n}! I've noted ${s} at ${clinic.clinicName}.`,
        urgent: `Oh, I'm sorry you're in discomfort. Please call ${clinic.clinicPhone} right away or visit the nearest hospital if it's urgent.`,
        retry: 'Just a quick yes or no — should I confirm that slot?',
        faqHours: `We are open ${hoursEn}.`,
        faqFee: `The consultation fee is ${clinic.consultFee}.`,
        faqAddr: `We are located at ${clinic.address}.`,
      },
      hi: {
        langConfirm: 'जी बिल्कुल, हम हिंदी में बात करते हैं। बताइए, आज क्या तकलीफ़ है या किसलिए आना चाहते हैं?',
        askLanguage: 'माफ़ कीजिए, आप किस भाषा में बात करना चाहेंगे — English, हिंदी, या मराठी?',
        askName: 'जी ठीक है। आपका शुभ नाम बता देंगे?',
        askPhone: (n: string) => `शुक्रिया ${n} जी। आपका 10 अंकों का मोबाइल नंबर मिल जाएगा?`,
        phoneAgain: 'कृपया सही 10 अंकों का मोबाइल नंबर बता दीजिए।',
        askSlot: `किस दिन और किस टाइम आना सही रहेगा? हमारा क्लिनिक ${hoursHi} तक खुला रहता है।`,
        slotAgain: `क्लिनिक ${hoursHi} तक खुला है — क्या कल सुबह 11 बजे का टाइम ठीक रहेगा?`,
        confirm: (s: string) => `तो ${s} का स्लॉट पक्का कर दूँ?`,
        done: (n: string, s: string) => `हो गया ${n} जी! मैंने ${clinic.clinicName} के लिए ${s} नोट कर लिया है।`,
        urgent: `सुनकर बहुत दुख हुआ। कृपया देर न करें, अभी ${clinic.clinicPhone} पर कॉल करें या नज़दीकी अस्पताल जाएं।`,
        retry: 'बस हाँ या नहीं बता दीजिए, क्या यह टाइम पक्का कर दूँ?',
        faqHours: `हमारा क्लिनिक ${hoursHi} तक खुला रहता है।`,
        faqFee: `कंसल्टेशन फीस ${clinic.consultFee} है।`,
        faqAddr: `हमारा पता है: ${clinic.address}।`,
      },
      mr: {
        langConfirm: 'हो नक्की, आपण मराठीत बोलूया! सांगा, आज दातांचा काय त्रास होतोय किंवा कशासाठी अपॉइंटमेंट हवीय?',
        askLanguage: 'माफ करा, नीट ऐकू आलं नाही — English, हिंदी की मराठी, कोणत्या भाषेत बोलूया?',
        askName: 'बरं चालेल. तुमचं पूर्ण नाव सांगाल का?',
        askPhone: (n: string) => `धन्यवाद ${n}. तुमचा १० अंकी मोबाइल नंबर मिळेल का?`,
        phoneAgain: 'कृपया बरोबर १० अंकी मोबाइल नंबर सांगा म्हणजे संपर्क करता येईल.',
        askSlot: `तुम्हाला कोणत्या दिवशी आणि किती वाजता यायला जमेल? क्लिनिक ${hoursMr} चालू असतं.`,
        slotAgain: `आम्ही ${hoursMr} उघडे असतो — उद्या सकाळी ११ ची वेळ तुम्हाला जमेल का?`,
        confirm: (s: string) => `मग ${s} ची वेळ पक्की करू का?`,
        done: (n: string, s: string) => `झालं बघा ${n}! मी ${clinic.clinicName} साठी ${s} नोंदवलं आहे.`,
        urgent: `अरेरे, तुम्हाला खूप त्रास होतोय वाटतं. कृपया लगेच ${clinic.clinicPhone} वर कॉल करा किंवा जवळच्या रुग्णालयात जा.`,
        retry: 'फक्त हो किंवा नाही सांगा — ही वेळ पक्की करू का?',
        faqHours: `आमचं क्लिनिक ${hoursMr} चालू असतं.`,
        faqFee: `तपासणी फी ${clinic.consultFee} आहे.`,
        faqAddr: `आमचा पत्ता आहे: ${clinic.address}.`,
      },
    })[l];

  let replyText = '';
  let nextStep: ReceptionistStep = step;
  let urgent = false;
  const extracted = { ...currentTicket, confirmed: false };

  if (URGENT_RE.test(userText) || URGENT_RE.test(norm)) {
    urgent = true;
    extracted.reason = extracted.reason || userText.slice(0, 120);
    nextStep = 'handover';
    replyText = copyFor(activeLang).urgent;
  } else if (step === 'language') {
    if (inferredLang) {
      activeLang = inferredLang;
      nextStep = 'reason';
      replyText = copyFor(activeLang).langConfirm;
    } else {
      nextStep = 'language';
      replyText = copyFor(activeLang).askLanguage;
    }
  } else if (step !== 'phone' && !/\d{6,}/.test(norm) && (FAQ_HOURS.test(userText) || FAQ_FEE.test(userText) || FAQ_ADDR.test(userText))) {
    if (FAQ_HOURS.test(userText)) replyText = copyFor(activeLang).faqHours;
    else if (FAQ_FEE.test(userText)) replyText = copyFor(activeLang).faqFee;
    else replyText = copyFor(activeLang).faqAddr;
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
    const s = parseSlot(userText, clinic.openHour, clinic.closeHour, activeLang);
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
