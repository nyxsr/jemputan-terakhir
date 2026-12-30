import * as THREE from 'three';
import { Pass } from 'three/examples/jsm/postprocessing/Pass.js';

const SNAP_DIST = 8; // teleports don't smear

interface GhostRig {
  source: THREE.Object3D;
  root: THREE.Group;
  mats: THREE.MeshBasicMaterial[];
  lag: THREE.Matrix4; // world transform of the previous frame
  hasLag: boolean;
}

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scl = new THREE.Vector3();
const _pa = new THREE.Vector3();
const _pb = new THREE.Vector3();
const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _sa = new THREE.Vector3();
const _sb = new THREE.Vector3();

function ghostMaterialFor(mat: THREE.Material | THREE.Material[]): THREE.MeshBasicMaterial {
  const m = Array.isArray(mat) ? mat[0] : mat;
  const color = 'color' in m ? (m as THREE.MeshBasicMaterial).color.clone() : new THREE.Color(1, 1, 1);
  return new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
  });
}

function buildGhost(source: THREE.Object3D): { node: THREE.Object3D; mats: THREE.MeshBasicMaterial[] } {
  const mats: THREE.MeshBasicMaterial[] = [];
  let node: THREE.Object3D;
  if ((source as THREE.Mesh).isMesh) {
    const mesh = source as THREE.Mesh;
    const gm = ghostMaterialFor(mesh.material);
    mats.push(gm);
    node = new THREE.Mesh(mesh.geometry, gm);
  } else {
    node = new THREE.Group();
  }
  node.position.copy(source.position);
  node.quaternion.copy(source.quaternion);
  node.scale.copy(source.scale);
  node.layers.mask = source.layers.mask;
  for (const child of source.children) {
    const sub = buildGhost(child);
    node.add(sub.node);
    mats.push(...sub.mats);
  }
  return { node, mats };
}

/**
 * Per-object motion blur: each tracked root gets a ghost
 * hierarchy; every frame the pass re-renders N interpolated copies between
 * the previous and current world transforms into the HDR buffer, producing
 * a genuine object-space smear (background stays sharp) that occludes
 * correctly against scene depth.
 */
export class MotionBlurPass extends Pass {
  samples = 5;
  strength = 0; // 0..1, set each frame from bike speed
  private readonly ghostScene = new THREE.Scene();
  private readonly rigs = new Map<THREE.Object3D, GhostRig>();
  private camera: THREE.PerspectiveCamera | null = null;

  constructor() {
    super();
    this.needsSwap = false;
  }

  setCamera(camera: THREE.PerspectiveCamera): void {
    this.camera = camera;
  }

  track(root: THREE.Object3D): void {
    if (this.rigs.has(root)) return;
    const ghost = buildGhost(root);
    const rigRoot = ghost.node as THREE.Group;
    rigRoot.matrixAutoUpdate = false;
    rigRoot.visible = false;
    this.ghostScene.add(rigRoot);
    this.rigs.set(root, {
      source: root,
      root: rigRoot,
      mats: ghost.mats,
      lag: new THREE.Matrix4(),
      hasLag: false,
    });
  }

  /** Drop rigs whose source left the active set (passenger dismounted etc). */
  prune(active: Set<THREE.Object3D>): void {
    for (const [root, rig] of this.rigs) {
      if (active.has(root)) continue;
      rig.root.removeFromParent();
      rig.mats.forEach((m) => m.dispose());
      this.rigs.delete(root);
    }
  }

  render(
    renderer: THREE.WebGLRenderer,
    _writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    if (!this.camera || this.rigs.size === 0) return;
    const strength = Math.min(1, this.strength);

    // bookkeeping: capture lag transforms, detect teleports, find smearing rigs
    let any = false;
    for (const rig of this.rigs.values()) {
      if (!rig.source.visible) {
        rig.hasLag = false;
        continue;
      }
      const cur = rig.source.matrixWorld;
      const lagPos = _pa.setFromMatrixPosition(rig.lag);
      const curPos = _pb.setFromMatrixPosition(cur);
      if (!rig.hasLag || lagPos.distanceTo(curPos) > SNAP_DIST) {
        rig.lag.copy(cur);
        rig.hasLag = true;
        continue;
      }
      any = true;
    }

    if (!any || strength <= 0.02) {
      for (const rig of this.rigs.values()) {
        if (rig.source.visible) {
          rig.lag.copy(rig.source.matrixWorld);
          rig.hasLag = true;
        }
      }
      return;
    }

    const prevRT = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    renderer.setRenderTarget(readBuffer);
    renderer.autoClear = false;

    const opacity = (0.30 / this.samples) * strength;
    for (let i = 0; i < this.samples; i++) {
      const t = (i + 0.5) / this.samples;
      let visible = false;
      for (const rig of this.rigs.values()) {
        if (!rig.source.visible) continue;
        if (!rig.hasLag || !rig.source.layers.test(this.camera.layers)) continue;
        rig.root.visible = true;
        visible = true;
        // interpolate the rig between its lagged and current world transform
        rig.lag.decompose(_pa, _qa, _sa);
        rig.source.matrixWorld.decompose(_pb, _qb, _sb);
        _pos.lerpVectors(_pa, _pb, t);
        _quat.slerpQuaternions(_qa, _qb, t);
        _scl.lerpVectors(_sa, _sb, t);
        rig.root.matrix.compose(_pos, _quat, _scl);
        rig.root.matrixWorldNeedsUpdate = true;
        for (const m of rig.mats) m.opacity = opacity;
      }
      if (!visible) break;
      renderer.render(this.ghostScene, this.camera);
    }
    for (const rig of this.rigs.values()) rig.root.visible = false;

    // advance lag so the next frame smears from here
    for (const rig of this.rigs.values()) {
      if (rig.source.visible) {
        rig.lag.copy(rig.source.matrixWorld);
        rig.hasLag = true;
      }
    }

    renderer.setRenderTarget(prevRT);
    renderer.autoClear = prevAutoClear;
  }
}
