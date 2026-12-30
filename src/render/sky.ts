import * as THREE from 'three';

const SKY_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform vec3 uMoonDir;

float hash13(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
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
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p = p * 2.03 + vec2(17.3, 9.1);
    a *= 0.5;
  }
  return v;
}

void main() {
  // invert three's equirectUv() mapping: uv -> direction
  float lon = (vUv.x - 0.5) * 6.28318530;
  float lat = (vUv.y - 0.5) * 3.14159265;
  vec3 dir = vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
  float h = dir.y;
  float up = max(h, 0.0);

  // deep night gradient
  vec3 col = mix(vec3(0.050, 0.070, 0.115), vec3(0.0055, 0.0095, 0.026), pow(up, 0.5));
  // faint neutral airglow at the horizon (atmosfer, bukan polusi kota)
  col += vec3(0.020, 0.028, 0.048) * pow(1.0 - up, 3.5) * 0.5;
  if (h < 0.0) col = mix(col, vec3(0.018, 0.021, 0.028), smoothstep(0.0, -0.15, h));

  // stars (static; baked into the map)
  vec3 sp = dir * 173.0;
  vec3 cell = floor(sp);
  float hs = hash13(cell);
  if (hs > 0.9945 && h > 0.015) {
    vec3 f = fract(sp) - 0.5;
    vec3 jp = vec3(hash13(cell + 1.1), hash13(cell + 2.2), hash13(cell + 3.3)) - 0.5;
    float d = length(f - jp * 0.7);
    float star = smoothstep(0.16, 0.0, d);
    float mag = 0.35 + hash13(cell + 4.4) * 1.7;
    col += vec3(0.72, 0.80, 1.0) * star * mag * smoothstep(0.015, 0.2, h);
  }

  // moon: HDR disc + maria + halo
  float ca = dot(dir, uMoonDir);
  float ang = acos(clamp(ca, -1.0, 1.0));
  float disc = 1.0 - smoothstep(0.016, 0.0195, ang);
  if (disc > 0.0) {
    vec3 t1 = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.001)));
    vec3 t2 = cross(uMoonDir, t1);
    vec2 mp = vec2(dot(dir, t1), dot(dir, t2)) * 160.0;
    float maria = fbm(mp + 3.7);
    col += vec3(0.93, 0.95, 0.99) * disc * (2.6 - maria * 1.5);
  }
  col += vec3(0.42, 0.52, 0.75) * pow(max(ca, 0.0), 90.0) * 0.8;
  col += vec3(0.11, 0.15, 0.26) * pow(max(ca, 0.0), 9.0) * 0.5;

  // thin drifting clouds, lit only by the moon
  if (h > 0.01) {
    vec2 cp = dir.xz / (h + 0.12) * 1.7 + vec2(13.7, 4.2);
    float n = fbm(cp);
    float cl = smoothstep(0.54, 0.80, n);
    float moonFacing = pow(max(ca, 0.0), 2.5);
    vec3 cc = mix(vec3(0.008, 0.011, 0.020), vec3(0.10, 0.13, 0.20), moonFacing);
    col = mix(col, cc, cl * smoothstep(0.01, 0.16, h) * 0.9);
  }

  gl_FragColor = vec4(col, 1.0);
}
`;

const SKY_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/**
 * Procedural HDRI night sky: renders a linear HDR equirectangular map once
 * (moon, stars, light-pollution dome, clouds), then uses it both as the
 * scene background (skybox) and — via PMREM — as the environment map that
 * drives image-based lighting on every PBR material.
 */
export class SkyEnvironment {
  readonly moonDir = new THREE.Vector3(-200, 300, -150).normalize();
  private readonly rt: THREE.WebGLRenderTarget;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
    const rt = new THREE.WebGLRenderTarget(1024, 512, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.rt = rt;
    const mat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: { uMoonDir: { value: this.moonDir.clone() } },
      depthTest: false,
      depthWrite: false,
    });
    const fsScene = new THREE.Scene();
    fsScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat));
    const fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(rt);
    renderer.render(fsScene, fsCam);
    renderer.setRenderTarget(prev);
    mat.dispose();

    const tex = rt.texture;
    tex.mapping = THREE.EquirectangularReflectionMapping;
    scene.background = tex;
    scene.backgroundIntensity = 1;

    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromEquirectangular(tex);
    scene.environment = env.texture;
    scene.environmentIntensity = 0.42;
    pmrem.dispose();
  }

  dispose(): void {
    this.rt.dispose();
  }
}
