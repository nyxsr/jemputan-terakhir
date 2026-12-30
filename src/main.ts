import { createScarePortrait } from './ui/jumpscare';
import { updatePassengerLighting } from './render/passengerLighting';
import * as THREE from 'three';
import { NIGHT_COUNT, PLAYER } from './constants';
import { mulberry32 } from './rng';
import { AudioSynth } from './audio/synth';
import { Ambient } from './game/ambient';
import { NightController, type NightResult } from './game/night';
import { Input } from './input';
import { Bike } from './player/bike';
import { BootScreen } from './ui/bootScreen';
import { Hud } from './ui/hud';
import { PhoneUI } from './ui/phone';
import { Screens, type NightStats } from './ui/screens';
import type { ArchId } from './types';
import { City } from './world/city';
import { BRAGA_PENDEK_WAY } from './world/braga';
import { loadCityData } from './world/cityData';
import { buildGraph, pathPoints, routePath, snapNode } from './world/graph';
import { NightBenchmark } from './game/benchmark';
import { MiniMap } from './world/minimap';
import { SkyEnvironment } from './render/sky';
import { PostFX } from './render/post';
import { PuddleReflections } from './render/puddles';
import { GPUParticles } from './render/particles';
import { HeadlightBeam, LampGlowPool, VolumetricFogPass } from './render/volumetric';
import { sssUniforms } from './render/sss';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

const GRAPHICS_KEY = 'jt-graphics';
const BEST_KEY = 'jemputan-terakhir-best';

function bestScore(): number {
  return Number(localStorage.getItem(BEST_KEY) ?? 0) || 0;
}

function saveBest(score: number): void {
  const cur = bestScore();
  if (score > cur) localStorage.setItem(BEST_KEY, String(score));
}

async function boot(loading: BootScreen): Promise<void> {
  const params = new URLSearchParams(location.search);
  const benchmark = params.has('benchmark');
  const debugSeed = params.get('seed');
  const seed = benchmark ? 499125 : debugSeed !== null && Number.isInteger(Number(debugSeed)) ? Number(debugSeed) : undefined;
  let performancePreset = (params.get('quality') ?? localStorage.getItem(GRAPHICS_KEY)) === 'performance';
  const pixelRatio = () => Math.min(window.devicePixelRatio, performancePreset ? 1 : 1.75) * (performancePreset ? 0.82 : 1);
  let state: 'title' | 'playing' | 'paused' | 'ended' = 'title';
  const input = new Input();
  input.attach(() => state === 'playing');
  const audio = new AudioSynth();
  const hud = new Hud();
  const phone = new PhoneUI(document.getElementById('phone')!);
  const screens = new Screens();
  const data = await loadCityData();
  const bragaRoad = params.get('benchmark') === 'braga'
    ? data.roads.find((road) => road.i === BRAGA_PENDEK_WAY && road.p.length >= 2)
    : undefined;
  const benchmarkFrames = bragaRoad ? 600 : 280;
  if (!data.roads.length) {
    loading.fail('Data peta Bandung kosong.');
    return;
  }
  loading.update(20, 'Menyiapkan grafis…');
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(pixelRatio());
  renderer.info.autoReset = false;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  document.getElementById('app')!.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  // fog is darkness with sodium dust in it — never brighter than the lamps
  const distanceFog = new THREE.FogExp2(0x0e0a07, 0.0023);
  scene.fog = distanceFog;

  // Light purity: the only scene light sources are street lamps, the bike's
  // lamps, and lit building windows/signs. The moon stays a sky object but its
  // IBL is cut to a whisper (&moonfull restores the old brighter night).
  const sky = new SkyEnvironment(renderer, scene);
  const MOONFULL = params.has('moonfull'); // dev helper: pre-trim moon ambient (A/B)
  scene.environmentIntensity = MOONFULL ? 0.5 : 0.17;
  scene.add(new THREE.HemisphereLight(0x2e3c5c, 0x12100c, MOONFULL ? 0.4 : 0.10));

  // moonlight — the shadow-casting key light, aligned with the sky's moon
  const moonlight = new THREE.DirectionalLight(0xaebfe0, MOONFULL ? 2.1 : 0.75);
  moonlight.position.copy(sky.moonDir).multiplyScalar(320);
  moonlight.castShadow = true;
  moonlight.shadow.mapSize.set(2048, 2048);
  moonlight.shadow.camera.left = -95;
  moonlight.shadow.camera.right = 95;
  moonlight.shadow.camera.top = 95;
  moonlight.shadow.camera.bottom = -95;
  moonlight.shadow.camera.near = 20;
  moonlight.shadow.camera.far = 700;
  moonlight.shadow.bias = -0.0003;
  moonlight.shadow.normalBias = 0.9;
  moonlight.shadow.radius = 4;
  scene.add(moonlight);
  scene.add(moonlight.target);

  loading.update(40, 'Membangun jalanan Bandung…');
  const city = await City.create(data, {
    sidewalks: !params.has('nosidewalk'),
    spatial: !params.has('nospatial'),
    occlusion: params.has('occlusion'),
    braga: !params.has('nobraga'),
    props: !params.has('noinst'),
    displacement: !params.has('nodisp'),
    emissiveFx: !params.has('noemissive'),
    simready: !params.has('nosim'), // &nosim: tanpa prop NVIDIA SimReady
    nodyn: params.has('nodyn'),     // &nodyn: tanpa fisika massa (prop statis)
    onSimKnock: (i01) => audio.knock(i01),
  });
  scene.add(city.group);
  city.attachOcclusion(scene);
  loading.update(75, 'Menyiapkan motor dan rute…');
  const graph = buildGraph(data.roads);

  const spawnSnap = snapNode(graph, 0, 0, 150) ?? 0;
  const spawnNode = graph.nodes[spawnSnap];
  const spawn = { x: spawnNode.x, z: spawnNode.z };
  let spawnYaw = 0;
  const tp = params.get('tp'); // dev helper: &tp=x,z,yawDegrees
  if (tp) {
    const [tx, tz, yaw] = tp.split(',').map(Number);
    if (Number.isFinite(tx) && Number.isFinite(tz)) {
      spawn.x = tx;
      spawn.z = tz;
      if (Number.isFinite(yaw)) spawnYaw = THREE.MathUtils.degToRad(yaw);
    }
  }
  if (bragaRoad) {
    const [[x, z], [nextX, nextZ]] = bragaRoad.p;
    Object.assign(spawn, { x, z });
    spawnYaw = Math.atan2(x - nextX, z - nextZ);
  }

  const bike = new Bike(spawn.x, spawn.z, spawnYaw, window.innerWidth / window.innerHeight);
  scene.add(bike.group);
  const workSite = benchmark && !bragaRoad ? city.nearestWorkSite(spawn.x, spawn.z) : undefined;
  const workNode = workSite ? snapNode(graph, workSite.x, workSite.z, 60) : null;
  const route = workNode !== null ? routePath(graph, workNode, spawnSnap) : null;
  const benchmarkPath = bragaRoad?.p.map(([x, z]) => ({ x, z })) ?? (route ? pathPoints(graph, route) : []);
  const benchmarkDrive = benchmarkPath.length >= 2 ? new NightBenchmark(benchmarkPath) : null;

  const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 1400);
  camera.rotation.order = 'YXZ';
  camera.layers.enable(2); // layer penumpang Refleksi Hilang (hanya kamera utama)
  camera.layers.enable(4); // layer genangan (planar reflections)

  // HDR post pipeline: render → per-object motion blur → volumetric fog → bloom → ACES
  const post = new PostFX(renderer, scene, camera);
  post.fogUniforms.uFogColor.value.setRGB(0.026, 0.020, 0.013);
  post.fogUniforms.uMoonTint.value.multiplyScalar(0.55);
  const puddles = new PuddleReflections(scene, renderer, data.roads, !params.has('nospatial'));
  const particles = new GPUParticles(scene);
  const lampGlow = new LampGlowPool(scene, 10);
  const headBeam = new HeadlightBeam(scene);
  if (params.has('nobeam')) headBeam.setVisible(false);
  // dev helpers: bisect the post pipeline (?plain | ?nofog | ?nobloom | ?noblur | ?nopud)
  const PLAIN = params.has('plain');
  if (params.has('nofog')) post.composer.passes.find((p) => p instanceof VolumetricFogPass)!.enabled = false;
  if (params.has('nobloom')) post.composer.passes.find((p) => p instanceof UnrealBloomPass)!.enabled = false;
  if (params.has('noblur')) post.motionBlur.enabled = false;
  if (params.has('novhs')) post.vhsPass.enabled = false;
  const NO_PUD = params.has('nopud');
  const FOG_DEBUG = Number(params.get('fogdebug') ?? 0); // 1 = show src, 2 = show depth
  post.fogUniforms.uDebug.value = FOG_DEBUG;

  const miniMap = new MiniMap(city.bounds, data.roads);
  phone.attachMap(miniMap);
  phone.attachPhoneScreen(bike.phoneScreen.canvas, bike.phoneScreen.tex);

  const ambient = new Ambient(scene, audio, seed === undefined ? Math.random : mulberry32(seed));
  const night = new NightController({
    scene, city, graph, bike, hud, phone, audio, ambient, spawn,
    scarePortrait: createScarePortrait(renderer),
    forceArch: (params.get('anom') as ArchId | null) || null,
    begalMode: params.has('begal') ? 'force' : benchmark || params.has('autotest') ? 'off' : 'random',
  });
  loading.update(95, 'Menyiapkan menu utama…');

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

  function applyGraphics(): void {
    renderer.setPixelRatio(pixelRatio());
    camera.far = performancePreset ? 500 : 1400;
    camera.updateProjectionMatrix();
    distanceFog.density = performancePreset ? 0.0046 : 0.0023;
    const moonShadowSize = performancePreset ? 1024 : 2048;
    if (moonlight.shadow.mapSize.x !== moonShadowSize) {
      moonlight.shadow.map?.dispose();
      moonlight.shadow.map = null;
      moonlight.shadow.mapSize.setScalar(moonShadowSize);
    }
    puddles.setPerformance(performancePreset);
    particles.setPerformance(performancePreset);
    post.motionBlur.samples = performancePreset ? 3 : 5;
    post.setSize(window.innerWidth, window.innerHeight);
    city.setBakedLighting(performancePreset && !params.has('nobake'));
  }

  function graphicsChoice() {
    return {
      performance: performancePreset,
      onChange: (enabled: boolean) => {
        performancePreset = enabled;
        localStorage.setItem(GRAPHICS_KEY, enabled ? 'performance' : 'default');
        applyGraphics();
      },
    };
  }

  applyGraphics();

  function showTitle(): void {
    const max = unlockedMax();
    const nights = Array.from({ length: NIGHT_COUNT }, (_, i) => ({ n: i + 1, unlocked: i + 1 <= max }));
    screens.showTitle(nights, bestScore(), (n) => startNight(n, true), graphicsChoice());
  }

  function startNight(n: number, withInterlude: boolean, retryAfterBegal = false): void {
    currentNight = Math.max(1, Math.min(NIGHT_COUNT, n));
    audio.unlock();
    phone.open();
    bike.reset(spawn.x, spawn.z, spawnYaw, city.groundHeightAt(spawn.x, spawn.z));
    city.resetSimReady(); // kerucut/kardus/karung kembali ke tempat semula
    state = 'playing';
    if (withInterlude) {
      screens.showInterlude(INTERLUDES[currentNight] ?? INTERLUDES[1], () => {
        screens.hideAll();
        night.begin(currentNight, seed); // mulai hitungan mundur setelah interlude ditutup
      });
    } else {
      night.begin(currentNight, seed, retryAfterBegal);
      screens.hideAll();
    }
  }

  function onNightEnd(res: NightResult): void {
    state = 'ended';
    saveBest(res.score);
    if (res.caughtByBegal) {
      startNight(res.night, false, true);
      return;
    }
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
  if (params.has('skipmenu') || benchmark) {
    startNight(Number(params.get('night') ?? 1) || 1, false); // dev helper: ?skipmenu (&night=2..5)
  }
  if (params.has('maptab')) {
    phone.focusTab('map'); // dev helper: langsung buka tab peta untuk screenshot
    phone.stickyTab = 'map';
  }
  const AUTOTEST = params.has('autotest'); // accept first order + teleport to pickup
  const LOOK = params.has('look'); // force looking back at the passenger
  const WANT_ANOM = params.get('anom'); // autotest selects this exact archetype
  const SCARE_PREVIEW = AUTOTEST && params.has('scarepreview');
  const FINAL_PREVIEW = AUTOTEST && params.has('finalride');
  if (params.has('highcam')) {
    bike.camHeightOverride = 18;
    bike.camPitchOverride = -1.1;
  }
  if (params.has('debug') || benchmark) {
    document.getElementById('debug')!.classList.remove('hidden');
  }
  if (params.has('drive')) {
    input.force('KeyW'); // dev helper: throttle stuck on (headless screenshots)
  }

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    bike.mirrorCamera.aspect = camera.aspect;
    bike.mirrorCamera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    applyGraphics();
  });

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Backquote') {
      document.getElementById('debug')!.classList.toggle('hidden');
    }
  });

  const clock = new THREE.Clock();
  let debugTimer = 0;
  let fps = 60;
  const trackedMotionRoots = new Set<THREE.Object3D>();
  const benchmarkTotals = { frames: 0, calls: 0, triangles: 0, renderMs: 0 };
  if (benchmark) Object.assign(window, {
    jtBenchmark: () => ({
      frames: benchmarkTotals.frames,
      calls: Math.round(benchmarkTotals.calls / Math.max(1, benchmarkTotals.frames - 100)),
      triangles: Math.round(benchmarkTotals.triangles / Math.max(1, benchmarkTotals.frames - 100)),
      cpuMs: Number((benchmarkTotals.renderMs / Math.max(1, benchmarkTotals.frames - 100)).toFixed(2)),
      x: Math.round(bike.pos.x), z: Math.round(bike.pos.z), phase: night.debugPhase,
      route: bragaRoad ? 'braga-pendek' : benchmarkDrive ? 'work-site-to-spawn' : 'pickup',
      simulatedMeters: Math.round(benchmarkDrive?.distance ?? 0),
    }),
  });
  let frame = 0;
  const shadowOrigin = new THREE.Vector3(Infinity, 0, 0);

  const frameStep = (rawDt: number, clamp = true): void => {
    const frameStart = benchmark ? performance.now() : 0;
    renderer.info.reset();
    const dt = benchmark ? 1 / 30 : clamp ? Math.min(0.05, rawDt) : rawDt;
    if (input.consumeTab() && state === 'playing' && !night.fatalScareActive) phone.toggle();
    if (input.consumeEsc() && !night.fatalScareActive) {
      if (state === 'playing') {
        state = 'paused';
        screens.showPause({
          onResume: () => { state = 'playing'; screens.hidePause(); },
          onRestart: () => { screens.hidePause(); startNight(currentNight, false); },
          onTitle: () => {
            screens.hidePause();
            state = 'title';
            phone.close();
            night.dispose();
            showTitle();
          },
        }, graphicsChoice());
      } else if (state === 'paused') {
        state = 'playing';
        screens.hidePause();
      }
    }

    if (state === 'playing' && !night.fatalScareActive) {
      if (AUTOTEST || (benchmark && !bragaRoad)) {
        const o = night.debugOrder;
        if (night.debugPhase === 'popup') {
          if (o && !o.final && (FINAL_PREVIEW || (WANT_ANOM && o.arch !== WANT_ANOM))) night.debugReject();
          else night.debugAccept();
        }
        else if (o && (night.debugPhase === 'toPickup' || night.debugPhase === 'boarding')) {
          bike.pos.x = o.pickup.x;
          bike.pos.z = o.pickup.z;
        } else if (SCARE_PREVIEW && o?.kind === 'anom' && night.debugPhase === 'delivery') {
          bike.pos.x = o.dest.x;
          bike.pos.z = o.dest.z;
        }
      }
      const driveBenchmark = bragaRoad ? benchmarkTotals.frames >= 100 : night.debugPhase === 'delivery';
      if (benchmarkDrive && benchmarkTotals.frames < benchmarkFrames && driveBenchmark) {
        benchmarkDrive.advance(bike, dt);
      }
      const lookBack = input.isDown('KeyE') || LOOK
        || (benchmark && !bragaRoad && benchmarkTotals.frames >= 235 && benchmarkTotals.frames < 265);
      bike.setLookBack(lookBack, dt);
      const fHold = input.updateFHold(dt);
      const hit = bike.update(dt, input, city);
      if (hit) audio.thud();
      night.noteFrame(dt);
      night.update(dt, lookBack, fHold);
      audio.engineSet(bike.speed, input.isDown('KeyW') ? 1 : 0);
      bike.setPhoneLit(phone.isOpen);
    } else {
      audio.engineSet(0, 0);
      bike.setPhoneLit(false);
    }
    if (state === 'playing' && night.finished && night.result) onNightEnd(night.result);
    audio.begalEngine(state === 'playing' ? night.begalGap : null, night.begalEngineSpeed);

    city.update(
      dt, bike.pos.x, bike.pos.z,
      -Math.sin(bike.yaw) * bike.speed, -Math.cos(bike.yaw) * bike.speed, // velocity utk knock prop
    );
    // road "breathing" follows the same mid-ride event signal as the fog
    city.setDisplacementBoost(params.has('nodisp') ? 0 : night.fogBoost01, post.elapsed);
    headBeam.sync(bike.headlight);
    sssUniforms.uSSSLightPos.value.copy(headBeam.mesh.position);

    const pose = bike.cameraPose();
    camera.position.copy(pose.pos);
    camera.rotation.set(pose.pitch, pose.yaw, pose.roll);

    // moonlight shadow frustum follows the rider (snapped to reduce shimmer)
    moonlight.position.copy(bike.pos).addScaledVector(sky.moonDir, 320);
    moonlight.target.position.set(Math.round(bike.pos.x / 4) * 4, 0, Math.round(bike.pos.z / 4) * 4);

    const time = post.elapsed;
    const lamps = city.nearbyLamps(bike.pos.x, bike.pos.z);
    lampGlow.update(lamps, time);
    updatePassengerLighting(bike.pos.x, bike.pos.z, lamps, sky.moonDir, time);
    particles.update(dt, time, camera.position, bike.pos, headBeam.mesh, night.fogBoost01);
    const renderFrame = frame++;
    if (!NO_PUD) puddles.update(camera, time, renderFrame, performancePreset ? 4 : 2);

    // Keep the first-person cockpit sharp. Only passenger rigs get motion blur.
    trackedMotionRoots.clear();
    night.collectPassengerRoots(trackedMotionRoots);
    for (const root of trackedMotionRoots) post.motionBlur.track(root);
    post.motionBlur.prune(trackedMotionRoots);
    post.motionBlur.strength = state === 'playing' ? Math.min(1, Math.abs(bike.speed) / PLAYER.maxSpeed) : 0;

    // Stagger shadow refreshes with the two reflection passes on Performance.
    // Update immediately after a teleport or shadow map resize.
    const shadowFrame = !performancePreset || renderFrame % 2 === 1;
    const refreshShadows = shadowFrame || moonlight.shadow.map === null || shadowOrigin.distanceToSquared(bike.pos) > 36;
    renderer.shadowMap.needsUpdate = refreshShadows;
    if (refreshShadows) shadowOrigin.copy(bike.pos);
    if (PLAIN) renderer.render(scene, camera);
    else post.render(dt, { fogBoost: night.fogBoost01, fogDensity: 0.0034, lamps });

    // The two reflection passes land on different frames to avoid GPU spikes.
    const mirrorFrame = performancePreset ? renderFrame % 4 === 2 : renderFrame % 2 === 1;
    if (state === 'playing' && mirrorFrame) {
      bike.placeMirrorCam(pose, bike.yaw);
      renderer.setRenderTarget(bike.mirrorTarget);
      renderer.render(scene, bike.mirrorCamera);
      renderer.setRenderTarget(null);
    }

    phone.updateMaps({ x: bike.pos.x, z: bike.pos.z, yaw: bike.yaw }, clock.elapsedTime);

    debugTimer -= dt;
    fps = fps * 0.95 + (1 / Math.max(rawDt, 1e-4)) * 0.05;
    if (benchmark && benchmarkTotals.frames < benchmarkFrames) {
      benchmarkTotals.frames++;
      if (benchmarkTotals.frames > 100) {
        benchmarkTotals.calls += renderer.info.render.calls;
        benchmarkTotals.triangles += renderer.info.render.triangles;
        benchmarkTotals.renderMs += performance.now() - frameStart;
      }
    }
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
  loading.finish();
}

const loading = new BootScreen();
void boot(loading).catch((error: unknown) => {
  console.error('Gagal menyiapkan game.', error);
  loading.fail('Game gagal disiapkan. Coba muat ulang.');
});
