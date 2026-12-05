import { describe, expect, it } from 'vitest';
import {
  detectConfirmationIntent,
  detectPreferredLanguage,
  detectUrgency,
  extractIndianMobile,
  isPureLanguageChoice,
  parsePreferredSlot,
} from '../server/clinicNlp.ts';
import { runStaticClinicTurn } from '../src/utils/staticDemoEngine.ts';
import { mapLangToSarvam, mapSarvamLangToApp } from '../server/sarvamClient.ts';
import { encodeFloat32ChunksToWavBase64 } from '../src/utils/audioEngine.ts';
import { signWebhookPayload } from '../server/crypto.ts';
import { buildClinicConfigForIndustry } from '../src/shared/industryWorkflows.ts';
import { buildReceptionistInstruction } from '../server/geminiClient.ts';
import { handler as lambdaHandler } from '../infra/aws/lambda/leadWebhookHandler.ts';

describe('Multi-Language Clinic NLP & AWS Lambda Handler', () => {
  it('confirms English, Hindi, or Marathi first before advancing to clinical intake', () => {
    expect(detectPreferredLanguage('English')).toBe('en');
    expect(detectPreferredLanguage('हिंदी')).toBe('hi');
    expect(detectPreferredLanguage('मराठी')).toBe('mr');
    expect(detectPreferredLanguage('mala daat dukhto aahe')).toBe('mr');
    expect(detectPreferredLanguage('mujhe kal subah appointment chahiye')).toBe('hi');
    expect(detectPreferredLanguage('hello')).toBeNull();
    expect(isPureLanguageChoice('मराठीत बोला')).toBe('mr');
    expect(isPureLanguageChoice('Marathi madhe bola, root canal chi fee kiti ahe?')).toBeNull();

    const clinic = {
      clinicId: 'smile-dental-pune',
      clinicName: 'Smile Dental Care',
      clinicWhatsApp: '917066100748',
      clinicPhone: '+91 70661 00748',
      consultFee: '₹300',
      address: 'Kothrud, Pune',
      openHour: 10,
      closeHour: 20,
    };

    const mrTurn = runStaticClinicTurn({
      sessionId: 'sess-lang-1',
      lang: 'en',
      step: 'language',
      userText: 'Marathi',
      clinic,
      currentTicket: {},
    });
    expect(mrTurn.step).toBe('reason');
    expect(mrTurn.ticket.language).toBe('mr');
    expect(mrTurn.replyText).toContain('मराठी');

    // Dynamically replies in whatever language the caller speaks mid-call (including Romanized wording & FAQs)
    const mixedFaqTurn = runStaticClinicTurn({
      sessionId: 'sess-lang-1',
      lang: 'en',
      step: 'reason',
      userText: 'aapka address kahan hai',
      clinic,
      currentTicket: {},
    });
    expect(mixedFaqTurn.ticket.language).toBe('hi');
    expect(mixedFaqTurn.replyText).toContain('पता');

    const mrServiceTurn = runStaticClinicTurn({
      sessionId: 'sess-lang-1',
      lang: 'mr',
      step: 'reason',
      userText: 'तुमच्याकडे रूट कनाल आणि दात साफ करणे होतं का?',
      clinic,
      currentTicket: {},
    });
    expect(mrServiceTurn.ticket.language).toBe('mr');
    expect(mrServiceTurn.replyText).toContain('रूट कनाल');

    const romanMrTurn = runStaticClinicTurn({
      sessionId: 'sess-lang-1',
      lang: 'en',
      step: 'reason',
      userText: 'mala daat dukhto ahe',
      clinic,
      currentTicket: {},
    });
    expect(romanMrTurn.ticket.language).toBe('mr');
    expect(romanMrTurn.replyText).toContain('नाव');

    expect(detectConfirmationIntent('ho krun taka')).toBe('yes');
    expect(detectConfirmationIntent('हो करून टाका')).toBe('yes');
    expect(detectConfirmationIntent('करून टाका')).toBe('yes');
    expect(detectConfirmationIntent('नको, वेळ बदला')).toBe('no');

    const confirmMrRoman = runStaticClinicTurn({
      sessionId: 'sess-conf-1',
      lang: 'mr',
      step: 'confirm',
      userText: 'ho krun taka',
      clinic,
      currentTicket: {
        name: 'Shrikant',
        phone: '9876543210',
        reason: 'दात दुखतोय',
        slotText: 'उद्या सकाळी ११ वाजता',
      },
    });
    expect(confirmMrRoman.step).toBe('done');
    expect(confirmMrRoman.extracted.confirmed).toBe(true);

    const confirmMrDevanagari = runStaticClinicTurn({
      sessionId: 'sess-conf-2',
      lang: 'mr',
      step: 'confirm',
      userText: 'हो करून टाका',
      clinic,
      currentTicket: {
        name: 'Shrikant',
        phone: '9876543210',
        reason: 'दात दुखतोय',
        slotText: 'उद्या सकाळी ११ वाजता',
      },
    });
    expect(confirmMrDevanagari.step).toBe('done');
    expect(confirmMrDevanagari.extracted.confirmed).toBe(true);
  });

  it('supports Dermatologist and NGO presets plus custom workflow progression', () => {
    const derm = buildClinicConfigForIndustry('dermatologist');
    const dermStep1 = runStaticClinicTurn({
      sessionId: 'sess-derm-1',
      lang: 'en',
      step: 'reason',
      currentStepId: 'reason',
      userText: 'Acne and pimples on cheeks',
      clinic: derm,
      currentTicket: {},
    });
    expect(dermStep1.ticket.reason).toBe('Acne and pimples on cheeks');
    expect(dermStep1.step).toBe('custom');
    expect(dermStep1.currentStepId).toBe('custom_duration');

    const dermStep2 = runStaticClinicTurn({
      sessionId: 'sess-derm-1',
      lang: 'mr',
      step: 'custom',
      currentStepId: 'custom_duration',
      userText: '२ महिन्यांपासून आहे',
      clinic: derm,
      currentTicket: { reason: dermStep1.extracted.reason },
    });
    expect(dermStep2.step).toBe('name');
    expect(dermStep2.extracted.customAnswers?.custom_duration).toBe('२ महिन्यांपासून आहे');
    expect(dermStep2.ticket.industry).toBe('dermatologist');

    const ngo = buildClinicConfigForIndustry('ngo');
    const customNgo = {
      ...ngo,
      workflow: {
        ...ngo.workflow!,
        urgentKeywords: [...ngo.workflow!.urgentKeywords, 'ration emergency'],
        steps: [
          ...ngo.workflow!.steps.filter((s) => s.kind !== 'slot').slice(0, 4),
          {
            id: 'custom_city',
            kind: 'custom' as const,
            enabled: true,
            label: 'City / Area',
            promptHint: 'Which city or area are you calling from?',
          },
          ...ngo.workflow!.steps.filter((s) => s.kind === 'phone' || s.kind === 'confirm'),
        ],
      },
    };

    expect(detectUrgency('Need ration emergency help', customNgo.workflow.urgentKeywords)).toBe(true);

    const ngoReason = runStaticClinicTurn({
      sessionId: 'sess-ngo-1',
      lang: 'hi',
      step: 'reason',
      currentStepId: 'reason',
      userText: 'दान करना चाहते हैं',
      clinic: customNgo,
      currentTicket: {},
    });
    expect(ngoReason.ticket.reason).toBe('दान करना चाहते हैं');
    expect(ngoReason.step).toBe('custom');
    expect(ngoReason.currentStepId).toBe('custom_cause');

    const ngoCause = runStaticClinicTurn({
      sessionId: 'sess-ngo-1',
      lang: 'hi',
      step: 'custom',
      currentStepId: 'custom_cause',
      userText: 'बाल शिक्षा',
      clinic: customNgo,
      currentTicket: { reason: ngoReason.extracted.reason },
    });
    expect(ngoCause.step).toBe('name');

    const ngoPhone = runStaticClinicTurn({
      sessionId: 'sess-ngo-1',
      lang: 'en',
      step: 'phone',
      currentStepId: 'phone',
      userText: '9876543210',
      clinic: customNgo,
      currentTicket: {
        reason: ngoReason.extracted.reason,
        name: 'Aditi Kulkarni',
        customAnswers: { custom_cause: 'बाल शिक्षा', custom_city: 'Kothrud, Pune' },
      },
    });
    // Slot was omitted in customNgo so flow jumps cleanly to confirm
    expect(ngoPhone.step).toBe('confirm');
  });

  it('detects urgent clinical symptoms across English, Hindi, and Marathi', () => {
    expect(detectUrgency('I have severe pain and bleeding since morning')).toBe(true);
    expect(detectUrgency('मुझे बहुत दर्द और सूजन है')).toBe(true);
    expect(detectUrgency('दात खूप दुखत आहे आणि रक्त येतेय')).toBe(true);
    expect(detectUrgency('I want routine teeth cleaning tomorrow')).toBe(false);
  });

  it('extracts 10-digit Indian mobile numbers from Devanagari and spoken words', () => {
    expect(extractIndianMobile('+91 98765 43210')).toBe('9876543210');
    expect(extractIndianMobile('९८७६५४३२१०')).toBe('9876543210');
    expect(extractIndianMobile('nine eight seven six five four three two one zero')).toBe('9876543210');
    expect(extractIndianMobile('12345')).toBeNull();
  });

  it('parses appointment slots respecting clinic operating hours (10 AM - 8 PM)', () => {
    const slot = parsePreferredSlot('tomorrow 5 pm', 10, 20);
    expect(slot?.day).toBe('tomorrow');
    expect(slot?.hour).toBe(17);

    const outOfHours = parsePreferredSlot('tomorrow 10 pm', 10, 20);
    expect(outOfHours).toBeNull();
  });

  it('verifies HMAC signature in AWS Lambda leadWebhookHandler', async () => {
    process.env.WEBHOOK_SIGNING_SECRET = 'test-lambda-secret';
    const body = JSON.stringify({
      ticketId: 't-100',
      clinicId: 'smile-dental-pune',
      urgent: false,
      language: 'mr',
      encryptedEnvelope: { alg: 'AES-256-GCM' },
    });
    const sig = signWebhookPayload(body, 'test-lambda-secret');

    const okRes = await lambdaHandler({
      headers: { 'x-shrikantai-signature': sig },
      body,
    });
    expect(okRes.statusCode).toBe(202);

    const badRes = await lambdaHandler({
      headers: { 'x-shrikantai-signature': '00'.repeat(32) },
      body,
    });
    expect(badRes.statusCode).toBe(401);
  });

  it('maps languages cleanly for Sarvam AI Bulbul v3 & Saaras v4 and produces valid RIFF WAV', () => {
    expect(mapLangToSarvam('mr')).toEqual({ languageCode: 'mr-IN', speaker: 'priya' });
    expect(mapLangToSarvam('hi')).toEqual({ languageCode: 'hi-IN', speaker: 'priya' });
    expect(mapLangToSarvam('en')).toEqual({ languageCode: 'en-IN', speaker: 'priya' });
    expect(mapSarvamLangToApp('mr-IN')).toBe('mr');
    expect(mapSarvamLangToApp('hi-IN')).toBe('hi');
    expect(mapSarvamLangToApp('en-IN')).toBe('en');

    const wavB64 = encodeFloat32ChunksToWavBase64([new Float32Array([0, 0.25, -0.25, 0])], 16000);
    const wavBuf = Buffer.from(wavB64, 'base64');
    expect(wavBuf.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wavBuf.toString('ascii', 8, 12)).toBe('WAVE');
    expect(wavBuf.length).toBe(44 + 8);
  });

  it('injects custom Knowledge Base notes and System Prompt into Gemini and static engines', () => {
    const base = buildClinicConfigForIndustry('dental', {
      knowledgeNotes: 'Basement B1 has free two-wheeler and car parking for all patients.',
      customSystemPrompt: 'Always mention zero-cost EMI for braces plans above ₹15,000.',
    });

    const instruction = buildReceptionistInstruction(base, 'mr', true);
    expect(instruction).toContain('Basement B1 has free two-wheeler and car parking');
    expect(instruction).toContain('zero-cost EMI for braces plans');

    const kbTurn = runStaticClinicTurn({
      sessionId: 'sess-kb-1',
      lang: 'en',
      step: 'reason',
      userText: 'Do you have parking available?',
      clinic: base,
      currentTicket: {},
    });
    expect(kbTurn.replyText).toContain('Basement B1');
  });
});
