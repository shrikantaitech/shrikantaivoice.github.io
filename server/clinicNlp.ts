import { getEffectiveWorkflow } from '../src/shared/industryWorkflows.ts';
import type { ClinicConfig, IndustryId, LanguageCode, PreferredSlot } from '../src/shared/types.ts';

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, 'शून्य': 0, 'जीरो': 0,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  'एक': 1, 'दो': 2, 'दोन': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाच': 5, 'छह': 6, 'छः': 6, 'सहा': 6, 'सात': 7, 'आठ': 8,
  'नौ': 9, 'नऊ': 9, 'दस': 10, 'दहा': 10, 'ग्यारह': 11, 'अकरा': 11, 'बारह': 12, 'बारा': 12,
};

export const URGENT_PATTERN =
  /(severe|unbearable|bleeding|swelling|swollen|fever|accident|emergency|broken|knocked|pus\b|blisters?|allergic reaction|anaphylaxis|burn|medical crisis|child safety|abuse|flood|homeless|starving|can'?t breathe|cannot breathe|बहुत दर्द|तेज़? दर्द|असहनीय|खून|सूजन|बुखार|आपातकाल|इमरजेंसी|एक्सीडेंट|सांस|खूप दुखत|असह्य|रक्त|सूज|ताप|आणीबाणी|अपघात|श्वास|पुरळ|जळजळ|bahut dard|tej dard|khoon|sujan|khup dukh|rakt)/i;

export function normalizeDigitsAndWords(input: string): string {
  const devanagari = '०१२३४५६७८९';
  const ascii = input
    .toLowerCase()
    .replace(/[०-९]/g, (ch) => String(devanagari.indexOf(ch)));
  return ascii
    .split(/\s+/)
    .map((word) => (Object.prototype.hasOwnProperty.call(NUMBER_WORDS, word) ? String(NUMBER_WORDS[word]) : word))
    .join(' ');
}

export function detectUrgency(text: string, extraKeywords: string[] = []): boolean {
  const normalized = normalizeDigitsAndWords(text);
  if (URGENT_PATTERN.test(text) || URGENT_PATTERN.test(normalized)) {
    return true;
  }
  const lower = text.toLowerCase();
  const normLower = normalized.toLowerCase();
  for (const kw of extraKeywords) {
    const clean = kw.trim().toLowerCase();
    if (clean.length >= 3 && (lower.includes(clean) || normLower.includes(clean))) {
      return true;
    }
  }
  return false;
}

export function extractIndianMobile(raw: string): string | null {
  let digits = normalizeDigitsAndWords(raw).replace(/\D/g, '');
  if (digits.length >= 12 && digits.startsWith('91')) {
    digits = digits.slice(-10);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

export function formatHour(hour: number, minute = 0): string {
  const ap = hour >= 12 ? 'PM' : 'AM';
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:${minute < 10 ? '0' : ''}${minute} ${ap}`;
}

export function parsePreferredSlot(raw: string, openHour: number, closeHour: number): PreferredSlot | null {
  const t = normalizeDigitsAndWords(raw);
  let day: PreferredSlot['day'] = 'tomorrow';
  if (/(day after|परसों|परवा|parso|parva)/.test(t)) day = 'dayafter';
  else if (/(tomorrow|\bkal\b|कल|उद्या|udya)/.test(t)) day = 'tomorrow';
  else if (/(today|\baaj\b|आज|aaj)/.test(t)) day = 'today';

  let period: 'morning' | 'afternoon' | 'evening' | null = null;
  if (/(morning|सुबह|सकाळी|subah|sakali)/.test(t)) period = 'morning';
  else if (/(afternoon|दोपहर|दुपारी|dopahar|dupari)/.test(t)) period = 'afternoon';
  else if (/(evening|शाम|संध्याकाळी|sham|sandhya)/.test(t)) period = 'evening';

  let hour: number | null = null;
  let minute = 0;
  const match = t.match(/(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?/i);
  if (match) {
    hour = Number(match[1]);
    minute = match[2] ? Number(match[2]) : 0;
    const ap = match[3] ? match[3][0].toLowerCase() : '';
    if (ap === 'p' && hour < 12) hour += 12;
    else if (ap === 'a' && hour === 12) hour = 0;
    else if (!ap) {
      if ((period === 'evening' || period === 'afternoon') && hour < 12) hour += 12;
      else if (!period && hour >= 1 && hour <= 8) hour += 12;
    }
  } else if (period) {
    hour = { morning: Math.max(openHour, 11), afternoon: 15, evening: Math.min(closeHour - 1, 18) }[period];
  }

  if (hour === null || minute > 59 || hour < openHour || hour >= closeHour) {
    return null;
  }

  const dayLabels: Record<PreferredSlot['day'], string> = {
    today: 'Today',
    tomorrow: 'Tomorrow',
    dayafter: 'Day after tomorrow',
  };

  return {
    day,
    hour,
    minute,
    displayText: `${dayLabels[day]} at ${formatHour(hour, minute)}`,
  };
}

export function getUrgentHandoverMessage(lang: LanguageCode, clinic: ClinicConfig): string {
  const industry: IndustryId = clinic.industry ?? 'dental';
  const customEsc = clinic.workflow?.escalationMessage?.trim();
  if (lang === 'hi') {
    if (industry === 'ngo') {
      return `यह एक ज़रूरी मामला लग रहा है। मैं तुरंत हमारी टीम को सूचित कर रही हूँ — कृपया अभी ${clinic.clinicPhone} पर कॉल करें।`;
    }
    return `अरेरे, आपको काफी तकलीफ़ लग रही है। मैं अभी तुरंत हमारे स्टाफ से बात करवा रही हूँ — कृपया अभी ${clinic.clinicPhone} पर कॉल करें, या ज़रूरत लगे तो पास के अस्पताल जाएं।`;
  }
  if (lang === 'mr') {
    if (industry === 'ngo') {
      return `ही तातडीची मदत वाटतेय. मी आत्ताच आमच्या टीमला कळवतेय — कृपया लगेच ${clinic.clinicPhone} वर कॉल करा.`;
    }
    return `अरेरे, तुम्हाला खूपच त्रास होतोय असं दिसतंय! मी आत्ताच आमच्या क्लिनिकच्या टीमला सांगतेय — कृपया लगेच ${clinic.clinicPhone} वर कॉल करा, किंवा खूप इमर्जन्सी वाटली तर जवळच्या हॉस्पिटलमध्ये जा.`;
  }
  if (customEsc) {
    return customEsc.replace(/\{phone\}/gi, clinic.clinicPhone);
  }
  return `I am escalating this straight to our desk right now — please call ${clinic.clinicPhone} immediately, or head to emergency care if urgent.`;
}

const MARATHI_WORDING_RE =
  /(\bmarathi\b|\bmarathit\b|मराठी|\bmala\b|\bmaza\b|\bmazha\b|\bmazi\b|\btumhi\b|\baahe\b|\baahet\b|\bdukh(at|to|toy|ta)\b|\bdaat\b|\budya\b|\bsakali\b|\bsandhyakali\b|\bdupari\b|\bhoy\b|\bnako\b|\bkadhi\b|\bkevha\b|\bpahije\b|\bhavi\b|\bhavay\b|\bboluya\b|\bsanga\b|\bkrupaya\b|\bmadhe\b|\bmadhye\b|\bkiti\b|\bkuthe\b|\bkay\b|\bchalel\b|\bkashi\b|\bkasa\b|\bahes\b|\byaychay\b|\bkaraychay\b|मला|माझे|माझं|तुम्ही|दुखत|दुखतोय|उद्या|सकाळी|संध्याकाळी|दुपारी|होय|नाही|आहे|आहेत|कधी|केव्हा|पाहिजे|हवी|बोला|बोलूया|किती|कुठे|काय|चालेल|कशी|कसा|आहेस|करायचंय|यायचंय|देणगी|स्वयंसेवक|त्वचा|केस)/i;

const HINDI_WORDING_RE =
  /(\bhindi\b|\bhindee\b|हिंदी|हिन्दी|\bmujhe\b|\bmera\b|\bmeri\b|\baap\b|\bhoon\b|\bhun\b|\bdard\b|\bdaant\b|\bsubah\b|\bshaam\b|\bdopahar\b|\bhaan\b|\bnahin\b|\bchahiye\b|\bkaro\b|\bbatao\b|\bboliye\b|\bbataiye\b|\bkripya\b|\bkitna\b|\bkitni\b|\bkitne\b|\bkab\b|\bkahan\b|\bbaje\b|\bmein\b|\bkaise\b|\bkya\b|\bchalta\b|मुझे|मेरा|मेरी|आप|हूँ|हूं|दर्द|कल|सुबह|शाम|दोपहर|हाँ|हां|नहीं|चाहिए|बताइए|बताओ|बोलिए|कितना|कितने|कब|कहाँ|बजे|कैसे|क्या|दान|स्वयंसेवक|त्वचा|बाल)/i;

const ENGLISH_EXPLICIT_RE = /(\benglish\b|\binglish\b|अंग्रेजी|इंग्रजी|इंग्लिश)/i;

export function detectPreferredLanguage(raw: string): LanguageCode | null {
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

export function isPureLanguageChoice(raw: string): LanguageCode | null {
  const chosen = detectPreferredLanguage(raw);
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

export function detectTurnLanguage(raw: string, fallback: LanguageCode): LanguageCode {
  const detected = detectPreferredLanguage(raw);
  return detected ?? fallback;
}

export function getLanguageConfirmReply(lang: LanguageCode, clinic?: ClinicConfig): string {
  const industry: IndustryId = clinic?.industry ?? 'dental';
  const wf = clinic ? getEffectiveWorkflow(clinic) : null;
  const firstPending = wf?.steps.find((s) => s.enabled && s.kind !== 'language');

  if (firstPending && firstPending.kind !== 'reason') {
    if (firstPending.kind === 'name') {
      if (lang === 'hi') return 'जी बिल्कुल, हम हिंदी में बात करते हैं! कृपया आपका शुभ नाम बता दीजिए?';
      if (lang === 'mr') return 'हो नक्की, आपण मराठीत बोलूया! कृपया तुमचं नाव सांगाल का?';
      return `Of course, let's speak in English! May I know your good name first?`;
    }
    if (firstPending.kind === 'phone') {
      if (lang === 'hi') return 'जी बिल्कुल, हम हिंदी में बात करते हैं! आपका १० अंकों का मोबाइल नंबर बता दीजिए।';
      if (lang === 'mr') return 'हो नक्की, आपण मराठीत बोलूया! तुमचा दहा अंकी मोबाइल नंबर सांगाल का?';
      return `Of course, let's speak in English! Could you share your 10-digit mobile number?`;
    }
    if (firstPending.kind === 'custom') {
      if (lang === 'en') return `Of course, let's speak in English! ${firstPending.promptHint}`;
    }
  }

  if (industry === 'dermatologist') {
    if (lang === 'hi') return 'जी बिल्कुल, हम हिंदी में बात करते हैं! बताइए, त्वचा या बालों से जुड़ी क्या समस्या है?';
    if (lang === 'mr') return 'हो नक्की, आपण मराठीत बोलूया! सांगा ना, त्वचा किंवा केसांची काही तक्रार आहे की अपॉइंटमेंट हवीय?';
    return "Of course, let's speak in English! What skin or hair concern can I help you with today?";
  }
  if (industry === 'ngo') {
    if (lang === 'hi') return 'जी बिल्कुल, हम हिंदी में बात करते हैं! बताइए, आप दान, वॉलंटियरिंग या किसी मदद के लिए जुड़ना चाहते हैं?';
    if (lang === 'mr') return 'हो नक्की, आपण मराठीत बोलूया! सांगा ना, देणगी, स्वयंसेवक काम किंवा मदतीबद्दल कशासाठी कॉल केलात?';
    return "Of course, let's speak in English! Are you calling to donate, volunteer, or connect with our programs?";
  }
  if (lang === 'hi') {
    return 'जी बिल्कुल, हम हिंदी में बात करते हैं! बताइए, आज मैं आपकी क्या मदद कर सकती हूँ?';
  }
  if (lang === 'mr') {
    return 'हो नक्की, आपण मराठीत बोलूया! सांगा ना, आज दातांचा काही त्रास आहे की अपॉइंटमेंट किंवा माहिती हवीय?';
  }
  return "Of course, let's speak in English! Tell me, how can I help you today?";
}

const CONFIRM_NO_RE =
  /(?:\bno\b|\bnahi\b|\bnahin\b|\bnaahi\b|\bnako\b|\bnaka\b|\bmat\b|\bchange\b|\bbadlo\b|\bbadla\b|\bcancel\b|\bdusri\b|\bdusra\b|(?:^|[\s,।.!?])(?:नाही|नहीं|नको|नका|मत|कॅन्सल|बदला|बदलो|दुसरी|दूसरी)(?=$|[\s,।.!?])|वेळ बदला|टाइम बदलो)/i;

const CONFIRM_YES_RE =
  /(?:\byes\b|\byeah\b|\byep\b|\byup\b|\bok(?:ay)?\b|\bsure\b|\bconfirm(?:ed)?\b|\bdone\b|\bfix\b|\bbook\b|\bhaan\b|\bhaa\b|\bha\b|\bji\b|\bhoy\b|\bho\b|\bchalel\b|\bchalega\b|\bbarobar\b|\btheek\b|\bthik\b|\bnakki\b|\bpakka\b|\bkarun\s*taka?\b|\bkrun\s*taka?\b|\bkar\s*do\b|\bkardo\b|\bkara\b|\bkra\b|(?:^|[\s,।.!?])(?:होय|हो|हाँ|हां|जी|ठीक|बरोबर|चालेल|नक्की|पक्कं|पक्का|करा|करो|डन|ओके|कन्फर्म|फिक्स)(?=$|[\s,।.!?])|करून टाका|करून टाक|करून द्या|बुक करा|कर दो|बुक कर दो|पक्का कर दो)/i;

export function detectConfirmationIntent(raw: string): 'yes' | 'no' | null {
  const t = raw.trim().toLowerCase();
  if (!t) return null;
  if (CONFIRM_NO_RE.test(t)) return 'no';
  if (CONFIRM_YES_RE.test(t)) return 'yes';
  return null;
}

export function getBookingConfirmedReply(
  lang: LanguageCode,
  clinic: ClinicConfig,
  patientName?: string,
  slotText?: string,
): string {
  const name = patientName?.trim() || (lang === 'en' ? 'there' : '');
  const slot = slotText?.trim();
  const industry: IndustryId = clinic.industry ?? 'dental';
  const closingEn = clinic.workflow?.closingNote?.trim();

  if (lang === 'mr') {
    if (industry === 'ngo') {
      return `धन्यवाद${name ? ` ${name}` : ''}! ${clinic.clinicName} साठी तुमची नोंद${slot ? ` (${slot})` : ''} पक्की केली आहे. आमची टीम लवकरच संपर्क करेल.`;
    }
    return `झालं बघा${name ? ` ${name}` : ''}! मी ${clinic.clinicName} साठी${slot ? ` ${slot} चं` : ''} बुकिंग पक्कं केलं आहे.`;
  }
  if (lang === 'hi') {
    if (industry === 'ngo') {
      return `धन्यवाद${name ? ` ${name} जी` : ''}! ${clinic.clinicName} के लिए आपका अनुरोध${slot ? ` (${slot})` : ''} पक्का कर लिया है। हमारी टीम जल्द संपर्क करेगी।`;
    }
    return `हो गया${name ? ` ${name} जी` : ''}! मैंने ${clinic.clinicName} के लिए${slot ? ` ${slot}` : ''} पक्का कर दिया है।`;
  }
  const base =
    industry === 'ngo'
      ? `Thank you${name ? `, ${name}` : ''}! I've logged your request${slot ? ` for ${slot}` : ''} with ${clinic.clinicName}.`
      : `All set${name ? `, ${name}` : ''}! I've confirmed${slot ? ` ${slot}` : ' your request'} at ${clinic.clinicName}.`;
  return closingEn ? `${base} ${closingEn}` : base;
}


