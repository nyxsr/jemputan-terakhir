import * as THREE from 'three';
import { mulberry32 } from '../rng';

const COUNT = 1500;
const WAKE_COUNT = 72;

const PARTICLE_VERT = /* glsl */ `
attribute float aSeed;
attribute float aSize;
attribute float aLife;
uniform float uTime;
uniform vec3 uCamPos;
uniform vec3 uBeamOrigin;
uniform vec3 uBeamDirection;
uniform float uWake;
uniform float uMist;
varying float vFade;
varying float vWarm;
varying float vLight;
varying float vWake;
void main() {
  vec3 world = position;
  float life = aLife;
  if (uWake < 0.5) {
    vec3 span = vec3(58.0, 13.0, 58.0);
    vec3 p = position * span;
    vec3 vel = vec3(sin(aSeed * 43.0) * 0.36 + 0.3, 0.05 + sin(aSeed * 17.0) * 0.04, cos(aSeed * 29.0) * 0.35);
    p += vel * uTime;
    p.xz += vec2(sin(p.z * 0.28 + uTime * 0.38), cos(p.x * 0.23 + uTime * 0.28)) * 0.80;
    vec3 rel = mod(p - uCamPos + span * 0.5, span) - span * 0.5;
    world = vec3(uCamPos.x + rel.x, mod(p.y, span.y), uCamPos.z + rel.z);
    life = 0.75 + 0.25 * sin(uTime * (1.1 + aSeed * 2.2) + aSeed * 40.0);
    life *= 1.0 - smoothstep(18.0, 28.0, length(rel.xz));
  }
  vec3 ray = world - uBeamOrigin;
  float dist = length(ray);
  float beam = dot(ray / max(dist, 0.001), uBeamDirection);
  vLight = smoothstep(0.974, 0.996, beam) * (1.0 - smoothstep(4.0, 19.0, dist));
  vWarm = (1.0 - uWake) * step(0.985, aSeed);
  vFade = life * (1.0 + uMist * 0.8);
  vWake = uWake;
  vec4 mv = viewMatrix * vec4(world, 1.0);
  gl_PointSize = clamp(aSize * (150.0 / max(-mv.z, 1.0)), 1.0, mix(5.0, 54.0, uWake));
  gl_Position = projectionMatrix * mv;
}
`;

const PARTICLE_FRAG = /* glsl */ `
varying float vFade;
varying float vWarm;
varying float vLight;
varying float vWake;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = 1.0 - smoothstep(0.06, 0.5, d);
  vec3 color = mix(vec3(0.19, 0.25, 0.34), vec3(1.15, 0.62, 0.22), max(vWarm, vLight));
  float strength = mix(0.12 + vWarm * 0.8 + vLight * 0.65, 0.095 + vLight * 0.2, vWake);
  gl_FragColor = vec4(color * strength, a * a * vFade);
}
`;

/** Camera-local airborne motes plus a bounded, world-space dust wake from the motorcycle. */
export class GPUParticles {
  private readonly rng = mulberry32(619238);
  private readonly uniforms = {
    uTime: { value: 0 },
    uCamPos: { value: new THREE.Vector3() },
    uBeamOrigin: { value: new THREE.Vector3() },
    uBeamDirection: { value: new THREE.Vector3() },
    uMist: { value: 0 },
  };
  private readonly ambient: THREE.Points;
  private readonly wake: THREE.Points;
  private readonly velocity = new Float32Array(WAKE_COUNT * 3);
  private readonly lastBike = new THREE.Vector3();
  private readonly stepDirection = new THREE.Vector3();
  private started = false;
  private cursor = 0;
  private residue = 0;

  constructor(scene: THREE.Scene) {
    this.ambient = this.makePoints(COUNT, false);
    this.wake = this.makePoints(WAKE_COUNT, true);
    scene.add(this.ambient, this.wake);
  }

  private makePoints(count: number, wake: boolean): THREE.Points {
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count);
    const sizes = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      if (!wake) positions.set([this.rng(), this.rng(), this.rng()], i * 3);
      seeds[i] = this.rng();
      sizes[i] = wake ? 1.4 + this.rng() * 1.6 : 0.55 + this.rng() * 1.25;
    }
    const position = new THREE.BufferAttribute(positions, 3);
    const life = new THREE.BufferAttribute(new Float32Array(count), 1);
    if (wake) {
      position.setUsage(THREE.DynamicDrawUsage);
      life.setUsage(THREE.DynamicDrawUsage);
    }
    geo.setDrawRange(0, count);
    geo.setAttribute('position', position);
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aLife', life);
    const mat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      uniforms: { ...this.uniforms, uWake: { value: Number(wake) } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const points = new THREE.Points(geo, mat);
    points.renderOrder = 7;
    points.frustumCulled = false;
    return points;
  }

  setPerformance(enabled: boolean): void {
    this.ambient.geometry.setDrawRange(0, enabled ? 700 : COUNT);
    this.wake.geometry.setDrawRange(0, enabled ? WAKE_COUNT / 2 : WAKE_COUNT);
    this.cursor = 0;
    const life = this.wake.geometry.getAttribute('aLife');
    life.array.fill(0);
    life.needsUpdate = true;
  }

  update(dt: number, time: number, camera: THREE.Vector3, bike: THREE.Vector3, beam: THREE.Object3D, mist: number): void {
    this.uniforms.uTime.value = time;
    this.uniforms.uCamPos.value.copy(camera);
    this.uniforms.uBeamOrigin.value.copy(beam.position);
    this.uniforms.uBeamDirection.value.set(0, 0, -1).applyQuaternion(beam.quaternion);
    this.uniforms.uMist.value = mist;

    const count = this.wake.geometry.drawRange.count;
    const pos = this.wake.geometry.getAttribute('position');
    const life = this.wake.geometry.getAttribute('aLife');
    const p = pos.array;
    const l = life.array;
    const velocity = this.velocity;
    if (!this.started) {
      this.lastBike.copy(bike);
      this.started = true;
    }

    const travel = this.stepDirection.subVectors(bike, this.lastBike).length();
    let dirty = false;
    for (let i = 0; i < count; i++) {
      if (l[i] <= 0) continue;
      const j = i * 3;
      l[i] = Math.max(0, l[i] - dt * 0.69);
      p[j] += (velocity[j] + Math.sin(p[j + 2] * 0.7 + time) * 0.16) * dt;
      p[j + 1] += velocity[j + 1] * dt;
      p[j + 2] += velocity[j + 2] * dt;
      dirty = true;
    }
    if (travel > 6) {
      l.fill(0);
      this.residue = 0;
      dirty = true;
    } else if (travel > dt * 1.5) {
      const interval = 0.65;
      const distance = travel + this.residue;
      const emit = Math.floor(distance / interval);
      const lateralX = this.stepDirection.z / travel;
      const lateralZ = -this.stepDirection.x / travel;
      for (let i = 0; i < emit; i++) {
        const at = (interval * (i + 1) - this.residue) / travel;
        const slot = this.cursor++ % count;
        const j = slot * 3;
        const side = (this.rng() - 0.5) * 0.9;
        p[j] = this.lastBike.x + this.stepDirection.x * at + lateralX * side;
        p[j + 1] = 0.13 + this.rng() * 0.19;
        p[j + 2] = this.lastBike.z + this.stepDirection.z * at + lateralZ * side;
        velocity[j] = lateralX * side * 0.85 + 0.22;
        velocity[j + 1] = 0.14 + this.rng() * 0.27;
        velocity[j + 2] = lateralZ * side * 0.85;
        l[slot] = Math.min(0.80, 0.28 + travel / Math.max(dt, 0.001) * 0.028);
      }
      this.residue = distance - emit * interval;
      dirty ||= emit > 0;
    }
    if (dirty) {
      pos.needsUpdate = true;
      life.needsUpdate = true;
    }
    this.wake.visible = dirty;
    this.lastBike.copy(bike);
  }
}
