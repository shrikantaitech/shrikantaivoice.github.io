import { describe, expect, it } from 'vitest';
import {
  detectPreferredLanguage,
  detectUrgency,
  extractIndianMobile,
  parsePreferredSlot,
} from '../server/clinicNlp.ts';
import { runStaticClinicTurn } from '../src/utils/staticDemoEngine.ts';
import { signWebhookPayload } from '../server/crypto.ts';
import { handler as lambdaHandler } from '../infra/aws/lambda/leadWebhookHandler.ts';

describe('Multi-Language Clinic NLP & AWS Lambda Handler', () => {
  it('confirms English, Hindi, or Marathi first before advancing to clinical intake', () => {
    expect(detectPreferredLanguage('English')).toBe('en');
    expect(detectPreferredLanguage('हिंदी')).toBe('hi');
    expect(detectPreferredLanguage('मराठी')).toBe('mr');
    expect(detectPreferredLanguage('mala daat dukhto aahe')).toBe('mr');
    expect(detectPreferredLanguage('mujhe kal subah appointment chahiye')).toBe('hi');
    expect(detectPreferredLanguage('hello')).toBeNull();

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
});
