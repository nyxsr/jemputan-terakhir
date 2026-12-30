import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js';
import { MotionBlurPass } from './motionblur';
import { VolumetricFogPass, type LampInfo } from './volumetric';
import { VHSPass } from './vhs';

// Preserve the scene depth for fog and VHS while color buffers ping-pong.
class ScenePass extends RenderPass {
  override render(renderer: THREE.WebGLRenderer, write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget, delta: number, mask: boolean): void {
    renderer.autoClearDepth = true;
    try {
      super.render(renderer, write, read, delta, mask);
    } finally {
      renderer.autoClearDepth = false;
    }
  }
}

/**
 * HDR post pipeline:
 *   RenderPass (linear HDR halffloat + depth) →
 *   MotionBlurPass (per-object ghosts) →
 *   VolumetricFogPass (depth-aware height fog) →
 *   UnrealBloomPass (HDR bloom, pre-tonemap threshold) →
 *   OutputPass (ACES filmic tone mapping + sRGB) →
 *   FXAAPass.
 */
export class PostFX {
  readonly composer: EffectComposer;
  readonly motionBlur = new MotionBlurPass();
  private readonly fogPass: VolumetricFogPass;

  get fogUniforms(): Record<string, THREE.IUniform> {
    return this.fogPass.uniforms;
  }
  private readonly bloom: UnrealBloomPass;
  private readonly fxaa: FXAAPass;
  private readonly vhs = new VHSPass();
  private readonly camera: THREE.PerspectiveCamera;
  private time = 0;
  private pixelRatio: number;

  /** accumulated render time — advances even in the headless autotest path */
  get elapsed(): number {
    return this.time;
  }

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
  ) {
    this.camera = camera;
    this.pixelRatio = renderer.getPixelRatio();
    const size = renderer.getSize(new THREE.Vector2());
    this.composer = new EffectComposer(renderer);
    for (const buffer of [this.composer.renderTarget1, this.composer.renderTarget2]) {
      buffer.depthTexture = new THREE.DepthTexture(buffer.width, buffer.height, THREE.UnsignedIntType);
    }
    this.composer.addPass(new ScenePass(scene, camera));
    this.motionBlur.setCamera(camera);
    this.composer.addPass(this.motionBlur);
    this.fogPass = new VolumetricFogPass();
    this.composer.addPass(this.fogPass);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.55, 0.75, 0.72);
    this.composer.addPass(this.bloom);
    const output = new OutputPass();
    output.material.depthTest = output.material.depthWrite = false;
    this.composer.addPass(output);
    this.fxaa = new FXAAPass();
    this.fxaa.material.depthTest = this.fxaa.material.depthWrite = false;
    this.composer.addPass(this.fxaa);
    this.composer.addPass(this.vhs); // tape grain last, so FXAA never blurs it
  }

  get vhsPass(): VHSPass {
    return this.vhs;
  }

  /** Per-frame uniforms + final HDR render (tone mapping happens in OutputPass). */
  render(dt: number, opts: { fogBoost?: number; fogDensity?: number; lamps?: LampInfo[] } = {}): void {
    this.time += dt;
    this.camera.updateMatrixWorld();
    this.camera.updateProjectionMatrix();
    this.fogPass.update(
      this.camera,
      this.time,
      opts.fogBoost ?? 0,
      opts.fogDensity ?? 0.0034,
    );
    this.fogPass.setPracticals(opts.lamps ?? [], this.time);
    this.vhs.update(this.time);
    this.vhs.uniforms.tDepth.value = this.composer.readBuffer.depthTexture;
    const clearDepth = this.renderer.autoClearDepth;
    try {
      this.composer.render(dt);
    } finally {
      this.renderer.autoClearDepth = clearDepth;
    }
  }

  setSize(w: number, h: number): void {
    const pr = this.renderer.getPixelRatio();
    if (pr !== this.pixelRatio) {
      this.pixelRatio = pr;
      this.composer.setPixelRatio(pr);
    }
    this.composer.setSize(w, h);
    this.fxaa.setSize(w * pr, h * pr);
  }
}
