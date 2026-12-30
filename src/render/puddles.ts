import * as THREE from 'three';
import type { RoadData } from '../types';
import { roadHalfWidth } from '../world/city';
import { addSpatialMesh } from '../world/spatial';

const PUDDLE_LAYER = 4;

const PUDDLE_VERT = /* glsl */ `
attribute float aSeed;
varying vec3 vWorld;
varying vec2 vUv;
varying float vSeed;
void main() {
  vSeed = aSeed;
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const PUDDLE_FRAG = /* glsl */ `
uniform sampler2D tReflect;
uniform mat4 uMirrorProjView;
uniform float uTime;
varying vec3 vWorld;
varying vec2 vUv;
varying float vSeed;

void main() {
  float mask = smoothstep(0.5, 0.38, length(vUv - 0.5));
  if (mask <= 0.001) discard;

  // rain-ripple normal perturbation
  vec2 rp = vWorld.xz * 6.5;
  float w1 = sin(rp.x * 1.7 + uTime * 2.2 + vSeed * 17.0);
  float w2 = sin(rp.y * 2.3 - uTime * 1.7 + vSeed * 9.0);
  float w3 = sin((rp.x + rp.y) * 3.1 + uTime * 3.1);
  vec2 rip = vec2(w1 + 0.5 * w3, w2 - 0.5 * w3) * 0.011 * (0.5 + 0.5 * vSeed);

  // planar reflection: project the world point through the mirrored camera
  vec4 rp4 = uMirrorProjView * vec4(vWorld.x, 0.0, vWorld.z, 1.0);
  vec2 ruv = rp4.xy / max(rp4.w, 1e-4) * 0.5 + 0.5 + rip;
  vec3 refl = texture2D(tReflect, clamp(ruv, vec2(0.001), vec2(0.999))).rgb;

  vec3 V = normalize(cameraPosition - vWorld);
  float fres = pow(1.0 - max(V.y, 0.0), 1.5);
  vec3 base = vec3(0.017, 0.020, 0.026);
  vec3 col = base + refl * (0.28 + 0.95 * fres);
  gl_FragColor = vec4(col, mask * (0.5 + 0.5 * fres));
}
`;

/**
 * Planar reflections: one mirrored camera renders the whole scene (once per
 * two frames) into a shared HDR texture; every puddle fragment projects
 * itself through the mirror matrix and samples it with ripple distortion
 * and a fresnel falloff. Puddles live on layer 4 so mirror views never
 * recurse into themselves.
 */
export class PuddleReflections {
  readonly group = new THREE.Group();
  private readonly rt: THREE.WebGLRenderTarget;
  private readonly mirrorCam = new THREE.PerspectiveCamera(72, 1, 0.3, 1100);
  private readonly mat: THREE.ShaderMaterial;
  private readonly mirrorPV = new THREE.Matrix4();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly renderer: THREE.WebGLRenderer,
    roads: RoadData[],
    spatial = true,
  ) {
    this.group.name = 'puddles';
    const geo = this.buildGeometry(roads);
    this.rt = new THREE.WebGLRenderTarget(512, 512, { type: THREE.HalfFloatType, depthBuffer: true });
    this.mat = new THREE.ShaderMaterial({
      vertexShader: PUDDLE_VERT,
      fragmentShader: PUDDLE_FRAG,
      uniforms: {
        tReflect: { value: this.rt.texture },
        uMirrorProjView: { value: this.mirrorPV },
        uTime: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, this.mat);
    mesh.renderOrder = 3;
    if (spatial) addSpatialMesh(this.group, mesh);
    else this.group.add(mesh);
    for (const cell of this.group.children) cell.layers.set(PUDDLE_LAYER);
    scene.add(this.group);
  }

  /** Irregular blobs scattered along roads across the whole map, one draw call. */
  private buildGeometry(roads: RoadData[]): THREE.BufferGeometry {
    let s = 1337;
    const rng = (): number => {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      return s / 0x7fffffff;
    };
    const pos: number[] = [];
    const uv: number[] = [];
    const seed: number[] = [];
    for (const r of roads) {
      const hw = roadHalfWidth(r.k);
      for (let i = 1; i < r.p.length; i++) {
        const [x0, z0] = r.p[i - 1];
        const [x1, z1] = r.p[i];
        const len = Math.hypot(x1 - x0, z1 - z0);
        if (len < 10) continue;
        const count = Math.floor(len / 34);
        for (let b = 0; b < count; b++) {
          if (rng() > 0.22) continue;
          const t = rng();
          const lat = (rng() - 0.5) * hw * 1.1;
          const dx = (x1 - x0) / len;
          const dz = (z1 - z0) / len;
          const cx = x0 + (x1 - x0) * t - dz * lat;
          const cz = z0 + (z1 - z0) * t + dx * lat;
          const radius = (0.45 + rng() * 1.1) * (0.6 + hw * 0.09);
          const y = 0.065 + rng() * 0.015;
          const phA = rng() * 6.28;
          const phB = rng() * 6.28;
          const blobSeed = rng();
          const segs = 12;
          const ring: [number, number, number][] = [];
          for (let k = 0; k <= segs; k++) {
            const a = (k / segs) * Math.PI * 2;
            const wob = 0.74
              + 0.20 * Math.sin(a * 3 + phA)
              + 0.14 * Math.sin(a * 5 + phB)
              + 0.08 * Math.sin(a * 8 + phA * 2);
            const rr = radius * wob;
            ring.push([cx + Math.cos(a) * rr, y, cz + Math.sin(a) * rr]);
          }
          const pushVert = (x: number, yy: number, z: number, u: number, v: number): void => {
            pos.push(x, yy, z);
            uv.push(u, v);
            seed.push(blobSeed);
          };
          for (let k = 0; k < segs; k++) {
            const [ax, , az] = ring[k];
            const [bx, , bz] = ring[k + 1];
            const au = 0.5 + Math.cos(((k / segs) * Math.PI * 2)) * 0.5;
            const av = 0.5 + Math.sin(((k / segs) * Math.PI * 2)) * 0.5;
            const bu = 0.5 + Math.cos((((k + 1) / segs) * Math.PI * 2)) * 0.5;
            const bv = 0.5 + Math.sin((((k + 1) / segs) * Math.PI * 2)) * 0.5;
            pushVert(cx, y, cz, 0.5, 0.5);
            pushVert(ax, y, az, au, av);
            pushVert(bx, y, bz, bu, bv);
          }
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1));
    return g;
  }

  setPerformance(enabled: boolean): void {
    const size = enabled ? 256 : 512;
    this.rt.setSize(size, size);
    this.mirrorCam.far = enabled ? 340 : 1100;
    this.mirrorCam.updateProjectionMatrix();
  }

  /** Place the mirrored camera and (at half rate) refresh the shared reflection. */
  update(camera: THREE.PerspectiveCamera, time: number, frame: number, interval = 2): void {
    this.mat.uniforms.uTime.value = time;
    if (frame % interval !== 0) return;
    const p = camera.position;
    this.mirrorCam.position.set(p.x, -p.y, p.z);
    this.mirrorCam.rotation.set(-camera.rotation.x, camera.rotation.y, -camera.rotation.z, 'YXZ');
    this.mirrorCam.updateMatrixWorld();
    this.mirrorPV.multiplyMatrices(this.mirrorCam.projectionMatrix, this.mirrorCam.matrixWorldInverse);

    const prevRT = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.rt);
    this.renderer.render(this.scene, this.mirrorCam);
    this.renderer.setRenderTarget(prevRT);
  }
}
