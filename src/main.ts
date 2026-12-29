import * as THREE from 'three';
import { NIGHT_COUNT } from './constants';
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
  camera.layers.enable(2); // layer penumpang Refleksi Hilang (hanya kamera utama)

  const miniMap = new MiniMap(city.bounds, data.roads);
  phone.attachMap(miniMap);
  phone.attachPhoneScreen(bike.phoneScreen.canvas, bike.phoneScreen.tex);

  const ambient = new Ambient(scene, audio, () => Math.random());
  let night = new NightController({
    scene, city, graph, bike, hud, phone, audio, ambient, spawn,
    forceArch: (params.get('anom') as ArchId | null) || null,
  });

  let state: 'title' | 'playing' | 'paused' | 'ended' = 'title';
  let currentNight = 1;

  function unlockedMax(): number {
    return Math.min(NIGHT_COUNT, Math.max(1, Number(localStorage.getItem('jt-unlocked') ?? 1) || 1));
  }

  const INTERLUDES: Record<number, string[]> = {
    1: [
      'MALAM 1 — SENIN, 01:12.',
      '"Radio kota: warga Gang Cikutra melaporkan seorang penumpang yang turun di depan rumah mereka pukul dua pagi. Tidak ada yang mengetuk pintu. Tidak ada jejak."',
      'Kamu butuh Rp 100.000 malam ini. Ibu menunggu kabar soal tiket pulang kampung.',
      'Awas radiomu. Awas chat aneh. Awas yang duduk di belakangmu.',
    ],
    2: [
      'MALAM 2 — SELASA, 00:58.',
      '"Radio kota: petugas menyisir Jalan Cihampelas setelah seorang driver melapor melihat penumpang menghilang dari kursi belakangnya di lampu merah. Motornya utuh. Kursinya dingin."',
      'Kuota malam ini Rp 120.000. Kata driver senior, yang duduk menatap ke belakang tidak pernah turun di alamat manapun.',
      'Spionmu bukan hiasan. Tapi jangan percaya spion sepenuhnya.',
    ],
    3: [
      'MALAM 3 — RABU, 00:41.',
      '"Berita daerah: keluarga di Antapani masih menunggu kabar anaknya yang pulang shift malam. Motornya ditemukan utuh. Helmenya juga. Tapi bukan dia."',
      'Rp 140.000 sebelum subuh. Jangan percaya penumpang yang menyebut namamu — atau jalan tempat kamu tinggal.',
      'Kalau dia tidak muncul di spion, ia tetap di sana. Itu lebih buruk.',
    ],
    4: [
      'MALAM 4 — KAMIS, 00:27.',
      '"Stasiun kereta Bandung mencatat penumpang tanpa tiket naik kereta yang sama setiap malam, berimpit dua orang — meski hanya ada satu kursi."',
      'Rp 160.000. Malam ini mereka jago berpura-pura normal. Chat mereka manis. Wajah mereka sopan.',
      'Bila ragu — ragulah. Ragu lebih murah daripada nyawa.',
    ],
    5: [
      'MALAM 5 — JUMAT, 00:12.',
      '"Radio gelombang pendek menangkap siaran berulang dari frekuensi tak dikenal: pulang… pulang… pulang…"',
      'Malam terakhir. Rp 180.000, lalu tiket pulang kampung dibeli. Ibu menunggu.',
      'Setelah order terakhir malam ini — kamu pulang. Apa pun yang duduk di belakangmu.',
    ],
  };

  function showTitle(): void {
    const max = unlockedMax();
    const nights = Array.from({ length: NIGHT_COUNT }, (_, i) => ({ n: i + 1, unlocked: i + 1 <= max }));
    screens.showTitle(nights, bestScore(), (n) => startNight(n, true));
  }

  function startNight(n: number, withInterlude: boolean): void {
    currentNight = Math.max(1, Math.min(NIGHT_COUNT, n));
    audio.unlock();
    phone.open();
    bike.reset(spawn.x, spawn.z, 0);
    state = 'playing';
    if (withInterlude) {
      screens.showInterlude(INTERLUDES[currentNight] ?? INTERLUDES[1], () => {
        screens.hideAll();
        night.begin(currentNight); // mulai hitungan mundur setelah interlude ditutup
      });
    } else {
      night.begin(currentNight);
      screens.hideAll();
    }
  }

  function onNightEnd(res: NightResult): void {
    state = 'ended';
    saveBest(res.score);
    if (res.ending) {
      phone.close();
      screens.showEnding({
        onTitle: () => {
          state = 'title';
          showTitle();
        },
      });
      return;
    }
    if (res.ok && res.night >= unlockedMax() && res.night < NIGHT_COUNT) {
      localStorage.setItem('jt-unlocked', String(res.night + 1));
    }
    const stats: NightStats = {
      money: res.money, quota: res.quota, score: res.score, rating: res.rating,
      delivered: res.delivered, rejectedAnoms: res.rejectedAnoms,
    };
    phone.close();
    if (res.dead) {
      screens.showGameOver({ onRetry: () => startNight(currentNight, false) });
    } else {
      screens.showNightEnd(res.night, stats, res.ok, {
        onRetry: () => startNight(currentNight, false),
        onTitle: () => {
          state = 'title';
          showTitle();
        },
        onNext: res.ok && res.night < NIGHT_COUNT ? () => startNight(res.night + 1, true) : undefined,
      });
    }
  }

  showTitle();
  if (params.has('skipmenu')) {
    startNight(Number(params.get('night') ?? 1) || 1, false); // dev helper: ?skipmenu (&night=2..5)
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
          onRestart: () => { screens.hidePause(); startNight(currentNight, false); },
          onTitle: () => {
            screens.hidePause();
            state = 'title';
            phone.close();
            showTitle();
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
