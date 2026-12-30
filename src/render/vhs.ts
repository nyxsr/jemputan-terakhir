import * as THREE from 'three';
import { Pass } from 'three/examples/jsm/postprocessing/Pass.js';

const VHS_FRAG = /* glsl */ `
#include <packing>
uniform sampler2D tDiffuse;
uniform sampler2D tDepth;
uniform float uTime;
uniform float uGrain;
uniform float uScan;
uniform float uChroma;
uniform vec3 uTint;
uniform float uVignette;
varying vec2 vUv;

float nhash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

void main() {
  vec2 uv = vUv;
  vec2 d = uv - 0.5;

  // tape wobble: fine line jitter + rare bigger tracking glitch
  float wobble = sin(uv.y * 240.0 + uTime * 7.0) * 0.00035;
  float glitch = step(0.985, fract(uTime * 0.13)) * sin(uv.y * 9.0 + uTime * 55.0) * 0.0015;
  uv.x += wobble + glitch;

  // chroma bleed: R/B split grows toward the frame edges
  float off = uChroma * dot(d, d) * 2.0;
  vec3 col;
  col.r = texture2D(tDiffuse, uv + vec2(off, 0.0)).r;
  col.g = texture2D(tDiffuse, uv).g;
  col.b = texture2D(tDiffuse, uv - vec2(off, 0.0)).b;

  // sky pixels (never depth-rendered) keep their cold night color;
  // the sodium grade belongs to the lamp-lit world only
  float depth = unpackRGBAToDepth(texture2D(tDepth, vUv));
  float world = 1.0 - step(depth, 0.0005);

  // warm sodium grade: tint + amber shadow lift + soft S-curve
  vec3 graded = col * uTint;
  float lum = dot(graded, vec3(0.299, 0.587, 0.114));
  graded += vec3(0.050, 0.028, 0.008) * (1.0 - lum);
  graded = mix(graded, graded * graded * (3.0 - 2.0 * clamp(graded, 0.0, 1.0)), 0.22);
  col = mix(col, graded, world);

  // scanlines (slow roll) — the whole tape, sky included
  col *= 1.0 - uScan * (0.5 + 0.5 * sin(gl_FragCoord.y * 3.14159 + uTime * 2.0));

  // analog grain — strongest in the darker mids, like tape noise
  vec2 gp = gl_FragCoord.xy + vec2(fract(uTime * 13.7) * 913.0, fract(uTime * 7.3) * 517.0);
  float g = nhash(gp) - 0.5;
  col += g * uGrain * (1.15 - 0.6 * lum);

  // CRT vignette
  float vig = smoothstep(1.3, 0.42, length(d) * 1.45);
  col *= mix(1.0, vig, uVignette);

  gl_FragColor = vec4(col, 1.0);
}
`;

const QUAD_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/**
 * VHS tape look, applied after tone mapping (LDR): chroma bleed, scanlines,
 * animated grain, tape wobble, warm sodium grade and a CRT vignette.
 * The color grade is masked by the fog pass's packed depth so the night sky
 * (moon + stars only) keeps its cold color.
 */
export class VHSPass extends Pass {
  readonly uniforms: Record<string, THREE.IUniform>;
  private readonly mat: THREE.ShaderMaterial;
  private readonly fsScene = new THREE.Scene();
  private readonly fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  constructor() {
    super();
    this.needsSwap = true;
    this.uniforms = {
      tDiffuse: { value: null },
      tDepth: { value: null },
      uTime: { value: 0 },
      uGrain: { value: 0.046 },
      uScan: { value: 0.06 },
      uChroma: { value: 0.0022 },
      uTint: { value: new THREE.Vector3(1.24, 1.03, 0.60) },
      uVignette: { value: 0.45 },
    };
    this.mat = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: VHS_FRAG,
      uniforms: this.uniforms,
      depthTest: false,
      depthWrite: false,
    });
    this.fsScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat));
  }

  update(time: number): void {
    this.uniforms.uTime.value = time;
  }

  render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    this.uniforms.tDiffuse.value = readBuffer.texture;
    const prevRT = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    renderer.autoClear = false;
    renderer.render(this.fsScene, this.fsCam);
    renderer.setRenderTarget(prevRT);
    renderer.autoClear = prevAutoClear;
  }
}
