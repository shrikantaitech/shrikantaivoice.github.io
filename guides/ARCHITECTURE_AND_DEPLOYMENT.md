# Aditi Voice AI Platform — Architecture & AWS Deployment Guide

## 1. System Architecture

- **Frontend (`src/`)**: React 19 + TypeScript + Tailwind CSS v4 SPA featuring:
  - **Receptionist (`src/components/VoiceStudio.tsx`)**: Full-duplex 16kHz PCM capture / 24kHz gapless Web Audio playback over `/ws/voice` (`gemini-3.8-live`) plus ultra-low-latency streaming over `/api/voice/turn` (`gemini-4-hydrogen`, `ThinkingLevel.LOW`), and automatic static `github.io` browser fallback (`src/utils/staticDemoEngine.ts`).
  - **Appointments (`src/components/AnalyticsConsole.tsx`)**: Real-time WebSocket stream (`/ws/telemetry`) tracking active calls, confirmed appointments, urgent escalations, language breakdown (EN/HI/MR), and encrypted patient requests.
  - **ROI & Branding (`src/components/RoiWhiteLabel.tsx`)**: Missed-call revenue calculator and shareable clinic personalization URL builder.
- **Backend (`server.ts`, `server/`)**:
  - `server/geminiClient.ts`: Server-side `@google/genai` integration with `User-Agent: aistudio-build` telemetry, non-blocking tool calling (`updateFrontDeskTicket`, `escalateUrgentCase`), and strict clinical safety guardrails.
  - `server/crypto.ts`: AES-256-GCM envelope encryption with 12-byte random IVs, AAD (`clinicId:ticketId`) binding, PII masking helpers, and HMAC-SHA256 webhook signing.
  - `server/auth.ts`: OAuth 2.0 Authorization Code + PKCE (`S256`) flow issuing HS256 Bearer JWTs, refresh tokens, and scrypt-hashed first-run clinic admin claim bootstrap.
  - `server/wsHub.ts`: Multi-channel WebSocket hub (`/ws/voice` and `/ws/telemetry`) with 20s heartbeat keepalive and role-aware PII filtering.
  - `server/clinicNlp.ts`: Sub-5ms deterministic safety triage (English, Hindi, Marathi, Hinglish), Devanagari numeral normalization, Indian mobile validation, and clinic-hours slot parsing.

## 2. Security & Compliance Controls

1. **Zero Secret Exposure**: `GEMINI_API_KEY`, `ENCRYPTION_MASTER_KEY`, `JWT_SIGNING_SECRET`, and `AWS_LAMBDA_API_KEY` remain strictly server-side in `process.env`.
2. **In-Memory JWT Storage**: Access tokens are held exclusively in React memory (never `localStorage` or `sessionStorage`).
3. **SSRF Protection**: Outbound AWS Lambda / API Gateway webhook URLs are restricted to `https:` and checked against loopback, private RFC1918, and AWS IMDS (`169.254.169.254`) IP ranges.

## 3. AWS Deployment Guide (`ap-south-1` Mumbai)

### Step A: Deploy Serverless AWS Lambda + KMS + DynamoDB
```bash
sam build --template-file infra/aws/template.yaml
sam deploy --guided --stack-name aditi-voice-ai-prod --capabilities CAPABILITY_IAM
```
Copy the `LeadWebhookEndpoint` output URL into your container environment variable `AWS_LAMBDA_WEBHOOK_URL`.

### Step B: Deploy Express + WebSocket Service (ECS Fargate / App Runner)
```bash
docker build -t aditi-voice-ai:latest .
docker run -p 3000:3000 \
  -e GEMINI_API_KEY="..." \
  -e ENCRYPTION_MASTER_KEY="..." \
  -e JWT_SIGNING_SECRET="..." \
  -e AWS_LAMBDA_WEBHOOK_URL="https://..." \
  aditi-voice-ai:latest
```

## 4. Automated Testing

```bash
npm run lint   # TypeScript verification
npm test       # Vitest encryption, OAuth2 PKCE/JWT, and multi-language NLP suite
npm run build  # Production Vite build
```
