import * as THREE from 'three';
import type { WorldBounds } from '../geo';

export class StreetLightBake {
  private readonly enabled = { value: 0 };
  private readonly atlas = { value: null as THREE.DataTexture | null };
  private readonly region: { value: THREE.Vector4 };

  constructor(private readonly bounds: WorldBounds) {
    this.region = { value: new THREE.Vector4(bounds.minX, bounds.minZ,
      Math.max(1, bounds.maxX - bounds.minX), Math.max(1, bounds.maxZ - bounds.minZ)) };
  }

  setEnabled(enabled: boolean, lamps: readonly { x: number; z: number; on: boolean; flicker: boolean }[]): void {
    if (enabled && !this.atlas.value) {
      const step = 2.5;
      const radius = 28;
      const { minX, maxX, minZ, maxZ } = this.bounds;
      const width = Math.max(1, Math.ceil((maxX - minX) / step));
      const height = Math.max(1, Math.ceil((maxZ - minZ) / step));
      const data = new Uint8Array(width * height);
      const values = new Float32Array(data.length);
      for (const lamp of lamps) {
        if (!lamp.on || lamp.flicker) continue;
        const x = (lamp.x - minX) / step - 0.5;
        const z = (lamp.z - minZ) / step - 0.5;
        const range = radius / step;
        for (let iz = Math.max(0, Math.ceil(z - range)); iz < Math.min(height, 1 + Math.floor(z + range)); iz++) {
          for (let ix = Math.max(0, Math.ceil(x - range)); ix < Math.min(width, 1 + Math.floor(x + range)); ix++) {
            const d = ((ix - x) ** 2 + (iz - z) ** 2) * step ** 2;
            if (d >= radius ** 2) continue;
            values[iz * width + ix] += (1 - d / radius ** 2) ** 2 / (1 + d / 40);
          }
        }
      }
      for (let i = 0; i < data.length; i++) data[i] = Math.round(Math.min(1, values[i]) * 255);
      const texture = new THREE.DataTexture(data, width, height, THREE.RedFormat);
      texture.minFilter = texture.magFilter = THREE.LinearFilter;
      texture.needsUpdate = true;
      this.atlas.value = texture;
      this.region.value.z = width * step;
      this.region.value.w = height * step;
    }
    this.enabled.value = enabled ? 1 : 0;
  }

  apply(material: THREE.MeshStandardMaterial): void {
    const compile = material.onBeforeCompile.bind(material);
    const cacheKey = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
      compile(shader, renderer);
      shader.uniforms.uStreetBake = this.atlas;
      shader.uniforms.uStreetRegion = this.region;
      shader.uniforms.uStreetBaked = this.enabled;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vStreetPosition;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvStreetPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform sampler2D uStreetBake;
          uniform vec4 uStreetRegion;
          uniform float uStreetBaked;
          varying vec3 vStreetPosition;`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          if (uStreetBaked > 0.5) {
            vec2 streetUv = (vStreetPosition.xz - uStreetRegion.xy) / uStreetRegion.zw;
            if (all(greaterThanEqual(streetUv, vec2(0.0))) && all(lessThanEqual(streetUv, vec2(1.0)))) {
              float light = texture2D(uStreetBake, streetUv).r;
              float heightFade = 1.0 - smoothstep(1.0, 11.0, vStreetPosition.y);
              totalEmissiveRadiance += diffuseColor.rgb * vec3(0.95, 0.44, 0.16) * light * heightFade;
            }
          }`);
    };
    material.customProgramCacheKey = () => cacheKey + ':street-bake';
  }
}

let trimSheet: THREE.DataTexture | undefined;

function facadeTrimSheet(): THREE.DataTexture {
  if (trimSheet) return trimSheet;
  const width = 64;
  const height = 64;
  const values = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const band = Math.min(2, Math.floor(y / 22));
    const u = (y % 22 - 3) / 15;
    for (let x = 0; x < width; x++) {
      const wave = Math.cos(x * Math.PI / 8);
      const grain = ((x * 17 + y * 37 + (x ^ y) * 11) % 17 - 8) * 0.45;
      const value = 241 + grain + (band === 0 ? wave * 6 : band === 1 ? Math.abs(wave) * 5 : Math.sin(u * Math.PI) * 6);
      const roughness = [218, 250, 235][band];
      values.set([value, value, value, roughness], (y * width + x) * 4);
    }
  }
  const atlas = new THREE.DataTexture(values, width, height);
  atlas.wrapS = THREE.RepeatWrapping;
  atlas.magFilter = atlas.minFilter = THREE.LinearFilter;
  atlas.needsUpdate = true;
  trimSheet = atlas;
  return atlas;
}

/** Shared horizontal strips for metal, concrete, and painted facade details. */
export function applyFacadeTrims(material: THREE.MeshStandardMaterial, fixedTint = false): void {
  const atlas = facadeTrimSheet();
  material.onBeforeCompile = (shader) => {
    shader.uniforms.tFacadeTrims = { value: atlas };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTrimPos; varying vec3 vTrimNormal;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvTrimPos = position; vTrimNormal = normal;');
    if (fixedTint) {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aFixedTrimTint;')
        .replace('#include <color_vertex>', '#include <color_vertex>\nif (aFixedTrimTint > 0.5) vColor.rgb = color;');
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTrimPos; varying vec3 vTrimNormal; uniform sampler2D tFacadeTrims;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float horizontal = abs(vTrimNormal.y);
        float band = horizontal > 0.75 ? 0.0 : vTrimPos.y < 3.5 ? 1.0 : 2.0;
        float along = abs(vTrimNormal.x) > abs(vTrimNormal.z) ? vTrimPos.z : vTrimPos.x;
        float across = horizontal > 0.75 ? vTrimPos.z : vTrimPos.y;
        vec2 trimUv = vec2(along * 0.5, (band * 22.0 + 3.5 + fract(across) * 15.0) / 64.0);
        vec4 facadeTrim = texture2D(tFacadeTrims, trimUv);
        diffuseColor.rgb *= facadeTrim.r;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor *= facadeTrim.a;');
  };
  material.customProgramCacheKey = () => fixedTint ? 'facade-trim-sheet-fixed-tint' : 'facade-trim-sheet';
}
