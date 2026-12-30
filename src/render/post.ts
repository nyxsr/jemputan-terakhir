import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js';
import { MotionBlurPass } from './motionblur';
import { VolumetricFogPass } from './volumetric';
import { VHSPass } from './vhs';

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
    this.composer.addPass(new RenderPass(scene, camera));
    this.motionBlur.setCamera(camera);
    this.composer.addPass(this.motionBlur);
    this.fogPass = new VolumetricFogPass(scene);
    this.fogPass.setCamera(camera);
    this.composer.addPass(this.fogPass);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.55, 0.75, 0.72);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.fxaa = new FXAAPass();
    this.composer.addPass(this.fxaa);
    this.composer.addPass(this.vhs); // tape grain last, so FXAA never blurs it
  }

  get vhsPass(): VHSPass {
    return this.vhs;
  }

  /** Per-frame uniforms + final HDR render (tone mapping happens in OutputPass). */
  render(dt: number, opts: { fogBoost?: number; fogDensity?: number } = {}): void {
    this.time += dt;
    this.camera.updateMatrixWorld();
    this.camera.updateProjectionMatrix();
    this.fogPass.update(
      this.camera,
      this.time,
      opts.fogBoost ?? 0,
      opts.fogDensity ?? 0.0034,
    );
    this.vhs.update(this.time);
    this.vhs.uniforms.tDepth.value = this.fogPass.depthTexture;
    this.composer.render(dt);
  }

  setSize(w: number, h: number, performance = false): void {
    const pr = this.renderer.getPixelRatio();
    if (pr !== this.pixelRatio) {
      this.pixelRatio = pr;
      this.composer.setPixelRatio(pr);
    }
    this.composer.setSize(w, h);
    const depthScale = performance ? 0.65 : 1;
    this.fogPass.setSize(Math.max(1, Math.round(w * pr * depthScale)), Math.max(1, Math.round(h * pr * depthScale)));
    this.fxaa.setSize(w * pr, h * pr);
  }
}
