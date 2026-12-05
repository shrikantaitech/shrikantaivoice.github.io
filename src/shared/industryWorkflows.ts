import type {
  ClinicConfig,
  IndustryId,
  IndustryWorkflowConfig,
  LanguageCode,
  WorkflowStepConfig,
} from './types.ts';

export interface IndustryPresetMeta {
  id: IndustryId;
  name: string;
  shortLabel: string;
  defaultOrgName: string;
  defaultAddress: string;
  defaultFeeLabel: string;
  defaultFeeValue: string;
  defaultOpenHour: number;
  defaultCloseHour: number;
  callerTerm: string;
  callerTermHi: string;
  callerTermMr: string;
  reasonTerm: string;
  slotTerm: string;
  heroTitle: string;
  heroSubtitle: string;
  safetySummary: string;
  ticketHeaderHint: string;
  urgentNote: string;
  workflow: IndustryWorkflowConfig;
}

export const INDUSTRY_PRESETS: Record<IndustryId, IndustryPresetMeta> = {
  dental: {
    id: 'dental',
    name: 'Dental Clinic',
    shortLabel: 'Dental Clinic',
    defaultOrgName: 'Smile Dental Care',
    defaultAddress: 'Kothrud, Pune',
    defaultFeeLabel: 'Consultation fee',
    defaultFeeValue: '₹300',
    defaultOpenHour: 10,
    defaultCloseHour: 20,
    callerTerm: 'Patient',
    callerTermHi: 'मरीज़',
    callerTermMr: 'रुग्ण',
    reasonTerm: 'Dental concern',
    slotTerm: 'Preferred slot',
    heroTitle: 'Meet Aditi, the receptionist who never misses a patient.',
    heroSubtitle:
      'She answers in Marathi, Hindi, or English, follows your custom dental intake flow, and hands your desk a ready booking ticket.',
    safetySummary: 'Severe pain goes straight to staff',
    ticketHeaderHint: 'Created while the patient talks. Ask about fees, timings, or dental treatments too.',
    urgentNote: 'Severe pain, bleeding, swelling, or fever goes straight to your clinic desk.',
    workflow: {
      industry: 'dental',
      agentName: 'Aditi',
      greetingLine:
        'Namaste! This is {agentName} from {orgName}. Would you prefer English, Hindi, or Marathi?',
      servicesSummary:
        'Dental checkup, painless cleaning/scaling, cavity fillings, root canal (RCT), braces & aligners, wisdom tooth extraction, kids dental care, and digital X-ray. UPI, cards, and cash accepted.',
      urgentKeywords: [
        'severe pain',
        'unbearable',
        'bleeding',
        'swelling',
        'fever',
        'knocked tooth',
        'pus',
        'खूप दुखत',
        'रक्त',
        'सूज',
        'खून',
        'सूजन',
      ],
      escalationMessage:
        'Severe dental pain, bleeding, or swelling detected. Please call {phone} immediately or visit the nearest hospital.',
      closingNote: 'Our front desk has logged your dental slot.',
      steps: [
        {
          id: 'language',
          kind: 'language',
          enabled: true,
          label: 'Language choice',
          promptHint: 'Confirm if caller prefers English, Hindi, or Marathi.',
          quickReplies: ['English', 'हिंदी', 'मराठी'],
        },
        {
          id: 'reason',
          kind: 'reason',
          enabled: true,
          label: 'Dental concern',
          promptHint: 'Ask what dental concern or treatment they need help with.',
          quickReplies: ['Toothache', 'Teeth cleaning', 'Braces enquiry', 'General checkup'],
        },
        {
          id: 'name',
          kind: 'name',
          enabled: true,
          label: 'Patient name',
          promptHint: 'Ask for the patient full name.',
        },
        {
          id: 'phone',
          kind: 'phone',
          enabled: true,
          label: 'Mobile number',
          promptHint: 'Ask for their 10-digit Indian mobile number.',
        },
        {
          id: 'slot',
          kind: 'slot',
          enabled: true,
          label: 'Preferred slot',
          promptHint: 'Ask which day and time works best within clinic hours.',
          quickReplies: ['Tomorrow 11:00 AM', 'Tomorrow 5:00 PM', 'Today 6:00 PM'],
        },
        {
          id: 'confirm',
          kind: 'confirm',
          enabled: true,
          label: 'Confirm booking',
          promptHint: 'Summarize the slot and ask for quick confirmation.',
          quickReplies: ['Yes, confirm', 'Change slot'],
        },
      ],
    },
  },
  dermatologist: {
    id: 'dermatologist',
    name: 'Dermatologist',
    shortLabel: 'Dermatologist',
    defaultOrgName: 'Aura Skin & Hair Clinic',
    defaultAddress: 'FC Road, Pune',
    defaultFeeLabel: 'Consultation fee',
    defaultFeeValue: '₹500',
    defaultOpenHour: 10,
    defaultCloseHour: 20,
    callerTerm: 'Patient',
    callerTermHi: 'मरीज़',
    callerTermMr: 'रुग्ण',
    reasonTerm: 'Skin / hair concern',
    slotTerm: 'Consultation slot',
    heroTitle: 'Meet Aditi, your skin & hair clinic front-desk coordinator.',
    heroSubtitle:
      'She welcomes callers in Marathi, Hindi, or English, captures skin or hair concern duration before the visit, and books appointments automatically.',
    safetySummary: 'Allergy & burn triage goes straight to staff',
    ticketHeaderHint: 'Captures concern, duration, and consultation slot while answering skin clinic FAQs.',
    urgentNote: 'Severe allergic rash, lip/facial swelling, blistering, or burns escalate immediately.',
    workflow: {
      industry: 'dermatologist',
      agentName: 'Aditi',
      greetingLine:
        'Namaste! This is {agentName} from {orgName}. Would you prefer English, Hindi, or Marathi?',
      servicesSummary:
        'Acne & scar treatment, hair fall & PRP therapy, pigmentation & melasma care, eczema & skin allergy consults, laser hair reduction, mole/wart removal, and anti-aging dermatology. UPI, cards, and cash accepted.',
      urgentKeywords: [
        'allergic reaction',
        'lip swelling',
        'facial swelling',
        'blisters',
        'burn',
        'can not breathe',
        'breathing',
        'high fever',
        'spreading rash',
        'सूज',
        'पुरळ',
        'एलर्जी',
        'जळजळ',
      ],
      escalationMessage:
        'Urgent skin reaction or swelling reported. Please call {phone} right away or visit emergency care immediately.',
      closingNote: 'Please bring photos or any current skin creams to your consultation.',
      steps: [
        {
          id: 'language',
          kind: 'language',
          enabled: true,
          label: 'Language choice',
          promptHint: 'Confirm if caller prefers English, Hindi, or Marathi.',
          quickReplies: ['English', 'हिंदी', 'मराठी'],
        },
        {
          id: 'reason',
          kind: 'reason',
          enabled: true,
          label: 'Skin / hair concern',
          promptHint: 'Ask what skin, hair, or cosmetic concern brings them in.',
          quickReplies: ['Acne / Pimples', 'Hair fall', 'Skin rash / Allergy', 'Pigmentation / Laser'],
        },
        {
          id: 'custom_duration',
          kind: 'custom',
          enabled: true,
          label: 'Duration & prior cream',
          promptHint: 'Ask how long they have had this concern and whether they are using any cream right now.',
          quickReplies: ['Less than 1 month', '1–6 months', 'Using prescribed cream', 'First-time visit'],
        },
        {
          id: 'name',
          kind: 'name',
          enabled: true,
          label: 'Patient name',
          promptHint: 'Ask for the patient full name.',
        },
        {
          id: 'phone',
          kind: 'phone',
          enabled: true,
          label: 'Mobile number',
          promptHint: 'Ask for their 10-digit WhatsApp/mobile number.',
        },
        {
          id: 'slot',
          kind: 'slot',
          enabled: true,
          label: 'Consultation slot',
          promptHint: 'Ask which day and time works best for the dermatologist consultation.',
          quickReplies: ['Tomorrow 11:00 AM', 'Tomorrow 5:00 PM', 'Today 6:00 PM'],
        },
        {
          id: 'confirm',
          kind: 'confirm',
          enabled: true,
          label: 'Confirm appointment',
          promptHint: 'Confirm the skin consultation slot and note.',
          quickReplies: ['Yes, confirm', 'Change slot'],
        },
      ],
    },
  },
  ngo: {
    id: 'ngo',
    name: 'NGO',
    shortLabel: 'NGO',
    defaultOrgName: 'SevaSetu Foundation',
    defaultAddress: 'Shivajinagar, Pune',
    defaultFeeLabel: '80G / Registration',
    defaultFeeValue: '80G Tax Exempt',
    defaultOpenHour: 9,
    defaultCloseHour: 19,
    callerTerm: 'Caller / Supporter',
    callerTermHi: 'कॉलर',
    callerTermMr: 'संपर्क व्यक्ती',
    reasonTerm: 'Purpose of call',
    slotTerm: 'Callback / visit time',
    heroTitle: 'Meet Aditi, the multilingual helpline for donors, volunteers, and community support.',
    heroSubtitle:
      'She speaks Marathi, Hindi, or English, qualifies donation, volunteering, or aid requests using your NGO workflow, and hands ready leads to coordinators.',
    safetySummary: 'Crisis & medical relief escalates immediately',
    ticketHeaderHint: 'Captures donor, volunteer, or beneficiary intent and preferred callback time.',
    urgentNote: 'Medical crisis, child safety, or disaster relief requests go straight to your emergency desk.',
    workflow: {
      industry: 'ngo',
      agentName: 'Aditi',
      greetingLine:
        'Namaste! This is {agentName} from {orgName}. Would you prefer English, Hindi, or Marathi?',
      servicesSummary:
        'Child education & nutrition drives, rural health camps, women skill-development, flood/emergency relief, 80G tax-exempt donations, weekend volunteering, in-kind clothes/books pickup, and CSR partnerships.',
      urgentKeywords: [
        'emergency',
        'medical crisis',
        'child safety',
        'abuse',
        'flood',
        'homeless',
        'starving',
        'shelter urgent',
        'आणीबाणी',
        'मदत हवी',
        'अपघात',
        'इमरजेंसी',
      ],
      escalationMessage:
        'Urgent community crisis reported. Please call our emergency coordinator directly on {phone} right away.',
      closingNote: 'Our NGO coordinator will WhatsApp your 80G / volunteer details shortly.',
      steps: [
        {
          id: 'language',
          kind: 'language',
          enabled: true,
          label: 'Language choice',
          promptHint: 'Confirm if caller prefers English, Hindi, or Marathi.',
          quickReplies: ['English', 'हिंदी', 'मराठी'],
        },
        {
          id: 'reason',
          kind: 'reason',
          enabled: true,
          label: 'Purpose of call',
          promptHint: 'Ask if they are calling to donate, volunteer, request community aid, or discuss CSR.',
          quickReplies: ['Donate / Support', 'Volunteer with us', 'Seek community help', 'CSR partnership'],
        },
        {
          id: 'custom_cause',
          kind: 'custom',
          enabled: true,
          label: 'Cause / program',
          promptHint: 'Ask which NGO program or cause they want to connect with (Education, Health, Women, Relief).',
          quickReplies: ['Child Education', 'Health Camp', 'Women Empowerment', 'Food / Relief'],
        },
        {
          id: 'name',
          kind: 'name',
          enabled: true,
          label: 'Supporter name',
          promptHint: 'Ask for the caller full name.',
        },
        {
          id: 'phone',
          kind: 'phone',
          enabled: true,
          label: 'Mobile / WhatsApp',
          promptHint: 'Ask for their 10-digit WhatsApp number so our team can send details.',
        },
        {
          id: 'slot',
          kind: 'slot',
          enabled: true,
          label: 'Callback / visit time',
          promptHint: 'Ask what time works best for a coordinator callback or center visit.',
          quickReplies: ['Tomorrow 11:00 AM', 'Tomorrow 5:00 PM', 'Today 6:00 PM'],
        },
        {
          id: 'confirm',
          kind: 'confirm',
          enabled: true,
          label: 'Confirm request',
          promptHint: 'Confirm their details so the NGO team can follow up.',
          quickReplies: ['Yes, confirm', 'Change time'],
        },
      ],
    },
  },
};

export function cloneWorkflowConfig(wf: IndustryWorkflowConfig): IndustryWorkflowConfig {
  return {
    ...wf,
    urgentKeywords: [...wf.urgentKeywords],
    steps: wf.steps.map((s) => ({
      ...s,
      quickReplies: s.quickReplies ? [...s.quickReplies] : undefined,
    })),
  };
}

export function getPresetMeta(industry?: IndustryId): IndustryPresetMeta {
  return INDUSTRY_PRESETS[industry ?? 'dental'] ?? INDUSTRY_PRESETS.dental;
}

export function getEffectiveWorkflow(clinic: ClinicConfig): IndustryWorkflowConfig {
  if (clinic.workflow && Array.isArray(clinic.workflow.steps) && clinic.workflow.steps.length > 0) {
    return clinic.workflow;
  }
  return getPresetMeta(clinic.industry).workflow;
}

export function getActiveWorkflowSteps(workflow: IndustryWorkflowConfig): WorkflowStepConfig[] {
  return workflow.steps.filter((s) => s.enabled);
}

export function formatGreetingLine(clinic: ClinicConfig): string {
  const wf = getEffectiveWorkflow(clinic);
  const agent = wf.agentName?.trim() || 'Aditi';
  const raw =
    wf.greetingLine?.trim() ||
    `Namaste! This is ${agent} from ${clinic.clinicName}. Would you prefer English, Hindi, or Marathi?`;
  return raw
    .replace(/\{agentName\}/gi, agent)
    .replace(/\{orgName\}/gi, clinic.clinicName)
    .replace(/\{clinicName\}/gi, clinic.clinicName);
}

export interface CollectedWorkflowState {
  langConfirmed?: boolean;
  reason?: string;
  name?: string;
  phone?: string;
  slotText?: string;
  customAnswers?: Record<string, string>;
  confirmed?: boolean;
}

export function isStepSatisfied(step: WorkflowStepConfig, state: CollectedWorkflowState): boolean {
  switch (step.kind) {
    case 'language':
      return Boolean(state.langConfirmed);
    case 'reason':
      return Boolean(state.reason && state.reason.trim().length > 0);
    case 'name':
      return Boolean(state.name && state.name.trim().length > 0);
    case 'phone':
      return Boolean(state.phone && state.phone.trim().length > 0);
    case 'slot':
      return Boolean(state.slotText && state.slotText.trim().length > 0);
    case 'custom':
      return Boolean(state.customAnswers?.[step.id]?.trim());
    case 'confirm':
      return Boolean(state.confirmed);
  }
}

export function findNextPendingStep(
  workflow: IndustryWorkflowConfig,
  state: CollectedWorkflowState,
): WorkflowStepConfig | null {
  const active = getActiveWorkflowSteps(workflow);
  for (const s of active) {
    if (!isStepSatisfied(s, state)) {
      return s;
    }
  }
  return null;
}

export function buildClinicConfigForIndustry(
  industry: IndustryId,
  existing?: Partial<ClinicConfig>,
  savedWorkflow?: IndustryWorkflowConfig,
): ClinicConfig {
  const meta = INDUSTRY_PRESETS[industry];
  return {
    agentId: existing?.agentId || `agent-${industry}-default`,
    clinicId:
      existing?.clinicId ||
      `${industry}-${meta.defaultOrgName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    clinicName: existing?.clinicName || meta.defaultOrgName,
    clinicWhatsApp: existing?.clinicWhatsApp || '917066100748',
    clinicPhone: existing?.clinicPhone || '+91 70661 00748',
    consultFee: existing?.consultFee || meta.defaultFeeValue,
    address: existing?.address || meta.defaultAddress,
    openHour: existing?.openHour ?? meta.defaultOpenHour,
    closeHour: existing?.closeHour ?? meta.defaultCloseHour,
    industry,
    workflow: savedWorkflow ? cloneWorkflowConfig(savedWorkflow) : cloneWorkflowConfig(meta.workflow),
    leadWebhookUrl: existing?.leadWebhookUrl,
    customSystemPrompt: existing?.customSystemPrompt,
    knowledgeNotes: existing?.knowledgeNotes,
    voiceProvider: existing?.voiceProvider || 'sarvam-bulbul-v3',
    ttsSpeaker: existing?.ttsSpeaker || 'priya',
    llmModel: existing?.llmModel || 'gemini-2.5-flash',
    assignedNumber:
      existing?.assignedNumber ||
      (industry === 'dental'
        ? '+91 20 7117 8420'
        : industry === 'dermatologist'
          ? '+91 20 7117 8421'
          : '+91 20 7117 8422'),
    channels: existing?.channels ?? {
      webWidget: true,
      whatsapp: true,
      inboundPhone: true,
      outboundCampaign: true,
    },
    agentStatus: existing?.agentStatus || 'live',
    updatedAt: existing?.updatedAt || new Date().toISOString(),
  };
}

export function getLocalizedDefaultChips(
  step: WorkflowStepConfig,
  industry: IndustryId,
  lang: LanguageCode,
): string[] {
  // If the user explicitly added/customized chips beyond preset defaults or on a custom step that doesn't have localized presets, show their exact chips
  if (step.kind === 'language') {
    return ['English', 'हिंदी', 'मराठी'];
  }
  const presetStep = INDUSTRY_PRESETS[industry].workflow.steps.find((s) => s.id === step.id);
  const isUneditedChips =
    presetStep &&
    JSON.stringify(presetStep.quickReplies ?? []) === JSON.stringify(step.quickReplies ?? []);

  if (!isUneditedChips) {
    return step.quickReplies ?? [];
  }

  if (step.kind === 'confirm') {
    if (lang === 'hi') return ['हाँ, पक्का करें', industry === 'ngo' ? 'समय बदलें' : 'समय बदलें'];
    if (lang === 'mr') return ['होय, नक्की करा', 'वेळ बदला'];
    return step.quickReplies ?? ['Yes, confirm', 'Change slot'];
  }

  if (step.kind === 'slot') {
    if (lang === 'hi') return ['कल सुबह 11:00 AM', 'कल शाम 5:00 PM', 'आज शाम 6:00 PM'];
    if (lang === 'mr') return ['उद्या सकाळी 11:00 AM', 'उद्या संध्याकाळी 5:00 PM', 'आज संध्याकाळी 6:00 PM'];
    return step.quickReplies ?? ['Tomorrow 11:00 AM', 'Tomorrow 5:00 PM', 'Today 6:00 PM'];
  }

  if (industry === 'dental' && step.id === 'reason') {
    if (lang === 'hi') return ['दांत में दर्द', 'दांतों की सफाई', 'ब्रेसेस की जानकारी', 'सामान्य जांच'];
    if (lang === 'mr') return ['दात दुखतोय', 'दातांची स्वच्छता', 'ब्रेसेसची माहिती', 'सामान्य तपासणी'];
  }

  if (industry === 'dermatologist' && step.id === 'reason') {
    if (lang === 'hi') return ['मुंहासे / पिंपल्स', 'बाल झड़ना', 'स्किन एलर्जी', 'लेज़र / पिगमेंटेशन'];
    if (lang === 'mr') return ['मुरुम / पिंपल्स', 'केस गळती', 'त्वचेची अ‍ॅलर्जी', 'लेझर / डाग उपचार'];
  }
  if (industry === 'dermatologist' && step.id === 'custom_duration') {
    if (lang === 'hi') return ['1 महीने से कम', '1–6 महीने से', 'पहले से क्रीम लगा रहे हैं', 'पहली बार जांच'];
    if (lang === 'mr') return ['१ महिन्यापेक्षा कमी', '१–६ महिन्यांपासून', 'सध्या क्रीम वापरत आहे', 'पहिलीच तपासणी'];
  }

  if (industry === 'ngo' && step.id === 'reason') {
    if (lang === 'hi') return ['दान / सहयोग करें', 'स्वयंसेवक बनें', 'मदद चाहिए', 'CSR पार्टनरशिप'];
    if (lang === 'mr') return ['देणगी / मदत करायचीय', 'स्वयंसेवक बनायचंय', 'मदत हवी आहे', 'CSR भागीदारी'];
  }
  if (industry === 'ngo' && step.id === 'custom_cause') {
    if (lang === 'hi') return ['बाल शिक्षा', 'हेल्थ कैंप', 'महिला सशक्तिकरण', 'फूड / आपदा राहत'];
    if (lang === 'mr') return ['बाल शिक्षण', 'आरोग्य शिबीर', 'महिला सक्षमीकरण', 'अन्न व आपत्कालीन मदत'];
  }

  return step.quickReplies ?? [];
}
