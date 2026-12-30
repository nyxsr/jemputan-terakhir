import * as THREE from 'three';

/**
 * Cheap subsurface scattering for passenger skin: the classic GDC
 * "Approximating Translucency" term — a view/light wrap dot product added to
 * emissive — driven by the bike's headlight (the only strong light near a
 * passenger). Normal riders get a subtle warm rim through ears/hands;
 * anomalies get parameters that read as *wrong*: too translucent, too waxy,
 * spread too far, tint drifted off skin color.
 *
 * All uniforms live in ONE shared object so the frame loop updates the
 * headlight position once, and every skin material follows.
 */

export interface SSSParams {
  strength: number;
  distortion: number;
  power: number;
  scale: number;
  /** fall-off with distance from the headlight */
  attenuation: number;
  tint: number;
}

export const SSS_NORMAL: SSSParams = {
  strength: 0.30, distortion: 0.62, power: 3.2, scale: 0.6, attenuation: 0.5, tint: 0xc4705a,
};

export const SSS_ANOMALY: SSSParams = {
  strength: 0.8, distortion: 1.05, power: 2.6, scale: 0.9, attenuation: 0.3, tint: 0xa8c4ae,
};

export const sssUniforms = {
  uSSSLightPos: { value: new THREE.Vector3(0, 1, 0) },
  uSSSLightColor: { value: new THREE.Color(1.35, 1.18, 0.88) },
};

/** Inject the translucency term into a MeshStandardMaterial (skin). */
export function applySkinSSS(mat: THREE.MeshStandardMaterial, p: SSSParams): void {
  const mat3 = mat;
  mat3.onBeforeCompile = (sh) => {
    sh.uniforms.uSSSLightPos = sssUniforms.uSSSLightPos;
    sh.uniforms.uSSSLightColor = sssUniforms.uSSSLightColor;
    sh.uniforms.uSSSStrength = { value: p.strength };
    sh.uniforms.uSSSDistortion = { value: p.distortion };
    sh.uniforms.uSSSPower = { value: p.power };
    sh.uniforms.uSSSScale = { value: p.scale };
    sh.uniforms.uSSSAttenuation = { value: p.attenuation };
    const tint = new THREE.Color(p.tint).convertSRGBToLinear();
    sh.uniforms.uSSSTint = { value: tint };
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uSSSLightPos;
uniform vec3 uSSSLightColor;
uniform float uSSSStrength;
uniform float uSSSDistortion;
uniform float uSSSPower;
uniform float uSSSScale;
uniform float uSSSAttenuation;
uniform vec3 uSSSTint;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          // view-space SSS: light wrapping through thin skin (ears, jaw, hands)
          vec3 sssN = normalize(normal);
          vec3 sssLp = (viewMatrix * vec4(uSSSLightPos, 1.0)).xyz;
          vec3 sssL = sssLp - vViewPosition;
          float sssDist = length(sssL);
          sssL /= max(sssDist, 1e-4);
          vec3 sssV = normalize(vViewPosition);
          vec3 sssH = sssL + sssN * uSSSDistortion;
          float sssDot = pow(clamp(dot(sssV, -sssH), 0.0, 1.0), uSSSPower) * uSSSScale;
          float sssAtt = 1.0 / (1.0 + sssDist * uSSSAttenuation * 4.0);
          totalEmissiveRadiance += uSSSTint * sssDot * uSSSStrength * sssAtt * uSSSLightColor;
        }`,
      );
  };
  mat3.customProgramCacheKey = () => `skin-sss-${p.strength}-${p.distortion}-${p.tint}`;
}
