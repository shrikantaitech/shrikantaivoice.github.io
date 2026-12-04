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
      const palette =
        m === 'listening'
          ? {
              inner: '255, 224, 130',
              mid: '255, 159, 10',
              outer: '255, 107, 74',
              ring: '255, 149, 0',
            }
          : m === 'speaking'
            ? {
                inner: '165, 226, 255',
                mid: '0, 113, 227',
                outer: '88, 86, 214',
                ring: '0, 113, 227',
              }
            : {
                inner: '214, 236, 255',
                mid: '90, 178, 255',
                outer: '0, 113, 227',
                ring: '0, 113, 227',
              };

      ctx.clearRect(0, 0, size, size);

      // Soft ambient backdrop halo
      const haloGrad = ctx.createRadialGradient(c, c, R * 0.2, c, c, R * 0.95);
      haloGrad.addColorStop(0, `rgba(${palette.mid}, ${m === 'idle' ? 0.14 : 0.24})`);
      haloGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.beginPath();
      ctx.arc(c, c, R * 0.95, 0, Math.PI * 2);
      ctx.fillStyle = haloGrad;
      ctx.fill();

      // Core Siri-style luminous sphere
      const grad = ctx.createRadialGradient(c - R * 0.24, c - R * 0.28, R * 0.08, c, c, R * 0.66);
      grad.addColorStop(0, `rgb(${palette.inner})`);
      grad.addColorStop(0.55, `rgb(${palette.mid})`);
      grad.addColorStop(1, `rgb(${palette.outer})`);

      const coreScale = m === 'listening' ? 0.56 + micLevel * 0.055 : 0.56;
      ctx.beginPath();
      ctx.arc(c, c, R * coreScale, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.shadowColor = `rgba(${palette.ring}, ${m === 'idle' ? 0.22 : 0.36})`;
      ctx.shadowBlur = 22 * (0.45 + amp);
      ctx.fill();
      ctx.shadowBlur = 0;

      // Subtle top glass specular highlight
      const specGrad = ctx.createRadialGradient(
        c - R * 0.18,
        c - R * 0.26,
        R * 0.02,
        c - R * 0.18,
        c - R * 0.22,
        R * 0.36,
      );
      specGrad.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
      specGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.beginPath();
      ctx.arc(c, c, R * coreScale, 0, Math.PI * 2);
      ctx.fillStyle = specGrad;
      ctx.fill();

      // Concentric organic sound ripples
      for (let k = 0; k < 3; k += 1) {
        ctx.beginPath();
        for (let a = 0; a <= Math.PI * 2 + 0.05; a += 0.05) {
          const r =
            R * (0.68 + 0.075 * k) +
            amp * R * (0.14 - 0.03 * k) * Math.sin(a * (3 + k) + t * (1.5 + 0.6 * k)) +
            amp * R * 0.055 * Math.sin(a * (5 + 2 * k) - t * 2.2);
          const x = c + Math.cos(a) * r;
          const y = c + Math.sin(a) * r;
          if (a === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.strokeStyle = `rgba(${palette.ring}, ${0.38 - 0.1 * k})`;
        ctx.lineWidth = 1.8 - 0.35 * k;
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
