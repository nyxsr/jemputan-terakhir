import * as THREE from 'three';

/**
 * Road surface displacement, entirely in the vertex shader: value-noise
 * undulation + rare pothole depressions, with analytically recomputed normals
 * so lighting follows the bumps. The road silhouette genuinely waves — the
 * bike stays on y=0 (pure visual, zero physics). `setBoost` drives the
 * "breathing road" pass during mid-ride anomaly events (fogBoost pattern).
 */
export interface RoadDisplacement {
  setBoost(boost: number, time: number): void;
}

const GLSL_NOISE = /* glsl */ `
float dHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float dNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = dHash(i);
  float b = dHash(i + vec2(1.0, 0.0));
  float c = dHash(i + vec2(0.0, 1.0));
  float d = dHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float roadHeight(vec2 p) {
  float h = dNoise(p * 0.52) * 0.036 + dNoise(p * 1.9 + 13.1) * 0.013;
  float pot = dNoise(p * 0.13 + 37.7);
  h += smoothstep(0.60, 0.82, pot) * -0.075;
  return h;
}
`;

export function applyRoadDisplacement(mat: THREE.MeshStandardMaterial): RoadDisplacement {
  const uniforms = {
    uDispAmp: { value: 1 },
    uDispBoost: { value: 0 },
    uTime: { value: 0 },
  };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uDispAmp;
uniform float uDispBoost;
uniform float uTime;
${GLSL_NOISE}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
vec2 dWp = position.xz;
float dH = roadHeight(dWp);
float dE = 0.4;
float dHx = roadHeight(dWp + vec2(dE, 0.0));
float dHz = roadHeight(dWp + vec2(0.0, dE));
objectNormal = normalize(vec3(-(dHx - dH) / dE, 1.0, -(dHz - dH) / dE));
float dBreath = (dNoise(dWp * 0.35 + 3.3) - 0.5) * 0.11 * uDispBoost
  + sin(uTime * 1.6 + dWp.x * 0.5 + dWp.y * 0.43) * 0.03 * uDispBoost;
float dLift = (dH + dBreath) * uDispAmp;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
transformed.y += dLift;`);
  };
  mat.customProgramCacheKey = () => 'road-displacement';
  return {
    setBoost(boost: number, time: number): void {
      uniforms.uDispBoost.value = boost;
      uniforms.uTime.value = time;
    },
  };
}
