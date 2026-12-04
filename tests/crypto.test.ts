import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  decryptPii,
  encryptPii,
  maskName,
  maskPhone,
  signWebhookPayload,
  verifyWebhookSignature,
} from '../server/crypto.ts';

describe('AES-256-GCM PII Encryption & Webhook Signing', () => {
  it('encrypts and decrypts patient PII with matching AAD context', () => {
    const key = crypto.randomBytes(32);
    const aad = 'smile-dental-pune:ticket-123';
    const payload = JSON.stringify({ patientName: 'Aarav Kulkarni', mobile: '9876543210' });

    const envelope = encryptPii(payload, aad, key);
    expect(envelope.alg).toBe('AES-256-GCM');
    expect(envelope.ciphertext).not.toContain('Aarav');

    const decrypted = decryptPii(envelope, aad, key);
    expect(decrypted).toBe(payload);
  });

  it('rejects decryption when AAD clinic/ticket context is tampered', () => {
    const key = crypto.randomBytes(32);
    const envelope = encryptPii('sensitive-pii', 'clinic-a:ticket-1', key);
    expect(() => decryptPii(envelope, 'clinic-b:ticket-1', key)).toThrow();
  });

  it('masks Indian mobile numbers and patient names safely', () => {
    expect(maskPhone('9876543210')).toBe('+91 98••• ••210');
    expect(maskName('Aarav Kulkarni')).toBe('Aa••• Ku••••');
  });

  it('verifies HMAC-SHA256 webhook signatures in constant time', () => {
    const body = JSON.stringify({ ticketId: 't-1', urgent: true });
    const secret = 'super-secret-lambda-key';
    const sig = signWebhookPayload(body, secret);
    expect(verifyWebhookSignature(body, sig, secret)).toBe(true);
    expect(verifyWebhookSignature(body, sig, 'wrong-secret')).toBe(false);
  });
});
