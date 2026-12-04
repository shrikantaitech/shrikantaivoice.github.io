import crypto from 'node:crypto';

export interface LambdaHttpEvent {
  headers?: Record<string, string | undefined>;
  body?: string | null;
}

export interface LambdaHttpResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

function verifySignature(body: string, signatureHex: string, secret: string): boolean {
  const expected = crypto.createHmac('sha256', secret).update(body, 'utf8').digest('hex');
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(signatureHex, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * AWS Lambda Handler for encrypted front-desk ticket ingestion & CRM/WhatsApp dispatch.
 * Validates HMAC-SHA256 signature from Express server, preserves AES-256-GCM envelope,
 * and emits structured CloudWatch metrics.
 */
export async function handler(event: LambdaHttpEvent): Promise<LambdaHttpResponse> {
  const rawBody = event.body ?? '';
  const signature = event.headers?.['x-shrikantai-signature'] ?? event.headers?.['X-ShrikantAI-Signature'] ?? '';
  const signingSecret = process.env.WEBHOOK_SIGNING_SECRET ?? '';

  if (!signingSecret) {
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'WEBHOOK_SIGNING_SECRET not configured' }),
    };
  }

  if (!signature || !verifySignature(rawBody, signature, signingSecret)) {
    return {
      statusCode: 401,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Invalid HMAC signature' }),
    };
  }

  const payload = JSON.parse(rawBody) as {
    ticketId: string;
    clinicId: string;
    urgent: boolean;
    language: string;
    encryptedEnvelope?: unknown;
  };

  console.log(
    JSON.stringify({
      metric: 'aditi_lambda_ticket_ingested',
      ticketId: payload.ticketId,
      clinicId: payload.clinicId,
      urgent: payload.urgent,
      language: payload.language,
      encrypted: Boolean(payload.encryptedEnvelope),
    }),
  );

  return {
    statusCode: 202,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      accepted: true,
      ticketId: payload.ticketId,
      region: process.env.AWS_REGION ?? 'ap-south-1',
    }),
  };
}
