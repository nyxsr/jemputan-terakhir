import * as THREE from 'three';

const COUNT = 2400;

const PARTICLE_VERT = /* glsl */ `
attribute float aSeed;
attribute float aSize;
uniform float uTime;
uniform vec3 uCamPos;
varying float vFade;
varying float vWarm;
void main() {
  vec3 span = vec3(58.0, 16.0, 58.0);
  vec3 p = position * span; // position attr = per-particle random seed 0..1
  vec3 vel = vec3(sin(aSeed * 43.0) * 0.35 + 0.3, 0.05 + sin(aSeed * 17.0) * 0.04, cos(aSeed * 29.0) * 0.35);
  p += vel * uTime;
  vec3 rel = mod(p - uCamPos + span * 0.5, span) - span * 0.5;
  vec3 world = vec3(uCamPos.x + rel.x, mod(p.y, span.y), uCamPos.z + rel.z);
  vec4 mv = viewMatrix * vec4(world, 1.0);
  float tw = 0.55 + 0.45 * sin(uTime * (1.1 + aSeed * 2.2) + aSeed * 40.0);
  vFade = tw;
  vWarm = step(0.965, aSeed); // rare drifting embers / fireflies
  gl_PointSize = min(aSize * (150.0 / max(-mv.z, 1.0)), 6.0);
  gl_Position = projectionMatrix * mv;
}
`;

const PARTICLE_FRAG = /* glsl */ `
varying float vFade;
varying float vWarm;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.06, d);
  vec3 col = mix(vec3(0.30, 0.37, 0.50), vec3(1.15, 0.62, 0.22), vWarm);
  gl_FragColor = vec4(col * a * vFade * (vWarm > 0.5 ? 1.5 : 0.13), a * 0.5);
}
`;

/**
 * GPU particles: a field of drifting ash motes (with rare warm embers)
 * that wraps around the camera. All motion/twinkle runs in the vertex
 * shader — zero per-frame CPU work beyond two uniforms.
 */
export class GPUParticles {
  readonly points: THREE.Points;
  private readonly mat: THREE.ShaderMaterial;

  constructor(scene: THREE.Scene) {
    const pos = new Float32Array(COUNT * 3);
    const seed = new Float32Array(COUNT);
    const size = new Float32Array(COUNT);
    for (let i = 0; i < COUNT; i++) {
      pos[i * 3] = Math.random();
      pos[i * 3 + 1] = Math.random();
      pos[i * 3 + 2] = Math.random();
      seed[i] = Math.random();
      size[i] = 0.7 + Math.random() * 1.7;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6); // never cull; follows camera in-shader
    this.mat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uCamPos: { value: new THREE.Vector3() },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.renderOrder = 5;
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  update(time: number, camPos: THREE.Vector3): void {
    this.mat.uniforms.uTime.value = time;
    (this.mat.uniforms.uCamPos.value as THREE.Vector3).copy(camPos);
  }
}
