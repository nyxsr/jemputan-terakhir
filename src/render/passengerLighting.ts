import * as THREE from 'three';
import type { LampInfo } from './volumetric';

const lampPosition = { value: new THREE.Vector3() };
const lampStrength = { value: 0 };
const skyDirection = { value: new THREE.Vector3(0.4, 0.6, 0.7).normalize() };

export function updatePassengerLighting(x: number, z: number, lamps: LampInfo[], moon: THREE.Vector3, time: number): void {
  const lamp = lamps.find((candidate) => candidate.on);
  skyDirection.value.copy(moon);
  if (!lamp) {
    lampStrength.value = 0;
    return;
  }
  lampPosition.value.set(lamp.x, 5.2, lamp.z);
  const distance = Math.hypot(x - lamp.x, z - lamp.z);
  const flicker = lamp.flicker ? Math.sin(time * 21 + lamp.x) * Math.sin(time * 47 + lamp.z) : 1;
  lampStrength.value = 0.76 * (1 - THREE.MathUtils.smoothstep(distance, 4, 20)) * (flicker > -0.25 ? 1 : 0.08);
}

/** Character-only bounce from the practical key, blue sky fill and a moon rim. */
export function applyPassengerLighting(material: THREE.MeshStandardMaterial): void {
  const compile = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `passenger-three-point:${previousKey}`;
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.uPassengerLamp = lampPosition;
    shader.uniforms.uPassengerLampStrength = lampStrength;
    shader.uniforms.uPassengerSkyDirection = skyDirection;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uPassengerLamp;
        uniform float uPassengerLampStrength;
        uniform vec3 uPassengerSkyDirection;`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        vec3 keyOffset = (viewMatrix * vec4(uPassengerLamp, 1.0)).xyz + vViewPosition;
        vec3 keyDirection = keyOffset / max(length(keyOffset), 0.001);
        float warmKey = max(dot(normal, keyDirection) * 0.65 + 0.35, 0.0) * uPassengerLampStrength;
        vec3 skyUp = normalize(mat3(viewMatrix) * vec3(0.0, 1.0, 0.0));
        float coolFill = mix(0.16, 0.51, dot(normal, skyUp) * 0.5 + 0.5);
        vec3 moon = normalize(mat3(viewMatrix) * uPassengerSkyDirection);
        float rim = pow(1.0 - max(dot(normal, normalize(vViewPosition)), 0.0), 2.0);
        rim *= max(dot(normal, moon), 0.0) * 0.64;
        vec3 characterLight = warmKey * vec3(1.0, 0.56, 0.29)
          + coolFill * vec3(0.49, 0.60, 0.82) + rim * vec3(0.54, 0.68, 0.94);
        reflectedLight.indirectDiffuse += diffuseColor.rgb * characterLight;`);
  };
}
