import * as THREE from 'three';
import type { AudioSynth } from '../audio/synth';
import type { PassengerRig } from '../game/passenger';

const SIZE = 384;

/** Capture one lit frame of the gameplay model, then animate it on the scare canvas. */
export function createScarePortrait(renderer: THREE.WebGLRenderer): (rig: PassengerRig, twin?: PassengerRig) => HTMLCanvasElement {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x202a36);
  scene.add(new THREE.HemisphereLight(0x7c9db8, 0x4c1b15, 0.85));
  const key = new THREE.DirectionalLight(0xf8dbc5, 1.75);
  key.position.set(-0.8, 0.25, -1.4);
  const rim = new THREE.DirectionalLight(0x5988b9, 1.4);
  rim.position.set(1, 0.6, 0.4);
  scene.add(key, rim);
  const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 3);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d')!;
  const pixels = new Uint8Array(SIZE * SIZE * 4);
  const image = ctx.createImageData(SIZE, SIZE);
  let target: THREE.WebGLRenderTarget | undefined;

  return (rig, twin) => {
    target ??= new THREE.WebGLRenderTarget(SIZE, SIZE, { colorSpace: THREE.SRGBColorSpace });
    const { group, release } = rig.portrait();
    const duplicate = twin?.portrait();
    if (duplicate) {
      group.position.set(-0.102, 0, 0);
      duplicate.group.position.set(0.102, 0, 0.02);
      scene.add(duplicate.group);
    }
    scene.add(group);
    const y = rig.look === 'tall' ? 1.91 : 1.53;
    camera.position.set(-0.045, y - 0.04, duplicate ? -0.87 : -0.71);
    camera.lookAt(0, y, 0);
    const previous = renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, pixels);
    } finally {
      renderer.setRenderTarget(previous);
      scene.remove(group);
      release();
      duplicate?.group.removeFromParent();
      duplicate?.release();
    }
    const stride = SIZE * 4;
    for (let row = 0; row < SIZE; row++) {
      const source = (SIZE - 1 - row) * stride;
      image.data.set(pixels.subarray(source, source + stride), row * stride);
    }
    ctx.putImageData(image, 0, 0);
    return canvas;
  };
}

export function playJumpscare(audio: AudioSynth, portrait?: HTMLCanvasElement): Promise<void> {
  return new Promise((resolve) => {
    const root = document.getElementById('scare')!;
    const canvas = document.getElementById('scareCanvas') as HTMLCanvasElement;
    const ctx = canvas.getContext('2d')!;
    root.classList.remove('hidden');
    canvas.height = 512;
    canvas.width = Math.max(1, Math.round(canvas.height * root.clientWidth / Math.max(1, root.clientHeight)));
    audio.scare();

    let start: number | undefined;
    const draw = (now: number): void => {
      start ??= now;
      const t = Math.min(1, (now - start) / 560);
      const pulse = Math.sin(t * 23) * (1 - t);
      const jitter = () => (Math.random() - 0.5) * (8 + 24 * (1 - t));
      const { width, height } = canvas;
      const size = height * (1.08 + 1.25 * (1 - (1 - t) ** 3));
      const x = (width - size) / 2 + jitter();
      const y = (height - size) / 2 + jitter() + pulse * 9;

      ctx.fillStyle = '#130e11';
      ctx.fillRect(0, 0, width, height);
      if (portrait) {
        ctx.drawImage(portrait, x, y, size, size);
        const tear = Math.floor(height * (0.38 + Math.random() * 0.25));
        if (t < 0.65 && Math.random() < 0.38) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, tear, width, 3 + Math.random() * 12);
          ctx.clip();
          ctx.drawImage(portrait, x + jitter() * 2.5, y, size, size);
          ctx.restore();
        }
      }
      const vignette = ctx.createRadialGradient(width / 2, height / 2, height * 0.18, width / 2, height / 2, Math.hypot(width, height) * 0.52);
      vignette.addColorStop(0, 'rgba(15, 4, 6, 0)');
      vignette.addColorStop(1, '#060407');
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, width, height);

      if (t < 0.12) {
        ctx.fillStyle = `rgba(203, 217, 240, ${(1 - t / 0.12) * 0.74})`;
        ctx.fillRect(0, 0, width, height);
      }
      ctx.fillStyle = 'rgba(180, 196, 213, 0.09)';
      for (let i = 0; i < 32; i++) {
        ctx.fillRect(0, Math.random() * height, width, 0.5 + Math.random() * 1.5);
      }
      if (t < 1) {
        requestAnimationFrame(draw);
      } else {
        setTimeout(() => {
          root.classList.add('hidden');
          resolve();
        }, 350);
      }
    };
    setTimeout(() => requestAnimationFrame(draw), 60);
  });
}
