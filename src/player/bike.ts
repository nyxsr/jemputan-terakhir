import * as THREE from 'three';
import { PLAYER } from '../constants';
import type { Input } from '../input';
import { buildBikeHead } from './bikeHead';
import type { City } from '../world/city';

export interface CamPose {
  pos: THREE.Vector3;
  yaw: number;
  pitch: number;
  roll: number;
}

export class Bike {
  readonly pos = new THREE.Vector3();
  yaw = 0;
  speed = 0;
  readonly group = new THREE.Group();
  private readonly mirrorCam: THREE.PerspectiveCamera;
  private readonly mirrorRT: THREE.WebGLRenderTarget;
  private readonly headlight: THREE.SpotLight;
  private readonly taillightMat: THREE.MeshBasicMaterial;
  private readonly taillightGlow: THREE.PointLight;
  private readonly phoneScreenMat: THREE.MeshBasicMaterial;
  private readonly phoneScreenCanvas: HTMLCanvasElement;
  private readonly phoneScreenTex: THREE.CanvasTexture;
  private speedoDraw: ((kmh: number) => void) | null = null;
  private phoneLit = 0;
  private phoneLitTarget = 0.5;
  private lean = 0;
  private shake = 0;
  private lookBack = 0;
  private bobPhase = 0;
  private steerSmooth = 0;
  /** dev/diagnostic overrides for aerial screenshots */
  camHeightOverride: number | null = null;
  camPitchOverride: number | null = null;

  constructor(x: number, z: number, yaw: number, aspect: number) {
    this.pos.set(x, 0, z);
    this.yaw = yaw;

    // headlight (mounted in the front cowl)
    this.headlight = new THREE.SpotLight(0xf8f3e0, 150, 95, 0.5, 0.6, 1.35);
    this.headlight.position.set(0, 0.98, -0.9);
    this.headlight.target.position.set(0, 0.3, -16);
    this.headlight.castShadow = true;
    this.headlight.shadow.mapSize.set(1024, 1024);
    this.headlight.shadow.camera.near = 0.5;
    this.headlight.shadow.camera.far = 60;
    this.headlight.shadow.bias = -0.0004;
    this.group.add(this.headlight);
    this.group.add(this.headlight.target);

    // taillight: HDR red (feeds bloom), brightens + casts faint red light on braking
    this.taillightMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.7, 0.12, 0.09) });
    const taillight = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.09, 0.04), this.taillightMat);
    taillight.position.set(0, 0.78, 0.72);
    this.group.add(taillight);
    this.taillightGlow = new THREE.PointLight(0xff2814, 0.55, 3.2, 2.0);
    this.taillightGlow.position.set(0, 0.7, 0.9);
    this.group.add(this.taillightGlow);

    // rearview mirrors (two small quads sharing one render target)
    this.mirrorRT = new THREE.WebGLRenderTarget(256, 128, { depthBuffer: true });
    this.mirrorRT.texture.wrapS = THREE.RepeatWrapping;
    this.mirrorRT.texture.repeat.x = -1;
    this.mirrorRT.texture.offset.x = 1;
    // full head assembly: handlebar, cowl, mirrors, phone holder (left side)
    const head = buildBikeHead(this.mirrorRT.texture);
    this.group.add(head.group);
    this.phoneScreenMat = head.phoneScreenMat;
    this.phoneScreenCanvas = head.phoneScreenCanvas;
    this.phoneScreenTex = head.phoneScreenTex;
    this.speedoDraw = head.drawSpeedo;

    this.mirrorCam = new THREE.PerspectiveCamera(60, aspect, 0.2, 160);
    this.mirrorCam.rotation.order = 'YXZ';
    this.mirrorCam.layers.enable(1); // mirrorshade anomaly lives on layer 1
  }

  get mirrorCamera(): THREE.PerspectiveCamera {
    return this.mirrorCam;
  }

  get mirrorTarget(): THREE.WebGLRenderTarget {
    return this.mirrorRT;
  }

  addShake(amount: number): void {
    this.shake = Math.min(1.2, this.shake + amount);
  }

  /** diegetic phone screen on the left handlebar — bright when the phone UI is open */
  setPhoneLit(lit: boolean): void {
    this.phoneLitTarget = lit ? 1 : 0.5;
  }

  get phoneScreen(): { canvas: HTMLCanvasElement; tex: THREE.CanvasTexture } {
    return { canvas: this.phoneScreenCanvas, tex: this.phoneScreenTex };
  }

  reset(x: number, z: number, yaw: number): void {
    this.pos.set(x, 0, z);
    this.yaw = yaw;
    this.speed = 0;
    this.lean = 0;
    this.shake = 0;
    this.lookBack = 0;
    this.bobPhase = 0;
    this.steerSmooth = 0;
    this.group.position.copy(this.pos);
    this.group.rotation.y = this.yaw;
  }

  /** Returns true on a fresh hard collision (for thud sfx). */
  update(dt: number, input: Input, city: City): boolean {
    const throttle = input.isDown('KeyW') ? 1 : 0;
    const braking = input.isDown('Space');
    const reverse = input.isDown('KeyS');
    const steerTarget = (input.isDown('KeyA') ? 1 : 0) - (input.isDown('KeyD') ? 1 : 0);

    this.steerSmooth += (steerTarget - this.steerSmooth) * Math.min(1, dt * 9);
    const speedFrac = Math.min(1, Math.abs(this.speed) / PLAYER.maxSpeed);

    // longitudinal
    if (braking) {
      this.speed -= Math.sign(this.speed) * PLAYER.brakeDecel * dt;
      if (Math.abs(this.speed) < 0.4) this.speed = 0;
    } else if (reverse) {
      this.speed -= PLAYER.accel * 0.7 * dt;
    } else if (throttle) {
      this.speed += PLAYER.accel * dt;
    }
    // drag
    const drag = (PLAYER.dragBase + PLAYER.dragQuad * Math.abs(this.speed)) * dt;
    this.speed -= Math.sign(this.speed) * Math.min(Math.abs(this.speed), drag);
    this.speed = Math.max(PLAYER.maxReverse, Math.min(PLAYER.maxSpeed, this.speed));

    // steering
    const yawRate = this.steerSmooth * Math.min(PLAYER.steerMax, PLAYER.steerLow + Math.abs(this.speed) * 0.32);
    this.yaw += yawRate * dt * (this.speed < -0.2 ? -1 : 1);
    this.lean += (this.steerSmooth * speedFrac * PLAYER.leanMax - this.lean) * Math.min(1, dt * 6);

    // integrate
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    this.pos.x += fx * this.speed * dt;
    this.pos.z += fz * this.speed * dt;

    // collisions
    let hit = false;
    const push = city.collide(this.pos.x, this.pos.z, PLAYER.collideRadius);
    if (push) {
      this.pos.x += push.px;
      this.pos.z += push.pz;
      if (Math.abs(this.speed) > 2.5) {
        hit = true;
        this.shake = Math.min(1, this.shake + 0.45);
      }
      this.speed *= 0.3;
    }
    const b = city.bounds;
    const margin = 6;
    if (this.pos.x < b.minX + margin || this.pos.x > b.maxX - margin || this.pos.z < b.minZ + margin || this.pos.z > b.maxZ - margin) {
      this.pos.x = Math.max(b.minX + margin, Math.min(b.maxX - margin, this.pos.x));
      this.pos.z = Math.max(b.minZ + margin, Math.min(b.maxZ - margin, this.pos.z));
      this.speed *= 0.5;
    }

    // shake decay
    this.shake = Math.max(0, this.shake - dt * 2.2);
    this.bobPhase += Math.abs(this.speed) * dt * 2.6;
    this.phoneLit += (this.phoneLitTarget - this.phoneLit) * Math.min(1, dt * 4);
    this.phoneScreenMat.color.setScalar(0.5 + 0.5 * this.phoneLit + 0.05 * Math.sin(this.bobPhase * 2.2));
    this.speedoDraw?.(Math.abs(this.speed) * 3.6);
    if (braking) {
      this.taillightMat.color.setRGB(3.4, 0.34, 0.26);
      this.taillightGlow.intensity = 2.4;
    } else {
      this.taillightMat.color.setRGB(1.7, 0.12, 0.09);
      this.taillightGlow.intensity = 0.55;
    }
    this.group.position.copy(this.pos);
    this.group.rotation.y = this.yaw;
    return hit;
  }

  /** Smoothly looks over the shoulder while E is held. */
  setLookBack(held: boolean, dt: number): void {
    const target = held ? 1 : 0;
    this.lookBack += (target - this.lookBack) * Math.min(1, dt * 6.5);
  }

  get lookingBack(): number {
    return this.lookBack;
  }

  cameraPose(): CamPose {
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const speedFrac = Math.abs(this.speed) / PLAYER.maxSpeed;
    const bob = Math.sin(this.bobPhase) * 0.02 * speedFrac;
    // during look-back the eye drifts back a little so the passenger's face is framed
    const fwdOff = 0.12 - this.lookBack * 0.3;
    const pos = new THREE.Vector3(
      this.pos.x + fx * fwdOff,
      (this.camHeightOverride ?? PLAYER.camHeight) + bob - this.lookBack * 0.06,
      this.pos.z + fz * fwdOff,
    );
    const yaw = this.yaw + this.lookBack * Math.PI;
    const pitch = (this.camPitchOverride ?? (-0.03 + this.lookBack * 0.13)) + (Math.random() - 0.5) * this.shake * 0.03;
    const roll = this.lean + (Math.random() - 0.5) * this.shake * 0.05;
    return { pos, yaw, pitch, roll };
  }

  placeMirrorCam(pose: CamPose, baseYaw: number): void {
    this.mirrorCam.position.copy(pose.pos);
    // the mirror always shows what is behind the bike, regardless of head direction
    this.mirrorCam.rotation.set(pose.pitch * 0.5 - 0.06, baseYaw + Math.PI, 0);
    this.mirrorCam.updateMatrixWorld();
  }
}
