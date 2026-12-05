import {
  findNextPendingStep,
  getActiveWorkflowSteps,
  getEffectiveWorkflow,
  getPresetMeta,
} from '../shared/industryWorkflows.ts';
import type {
  ClinicConfig,
  FrontDeskTicket,
  IndustryId,
  LanguageCode,
  ReceptionistStep,
  VoiceTurnResult,
  WorkflowStepConfig,
} from '../shared/types.ts';

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, 'शून्य': 0, 'जीरो': 0,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  'एक': 1, 'दो': 2, 'दोन': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाच': 5, 'छह': 6, 'छः': 6, 'सहा': 6, 'सात': 7, 'आठ': 8,
  'नौ': 9, 'नऊ': 9, 'दस': 10, 'दहा': 10, 'ग्यारह': 11, 'अकरा': 11, 'बारह': 12, 'बारा': 12,
};

const URGENT_RE =
  /(severe|unbearable|bleeding|swelling|swollen|fever|accident|emergency|broken|knocked|pus\b|blisters?|allergic reaction|anaphylaxis|burn|medical crisis|child safety|abuse|flood|homeless|starving|can'?t breathe|cannot breathe|बहुत दर्द|तेज़? दर्द|असहनीय|खून|सूजन|बुखार|आपातकाल|इमरजेंसी|एक्सीडेंट|सांस|खूप दुखत|असह्य|रक्त|सूज|ताप|आणीबाणी|अपघात|श्वास|पुरळ|जळजळ|bahut dard|tej dard|khoon|sujan|khup dukh|rakt)/i;

const FAQ_HOURS = /(timings?|opening hours|working hours|clinic hours|sunday|weekend|when (do|are) you open|कब खुल|रविवार|संडे|टाइमिंग|वेळ काय|रविवारी|कधी उघड|किती वाजेपर्यंत|kitti vajeparyant|vel kay|kab khul|timing kay)/i;
const FAQ_FEE = /(\bfees?\b|\bprice\b|\bcost\b|charges|80g|tax|kitna kharch|kiti kharch|कितने पैसे|फीस|शुल्क|किती पैसे|किती फी|\bफी\b|kitne paise|kiti paise|charges kiti|fee kiti|fee kitni)/i;
const FAQ_ADDR = /(address|location|where are you|directions|parking|कहाँ|पता|लोकेशन|पार्किंग|कुठे|पत्ता|kaha hai|kuthe aahe|patta kay)/i;
const FAQ_SERVICES = /(root canal|rct|cleaning|scaling|whitening|braces|aligner|implant|cavity|filling|extract|wisdom|x-?ray|kids|pediatric|treatment|services|acne|pimple|hair|prp|laser|pigmentation|melasma|eczema|allergy|donate|donation|volunteer|ngo|program|csr|relief|सफाई|रूट कनाल|ब्रेसेस|दात काढणे|स्वच्छता|तपासणी|मुंहासे|बाल|दान|स्वयंसेवक|karta ka|karte hain)/i;
const FAQ_DOCTOR = /(doctor|dentist|dermatologist|skin specialist|coordinator|who is|dr\.?|डॉक्टर|कौन हैं|कोण आहे)/i;
const FAQ_PAYMENT = /(upi|gpay|phonepe|card|cash|online|paytm|पेमेंट|ऑनलाइन|कार्ड)/i;
const GREETING_ONLY_RE = /^(hi+|hello+|hey+|namaste|namaskar|नमस्ते|नमस्कार|हॅलो|हेलो|kasa ahes|kashi ahes|kaise ho|how are you|good morning|good afternoon|good evening)[!?. ]*$/i;
const WHO_RE = /(who are you|tum kon|aap kaun|तुम्ही कोण|आप कौन|तुमचं नाव|आपका नाम)/i;
const THANKS_RE = /(\bthank|\bdhanyawad|\bshukriya|\bbye\b|धन्यवाद|आभार|शुक्रिया)/i;

const MARATHI_WORDING_RE =
  /(\bmarathi\b|\bmarathit\b|मराठी|\bmala\b|\bmaza\b|\bmazha\b|\bmazi\b|\btumhi\b|\baahe\b|\baahet\b|\bdukh(at|to|toy|ta)\b|\bdaat\b|\budya\b|\bsakali\b|\bsandhyakali\b|\bdupari\b|\bhoy\b|\bnako\b|\bkadhi\b|\bkevha\b|\bpahije\b|\bhavi\b|\bhavay\b|\bboluya\b|\bsanga\b|\bkrupaya\b|\bmadhe\b|\bmadhye\b|\bkiti\b|\bkuthe\b|\bkay\b|\bchalel\b|\bkashi\b|\bkasa\b|\bahes\b|\byaychay\b|\bkaraychay\b|मला|माझे|माझं|तुम्ही|दुखत|दुखतोय|उद्या|सकाळी|संध्याकाळी|दुपारी|होय|नाही|आहे|आहेत|कधी|केव्हा|पाहिजे|हवी|बोला|बोलूया|किती|कुठे|काय|चालेल|कशी|कसा|आहेस|करायचंय|यायचंय|देणगी|स्वयंसेवक|त्वचा|केस)/i;

const HINDI_WORDING_RE =
  /(\bhindi\b|\bhindee\b|हिंदी|हिन्दी|\bmujhe\b|\bmera\b|\bmeri\b|\baap\b|\bhoon\b|\bhun\b|\bdard\b|\bdaant\b|\bsubah\b|\bshaam\b|\bdopahar\b|\bhaan\b|\bnahin\b|\bchahiye\b|\bkaro\b|\bbatao\b|\bboliye\b|\bbataiye\b|\bkripya\b|\bkitna\b|\bkitni\b|\bkitne\b|\bkab\b|\bkahan\b|\bbaje\b|\bmein\b|\bkaise\b|\bkya\b|\bchalta\b|मुझे|मेरा|मेरी|आप|हूँ|हूं|दर्द|कल|सुबह|शाम|दोपहर|हाँ|हां|नहीं|चाहिए|बताइए|बताओ|बोलिए|कितना|कितने|कब|कहाँ|बजे|कैसे|क्या|दान|स्वयंसेवक|त्वचा|बाल)/i;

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
  return s.replace(/\b([a-z])/g, (c) => c.toUpperCase()) || 'Caller';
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
  return /(?:\byes\b|\byeah\b|\byep\b|\byup\b|\bok(?:ay)?\b|\bsure\b|\bconfirm(?:ed)?\b|\bdone\b|\bfix\b|\bbook\b|\bhaan\b|\bhaa\b|\bha\b|\bji\b|\bhoy\b|\bho\b|\bchalel\b|\bchalega\b|\bbarobar\b|\btheek\b|\bthik\b|\bnakki\b|\bpakka\b|\bkarun\s*taka?\b|\bkrun\s*taka?\b|\bkar\s*do\b|\bkardo\b|\bkara\b|\bkra\b|(?:^|[\s,।.!?])(?:होय|हो|हाँ|हां|जी|ठीक|बरोबर|चालेल|नक्की|पक्कं|पक्का|करा|करो|डन|ओके|कन्फर्म|फिक्स)(?=$|[\s,।.!?])|करून टाका|करून टाक|करून द्या|बुक करा|कर दो|बुक कर दो|पक्का कर दो)/i.test(
    t,
  );
}

function isNo(t: string): boolean {
  return /(?:\bno\b|\bnahi\b|\bnahin\b|\bnaahi\b|\bnako\b|\bnaka\b|\bmat\b|\bchange\b|\bbadlo\b|\bbadla\b|\bcancel\b|\bdusri\b|\bdusra\b|(?:^|[\s,।.!?])(?:नाही|नहीं|नको|नका|मत|कॅन्सल|बदला|बदलो|दुसरी|दूसरी)(?=$|[\s,।.!?])|वेळ बदला|टाइम बदलो)/i.test(
    t,
  );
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
    /\b(pain|tooth|toothache|ache|teeth|clean|cleaning|braces|root|canal|cavity|checkup|skin|acne|pimple|hair|rash|allergy|pigmentation|laser|dermatologist|donate|donation|volunteer|ngo|charity|relief|csr|fund|education|appointment|book|slot|today|tomorrow|morning|evening|afternoon|fee|fees|cost|price|timings|hours|open|sunday|address|location|doctor|please|need|want|how|what|when|where|who|can|do)\b/i.test(
      t,
    )
  ) {
    return 'en';
  }
  return null;
}

function isPureLangChoice(raw: string): LanguageCode | null {
  const chosen = detectLanguageSelection(raw);
  if (!chosen) return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\b(ok|okay|yes|please|ji|ha|haan|hoy|speak|talk|in|bola|boluya|karo|mein|madhe|language|prefer)\b/gi, ' ')
    .replace(/(मराठीत|हिंदीत|इंग्रजीत|जी|होय|हो|कृपया|बोला|बोलूया|बात|करें|करते|हैं|मध्ये|में)/g, ' ')
    .replace(/(\benglish\b|\bhindi\b|\bmarathi\b|\bmarathit\b|इंग्लिश|इंग्रजी|हिंदी|हिन्दी|मराठी)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length <= 3 ? chosen : null;
}

function hasUrgentKeyword(text: string, norm: string, keywords: string[]): boolean {
  if (URGENT_RE.test(text) || URGENT_RE.test(norm)) return true;
  const lower = text.toLowerCase();
  const normLower = norm.toLowerCase();
  return keywords.some((k) => {
    const clean = k.trim().toLowerCase();
    return clean.length >= 3 && (lower.includes(clean) || normLower.includes(clean));
  });
}

function promptForWorkflowStep(
  stepObj: WorkflowStepConfig,
  lang: LanguageCode,
  industry: IndustryId,
  clinic: ClinicConfig,
  collected: { name?: string; slotText?: string },
): string {
  const hoursEn = `${fmtHour(clinic.openHour)} to ${fmtHour(clinic.closeHour)}`;
  const hoursHi = `${fmtHourLocalized(clinic.openHour, 0, 'hi')} से ${fmtHourLocalized(clinic.closeHour, 0, 'hi')}`;
  const hoursMr = `${fmtHourLocalized(clinic.openHour, 0, 'mr')} ते ${fmtHourLocalized(clinic.closeHour, 0, 'mr')}`;

  if (stepObj.kind === 'custom') {
    if (stepObj.id === 'custom_duration') {
      if (lang === 'hi') return 'यह समस्या कितने समय से है और क्या आप अभी कोई क्रीम या दवा इस्तेमाल कर रहे हैं?';
      if (lang === 'mr') return 'हा त्रास कधीपासून आहे आणि तुम्ही सध्या कोणती क्रीम किंवा औषध वापरत आहात का?';
      return stepObj.promptHint;
    }
    if (stepObj.id === 'custom_cause') {
      if (lang === 'hi') return 'आप किस कार्यक्रम से जुड़ना चाहेंगे — बाल शिक्षा, हेल्थ कैंप, महिला सशक्तिकरण या राहत कार्य?';
      if (lang === 'mr') return 'तुम्ही कोणत्या उपक्रमाशी जोडू इच्छिता — बाल शिक्षण, आरोग्य शिबीर, महिला सक्षमीकरण की आपत्कालीन मदत?';
      return stepObj.promptHint;
    }
    if (lang === 'hi') return `कृपया बताइए: ${stepObj.label}?`;
    if (lang === 'mr') return `कृपया सांगा: ${stepObj.label}?`;
    return stepObj.promptHint || `Could you share ${stepObj.label}?`;
  }

  if (stepObj.kind === 'reason') {
    if (industry === 'dermatologist') {
      if (lang === 'hi') return 'जी बताइए, त्वचा या बालों से जुड़ी क्या समस्या है?';
      if (lang === 'mr') return 'सांगा ना, त्वचा किंवा केसांची काय तक्रार आहे?';
      return 'Could you tell me what skin or hair concern brings you in?';
    }
    if (industry === 'ngo') {
      if (lang === 'hi') return 'जी बताइए, आप दान, वॉलंटियरिंग या किसी मदद के लिए जुड़ना चाहते हैं?';
      if (lang === 'mr') return 'सांगा ना, देणगी, स्वयंसेवक काम किंवा मदतीबद्दल काय माहिती हवीय?';
      return 'How would you like to connect — donating, volunteering, or seeking support?';
    }
    if (lang === 'hi') return 'जी बताइए, आज मैं आपकी क्या मदद कर सकती हूँ?';
    if (lang === 'mr') return 'सांगा ना, आज दातांचा काही त्रास आहे की अपॉइंटमेंट हवीय?';
    return 'Tell me, what dental concern can I help you with today?';
  }

  if (stepObj.kind === 'name') {
    if (lang === 'hi') return 'जी ठीक है! आपका शुभ नाम बता देंगे?';
    if (lang === 'mr') return 'बरं चालेल! तुमचं नाव सांगाल का?';
    return 'Got it! And may I ask your good name?';
  }

  if (stepObj.kind === 'phone') {
    const n = collected.name ? ` ${collected.name}` : '';
    if (lang === 'hi') return `शुक्रिया${n ? `${n} जी` : ''}। आपका १० अंकों का मोबाइल नंबर बता दीजिए।`;
    if (lang === 'mr') return `छान${n}! आता तुमचा दहा अंकी मोबाइल नंबर सांगा म्हणजे नोंद करून घेते.`;
    return `Thanks${n ? `, ${collected.name}` : ''}. What is your 10-digit mobile number?`;
  }

  if (stepObj.kind === 'slot') {
    if (industry === 'ngo') {
      if (lang === 'hi') return `हमारी टीम किस दिन और कितने बजे आपसे संपर्क करे? (${hoursHi})`;
      if (lang === 'mr') return `आमच्या टीमने कोणत्या दिवशी आणि किती वाजता कॉल करावा? (${hoursMr})`;
      return `Which day and time works best for our coordinator callback or visit? (${hoursEn})`;
    }
    if (lang === 'hi') return `किस दिन और कितने बजे आना सही रहेगा? हम ${hoursHi} तक खुले रहते हैं।`;
    if (lang === 'mr') return `कोणत्या दिवशी आणि किती वाजता यायला जमेल? आम्ही ${hoursMr} चालू असतो.`;
    return `Which day and time works best for you? We are open ${hoursEn}.`;
  }

  if (stepObj.kind === 'confirm') {
    const s = collected.slotText || (lang === 'mr' ? 'ही माहिती' : lang === 'hi' ? 'यह अनुरोध' : 'these details');
    if (lang === 'hi') return `तो ${s} पक्का कर दूँ?`;
    if (lang === 'mr') return `मग ${s} चं बुकिंग पक्कं करू का?`;
    return `Great, shall I go ahead and confirm ${s} for you?`;
  }

  return stepObj.promptHint;
}

export function runStaticClinicTurn(params: {
  sessionId: string;
  lang: LanguageCode;
  step: ReceptionistStep;
  currentStepId?: string;
  userText: string;
  clinic: ClinicConfig;
  currentTicket: {
    name?: string;
    phone?: string;
    reason?: string;
    slotText?: string;
    customAnswers?: Record<string, string>;
  };
}): VoiceTurnResult {
  const t0 = performance.now();
  const { step, currentStepId, userText, clinic, currentTicket } = params;
  const industry: IndustryId = clinic.industry ?? 'dental';
  const workflow = getEffectiveWorkflow(clinic);
  const preset = getPresetMeta(industry);
  const agentName = workflow.agentName?.trim() || 'Aditi';
  const activeSteps = getActiveWorkflowSteps(workflow);

  const inferredLang = detectLanguageSelection(userText);
  let activeLang: LanguageCode = inferredLang ?? params.lang;
  const norm = normalizeText(userText);

  const hoursEn = `${fmtHour(clinic.openHour)} to ${fmtHour(clinic.closeHour)}`;
  const hoursHi = `${fmtHourLocalized(clinic.openHour, 0, 'hi')} से ${fmtHourLocalized(clinic.closeHour, 0, 'hi')}`;
  const hoursMr = `${fmtHourLocalized(clinic.openHour, 0, 'mr')} ते ${fmtHourLocalized(clinic.closeHour, 0, 'mr')}`;

  const copyFor = (l: LanguageCode) =>
    ({
      en: {
        askLanguage: "Sorry, I didn't catch that — would you prefer English, Hindi, or Marathi?",
        phoneAgain: 'Could you share a valid 10-digit mobile number so our desk can reach you?',
        slotAgain: `We are available between ${hoursEn} — would Tomorrow at 11 AM work for you?`,
        done: (n: string, s: string) =>
          `${
            industry === 'ngo'
              ? `Thank you${n ? `, ${n}` : ''}! I've logged your request${s ? ` for ${s}` : ''} at ${clinic.clinicName}.`
              : `All set${n ? `, ${n}` : ''}! I've noted${s ? ` ${s}` : ' your visit'} at ${clinic.clinicName}.`
          }${workflow.closingNote ? ` ${workflow.closingNote}` : ''}`,
        urgent: workflow.escalationMessage
          ? workflow.escalationMessage.replace(/\{phone\}/gi, clinic.clinicPhone)
          : `Please call ${clinic.clinicPhone} right away or visit emergency care immediately.`,
        retry: 'Just a quick yes or no — should I confirm this request?',
        faqHours: `We are open daily from ${hoursEn}, including weekends by prior request.`,
        faqFee:
          industry === 'ngo'
            ? `${clinic.clinicName} is ${clinic.consultFee}. Would you like our team to share donation or volunteer details?`
            : `The consultation fee is ${clinic.consultFee}. Any procedure charges are shared clearly after evaluation.`,
        faqAddr: `We are located at ${clinic.address}.`,
        faqServices: `${workflow.servicesSummary} Would you like me to note a request for you?`,
        faqDoctor:
          industry === 'ngo'
            ? `Our NGO coordinators are available ${hoursEn}. Shall I schedule a callback?`
            : `Our specialists are available ${hoursEn}. Shall I book a consultation slot for you?`,
        faqPay: `Yes, we accept UPI, GPay, PhonePe, cards, and cash.`,
        greeting: `I'm doing great, thank you! How can I help you at ${clinic.clinicName} today?`,
        who: `I'm ${agentName}, the front-desk coordinator at ${clinic.clinicName}. How can I assist you?`,
        thanks: `You're very welcome! Feel free to reach out anytime.`,
      },
      hi: {
        askLanguage: 'माफ़ कीजिए, आप किस भाषा में बात करना चाहेंगे — English, हिंदी, या मराठी?',
        phoneAgain: 'कृपया सही १० अंकों का मोबाइल नंबर बता दीजिए।',
        slotAgain: `हम ${hoursHi} तक उपलब्ध हैं — क्या कल सुबह ११ बजे का समय ठीक रहेगा?`,
        done: (n: string, s: string) =>
          industry === 'ngo'
            ? `धन्यवाद${n ? ` ${n} जी` : ''}! मैंने ${clinic.clinicName} के लिए आपका अनुरोध${s ? ` (${s})` : ''} दर्ज कर लिया है। हमारी टीम जल्द संपर्क करेगी।`
            : `हो गया${n ? ` ${n} जी` : ''}! मैंने ${clinic.clinicName} के लिए${s ? ` ${s}` : ''} नोट कर लिया है।`,
        urgent:
          industry === 'ngo'
            ? `यह ज़रूरी स्थिति लग रही है। कृपया तुरंत ${clinic.clinicPhone} पर कॉल करें।`
            : `सुनकर बहुत दुख हुआ। कृपया देर न करें, अभी ${clinic.clinicPhone} पर कॉल करें या नज़दीकी अस्पताल जाएं।`,
        retry: 'बस हाँ या नहीं बता दीजिए, क्या यह अनुरोध पक्का कर दूँ?',
        faqHours: `हमारा केंद्र रोज़ ${hoursHi} तक खुला रहता है।`,
        faqFee:
          industry === 'ngo'
            ? `${clinic.clinicName} (${clinic.consultFee}) में आप दान या वॉलंटियर के रूप में जुड़ सकते हैं। क्या मैं आपकी जानकारी दर्ज करूँ?`
            : `कंसल्टेशन फीस ${clinic.consultFee} है, और बाकी जानकारी जांच के बाद बताई जाती है।`,
        faqAddr: `हमारा पता है: ${clinic.address}।`,
        faqServices:
          industry === 'dermatologist'
            ? `जी हाँ, हमारे यहाँ मुंहासे, बाल झड़ना, पीआरपी, स्किन एलर्जी, पिगमेंटेशन और लेज़र ट्रीटमेंट उपलब्ध हैं। क्या अपॉइंटमेंट बुक करूँ?`
            : industry === 'ngo'
              ? `जी हाँ, हम बाल शिक्षा, हेल्थ कैंप, महिला सशक्तिकरण और आपदा राहत में काम करते हैं और 80G दान व वॉलंटियरिंग लेते हैं। क्या आपकी डिटेल दर्ज करूँ?`
              : `जी बिल्कुल, हमारे यहाँ चेकअप, क्लीनिंग, फिलिंग, रूट कनाल, ब्रेसेस और सभी डेंटल ट्रीटमेंट होते हैं। क्या अपॉइंटमेंट बुक करूँ?`,
        faqDoctor:
          industry === 'ngo'
            ? `हमारे कोऑर्डिनेटर ${hoursHi} उपलब्ध रहते हैं। क्या आपके लिए कॉलबैक तय करूँ?`
            : `हमारे अनुभवी डॉक्टर ${hoursHi} उपलब्ध रहते हैं। क्या आपके लिए स्लॉट देखूँ?`,
        faqPay: `जी हाँ, यूपीआई, जीपे, कार्ड और कैश सभी चलते हैं।`,
        greeting: `मैं बिल्कुल ठीक हूँ, धन्यवाद! बताइए, आज ${clinic.clinicName} में आपकी क्या मदद करूँ?`,
        who: `मैं ${agentName} हूँ, ${clinic.clinicName} की ओर से। बताइए, क्या मदद कर सकती हूँ?`,
        thanks: `आपका बहुत-बहुत धन्यवाद! कभी भी कॉल कीजिएगा।`,
      },
      mr: {
        askLanguage: 'माफ करा, नीट ऐकू आलं नाही — English, हिंदी की मराठी, कोणत्या भाषेत बोलूया?',
        phoneAgain: 'कृपया बरोबर दहा अंकी मोबाइल नंबर सांगा म्हणजे संपर्क करता येईल.',
        slotAgain: `आम्ही ${hoursMr} उपलब्ध असतो — उद्या सकाळी ११ वाजताची वेळ तुम्हाला जमेल का?`,
        done: (n: string, s: string) =>
          industry === 'ngo'
            ? `धन्यवाद${n ? ` ${n}` : ''}! मी ${clinic.clinicName} साठी तुमची नोंद${s ? ` (${s})` : ''} पक्की केली आहे. आमची टीम लवकरच संपर्क करेल.`
            : `झालं बघा${n ? ` ${n}` : ''}! मी ${clinic.clinicName} साठी${s ? ` ${s}` : ''} नोंदवलं आहे.`,
        urgent:
          industry === 'ngo'
            ? `ही तातडीची मदत वाटतेय. कृपया लगेच ${clinic.clinicPhone} वर कॉल करा.`
            : `अरेरे, तुम्हाला खूपच त्रास होतोय वाटतं! कृपया लगेच ${clinic.clinicPhone} वर कॉल करा किंवा जवळच्या हॉस्पिटलमध्ये जा.`,
        retry: 'फक्त हो किंवा नाही सांगा — ही नोंद पक्की करू का?',
        faqHours: `आमचं केंद्र रोज ${hoursMr} चालू असतं.`,
        faqFee:
          industry === 'ngo'
            ? `${clinic.clinicName} (${clinic.consultFee}) मार्फत तुम्ही देणगी किंवा स्वयंसेवक म्हणून मदत करू शकता. तुमची माहिती नोंदवू का?`
            : `तपासणी फी ${clinic.consultFee} आहे. पुढच्या उपचारांचा खर्च डॉक्टर तपासल्यावर सांगतील.`,
        faqAddr: `आमचा पत्ता आहे: ${clinic.address}.`,
        faqServices:
          industry === 'dermatologist'
            ? `हो नक्की! आमच्याकडे मुरुम, केस गळती, पीआरपी, त्वचेची अ‍ॅलर्जी, पिगमेंटेशन आणि लेझर उपचार केले जातात. अपॉइंटमेंट बुक करू का?`
            : industry === 'ngo'
              ? `हो नक्की! आमची संस्था बाल शिक्षण, आरोग्य शिबीर, महिला सक्षमीकरण आणि मदत कार्यात काम करते व 80G देणगी स्वीकारते. तुमची नोंद घेऊ का?`
              : `हो नक्की! आमच्याकडे तपासणी, दात स्वच्छ करणं, फिलिंग, रूट कनाल, ब्रेसेस आणि दात काढणं हे सगळं होतं. अपॉइंटमेंट बुक करू का?`,
        faqDoctor:
          industry === 'ngo'
            ? `आमची टीम ${hoursMr} उपलब्ध असते. कॉलबॅक ठरवू का?`
            : `आमचे अनुभवी डॉक्टर ${hoursMr} क्लिनिकमध्ये असतात. तुमची वेळ ठरवू का?`,
        faqPay: `हो चालतं की! यूपीआय, गुगल पे, कार्ड आणि कॅश सगळं स्वीकारलं जातं.`,
        greeting: `मी मस्त आहे, धन्यवाद! सांगा ना, आज ${clinic.clinicName} मधून मी तुम्हाला कशी मदत करू?`,
        who: `मी ${agentName} बोलतेय, ${clinic.clinicName} मधून. सांगा, काय मदत करू शकते?`,
        thanks: `तुमचे खूप आभार! काही लागलं तर नक्की कॉल करा.`,
      },
    })[l];

  let replyText = '';
  let nextStep: ReceptionistStep = step;
  let nextStepId: string | undefined = currentStepId;
  let urgent = false;
  const extracted = {
    name: currentTicket.name,
    phone: currentTicket.phone,
    reason: currentTicket.reason,
    slotText: currentTicket.slotText,
    customAnswers: { ...(currentTicket.customAnswers ?? {}) },
    confirmed: false,
  };

  const activeStepObj =
    (currentStepId ? activeSteps.find((s) => s.id === currentStepId) : null) ??
    activeSteps.find((s) => s.kind === step) ??
    findNextPendingStep(workflow, {
      langConfirmed: true,
      reason: extracted.reason,
      name: extracted.name,
      phone: extracted.phone,
      slotText: extracted.slotText,
      customAnswers: extracted.customAnswers,
    });

  const isServiceInquiry =
    /(\?|do you|can you|are you|are there|is there|offer|provide|available|services|treatments|what all|which|होतं का|करता का|मिळतं का|आहे का|होता है|करते हैं|मिलता है|उपलब्ध|क्या आप|karta ka|karte hain|hota hai|milta hai|aahe ka)/i.test(
      userText,
    );

  const matchKnowledgeNote = (): string | null => {
    const notes = clinic.knowledgeNotes?.trim();
    if (!notes) return null;
    const isQuestion =
      /(\?|\bwhat\b|\bhow\b|\bwhen\b|\bwhere\b|\bwhich\b|\bcan\b|\bdo you\b|\bis there\b|काय|किती|कधी|कुठे|आहे का|होतं का|क्या|कितना|कब|कहाँ|है क्या)/i.test(
        userText,
      );
    if (!isQuestion && (activeStepObj?.kind === 'reason' || activeStepObj?.kind === 'custom' || activeStepObj?.kind === 'name')) {
      return null;
    }
    const tokens = norm
      .split(/[^a-z0-9\u0900-\u097f]+/)
      .filter((w) => w.length >= 4 && !['what', 'when', 'where', 'which', 'have', 'does', 'your', 'about', 'with'].includes(w));
    if (tokens.length === 0) return null;
    const lines = notes
      .split(/\n+/)
      .map((l) => l.trim())
      .filter((l) => l.length > 6);
    let bestLine = '';
    let bestHits = 0;
    for (const line of lines) {
      const lower = line.toLowerCase();
      let hits = 0;
      for (const tok of tokens) {
        if (lower.includes(tok)) hits += 1;
      }
      if (hits > bestHits) {
        bestHits = hits;
        bestLine = line;
      }
    }
    return bestHits >= 1 ? bestLine.slice(0, 220) : null;
  };

  const answerFaqIfAny = (): string | null => {
    if (activeStepObj?.kind === 'phone' && /\d{6,}/.test(norm)) return null;
    const kbAnswer = matchKnowledgeNote();
    if (kbAnswer) return kbAnswer;
    if (FAQ_HOURS.test(userText)) return copyFor(activeLang).faqHours;
    if (FAQ_FEE.test(userText)) return copyFor(activeLang).faqFee;
    if (FAQ_ADDR.test(userText)) return copyFor(activeLang).faqAddr;
    if (
      FAQ_SERVICES.test(userText) &&
      (isServiceInquiry || (activeStepObj?.kind !== 'reason' && activeStepObj?.kind !== 'custom'))
    ) {
      return copyFor(activeLang).faqServices;
    }
    if (FAQ_DOCTOR.test(userText)) return copyFor(activeLang).faqDoctor;
    if (FAQ_PAYMENT.test(userText)) return copyFor(activeLang).faqPay;
    if (WHO_RE.test(userText)) return copyFor(activeLang).who;
    if (GREETING_ONLY_RE.test(userText.trim())) return copyFor(activeLang).greeting;
    if (THANKS_RE.test(userText)) return copyFor(activeLang).thanks;
    return null;
  };

  const advanceToNext = (langConfirmedNow = true) => {
    const nextPending = findNextPendingStep(workflow, {
      langConfirmed: langConfirmedNow,
      reason: extracted.reason,
      name: extracted.name,
      phone: extracted.phone,
      slotText: extracted.slotText,
      customAnswers: extracted.customAnswers,
      confirmed: extracted.confirmed,
    });
    if (!nextPending) {
      extracted.confirmed = true;
      nextStep = 'done';
      nextStepId = 'done';
      return copyFor(activeLang).done(extracted.name || '', extracted.slotText || '');
    }
    nextStep = nextPending.kind;
    nextStepId = nextPending.id;
    return promptForWorkflowStep(nextPending, activeLang, industry, clinic, extracted);
  };

  if (hasUrgentKeyword(userText, norm, workflow.urgentKeywords)) {
    urgent = true;
    extracted.reason = extracted.reason || userText.slice(0, 120);
    nextStep = 'handover';
    nextStepId = 'handover';
    replyText = copyFor(activeLang).urgent;
  } else if (step === 'language') {
    const pureLang = isPureLangChoice(userText);
    if (pureLang) {
      activeLang = pureLang;
      const firstAfterLang = findNextPendingStep(workflow, {
        langConfirmed: true,
        reason: extracted.reason,
        name: extracted.name,
        phone: extracted.phone,
        slotText: extracted.slotText,
        customAnswers: extracted.customAnswers,
        confirmed: false,
      });
      if (!firstAfterLang) {
        extracted.confirmed = true;
        nextStep = 'done';
        nextStepId = 'done';
        replyText = copyFor(activeLang).done('', '');
      } else {
        nextStep = firstAfterLang.kind;
        nextStepId = firstAfterLang.id;
        const prefix =
          activeLang === 'hi'
            ? 'जी बिल्कुल, हम हिंदी में बात करते हैं!'
            : activeLang === 'mr'
              ? 'हो नक्की, आपण मराठीत बोलूया!'
              : "Of course, let's speak in English!";
        replyText = `${prefix} ${promptForWorkflowStep(firstAfterLang, activeLang, industry, clinic, extracted)}`;
      }
    } else if (inferredLang) {
      activeLang = inferredLang;
      const faq = answerFaqIfAny();
      if (faq) {
        const nextPending = findNextPendingStep(workflow, {
          langConfirmed: true,
          reason: extracted.reason,
          name: extracted.name,
          phone: extracted.phone,
          slotText: extracted.slotText,
          customAnswers: extracted.customAnswers,
          confirmed: false,
        });
        nextStep = nextPending?.kind ?? 'reason';
        nextStepId = nextPending?.id ?? 'reason';
        replyText = faq;
      } else {
        extracted.reason = userText.slice(0, 120);
        replyText = advanceToNext(true);
      }
    } else {
      const faq = answerFaqIfAny();
      if (faq) {
        nextStep = 'language';
        nextStepId = 'language';
        replyText = faq;
      } else {
        nextStep = 'language';
        nextStepId = 'language';
        replyText = copyFor(activeLang).askLanguage;
      }
    }
  } else {
    const faq = answerFaqIfAny();
    if (faq) {
      replyText = faq;
    } else if (step === 'reason' || activeStepObj?.kind === 'reason') {
      extracted.reason = userText.slice(0, 120);
      const maybeSlot = parseSlot(userText, clinic.openHour, clinic.closeHour, activeLang);
      if (maybeSlot) extracted.slotText = maybeSlot;
      replyText = advanceToNext(true);
    } else if (activeStepObj?.kind === 'custom') {
      extracted.customAnswers[activeStepObj.id] = userText.trim().slice(0, 140);
      replyText = advanceToNext(true);
    } else if (activeStepObj?.kind === 'name') {
      extracted.name = extractName(userText);
      const maybePhone = extractPhone(userText);
      if (maybePhone) extracted.phone = maybePhone;
      replyText = advanceToNext(true);
    } else if (activeStepObj?.kind === 'phone') {
      const p = extractPhone(userText);
      if (!p) {
        replyText = copyFor(activeLang).phoneAgain;
      } else {
        extracted.phone = p;
        replyText = advanceToNext(true);
      }
    } else if (activeStepObj?.kind === 'slot') {
      const s = parseSlot(userText, clinic.openHour, clinic.closeHour, activeLang);
      if (!s) {
        replyText = copyFor(activeLang).slotAgain;
      } else {
        extracted.slotText = s;
        replyText = advanceToNext(true);
      }
    } else if (activeStepObj?.kind === 'confirm' || step === 'confirm') {
      const maybeNewSlot = parseSlot(userText, clinic.openHour, clinic.closeHour, activeLang);
      if (isNo(norm)) {
        if (maybeNewSlot) {
          extracted.slotText = maybeNewSlot;
          nextStep = 'confirm';
          nextStepId = activeStepObj?.id ?? 'confirm';
          replyText = promptForWorkflowStep(
            activeStepObj ?? { id: 'confirm', kind: 'confirm', enabled: true, label: 'Confirm', promptHint: '' },
            activeLang,
            industry,
            clinic,
            extracted,
          );
        } else {
          const slotStep = activeSteps.find((s) => s.kind === 'slot');
          if (slotStep) {
            nextStep = 'slot';
            nextStepId = slotStep.id;
            replyText = copyFor(activeLang).slotAgain;
          } else {
            replyText = copyFor(activeLang).retry;
          }
        }
      } else if (isYes(norm) || isYes(userText)) {
        extracted.confirmed = true;
        nextStep = 'done';
        nextStepId = 'done';
        replyText = copyFor(activeLang).done(extracted.name || '', extracted.slotText || '');
      } else if (maybeNewSlot) {
        extracted.slotText = maybeNewSlot;
        nextStep = 'confirm';
        nextStepId = activeStepObj?.id ?? 'confirm';
        replyText = promptForWorkflowStep(
          activeStepObj ?? { id: 'confirm', kind: 'confirm', enabled: true, label: 'Confirm', promptHint: '' },
          activeLang,
          industry,
          clinic,
          extracted,
        );
      } else {
        replyText = copyFor(activeLang).retry;
      }
    } else {
      replyText = copyFor(activeLang).greeting;
    }
  }

  const latencyMs = Math.max(4, Math.round(performance.now() - t0));
  const now = new Date().toISOString();
  const ticket: FrontDeskTicket = {
    id: params.sessionId,
    clinicId: clinic.clinicId,
    clinicName: clinic.clinicName,
    industry: preset.id,
    language: activeLang,
    patientName: extracted.name || '',
    mobile: extracted.phone || '',
    reason: extracted.reason || '',
    preferredSlot: extracted.slotText || '',
    customAnswers: Object.keys(extracted.customAnswers).length > 0 ? extracted.customAnswers : undefined,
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
    currentStepId: nextStepId,
    urgent,
    extracted,
    latencyMs,
    ttfbMs: latencyMs,
    engine: 'safety-guardrail',
    ticket,
  };
}

