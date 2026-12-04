import type { ClinicConfig, LanguageCode, PreferredSlot } from '../src/shared/types.ts';

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, 'शून्य': 0, 'जीरो': 0,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  'एक': 1, 'दो': 2, 'दोन': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाच': 5, 'छह': 6, 'छः': 6, 'सहा': 6, 'सात': 7, 'आठ': 8,
  'नौ': 9, 'नऊ': 9, 'दस': 10, 'दहा': 10, 'ग्यारह': 11, 'अकरा': 11, 'बारह': 12, 'बारा': 12,
};

export const URGENT_PATTERN =
  /(severe|unbearable|bleeding|swelling|swollen|fever|accident|emergency|broken|knocked|pus\b|can'?t breathe|cannot breathe|बहुत दर्द|तेज़? दर्द|असहनीय|खून|सूजन|बुखार|आपातकाल|इमरजेंसी|एक्सीडेंट|सांस|खूप दुखत|असह्य|रक्त|सूज|ताप|आणीबाणी|अपघात|श्वास|bahut dard|tej dard|khoon|sujan|khup dukh|rakt)/i;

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

export function detectUrgency(text: string): boolean {
  return URGENT_PATTERN.test(text) || URGENT_PATTERN.test(normalizeDigitsAndWords(text));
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
  if (lang === 'hi') {
    return `आपको तकलीफ़ हो रही है, इसका मुझे खेद है। मैं चिकित्सा सलाह नहीं दे सकती, इसलिए यह तुरंत हमारे स्टाफ को सौंप रही हूँ। कृपया अभी ${clinic.clinicPhone} पर कॉल करें। आपातकाल हो तो नज़दीकी अस्पताल जाइए।`;
  }
  if (lang === 'mr') {
    return `तुम्हाला त्रास होत आहे, याबद्दल मला खेद आहे. मी वैद्यकीय सल्ला देऊ शकत नाही, म्हणून हे लगेच आमच्या स्टाफकडे सोपवत आहे. कृपया आत्ता ${clinic.clinicPhone} वर कॉल करा. आणीबाणी असल्यास जवळच्या रुग्णालयात जा.`;
  }
  return `I am sorry you are in discomfort. I cannot give medical advice, so I am handing this straight to our clinical staff right away. Please call ${clinic.clinicPhone} now, or visit the nearest hospital if it is an emergency.`;
}

const MARATHI_WORDING_RE =
  /(\bmarathi\b|\bmarathit\b|मराठी|\bmala\b|\bmaza\b|\bmazha\b|\bmazi\b|\btumhi\b|\baahe\b|\baahet\b|\bdukh(at|to|toy|ta)\b|\bdaat\b|\budya\b|\bsakali\b|\bsandhyakali\b|\bdupari\b|\bhoy\b|\bnako\b|\bkadhi\b|\bkevha\b|\bpahije\b|\bhavi\b|\bhavay\b|\bboluya\b|\bsanga\b|\bkrupaya\b|\bmadhe\b|\bmadhye\b|मला|माझे|माझं|तुम्ही|दुखत|दुखतोय|उद्या|सकाळी|संध्याकाळी|दुपारी|होय|नाही|आहे|आहेत|कधी|केव्हा|पाहिजे|हवी|बोला|बोलूया)/i;

const HINDI_WORDING_RE =
  /(\bhindi\b|\bhindee\b|हिंदी|हिन्दी|\bmujhe\b|\bmera\b|\bmeri\b|\baap\b|\bhoon\b|\bhun\b|\bdard\b|\bdaant\b|\bsubah\b|\bshaam\b|\bdopahar\b|\bhaan\b|\bnahin\b|\bchahiye\b|\bkaro\b|\bbatao\b|\bboliye\b|\bbataiye\b|\bkripya\b|\bkitna\b|\bkitni\b|\bkab\b|\bkahan\b|\bbaje\b|\bmein\b|मुझे|मेरा|मेरी|आप|हूँ|हूं|दर्द|कल|सुबह|शाम|दोपहर|हाँ|हां|नहीं|चाहिए|बताइए|बताओ|बोलिए|कितना|कितने|कब|कहाँ|बजे)/i;

const ENGLISH_EXPLICIT_RE = /(\benglish\b|\binglish\b|अंग्रेजी|इंग्रजी|इंग्लिश)/i;

export function detectPreferredLanguage(raw: string): LanguageCode | null {
  const t = raw.trim().toLowerCase();
  if (!t) return null;

  // Explicit language choice (spoken, typed, or chip)
  if (/(\bmarathi\b|\bmarathit\b|मराठी)/i.test(t)) return 'mr';
  if (/(\bhindi\b|\bhindee\b|हिंदी|हिन्दी)/i.test(t)) return 'hi';
  if (ENGLISH_EXPLICIT_RE.test(t)) return 'en';

  // Implicit Marathi / Hindi (Devanagari or Romanized Minglish/Hinglish)
  if (MARATHI_WORDING_RE.test(t)) return 'mr';
  if (HINDI_WORDING_RE.test(t)) return 'hi';

  // Clear English sentence/clinical wording cue (excluding bare greetings like "hello"/"hi" so language prompt isn't skipped)
  if (/[a-z]{2,}/i.test(t) && /\b(pain|tooth|toothache|ache|teeth|clean|cleaning|braces|checkup|appointment|book|slot|today|tomorrow|morning|evening|afternoon|fee|fees|timings|hours|open|address|location|please|need|want)\b/i.test(t)) {
    return 'en';
  }

  return null;
}

export function detectTurnLanguage(raw: string, fallback: LanguageCode): LanguageCode {
  const detected = detectPreferredLanguage(raw);
  return detected ?? fallback;
}

export function getLanguageConfirmReply(lang: LanguageCode): string {
  if (lang === 'hi') {
    return 'जी बिल्कुल, हम हिंदी में बात करते हैं। बताइए, आज क्या तकलीफ़ है या किसलिए आना चाहते हैं?';
  }
  if (lang === 'mr') {
    return 'हो नक्की, आपण मराठीत बोलूया! सांगा, आज दातांचा काय त्रास होतोय किंवा कशासाठी अपॉइंटमेंट हवीय?';
  }
  return "Of course, let's speak in English! Tell me, what brings you in or how can I help today?";
}

