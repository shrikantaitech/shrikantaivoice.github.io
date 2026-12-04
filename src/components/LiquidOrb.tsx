import { type RefObject, useEffect, useRef } from 'react';

interface LiquidOrbProps {
  mode: 'idle' | 'listening' | 'speaking';
  size?: number;
  micLevelRef?: RefObject<number>;
}

export function LiquidOrb({ mode, size = 210, micLevelRef }: LiquidOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    canvas.style.width = `${size}px`;
    canvas.style.height = `${size}px`;
    ctx.scale(dpr, dpr);

    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let amp = 0.12;
    let rafId = 0;

    const draw = (t: number) => {
      const m = modeRef.current;
      const micLevel = Math.max(0, Math.min(1, micLevelRef?.current ?? 0));
      const target =
        m === 'speaking'
          ? 0.48 + 0.36 * Math.abs(Math.sin(t * 5.1) * Math.sin(t * 2.3 + 1))
          : m === 'listening'
            ? 0.24 + 0.08 * Math.sin(t * 2.4) + micLevel * 0.62
            : 0.1 + 0.03 * Math.sin(t * 1.1);
      amp += (target - amp) * 0.22;

      const c = size / 2;
      const R = size / 2 - 14;
      const hue =
        m === 'listening'
          ? ['255,215,119', '217,150,42', '122,78,15']
          : ['60,201,184', '18,119,111', '10,70,71'];

      ctx.clearRect(0, 0, size, size);
      const grad = ctx.createRadialGradient(c - R * 0.25, c - R * 0.3, R * 0.1, c, c, R * 0.72);
      grad.addColorStop(0, `rgb(${hue[0]})`);
      grad.addColorStop(0.6, `rgb(${hue[1]})`);
      grad.addColorStop(1, `rgb(${hue[2]})`);

      const coreScale = m === 'listening' ? 0.6 + micLevel * 0.055 : 0.6;
      ctx.beginPath();
      ctx.arc(c, c, R * coreScale, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.shadowColor = `rgba(${hue[0]},0.5)`;
      ctx.shadowBlur = 24 * (0.4 + amp);
      ctx.fill();
      ctx.shadowBlur = 0;

      for (let k = 0; k < 3; k += 1) {
        ctx.beginPath();
        for (let a = 0; a <= Math.PI * 2 + 0.05; a += 0.05) {
          const r =
            R * (0.7 + 0.07 * k) +
            amp * R * (0.15 - 0.03 * k) * Math.sin(a * (3 + k) + t * (1.5 + 0.6 * k)) +
            amp * R * 0.06 * Math.sin(a * (5 + 2 * k) - t * 2.2);
          const x = c + Math.cos(a) * r;
          const y = c + Math.sin(a) * r;
          if (a === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.strokeStyle = `rgba(${hue[0]},${0.52 - 0.14 * k})`;
        ctx.lineWidth = 2 - 0.4 * k;
        ctx.stroke();
      }
    };

    if (reduceMotion) {
      draw(0);
      return;
    }

    const tick = (ts: number) => {
      draw(ts / 1000);
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [micLevelRef, size]);

  return <canvas ref={canvasRef} className="block mx-auto" aria-hidden="true" />;
}
