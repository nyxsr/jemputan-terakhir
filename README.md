# JEMPUTAN TERAKHIR

> *Simulasi ojol malam. Bandung, jam 01:12. Kumpulkan uang untuk pulang kampung — dan jangan hiraukan yang duduk di belakangmu.*

Game horor keputusan + berkendara berbasis web (**Three.js + TypeScript + Vite**). Kamu adalah driver ojek online yang menerima orderan tiap malam. Sebagian orderan **normal** — sebagian lagi adalah **anomali** yang bisa dikenali dari **chat** dan dari **fisik penumpang**. Antar yang benar, tolak yang salah, kumpulkan kuota, dan selamat sampai hari ke-5.

![Malam di Bandung](.screenshots/night_street.png)
![Anomali di kursi belakang](.screenshots/anomaly_lookback.png)

## Rendering (src/render/)

Pipeline HDR malam hari: skybox HDRI prosedural → render PBR (trotoar, displacement jalan, instanced props) → per-object motion blur → volumetric fog → HDR bloom → ACES tone mapping → FXAA → grade VHS.

**Pencahayaan malam:** lampu jalan, lampu motor, neon, kios, dan floodlight SimReady menerangi permukaan di dekatnya. Lampu neon dan kios terdekat berbagi slot point light dengan lampu jalan. Penumpang memakai three-point lighting dari arah lampu jalan dan langit, ditambah pantulan IBL HDR. Model PBR memakai detail normal hasil bake dari sculpt prosedural, dan jumpscare mengambil potret dari sculpt wajah yang lebih padat.

| Modul | Isi |
|---|---|
| `sky.ts` | Skybox HDRI: equirect HDR prosedural (bulan, bintang, awan, siluet atap, dan perbukitan dengan day-for-night relighting) + PMREM → image-based lighting untuk semua material PBR |
| `textures.ts` | PBR prosedural: albedo/roughness/normal map aspal, beton, fasad, **genteng**, + micro-detail layer & helper `applyDetailLayer` |
| `displace.ts` | **Displacement jalan** di vertex shader: bumps + lobang (normal dihitung analitik), boost "jalan bernapas" saat event anomali |
| `post.ts` | EffectComposer HalfFloat: RenderPass → MotionBlur → VolumetricFog → UnrealBloom → OutputPass (ACES) → FXAA |
| `motionblur.ts` | Per-object motion blur: ghost hierarchy motor & penumpang diinterpolasi antar frame, ter-occlude terhadap scene depth |
| `volumetric.ts` | Fog volumetrik memakai depth dari HDR scene pass (integrasi tinggi analitik + in-scatter bulan dan lampu jalan, terhubung ke event mid-ride) + kerucut cahaya lampu jalan + **beam headlight volumetrik** |
| `puddles.ts` | Planar reflections: satu mirror camera (oblique ke lantai y=0) dibagi ke semua genangan, ripple + fresnel |
| `particles.ts` | Partikel GPU untuk abu dan bara yang bereaksi terhadap sorot lampu, ditambah simulasi jejak debu motor di ruang dunia |
| `vhs.ts` | Rasa pita VHS: grain analog, scanline, chroma bleed, tape wobble, grade kuning sodium + vignette CRT (grade di-mask ke dunia; langit tetap dingin) |
| `sss.ts` | **Subsurface scattering kulit penumpang** (translucency murah berbasis wrap-lighting, dipakai headlight): halus untuk penumpang normal, *terlalu* tembus-cahaya/waxy untuk anomali |

## Menjalankan

```bash
pnpm install
pnpm dev          # http://localhost:5173
```

Snapshot kota sudah di-commit di `public/data/city.json`. Untuk meregenerasinya dari OpenStreetMap:

```bash
pnpm fetch-osm    # sekali saja; butuh internet
```

Perintah lain:

```bash
pnpm test         # unit tests (graph routing, generasi malam, ekonomi)
pnpm build        # type-check + production bundle
pnpm screenshot   # headless screenshot via CDP (butuh google-chrome)
```

## Benchmark Night 1

Preset **Performance** tersedia di layar judul dan menu jeda. Preset menurunkan resolusi render,
jarak pandang, serta biaya genangan, spion, bayangan, motion blur, dan partikel. Cahaya lampu jalan statis memakai bake,
sementara lampu yang berkedip dan lampu motor tetap dinamis.

```bash
pnpm build
pnpm preview
pnpm benchmark 'http://127.0.0.1:4173/?quality=default'
pnpm benchmark 'http://127.0.0.1:4173/?quality=performance'
```

Benchmark memakai seed tetap, menaikkan penumpang, lalu berkendara dari kluster perbaikan jalan
menuju titik awal. Kamera menoleh menjelang akhir. Chrome berjalan pada viewport 960×540 dengan
DPR 1. Set `CHROME_BIN` jika Chrome terpasang di lokasi lain. Output JSON mencatat waktu siap
bermain, median dan p95 frame time, GPU yang digunakan, serta rata-rata draw call dan segitiga
seluruh pass. Tambahkan angka setelah URL untuk mengubah jumlah pengulangan dari default tiga.

Gunakan `&nospatial` untuk membandingkan batch global dan `&occlusion` untuk menguji occlusion
culling eksperimental. Tes acuan berjalan pada MacBook Pro 13 inci 2019, Iris Plus 645, RAM 8 GB,
dan Chrome. Target preset Performance adalah p95 maksimal 22,2 ms dan median sekitar 16,7 ms.

## Pilot Braga Pendek

Ruas dari Naripan ke Asia Afrika memakai fasad dan perlengkapan jalan yang dibuat khusus di atas tapak OSM. Gedung Merdeka, Museum Konferensi Asia Afrika, De Majestic, dan De Vries dimodelkan sebagai eksterior. Ruko memakai komponen fasad yang mengikuti karakter kawasan.

- [Inspeksi dari Jalan Braga ke arah Asia Afrika](http://127.0.0.1:5173/?skipmenu&tp=-65,1565,171) saat Vite berjalan di port 5173.
- Tambahkan `&nobraga` pada URL inspeksi untuk membandingkan peta dasar dari posisi kamera yang sama.
- Jalankan `pnpm benchmark 'http://127.0.0.1:4173/?benchmark=braga&quality=performance'` untuk mengukur lintasan Braga Pendek. Bandingkan dengan `&nobraga` pada viewport dan perangkat yang sama. Ulangi dengan `quality=default`.

Referensi visual dan tapak [studi Braga Pendek dari Itenas](https://ejurnal.itenas.ac.id/index.php/rekakarsa/article/view/3674), [Gedung Merdeka](https://commons.wikimedia.org/wiki/Category:Gedung_Merdeka), [dokumen cagar budaya De Majestic](https://jdih.bandung.go.id/media/04466b35-c836-40e8-bcf0-b3fc2d1bbca2?download=true#page=4), dan [Direktori Pariwisata De Vries](https://direktoripariwisata.id/pdf/8522#page=1).

## Kontrol

| Tombol | Aksi |
|---|---|
| `W` / `S` | gas / rem & mundur |
| `A` / `D` | belok (motor miring) |
| `Space` | rem kuat |
| `E` (tahan) | menoleh ke belakang — periksa penumpangmu |
| `Tab` | ponsel: pesanan / chat / peta |
| `F` (tahan) | turunkan penumpang paksa (ada penalti) |
| `Esc` | jeda |
| `` ` `` | overlay debug |

## Aturan main (Malam 1)

- 6 orderan acak per malam: 4 normal (termasuk satu **noise** ber-tarif mahal tapi aman) + 2 anomali dari 12 arketipe.
- **Setiap anomali selalu punya minimal satu tanda** — di chat, di fisik, di tujuan, atau di tarif. Kadang samar, tidak pernah mustahil.
- Antarkan yang normal: dapat tarif (+ tip). Tolak yang normal: denda & rating turun.
- Tolak / batalkan anomali: skor +. Mengantar anomali sampai selesai: **jumpscare + kehilangan 1 nyawa** (3 nyawa).
- Kuota malam 1: **Rp 100.000**. Gagal kuota atau habis nyawa = ulangi malam.
- Menatap penumpang terlalu lama itu berbahaya — dan anomali *menyadari kamu melihat*.
- Begal bermotor bisa muncul acak saat berkendara menuju titik jemput atau tujuan. Buka jarak sampai **55 meter** untuk lolos. Kalau tersentuh, jumpscare langsung mengakhiri nyawa dan malam yang sama diulang otomatis.

## Pengembangan & parameter debug

URL params (untuk pengujian headless / screenshot):

| Param | Efek |
|---|---|
| `?skipmenu` | langsung masuk malam tanpa judul/interlude |
| `&autotest` | auto-terima order pertama dan teleport ke titik jemput. Jika digabung dengan `&anom`, cari arketipe itu |
| `&seed=499125` | reproduksi susunan order dan tampilan karakter |
| `&scarepreview` | dengan `&autotest`, langsung antar anomali ke tujuan untuk memeriksa visual jumpscare |
| `&finalride` | dengan `&autotest&night=5`, lompat ke pesanan terakhir |
| `&anom=faceless` | paksa arketipe masuk dek (`faceless`, `deadchat`, `creepydest`, `goldfare`) |
| `&look` | kamera selalu menoleh ke belakang |
| `&highcam` | kamera drone untuk inspeksi dunia |
| `&tp=x,z,yaw` | teleport ke koordinat dunia, dengan arah kamera opsional dalam derajat |
| `&debug` | overlay debug (fps, fase game, posisi) |
| `&drive` | gas terkunci (uji motion blur / screenshot headless) |
| `&begal` | paksa event begal setelah menerima order dan mulai berkendara |
| `&plain` | render maju tanpa post-processing (bisect) |
| `&nofog` / `&nobloom` / `&noblur` / `&nopud` | matikan satu efek (bisect) |
| `&fogdebug=1..5` | inspeksi pass fog (1 = warna, 2 = depth, 3 = raw depth, 4 = faktor fog, 5 = jarak rekonstruksi /100) |
| `&novhs` | matikan pass VHS (grain/scanline/grade) |
| `&nosidewalk` | hapus trotoar & collision curb |
| `&noinst` | hapus props instanced (pohon, sampah, kios, piring satelit) |
| `&nosim` | hapus prop NVIDIA SimReady (kerucut, kardus, karung, motor parkir, floodlight) |
| `&nodyn` | matikan fisika massa prop SimReady (kerucut/kardus/karung jadi statis) |
| `&nodisp` | matikan displacement jalan |
| `&noemissive` | matikan flicker jendela/neon & sign kios menyala |
| `&nobeam` | matikan beam headlight volumetrik |
| `&moonfull` | kembalikan ambient bulan lama (A/B pencahayaan) |

Struktur ringkas:

```
scripts/fetch-osm.mjs     # Overpass API → public/data/city.json (jalan + gedung, meter lokal)
scripts/mock-city.mjs     # grid sintetis untuk dev tanpa jaringan
scripts/screenshot.mjs    # CDP: chrome headless + real-time wait + Page.captureScreenshot (+ console capture)
src/world/                # road graph + A*, city builder (fasad berjendela PBR, lampu HDR, trotoar + curb collision, kios, detail atap & ruko dari ekstrusi gedung OSM), **props.ts** (InstancedMesh: pohon + sway angin, sampah pinggir jalan, kios/warung, piring satelit & bambu atap), **simready.ts** (prop asli NVIDIA SimReady→GLB: kluster perbaikan jalan — kerucut+kardus+karung yang bisa *ketabrak* punya massa, pallet/bangku/karung beras/drum/motor parkir statis berkollider, floodlight tripod = sumber cahaya ke-4), minimap
src/game/                 # night controller, order/anomali, chat, ekonomi, penumpang, ambient
src/render/               # HDRI sky, PBR textures + micro-detail + genteng, displacement jalan, motion blur, volumetric fog + beam headlight, SSS kulit, planar reflections, GPU particles, post pipeline ACES
src/ui/                   # HUD, ponsel ojol, layar, jumpscare prosedural
src/audio/synth.ts        # seluruh audio disintesis WebAudio (tanpa file audio)
```

## Kredit

- Data peta: © **OpenStreetMap** contributors (Overpass API) — snapshot area Alun-Alun–Braga–Dipatiukur, Bandung.
- Prop jalan: **NVIDIA SimReady Assets** ([huggingface.co/datasets/nvidia/simready-assets](https://huggingface.co/datasets/nvidia/simready-assets)), lisensi **CC-BY-4.0** — dikonversi OpenUSD→GLB oleh `scripts/fetch-simready.mjs` (usd-core + Pillow via uv); per-aset `LICENSE.txt` ikut di-commit di `public/assets/simready/<name>/`.
- Motor begal memakai aset **`vehicle_scooter_white_a01`** dari NVIDIA SimReady. Orientasi model disesuaikan di game dan motor diberi lampu serta pengendara.

### Regenerasi aset SimReady

```bash
pnpm fetch-simready   # unduh 9 aset terpilih + konversi GLB (butuh internet + uv)
```

## Roadmap (Malam 2–5)

- 8 arketipe anomali sisanya (Bayangan di Spion, Refleksi Hilang, Anomali Halus, dst.) dengan kurva kemunculan per malam.
- Event mid-ride penuh + kombinasi tell bertentangan.
- Interlude cerita antar malam, radio berita, dan **twist malam ke-5**: orderan terakhir yang tidak bisa ditolak.
