import { type RefObject, useEffect, useRef } from 'react';

interface MicWaveformProps {
  mode: 'idle' | 'listening' | 'speaking';
  callActive: boolean;
  micLevelRef: RefObject<number>;
  sampleMic: (binsOut: Uint8Array) => { level: number; hasBins: boolean };
}

const BAR_COUNT = 19;
const CENTER_IDX = (BAR_COUNT - 1) / 2;

export function MicWaveform({ mode, callActive, micLevelRef, sampleMic }: MicWaveformProps) {
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const activeRef = useRef(callActive);
  activeRef.current = callActive;
  const sampleRef = useRef(sampleMic);
  sampleRef.current = sampleMic;

  useEffect(() => {
    const bins = new Uint8Array(32);
    const smoothed = new Float32Array(BAR_COUNT).fill(0.14);
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;

    const frame = (ts: number) => {
      const t = ts / 1000;
      const curMode = modeRef.current;
      const isActive = activeRef.current;
      const { level, hasBins } = isActive
        ? sampleRef.current(bins)
        : { level: 0, hasBins: false };

      // Smooth micLevelRef for LiquidOrb synchronization
      const prevLevel = micLevelRef.current ?? 0;
      const nextLevel =
        curMode === 'listening' ? prevLevel + (level - prevLevel) * 0.28 : prevLevel * 0.85;
      micLevelRef.current = nextLevel < 0.002 ? 0 : nextLevel;

      for (let i = 0; i < BAR_COUNT; i += 1) {
        const el = barRefs.current[i];
        if (!el) continue;

        const distFromCenter = Math.abs(i - CENTER_IDX) / CENTER_IDX; // 0 at center, 1 at edges
        const envelope = 1 - distFromCenter * 0.62;

        let target = 0.14;
        if (!isActive || curMode === 'idle') {
          target = 0.12 + 0.03 * (1 - distFromCenter);
        } else if (curMode === 'speaking') {
          target = reduceMotion
            ? 0.42 * envelope
            : (0.24 + 0.56 * Math.abs(Math.sin(t * 5.2 - distFromCenter * 2.4))) * envelope;
        } else {
          // Listening: react directly to real microphone spectrum + vocal RMS level
          const binIdx = Math.min(18, Math.round(distFromCenter * 12) + 1);
          const binNorm = hasBins ? bins[binIdx] / 255 : 0;
          const voiceEnergy = Math.max(nextLevel, binNorm * 0.92);
          const breath = reduceMotion ? 0 : 0.055 * Math.sin(t * 3.1 - distFromCenter * 2.2);
          target = Math.min(1, 0.16 + breath * envelope + voiceEnergy * 0.88 * envelope);
        }

        const speed = curMode === 'listening' ? 0.34 : 0.2;
        smoothed[i] += (target - smoothed[i]) * speed;

        el.style.transform = `scaleY(${smoothed[i].toFixed(3)})`;
        el.style.opacity =
          !isActive || curMode === 'idle'
            ? '0.24'
            : curMode === 'listening'
              ? (0.48 + Math.min(0.52, smoothed[i] * 0.65)).toFixed(2)
              : (0.5 + smoothed[i] * 0.45).toFixed(2);
      }

      if (!reduceMotion || isActive) {
        rafId = window.requestAnimationFrame(frame);
      }
    };

    rafId = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(rafId);
  }, [micLevelRef]);

  const barTone =
    !callActive || mode === 'idle'
      ? 'bg-[#C7C7CC]'
      : mode === 'listening'
        ? 'bg-[#FF9F0A]'
        : 'bg-[#0071E3]';

  return (
    <div
      className="flex items-center justify-center gap-1 h-7 mt-1.5"
      aria-hidden="true"
    >
      {Array.from({ length: BAR_COUNT }).map((_, i) => (
        <span
          key={i}
          ref={(node) => {
            barRefs.current[i] = node;
          }}
          className={`w-[3px] h-7 rounded-full origin-center transition-colors duration-200 will-change-transform ${barTone}`}
          style={{ transform: 'scaleY(0.14)', opacity: 0.35 }}
        />
      ))}
    </div>
  );
}
