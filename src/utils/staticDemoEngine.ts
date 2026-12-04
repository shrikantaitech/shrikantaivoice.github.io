import type { ClinicConfig, FrontDeskTicket, LanguageCode, ReceptionistStep, VoiceTurnResult } from '../shared/types.ts';

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, 'शून्य': 0, 'जीरो': 0,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  'एक': 1, 'दो': 2, 'दोन': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाच': 5, 'छह': 6, 'छः': 6, 'सहा': 6, 'सात': 7, 'आठ': 8,
  'नौ': 9, 'नऊ': 9, 'दस': 10, 'दहा': 10, 'ग्यारह': 11, 'अकरा': 11, 'बारह': 12, 'बारा': 12,
};

const URGENT_RE =
  /(severe|unbearable|bleeding|swelling|swollen|fever|accident|emergency|broken|knocked|pus\b|can'?t breathe|cannot breathe|बहुत दर्द|तेज़? दर्द|असहनीय|खून|सूजन|बुखार|आपातकाल|इमरजेंसी|एक्सीडेंट|सांस|खूप दुखत|असह्य|रक्त|सूज|ताप|आणीबाणी|अपघात|श्वास|bahut dard|tej dard|khoon|sujan|khup dukh|rakt)/i;

const FAQ_HOURS = /(timings?|opening hours|working hours|clinic hours|sunday|weekend|when (do|are) you open|कब खुल|रविवार|संडे|टाइमिंग|वेळ काय|रविवारी|कधी उघड|किती वाजेपर्यंत|kitti vajeparyant|vel kay|kab khul|timing kay)/i;
const FAQ_FEE = /(\bfees?\b|\bprice\b|\bcost\b|charges|kitna kharch|kiti kharch|कितने पैसे|फीस|शुल्क|किती पैसे|किती फी|\bफी\b|kitne paise|kiti paise|charges kiti|fee kiti|fee kitni)/i;
const FAQ_ADDR = /(address|location|where are you|directions|parking|कहाँ|पता|लोकेशन|पार्किंग|कुठे|पत्ता|kaha hai|kuthe aahe|patta kay)/i;
const FAQ_SERVICES = /(root canal|rct|cleaning|scaling|whitening|braces|aligner|implant|cavity|filling|extract|wisdom|x-?ray|kids|pediatric|treatment|services|सफाई|रूट कनाल|ब्रेसेस|दात काढणे|स्वच्छता|तपासणी|karta ka|karte hain)/i;
const FAQ_DOCTOR = /(doctor|dentist|who is|dr\.?|डॉक्टर|कौन हैं|कोण आहे)/i;
const FAQ_PAYMENT = /(upi|gpay|phonepe|card|cash|online|paytm|पेमेंट|ऑनलाइन|कार्ड)/i;
const GREETING_ONLY_RE = /^(hi+|hello+|hey+|namaste|namaskar|नमस्ते|नमस्कार|हॅलो|हेलो|kasa ahes|kashi ahes|kaise ho|how are you|good morning|good afternoon|good evening)[!?. ]*$/i;
const WHO_RE = /(who are you|tum kon|aap kaun|तुम्ही कोण|आप कौन|तुमचं नाव|आपका नाम)/i;
const THANKS_RE = /(\bthank|\bdhanyawad|\bshukriya|\bbye\b|धन्यवाद|आभार|शुक्रिया)/i;

const MARATHI_WORDING_RE =
  /(\bmarathi\b|\bmarathit\b|मराठी|\bmala\b|\bmaza\b|\bmazha\b|\bmazi\b|\btumhi\b|\baahe\b|\baahet\b|\bdukh(at|to|toy|ta)\b|\bdaat\b|\budya\b|\bsakali\b|\bsandhyakali\b|\bdupari\b|\bhoy\b|\bnako\b|\bkadhi\b|\bkevha\b|\bpahije\b|\bhavi\b|\bhavay\b|\bboluya\b|\bsanga\b|\bkrupaya\b|\bmadhe\b|\bmadhye\b|\bkiti\b|\bkuthe\b|\bkay\b|\bchalel\b|\bkashi\b|\bkasa\b|\bahes\b|\byaychay\b|\bkaraychay\b|मला|माझे|माझं|तुम्ही|दुखत|दुखतोय|उद्या|सकाळी|संध्याकाळी|दुपारी|होय|नाही|आहे|आहेत|कधी|केव्हा|पाहिजे|हवी|बोला|बोलूया|किती|कुठे|काय|चालेल|कशी|कसा|आहेस|करायचंय|यायचंय)/i;

const HINDI_WORDING_RE =
  /(\bhindi\b|\bhindee\b|हिंदी|हिन्दी|\bmujhe\b|\bmera\b|\bmeri\b|\baap\b|\bhoon\b|\bhun\b|\bdard\b|\bdaant\b|\bsubah\b|\bshaam\b|\bdopahar\b|\bhaan\b|\bnahin\b|\bchahiye\b|\bkaro\b|\bbatao\b|\bboliye\b|\bbataiye\b|\bkripya\b|\bkitna\b|\bkitni\b|\bkitne\b|\bkab\b|\bkahan\b|\bbaje\b|\bmein\b|\bkaise\b|\bkya\b|\bchalta\b|मुझे|मेरा|मेरी|आप|हूँ|हूं|दर्द|कल|सुबह|शाम|दोपहर|हाँ|हां|नहीं|चाहिए|बताइए|बताओ|बोलिए|कितना|कितने|कब|कहाँ|बजे|कैसे|क्या)/i;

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
    hour = Number(matchNum(m[1]));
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

function matchNum(s: string): string {
  return s;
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
    /\b(pain|tooth|toothache|ache|teeth|clean|cleaning|braces|root|canal|cavity|checkup|appointment|book|slot|today|tomorrow|morning|evening|afternoon|fee|fees|cost|price|timings|hours|open|sunday|address|location|doctor|please|need|want|how|what|when|where|who|can|do)\b/i.test(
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
        langConfirm: "Of course, let's speak in English! Tell me, how can I help you today?",
        askLanguage: "Sorry, I didn't catch that — would you prefer English, Hindi, or Marathi?",
        askName: 'Got it! And may I ask your good name?',
        askPhone: (n: string) => `Thanks, ${n}. What's your 10-digit mobile number?`,
        phoneAgain: "Could you share a valid 10-digit mobile number so our desk can reach you?",
        askSlot: `Which day and time works best for you? We're open ${hoursEn}.`,
        slotAgain: `We're open between ${hoursEn} — would Tomorrow at 11 AM work for you?`,
        confirm: (s: string) => `Great, shall I go ahead and note ${s} for you?`,
        done: (n: string, s: string) => `All set, ${n}! I've noted ${s} at ${clinic.clinicName}.`,
        urgent: `Oh, I'm sorry you're in severe discomfort. Please call ${clinic.clinicPhone} right away or visit the nearest hospital if it's urgent.`,
        retry: 'Just a quick yes or no — should I confirm that slot?',
        faqHours: `We're open daily from ${hoursEn}, including Sundays by appointment.`,
        faqFee: `The consultation fee is ${clinic.consultFee}. Treatment charges depend on the checkup.`,
        faqAddr: `We're located at ${clinic.address}, with easy two-wheeler and car parking nearby.`,
        faqServices: `Yes, we handle dental checkups, painless cleaning, fillings, root canals, braces, and extractions. Would you like to book a visit?`,
        faqDoctor: `Our senior dental specialists are available ${hoursEn}. Shall I book a checkup for you?`,
        faqPay: `Yes, we accept UPI, GPay, PhonePe, cards, and cash at the desk.`,
        greeting: `I'm doing great, thank you! How can I help you at ${clinic.clinicName} today?`,
        who: `I'm Aditi, the front-desk coordinator at ${clinic.clinicName}. How can I assist you?`,
        thanks: `You're very welcome! Feel free to reach out anytime.`,
      },
      hi: {
        langConfirm: 'जी बिल्कुल, हम हिंदी में बात करते हैं! बताइए, आज मैं आपकी क्या मदद कर सकती हूँ?',
        askLanguage: 'माफ़ कीजिए, आप किस भाषा में बात करना चाहेंगे — English, हिंदी, या मराठी?',
        askName: 'जी ठीक है! आपका शुभ नाम बता देंगे?',
        askPhone: (n: string) => `शुक्रिया ${n} जी। आपका १० अंकों का मोबाइल नंबर बता दीजिए।`,
        phoneAgain: 'कृपया सही १० अंकों का मोबाइल नंबर बता दीजिए।',
        askSlot: `किस दिन और कितने बजे आना सही रहेगा? हमारा क्लिनिक ${hoursHi} तक खुला रहता है।`,
        slotAgain: `हम ${hoursHi} तक खुले रहते हैं — क्या कल सुबह ११ बजे का टाइम ठीक रहेगा?`,
        confirm: (s: string) => `तो ${s} का स्लॉट पक्का कर दूँ?`,
        done: (n: string, s: string) => `हो गया ${n} जी! मैंने ${clinic.clinicName} के लिए ${s} नोट कर लिया है।`,
        urgent: `सुनकर बहुत दुख हुआ। कृपया देर न करें, अभी ${clinic.clinicPhone} पर कॉल करें या नज़दीकी अस्पताल जाएं।`,
        retry: 'बस हाँ या नहीं बता दीजिए, क्या यह टाइम पक्का कर दूँ?',
        faqHours: `हमारा क्लिनिक रोज़ ${hoursHi} तक खुला रहता है, रविवार को भी अपॉइंटमेंट मिलता है।`,
        faqFee: `कंसल्टेशन फीस ${clinic.consultFee} है, और बाकी इलाज की जानकारी डॉक्टर जांच के बाद बताते हैं।`,
        faqAddr: `हमारा पता है: ${clinic.address}। यहाँ पास में पार्किंग की भी सुविधा है।`,
        faqServices: `जी बिल्कुल, हमारे यहाँ चेकअप, क्लीनिंग, फिलिंग, रूट कनाल, ब्रेसेस और सभी डेंटल ट्रीटमेंट होते हैं। क्या अपॉइंटमेंट बुक करूँ?`,
        faqDoctor: `हमारे अनुभवी डेंटल डॉक्टर ${hoursHi} उपलब्ध रहते हैं। क्या आपके लिए स्लॉट देखूँ?`,
        faqPay: `जी हाँ, क्लिनिक में यूपीआई, जीपे, कार्ड और कैश सभी चलते हैं।`,
        greeting: `मैं बिल्कुल ठीक हूँ, धन्यवाद! बताइए, आज ${clinic.clinicName} में आपकी क्या मदद करूँ?`,
        who: `मैं अदिति हूँ, ${clinic.clinicName} के फ्रंट-डेस्क से। बताइए, क्या मदद कर सकती हूँ?`,
        thanks: `आपका बहुत-बहुत धन्यवाद! कभी भी कॉल कीजिएगा।`,
      },
      mr: {
        langConfirm: 'हो नक्की, आपण मराठीत बोलूया! सांगा ना, आज दातांचा काही त्रास आहे की माहिती हवीय?',
        askLanguage: 'माफ करा, नीट ऐकू आलं नाही — English, हिंदी की मराठी, कोणत्या भाषेत बोलूया?',
        askName: 'बरं चालेल! तुमचं नाव सांगाल का?',
        askPhone: (n: string) => `छान ${n}! आता तुमचा दहा अंकी मोबाइल नंबर सांगा म्हणजे नोंद करून घेते.`,
        phoneAgain: 'कृपया बरोबर दहा अंकी मोबाइल नंबर सांगा म्हणजे संपर्क करता येईल.',
        askSlot: `कोणत्या दिवशी आणि किती वाजता यायला जमेल? क्लिनिक ${hoursMr} चालू असतं.`,
        slotAgain: `आम्ही ${hoursMr} उघडे असतो — उद्या सकाळी ११ वाजताची वेळ तुम्हाला जमेल का?`,
        confirm: (s: string) => `मग ${s} चं बुकिंग पक्कं करू का?`,
        done: (n: string, s: string) => `झालं बघा ${n}! मी ${clinic.clinicName} साठी ${s} नोंदवलं आहे.`,
        urgent: `अरेरे, तुम्हाला खूपच त्रास होतोय वाटतं! कृपया लगेच ${clinic.clinicPhone} वर कॉल करा किंवा जवळच्या हॉस्पिटलमध्ये जा.`,
        retry: 'फक्त हो किंवा नाही सांगा — ही वेळ पक्की करू का?',
        faqHours: `आमचं क्लिनिक रोज ${hoursMr} चालू असतं, रविवारी पण अपॉइंटमेंट मिळते.`,
        faqFee: `तपासणी फी ${clinic.consultFee} आहे. पुढच्या उपचारांचा खर्च डॉक्टर तपासल्यावर सांगतील.`,
        faqAddr: `आमचा पत्ता आहे: ${clinic.address}. क्लिनिकजवळ पार्किंगची सोय पण आहे.`,
        faqServices: `हो नक्की! आमच्याकडे तपासणी, दात स्वच्छ करणं, फिलिंग, रूट कनाल, ब्रेसेस आणि दात काढणं हे सगळं होतं. अपॉइंटमेंट बुक करू का?`,
        faqDoctor: `आमचे अनुभवी डॉक्टर ${hoursMr} क्लिनिकमध्ये असतात. तुमची वेळ ठरवू का?`,
        faqPay: `हो चालतं की! यूपीआय, गुगल पे, कार्ड आणि कॅश सगळं स्वीकारलं जातं.`,
        greeting: `मी मस्त आहे, धन्यवाद! सांगा ना, आज ${clinic.clinicName} मधून मी तुम्हाला कशी मदत करू?`,
        who: `मी अदिती बोलतेय, ${clinic.clinicName} च्या रिसेप्शनवरून. सांगा, काय मदत करू शकते?`,
        thanks: `तुमचे खूप आभार! काही लागलं तर नक्की कॉल करा.`,
      },
    })[l];

  let replyText = '';
  let nextStep: ReceptionistStep = step;
  let urgent = false;
  const extracted = { ...currentTicket, confirmed: false };

  const answerFaqIfAny = (): string | null => {
    if (step === 'phone' && /\d{6,}/.test(norm)) return null;
    if (FAQ_HOURS.test(userText)) return copyFor(activeLang).faqHours;
    if (FAQ_FEE.test(userText)) return copyFor(activeLang).faqFee;
    if (FAQ_ADDR.test(userText)) return copyFor(activeLang).faqAddr;
    if (FAQ_SERVICES.test(userText)) return copyFor(activeLang).faqServices;
    if (FAQ_DOCTOR.test(userText)) return copyFor(activeLang).faqDoctor;
    if (FAQ_PAYMENT.test(userText)) return copyFor(activeLang).faqPay;
    if (WHO_RE.test(userText)) return copyFor(activeLang).who;
    if (GREETING_ONLY_RE.test(userText.trim())) return copyFor(activeLang).greeting;
    if (THANKS_RE.test(userText)) return copyFor(activeLang).thanks;
    return null;
  };

  if (URGENT_RE.test(userText) || URGENT_RE.test(norm)) {
    urgent = true;
    extracted.reason = extracted.reason || userText.slice(0, 120);
    nextStep = 'handover';
    replyText = copyFor(activeLang).urgent;
  } else if (step === 'language') {
    const pureLang = isPureLangChoice(userText);
    if (pureLang) {
      activeLang = pureLang;
      nextStep = 'reason';
      replyText = copyFor(activeLang).langConfirm;
    } else if (inferredLang) {
      activeLang = inferredLang;
      const faq = answerFaqIfAny();
      if (faq) {
        nextStep = 'reason';
        replyText = faq;
      } else {
        extracted.reason = userText.slice(0, 120);
        nextStep = 'name';
        replyText = copyFor(activeLang).askName;
      }
    } else {
      const faq = answerFaqIfAny();
      if (faq) {
        nextStep = 'language';
        replyText = faq;
      } else {
        nextStep = 'language';
        replyText = copyFor(activeLang).askLanguage;
      }
    }
  } else {
    const faq = answerFaqIfAny();
    if (faq) {
      replyText = faq;
    } else if (step === 'reason') {
      extracted.reason = userText.slice(0, 120);
      const maybeSlot = parseSlot(userText, clinic.openHour, clinic.closeHour, activeLang);
      if (maybeSlot) extracted.slotText = maybeSlot;
      nextStep = 'name';
      replyText = copyFor(activeLang).askName;
    } else if (step === 'name') {
      extracted.name = extractName(userText);
      const maybePhone = extractPhone(userText);
      if (maybePhone) {
        extracted.phone = maybePhone;
        nextStep = extracted.slotText ? 'confirm' : 'slot';
        replyText = extracted.slotText ? copyFor(activeLang).confirm(extracted.slotText) : copyFor(activeLang).askSlot;
      } else {
        nextStep = 'phone';
        replyText = copyFor(activeLang).askPhone(extracted.name);
      }
    } else if (step === 'phone') {
      const p = extractPhone(userText);
      if (!p) {
        replyText = copyFor(activeLang).phoneAgain;
      } else {
        extracted.phone = p;
        if (extracted.slotText) {
          nextStep = 'confirm';
          replyText = copyFor(activeLang).confirm(extracted.slotText);
        } else {
          nextStep = 'slot';
          replyText = copyFor(activeLang).askSlot;
        }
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
      const maybeNewSlot = parseSlot(userText, clinic.openHour, clinic.closeHour, activeLang);
      if (isNo(norm)) {
        if (maybeNewSlot) {
          extracted.slotText = maybeNewSlot;
          nextStep = 'confirm';
          replyText = copyFor(activeLang).confirm(maybeNewSlot);
        } else {
          nextStep = 'slot';
          replyText = copyFor(activeLang).slotAgain;
        }
      } else if (isYes(norm) || isYes(userText)) {
        extracted.confirmed = true;
        nextStep = 'done';
        replyText = copyFor(activeLang).done(extracted.name || 'Patient', extracted.slotText || 'your slot');
      } else if (maybeNewSlot) {
        extracted.slotText = maybeNewSlot;
        nextStep = 'confirm';
        replyText = copyFor(activeLang).confirm(maybeNewSlot);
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
