import * as THREE from 'three';
import { AudioSynth } from './audio/synth';
import { Ambient } from './game/ambient';
import { NightController, type NightResult } from './game/night';
import { Input } from './input';
import { Bike } from './player/bike';
import { Hud } from './ui/hud';
import { PhoneUI } from './ui/phone';
import { Screens, type NightStats } from './ui/screens';
import type { ArchId } from './types';
import { City } from './world/city';
import { loadCityData } from './world/cityData';
import { buildGraph, snapNode } from './world/graph';
import { MiniMap } from './world/minimap';

const BEST_KEY = 'jemputan-terakhir-best';

function bestScore(): number {
  return Number(localStorage.getItem(BEST_KEY) ?? 0) || 0;
}

function saveBest(score: number): void {
  const cur = bestScore();
  if (score > cur) localStorage.setItem(BEST_KEY, String(score));
}

async function boot(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const input = new Input();
  input.attach();
  const audio = new AudioSynth();
  const hud = new Hud();
  const phone = new PhoneUI(document.getElementById('phone')!);
  const screens = new Screens();
  screens.showLoading('Memuat peta Bandung dari snapshot OSM…');

  const data = await loadCityData();
  if (!data.roads.length) {
    screens.showLoading('Data kota kosong. Jalankan <b>pnpm fetch-osm</b> untuk mengunduh snapshot OSM, lalu muat ulang.');
    return;
  }
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  document.getElementById('app')!.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05060a);
  scene.fog = new THREE.FogExp2(0x05060a, 0.0042);
  scene.add(new THREE.HemisphereLight(0x46587c, 0x10131a, 2.6));
  const moonlight = new THREE.DirectionalLight(0x55688f, 1.2);
  moonlight.position.set(-200, 300, -150);
  scene.add(moonlight);

  const city = new City(data);
  scene.add(city.group);
  const graph = buildGraph(data.roads);

  const spawnSnap = snapNode(graph, 0, 0, 150) ?? 0;
  const spawnNode = graph.nodes[spawnSnap];
  const spawn = { x: spawnNode.x, z: spawnNode.z };

  const bike = new Bike(spawn.x, spawn.z, 0, window.innerWidth / window.innerHeight);
  scene.add(bike.group);

  const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 1400);
  camera.rotation.order = 'YXZ';

  const miniMap = new MiniMap(city.bounds, data.roads);
  phone.attachMap(miniMap);
  phone.attachPhoneScreen(bike.phoneScreen.canvas, bike.phoneScreen.tex);

  const ambient = new Ambient(scene, audio, () => Math.random());
  let night = new NightController({
    scene, city, graph, bike, hud, phone, audio, ambient, spawn,
    forceArch: (params.get('anom') as ArchId | null) || null,
  });

  let state: 'title' | 'playing' | 'paused' | 'ended' = 'title';
  screens.showTitle(bestScore(), () => startNight(true));
  if (params.has('skipmenu')) {
    startNight(false); // dev helper: http://localhost:5173/?skipmenu
  }
  if (params.has('maptab')) {
    phone.focusTab('map'); // dev helper: langsung buka tab peta untuk screenshot
    phone.stickyTab = 'map';
  }
  const AUTOTEST = params.has('autotest'); // accept first order + teleport to pickup
  const LOOK = params.has('look'); // force looking back at the passenger
  const WANT_ANOM = params.get('anom'); // autotest rejects normals until this archetype appears
  if (params.has('highcam')) {
    bike.camHeightOverride = 18;
    bike.camPitchOverride = -1.1;
  }
  if (params.has('debug')) {
    document.getElementById('debug')!.classList.remove('hidden');
  }

  function startNight(withInterlude: boolean): void {
    audio.unlock();
    phone.open();
    bike.reset(spawn.x, spawn.z, 0);
    state = 'playing';
    if (withInterlude) {
      screens.showInterlude([
        'MALAM 1 — SENIN, 01:12.',
        '"Radio kota: warga Gang Cikutra melaporkan seorang penumpang yang turun di depan rumah mereka pukul dua pagi. Tidak ada yang mengetuk pintu. Tidak ada jejak."',
        'Kamu butuh Rp 100.000 malam ini. Ibu menunggu kabar soal tiket pulang kampung.',
        'Awas radiomu. Awas chat aneh. Awas yang duduk di belakangmu.',
      ], () => {
        screens.hideAll();
        night.begin(); // mulai hitungan mundur setelah interlude ditutup
      });
    } else {
      night.begin();
      screens.hideAll();
    }
  }

  function onNightEnd(res: NightResult): void {
    state = 'ended';
    saveBest(res.score);
    const stats: NightStats = {
      money: res.money, quota: res.quota, score: res.score, rating: res.rating,
      delivered: res.delivered, rejectedAnoms: res.rejectedAnoms,
    };
    phone.close();
    if (res.dead) {
      screens.showGameOver({ onRetry: () => startNight(false) });
    } else {
      screens.showNightEnd(stats, res.ok, {
        onRetry: () => startNight(false),
        onTitle: () => {
          state = 'title';
          screens.showTitle(bestScore(), () => startNight(true));
        },
      });
    }
  }

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    bike.mirrorCamera.aspect = camera.aspect;
    bike.mirrorCamera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Backquote') {
      document.getElementById('debug')!.classList.toggle('hidden');
    }
  });

  const clock = new THREE.Clock();
  let mirrorTick = 0;
  let debugTimer = 0;
  let fps = 60;

  const frameStep = (rawDt: number, clamp = true): void => {
    const dt = clamp ? Math.min(0.05, rawDt) : rawDt;
    if (input.consumeTab() && state === 'playing') phone.toggle();
    if (input.consumeEsc()) {
      if (state === 'playing') {
        state = 'paused';
        screens.showPause({
          onResume: () => { state = 'playing'; screens.hidePause(); },
          onRestart: () => { screens.hidePause(); startNight(false); },
          onTitle: () => {
            screens.hidePause();
            state = 'title';
            phone.close();
            screens.showTitle(bestScore(), () => startNight(true));
          },
        });
      } else if (state === 'paused') {
        state = 'playing';
        screens.hidePause();
      }
    }

    if (state === 'playing') {
      if (AUTOTEST) {
        const o = night.debugOrder;
        if (night.debugPhase === 'popup') {
          if (WANT_ANOM && o && o.kind === 'normal') night.debugReject();
          else night.debugAccept();
        }
        else if (o && (night.debugPhase === 'toPickup' || night.debugPhase === 'boarding')) {
          bike.pos.x = o.pickup.x;
          bike.pos.z = o.pickup.z;
        }
      }
      bike.setLookBack(input.isDown('KeyE') || LOOK, dt);
      const fHold = input.updateFHold(dt);
      const hit = bike.update(dt, input, city);
      if (hit) audio.thud();
      night.noteFrame(dt);
      night.update(dt, input.isDown('KeyE') || LOOK, fHold);
      if (night.finished && night.result) onNightEnd(night.result);
      audio.engineSet(bike.speed, input.isDown('KeyW') ? 1 : 0);
      bike.setPhoneLit(phone.isOpen);
    } else {
      audio.engineSet(0, 0);
      bike.setPhoneLit(false);
    }

    city.update(dt, bike.pos.x, bike.pos.z);

    const pose = bike.cameraPose();
    camera.position.copy(pose.pos);
    camera.rotation.set(pose.pitch, pose.yaw, pose.roll);

    renderer.render(scene, camera);

    // rearview mirror pass (skip while paused/title to save GPU)
    if (state === 'playing') {
      mirrorTick ^= 1;
      if (mirrorTick === 0) {
        bike.placeMirrorCam(pose, bike.yaw);
        renderer.setRenderTarget(bike.mirrorTarget);
        renderer.render(scene, bike.mirrorCamera);
        renderer.setRenderTarget(null);
      }
    }

    phone.updateMaps({ x: bike.pos.x, z: bike.pos.z, yaw: bike.yaw }, clock.elapsedTime);

    debugTimer -= dt;
    fps = fps * 0.95 + (1 / Math.max(dt, 1e-4)) * 0.05;
    if (debugTimer <= 0) {
      debugTimer = 0.25;
      const dbg = document.getElementById('debug');
      if (dbg && !dbg.classList.contains('hidden')) {
        const i = renderer.info.render;
        dbg.textContent = `fps ${fps.toFixed(0)} • calls ${i.calls} • tris ${(i.triangles / 1000).toFixed(0)}k • pos ${bike.pos.x.toFixed(0)},${bike.pos.z.toFixed(0)} • state ${state} • ${night.debugPhase} ${night.debugState}`;
      }
    }
  };

  if (AUTOTEST) {
    // Headless-only scripted run: rAF barely fires under virtual time, so we
    // advance the simulation synchronously inside a timeout (which virtual
    // time fast-forwards) and let the last render persist for the screenshot.
    setTimeout(() => {
      for (let i = 0; i < 38; i++) frameStep(0.25, false);
    }, 50);
  } else {
    renderer.setAnimationLoop(() => {
      frameStep(clock.getDelta());
    });
  }
}

void boot();
