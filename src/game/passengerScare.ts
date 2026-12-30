import * as THREE from 'three';
import type { PassengerLook } from './passenger';
import { faceDepth, oval } from './passengerModel';

/** The portrait owns these meshes. The gameplay rig still owns the cloned hair and clothes. */
export function addScareExpression(
  head: THREE.Object3D,
  face: THREE.Mesh<THREE.BufferGeometry, THREE.Material>,
  width: number,
  look: PassengerLook,
  twin: boolean,
): () => void {
  const side = twin || look === 'reversed' ? -1 : 1;
  const blank = look === 'faceless';
  head.rotation.set(look === 'tall' ? 0.27 : -0.11, look === 'reversed' ? -0.47 : side * 0.13, side * -0.17);
  if (look === 'silhouette') {
    head.scale.set(0.81, 1.45, 1.08);
    head.rotation.z = -0.48;
    return () => {};
  }
  head.scale.setScalar(1);
  const sculpt = face.geometry;
  const skin = (face.material as THREE.MeshStandardMaterial).clone();
  skin.color.lerp(new THREE.Color(blank ? 0xb0a99e : 0x8a7f80), 0.38);
  skin.vertexColors = true;
  face.material = skin;
  const vertices = sculpt.getAttribute('position');
  const colors = new Float32Array(vertices.count * 3);
  const hollow = (x: number, y: number, cx: number, cy: number, span: number, height: number): number =>
    Math.exp(-(((x - cx) / span) ** 2 + ((y - cy) / height) ** 2));
  for (let i = 0; i < vertices.count; i++) {
    const x = Math.abs(vertices.getX(i));
    const y = vertices.getY(i);
    const front = THREE.MathUtils.smoothstep(-vertices.getZ(i), 0.04, 0.09);
    const socket = blank ? 0 : hollow(x, y, width * 0.45, 0.015, 0.032, 0.023);
    const cheek = hollow(x, y, width * 0.59, -0.049, 0.025, 0.039);
    const shade = (socket * 0.60 + cheek * 0.34) * front;
    colors.set([1 - shade * 0.82, 1 - shade, 1 - shade * 0.77], i * 3);
  }
  sculpt.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const deform = (geometry: THREE.BufferGeometry): void => {
    const position = geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i);
      const y = position.getY(i);
      const z = position.getZ(i);
      const jaw = THREE.MathUtils.smoothstep(-y, 0.046, 0.126);
      const front = THREE.MathUtils.smoothstep(-z, 0.005, 0.060);
      position.setXYZ(i,
        x * (1 + jaw * 0.21) + side * jaw * 0.015,
        y - jaw * (blank ? 0.029 : 0.048) + front * side * x * jaw * 0.22,
        z - jaw * front * 0.016,
      );
    }
    geometry.computeVertexNormals();
  };
  deform(sculpt);

  const meshes: THREE.Mesh[] = [];
  const materials: THREE.Material[] = [];
  const material = (color: THREE.ColorRepresentation): THREE.Material => {
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.68, side: THREE.DoubleSide });
    materials.push(mat);
    return mat;
  };
  const add = (geometry: THREE.BufferGeometry, mat: THREE.Material): void => {
    deform(geometry);
    const mesh = new THREE.Mesh(geometry, mat);
    head.add(mesh);
    meshes.push(mesh);
  };
  const cavity = material(0x160a10);
  const mouthWidth = width * (blank ? 0.46 : 0.70);
  const mouthEdge = (u: number, lower: boolean): number => {
    const opening = Math.max(0, 1 - u * u) * (1 - side * u * 0.31);
    const corner = -0.056 + side * u * 0.023;
    return corner + opening * (lower ? (blank ? -0.021 : -0.053) : 0.013);
  };

  // Fit the mouth to the curved sculpt so the stretched edges follow the cheeks.
  const mouth = new THREE.PlaneGeometry(1, 1, 24, 8);
  const position = mouth.getAttribute('position');
  const uv = mouth.getAttribute('uv');
  for (let i = 0; i < position.count; i++) {
    const u = 2 * uv.getX(i) - 1;
    const x = u * mouthWidth;
    const y = THREE.MathUtils.lerp(mouthEdge(u, true), mouthEdge(u, false), uv.getY(i));
    position.setXYZ(i, x, y, faceDepth(x, y, width, blank) - 0.003);
  }
  add(mouth, cavity);

  if (!blank) {
    const sclera = material(0xb3a49b);
    const enamel = material(0x887872);
    const eyelid = material(skin.color.clone().multiplyScalar(0.42));
    const pupil = material(0x100c12);
    for (const eye of [-1, 1]) {
      const x = eye * width * 0.43;
      const y = 0.019;
      const z = faceDepth(x, y, width);
      const wide = eye === side;
      const tilt = eye * (wide ? 0.19 : 0.38);
      add(oval(0.023, wide ? 0.013 : 0.008, 0.007, 18).rotateZ(tilt).rotateY(-eye * 0.42)
        .translate(x, y, z - 0.003), eyelid);
      add(oval(0.019, wide ? 0.010 : 0.005, 0.006, 18).rotateZ(tilt).rotateY(-eye * 0.42)
        .translate(x, y, z - 0.008), sclera);
      add(oval(0.0075, wide ? 0.008 : 0.0048, 0.003).translate(x + side * 0.003, y, z - 0.013), pupil);
    }
    for (let tooth = -3; tooth <= 3; tooth++) {
      const u = tooth * 0.19;
      const x = u * mouthWidth;
      const length = 0.0048 + Math.abs(Math.sin(tooth * 4.1)) * 0.003;
      const y = mouthEdge(u, false) - length * 0.52;
      add(oval(0.0056, length, 0.003).rotateZ(tooth * 0.10)
        .translate(x, y, faceDepth(x, y, width) - 0.005), enamel);
    }
  }

  return () => {
    for (const mesh of meshes) mesh.geometry.dispose();
    for (const mat of materials) mat.dispose();
    skin.dispose();
  };
}
