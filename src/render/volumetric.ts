import * as THREE from 'three';
import { Pass } from 'three/examples/jsm/postprocessing/Pass.js';

export interface LampInfo {
  x: number;
  z: number;
  on: boolean;
  flicker: boolean;
}

const FOG_FRAG = /* glsl */ `
#include <packing>
uniform sampler2D tDiffuse;
uniform sampler2D tDepth;
uniform mat4 uInvProjView;
uniform vec3 uCamPos;
uniform vec3 uFogColor;
uniform vec3 uMoonDir;
uniform vec3 uMoonTint;
uniform float uTime;
uniform float uDensity;
uniform float uHeightFalloff;
uniform float uBoost;
uniform float uDebug;
varying vec2 vUv;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * vnoise(p);
    p = p * 2.07 + vec2(11.9, 5.3);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec4 src = texture2D(tDiffuse, vUv);
  float depth = unpackRGBAToDepth(texture2D(tDepth, vUv));
  if (uDebug > 2.5 && uDebug < 3.5) { gl_FragColor = vec4(vec3(depth), 1.0); return; }
  // 0 = sky (never depth-rendered), 1 = far plane — both pass through
  if (depth >= 0.9999 || depth <= 0.0005) { gl_FragColor = src; return; }
  if (uDebug > 1.5) { gl_FragColor = vec4(vec3(depth), 1.0); return; }
  if (uDebug > 0.5) { gl_FragColor = vec4(src.rgb, 1.0); return; }
  vec4 w = uInvProjView * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec3 wp = w.xyz / w.w;
  vec3 to = wp - uCamPos;
  float dist = length(to);
  vec3 rd = to / max(dist, 1e-5);
  if (uDebug > 4.5) { gl_FragColor = vec4(vec3(dist * 0.01), 1.0); return; }

  // analytic exp(-height*k) fog integrated along the view ray
  float k = uHeightFalloff;
  float dh = rd.y;
  float tau = (abs(dh) < 0.03)
    ? uDensity * exp(-k * uCamPos.y) * dist
    : uDensity * exp(-k * uCamPos.y) * (1.0 - exp(-k * dh * dist)) / (k * dh);
  // drifting mist patches
  tau *= 0.55 + 1.15 * fbm(wp.xz * 0.055 + vec2(uTime * 0.045, uTime * 0.03));
  // mid-ride horror event boost (tempered: the world is darker now, so the
  // same multiplier would erase every landmark — keep the event readable)
  tau *= 1.0 + uBoost * 1.9;
  float fog = 1.0 - exp(-max(tau, 0.0));
  if (uDebug > 3.5) { gl_FragColor = vec4(vec3(fog), 1.0); return; }

  // moonlight in-scatter through the mist
  float insc = pow(max(dot(rd, uMoonDir), 0.0), 7.0);
  vec3 fogCol = uFogColor + uMoonTint * insc * 0.7;
  gl_FragColor = vec4(mix(src.rgb, fogCol, fog), src.a);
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
 * Screen-space volumetric fog: reconstructs world position from the depth
 * buffer and integrates analytic height fog (dense ground mist, thinning
 * with altitude) plus moonlight in-scatter, in HDR before tone mapping.
 */
export class VolumetricFogPass extends Pass {
  private readonly mat: THREE.ShaderMaterial;
  private readonly fsScene = new THREE.Scene();
  private readonly fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly depthRT: THREE.WebGLRenderTarget;
  private readonly depthMat: THREE.MeshDepthMaterial;
  readonly uniforms: Record<string, THREE.IUniform>;

  constructor(private readonly scene: THREE.Scene) {
    super();
    this.needsSwap = true;
    this.uniforms = {
      tDiffuse: { value: null },
      tDepth: { value: null },
      uInvProjView: { value: new THREE.Matrix4() },
      uCamPos: { value: new THREE.Vector3() },
      uFogColor: { value: new THREE.Color(0.066, 0.050, 0.030) },
      uMoonDir: { value: new THREE.Vector3(-0.516, 0.774, -0.387).normalize() },
      uMoonTint: { value: new THREE.Color(0.10, 0.14, 0.23) },
      uTime: { value: 0 },
      uDensity: { value: 0.0034 },
      uHeightFalloff: { value: 0.09 },
      uBoost: { value: 0 },
      uDebug: { value: 0 },
    };
    this.mat = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: FOG_FRAG,
      uniforms: this.uniforms,
      depthTest: false,
      depthWrite: false,
    });
    this.fsScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat));
    // dedicated depth prepass (RGBA-packed) — avoids composer depthTexture pitfalls
    this.depthRT = new THREE.WebGLRenderTarget(1, 1, {
      depthBuffer: false,
      stencilBuffer: false,
    });
    this.depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  }

  setSize(w: number, h: number): void {
    this.depthRT.setSize(w, h);
  }

  /** packed-depth texture of the last prepass (sky pixels decode to 0) */
  get depthTexture(): THREE.Texture {
    return this.depthRT.texture;
  }

  update(camera: THREE.PerspectiveCamera, time: number, boost: number, density: number): void {
    // clip → world is (P·V)⁻¹ = camWorld · projInverse — the old reversed
    // order silently inflated every distance, pinning the fog near-opaque
    this.uniforms.uInvProjView.value
      .copy(camera.matrixWorld)
      .multiply(camera.projectionMatrixInverse);
    this.uniforms.uCamPos.value.copy(camera.position);
    this.uniforms.uTime.value = time;
    this.uniforms.uBoost.value = boost;
    this.uniforms.uDensity.value = density;
  }

  render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    this.uniforms.tDiffuse.value = readBuffer.texture;
    const prevRT = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;

    // 1) depth prepass: whole scene as packed depth
    if (this.camera) {
      const prevOverride = this.scene.overrideMaterial;
      this.scene.overrideMaterial = this.depthMat;
      renderer.setRenderTarget(this.depthRT);
      renderer.autoClear = true;
      renderer.render(this.scene, this.camera);
      this.scene.overrideMaterial = prevOverride;
      this.uniforms.tDepth.value = this.depthRT.texture;
    }

    // 2) fog composite into the write buffer
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    renderer.autoClear = false;
    renderer.render(this.fsScene, this.fsCam);
    renderer.setRenderTarget(prevRT);
    renderer.autoClear = prevAutoClear;
  }

  camera: THREE.PerspectiveCamera | null = null;

  setCamera(camera: THREE.PerspectiveCamera): void {
    this.camera = camera;
  }
}

const CONE_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalW;
varying vec3 vWorld;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const CONE_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uTime;
uniform float uSeed;
uniform float uFlicker;
uniform float uIntensity;
varying vec2 vUv;
varying vec3 vNormalW;
varying vec3 vWorld;
void main() {
  float down = pow(vUv.y, 1.5);              // bright at the lamp, fades to the ground
  vec3 V = normalize(cameraPosition - vWorld);
  float edge = pow(1.0 - abs(dot(normalize(vNormalW), V)), 1.25);
  float flick = uFlicker > 0.5
    ? (sin(uTime * 21.0 + uSeed * 13.0) * sin(uTime * 47.0 + uSeed) > -0.25 ? 1.0 : 0.10)
    : 0.9 + 0.1 * sin(uTime * 2.2 + uSeed * 7.0);
  float a = down * edge * flick * uIntensity;
  gl_FragColor = vec4(uColor * a, a);
}
`;

/** diekspor untuk dipakai ulang modul lain (mis. floodlight simready) */
export { CONE_VERT, CONE_FRAG };

const SODIUM_GLOW = new THREE.Color(1.7, 1.05, 0.36);

/**
 * Pooled fake-volumetric light shafts for street lamps: additive cone shells
 * repositioned each update onto the nearest working lamps.
 */
export class LampGlowPool {
  readonly group = new THREE.Group();
  private readonly cones: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial }[] = [];

  constructor(scene: THREE.Scene, count = 10) {
    const geo = new THREE.CylinderGeometry(0.32, 2.6, 5.7, 12, 1, true);
    geo.translate(0, -5.7 / 2, 0); // origin at the lamp head
    for (let i = 0; i < count; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: CONE_VERT,
        fragmentShader: CONE_FRAG,
        uniforms: {
          uColor: { value: SODIUM_GLOW.clone() },
          uTime: { value: 0 },
          uSeed: { value: i * 3.77 },
          uFlicker: { value: 0 },
          uIntensity: { value: 0.62 },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.renderOrder = 6;
      mesh.frustumCulled = true;
      this.cones.push({ mesh, mat });
      this.group.add(mesh);
    }
    scene.add(this.group);
  }

  update(lamps: LampInfo[], time: number): void {
    for (let i = 0; i < this.cones.length; i++) {
      const c = this.cones[i];
      const l = lamps[i];
      if (!l || !l.on) {
        c.mesh.visible = false;
        continue;
      }
      c.mesh.visible = true;
      c.mesh.position.set(l.x, 5.3, l.z);
      c.mat.uniforms.uTime.value = time;
      c.mat.uniforms.uFlicker.value = l.flicker ? 1 : 0;
    }
  }
}

const BEAM_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalW;
varying vec3 vWorld;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const BEAM_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uTime;
uniform float uIntensity;
varying vec2 vUv;
varying vec3 vNormalW;
varying vec3 vWorld;
void main() {
  float along = pow(vUv.y, 1.35);            // bright at the lamp, fades down the beam
  vec3 V = normalize(cameraPosition - vWorld);
  float edge = pow(1.0 - abs(dot(normalize(vNormalW), V)), 1.5);
  float nearFade = smoothstep(1.1, 3.2, length(cameraPosition - vWorld)); // never paint the lens from inside
  float flick = 0.88 + 0.12 * sin(uTime * 31.0) * sin(uTime * 7.3 + 1.7);
  float a = along * edge * flick * nearFade * uIntensity;
  gl_FragColor = vec4(uColor * a, a);
}
`;

const HEADLIGHT_GLOW = new THREE.Color(1.45, 1.36, 1.08);

/**
 * Fake-volumetric headlight beam for the player's motor: a single additive
 * cone shell kept OUTSIDE bike.group (the motion-blur ghost would smear it
 * into a solid shell) and synced to the headlight's world pose every frame.
 */
export class HeadlightBeam {
  readonly mesh: THREE.Mesh;
  private readonly mat: THREE.ShaderMaterial;

  constructor(scene: THREE.Scene) {
    const geo = new THREE.CylinderGeometry(0.22, 1.65, 13.0, 16, 1, true);
    geo.translate(0, -13.0 / 2, 0); // origin at the lamp
    geo.rotateX(-Math.PI / 2);      // axis → -Z (forward)
    geo.rotateX(-0.05);             // slight downward tilt, like the spotlight
    this.mat = new THREE.ShaderMaterial({
      vertexShader: BEAM_VERT,
      fragmentShader: BEAM_FRAG,
      uniforms: {
        uColor: { value: HEADLIGHT_GLOW.clone() },
        uTime: { value: 0 },
        uIntensity: { value: 0.3 },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.renderOrder = 6;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  /** Pin the beam to the bike group's headlight mount (local pos is bike.ts's). */
  sync(bikeGroup: THREE.Object3D, time: number): void {
    this.mat.uniforms.uTime.value = time;
    const p = this.mesh.position;
    const q = bikeGroup.quaternion;
    // local (0, 0.98, -1.6) → world: starts in front of the rider's eye
    p.set(0, 0.98, -1.6).applyQuaternion(q).add(bikeGroup.position);
    this.mesh.quaternion.copy(q);
  }

  setVisible(v: boolean): void {
    this.mesh.visible = v;
  }
}
