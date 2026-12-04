import crypto from 'node:crypto';
import type { EncryptedEnvelope } from '../src/shared/types.ts';

const KEY_VERSION = 'v1';

// Derives a 32-byte AES-256 key from ENCRYPTION_MASTER_KEY or a process-scoped ephemeral key
let cachedMasterKey: Buffer | null = null;

export function getMasterKey(): Buffer {
  if (cachedMasterKey) return cachedMasterKey;
  const raw = process.env.ENCRYPTION_MASTER_KEY?.trim();
  if (raw) {
    if (/^[0-9a-fA-F]{64}$/.test(raw)) {
      cachedMasterKey = Buffer.from(raw, 'hex');
      return cachedMasterKey;
    }
    cachedMasterKey = crypto.createHash('sha256').update(raw, 'utf8').digest();
    return cachedMasterKey;
  }
  cachedMasterKey = crypto.randomBytes(32);
  return cachedMasterKey;
}

/**
 * Encrypts sensitive patient PII (name, mobile, transcript) using AES-256-GCM
 * with Additional Authenticated Data (AAD) binding the ciphertext to its clinic/record ID.
 */
export function encryptPii(plaintext: string, aadContext: string, overrideKey?: Buffer): EncryptedEnvelope {
  const key = overrideKey ?? getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aadContext, 'utf8'));

  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    alg: 'AES-256-GCM',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    keyVersion: KEY_VERSION,
  };
}

/**
 * Decrypts an AES-256-GCM envelope and verifies the GCM authentication tag + AAD context.
 */
export function decryptPii(envelope: EncryptedEnvelope, aadContext: string, overrideKey?: Buffer): string {
  const key = overrideKey ?? getMasterKey();
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(aadContext, 'utf8'));
  decipher.setAuthTag(tag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 6) return '••••••';
  return `+91 ${digits.slice(-10, -8)}••• ••${digits.slice(-3)}`;
}

export function maskName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '—';
  return trimmed
    .split(/\s+/)
    .map((part) => (part.length <= 2 ? `${part[0]}•` : `${part.slice(0, 2)}${'•'.repeat(Math.min(4, part.length - 2))}`))
    .join(' ');
}

export function signWebhookPayload(payloadJson: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payloadJson, 'utf8').digest('hex');
}

export function verifyWebhookSignature(payloadJson: string, signatureHex: string, secret: string): boolean {
  const expected = signWebhookPayload(payloadJson, secret);
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(signatureHex, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
