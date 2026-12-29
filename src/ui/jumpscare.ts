import type { AudioSynth } from '../audio/synth';

/**
 * Procedural jumpscare: a pale, wrong-shaped face rushing at the camera,
 * drawn on a canvas with per-frame jitter — plus a synthesized shriek.
 */
export function playJumpscare(audio: AudioSynth): Promise<void> {
  return new Promise((resolve) => {
    const root = document.getElementById('scare')!;
    const canvas = document.getElementById('scareCanvas') as HTMLCanvasElement;
    const ctx = canvas.getContext('2d')!;
    root.classList.remove('hidden');
    root.classList.add('flash');
    audio.scare();

    let frame = 0;
    const frames = 34;
    const draw = (): void => {
      frame += 1;
      const t = frame / frames;
      const jitter = () => (Math.random() - 0.5) * 18 * (0.4 + t);
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // static noise
      ctx.globalAlpha = 0.08;
      ctx.strokeStyle = '#666';
      for (let i = 0; i < 60; i++) {
        const y = Math.random() * canvas.height;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(canvas.width, y + (Math.random() - 0.5) * 6);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      const cx = canvas.width / 2 + jitter();
      const cy = canvas.height / 2 + jitter();
      const s = 120 * (1 + t * 1.6);
      const grad = ctx.createRadialGradient(cx, cy, s * 0.2, cx, cy, s * 1.7);
      grad.addColorStop(0, '#d9d6cb');
      grad.addColorStop(0.75, '#9a978e');
      grad.addColorStop(1, '#141414');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(cx, cy, s * 0.72, s * 1.12, 0, 0, Math.PI * 2);
      ctx.fill();

      // hollow eyes — asymmetric, too far apart
      ctx.fillStyle = '#050505';
      ctx.beginPath();
      ctx.ellipse(cx - s * 0.3, cy - s * 0.25, s * 0.13, s * 0.2, 0.08, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(cx + s * 0.33, cy - s * 0.22, s * 0.16, s * 0.24, -0.1, 0, Math.PI * 2);
      ctx.fill();
      // mouth — too long
      ctx.beginPath();
      ctx.ellipse(cx + jitter() * 0.1, cy + s * 0.45, s * 0.2, s * 0.3 * (0.4 + t), 0, 0, Math.PI * 2);
      ctx.fill();

      if (frame < frames) {
        requestAnimationFrame(draw);
      } else {
        root.classList.remove('flash');
        ctx.globalAlpha = 1;
        setTimeout(() => {
          root.classList.add('hidden');
          resolve();
        }, 350);
      }
    };
    setTimeout(() => requestAnimationFrame(draw), 60);
  });
}
