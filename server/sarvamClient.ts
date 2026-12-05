import type { LanguageCode } from '../src/shared/types.ts';

const SARVAM_TTS_STREAM_URL = 'https://api.sarvam.ai/text-to-speech/stream';
const SARVAM_TTS_REST_URL = 'https://api.sarvam.ai/text-to-speech';
const SARVAM_STT_URL = 'https://api.sarvam.ai/speech-to-text';

export function isSarvamConfigured(): boolean {
  const key = process.env.SARVAM_API_KEY?.trim();
  return Boolean(key && key !== 'MY_SARVAM_API_KEY');
}

export function mapLangToSarvam(lang: LanguageCode): {
  languageCode: 'en-IN' | 'hi-IN' | 'mr-IN';
  speaker: string;
} {
  if (lang === 'mr') {
    return { languageCode: 'mr-IN', speaker: 'priya' };
  }
  if (lang === 'hi') {
    return { languageCode: 'hi-IN', speaker: 'priya' };
  }
  return { languageCode: 'en-IN', speaker: 'priya' };
}

export function mapSarvamLangToApp(code?: string | null): LanguageCode | null {
  if (!code) return null;
  const norm = code.trim().toLowerCase();
  if (norm.startsWith('mr')) return 'mr';
  if (norm.startsWith('hi')) return 'hi';
  if (norm.startsWith('en')) return 'en';
  return null;
}

/**
 * Strips the RIFF/WAV header if present and returns aligned 16-bit PCM bytes.
 */
function stripWavHeader(buf: Buffer): Buffer {
  if (buf.length < 12) return buf;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    return buf;
  }
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    if (chunkId === 'data') {
      const start = offset + 8;
      const end = Math.min(buf.length, start + chunkSize);
      return buf.subarray(start, end);
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }
  return buf.subarray(Math.min(44, buf.length));
}

export async function streamSarvamTts(
  text: string,
  lang: LanguageCode,
  onPcm24kChunk: (base64Pcm24k: string) => void,
  speakerOverride?: string,
): Promise<void> {
  const apiKey = process.env.SARVAM_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('SARVAM_API_KEY is not configured.');
  }

  const mapped = mapLangToSarvam(lang);
  const allowedSpeakers = ['priya', 'neha', 'rohan', 'anushka', 'abhilash'];
  const speaker =
    speakerOverride && allowedSpeakers.includes(speakerOverride.toLowerCase())
      ? speakerOverride.toLowerCase()
      : mapped.speaker;
  const languageCode = mapped.languageCode;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 14_000);

  try {
    const streamRes = await fetch(SARVAM_TTS_STREAM_URL, {
      method: 'POST',
      headers: {
        'api-subscription-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text,
        target_language_code: languageCode,
        model: 'bulbul:v3',
        speaker,
        pace: 1.05,
        temperature: 0.55,
        speech_sample_rate: 24000,
        output_audio_codec: 'linear16',
      }),
      signal: controller.signal,
    });

    if (streamRes.ok && streamRes.body) {
      const reader = streamRes.body.getReader();
      let pending: Buffer = Buffer.alloc(0);
      let emittedAny = false;
      const FIRST_CHUNK_BYTES = 1600; // ~33ms for near-instant first audio playback
      const MIN_CHUNK_BYTES = 3200; // ~66ms steady frames after first emission

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        pending = pending.length > 0 ? Buffer.concat([pending, Buffer.from(value)]) : Buffer.from(value);
        const threshold = emittedAny ? MIN_CHUNK_BYTES : FIRST_CHUNK_BYTES;
        if (pending.length >= threshold) {
          // Keep 2-byte Int16 sample alignment across chunk boundaries
          const evenLen = pending.length - (pending.length % 2);
          if (evenLen > 0) {
            onPcm24kChunk(pending.subarray(0, evenLen).toString('base64'));
            pending = pending.subarray(evenLen);
            emittedAny = true;
          }
        }
      }

      if (pending.length >= 2) {
        const evenLen = pending.length - (pending.length % 2);
        onPcm24kChunk(pending.subarray(0, evenLen).toString('base64'));
        emittedAny = true;
      }

      if (emittedAny) {
        return;
      }
    }

    // Standard REST fallback (WAV -> aligned 24kHz PCM chunks) if stream endpoint failed or returned empty
    const restRes = await fetch(SARVAM_TTS_REST_URL, {
      method: 'POST',
      headers: {
        'api-subscription-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text,
        target_language_code: languageCode,
        model: 'bulbul:v3',
        speaker,
        pace: 1.05,
        temperature: 0.55,
        speech_sample_rate: 24000,
        output_audio_codec: 'wav',
      }),
      signal: controller.signal,
    });

    if (!restRes.ok) {
      const errBody = await restRes.text().catch(() => '');
      throw new Error(`Sarvam TTS error ${restRes.status}: ${errBody.slice(0, 180)}`);
    }

    const payload = (await restRes.json()) as { audios?: string[] };
    const wavB64 = payload.audios?.[0];
    if (!wavB64) {
      throw new Error('Sarvam TTS returned no audio');
    }

    const pcm = stripWavHeader(Buffer.from(wavB64, 'base64'));
    const evenLen = pcm.length - (pcm.length % 2);
    const SLICE_BYTES = 16000;
    for (let i = 0; i < evenLen; i += SLICE_BYTES) {
      const end = Math.min(evenLen, i + SLICE_BYTES);
      onPcm24kChunk(pcm.subarray(i, end).toString('base64'));
    }
  } finally {
    clearTimeout(timeout);
  }
}

export async function transcribeSarvamStt(audioBase64Wav: string): Promise<{
  transcript: string;
  language: LanguageCode | null;
}> {
  const apiKey = process.env.SARVAM_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('SARVAM_API_KEY is not configured.');
  }

  const cleanB64 = audioBase64Wav.replace(/^data:audio\/[^;]+;base64,/, '').trim();
  const audioBytes = Buffer.from(cleanB64, 'base64');
  if (audioBytes.length < 100 || audioBytes.length > 2_500_000) {
    throw new Error('Invalid audio payload size.');
  }

  const form = new FormData();
  form.append('file', new Blob([audioBytes], { type: 'audio/wav' }), 'speech.wav');
  form.append('model', 'saaras:v4');
  form.append('language_code', 'unknown');
  form.append('mode', 'transcribe');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const res = await fetch(SARVAM_STT_URL, {
      method: 'POST',
      headers: {
        'api-subscription-key': apiKey,
      },
      body: form,
      signal: controller.signal,
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`Sarvam STT error ${res.status}: ${errBody.slice(0, 180)}`);
    }

    const data = (await res.json()) as {
      transcript?: string;
      language_code?: string;
    };

    return {
      transcript: (data.transcript || '').trim(),
      language: mapSarvamLangToApp(data.language_code),
    };
  } finally {
    clearTimeout(timeout);
  }
}
