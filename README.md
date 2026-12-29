# JEMPUTAN TERAKHIR

> *Simulasi ojol malam. Bandung, jam 01:12. Kumpulkan uang untuk pulang kampung — dan jangan hiraukan yang duduk di belakangmu.*

Game horor keputusan + berkendara berbasis web (**Three.js + TypeScript + Vite**). Kamu adalah driver ojek online yang menerima orderan tiap malam. Sebagian orderan **normal** — sebagian lagi adalah **anomali** yang bisa dikenali dari **chat** dan dari **fisik penumpang**. Antar yang benar, tolak yang salah, kumpulkan kuota, dan selamat sampai hari ke-5.

![Malam di Bandung](.screenshots/night_street.png)
![Anomali di kursi belakang](.screenshots/anomaly_lookback.png)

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

## Pengembangan & parameter debug

URL params (untuk pengujian headless / screenshot):

| Param | Efek |
|---|---|
| `?skipmenu` | langsung masuk malam tanpa judul/interlude |
| `&autotest` | auto-terima order pertama + teleport ke titik jemput |
| `&anom=faceless` | paksa arketipe masuk dek (`faceless`, `deadchat`, `creepydest`, `goldfare`) |
| `&look` | kamera selalu menoleh ke belakang |
| `&highcam` | kamera drone untuk inspeksi dunia |
| `&debug` | overlay debug (fps, fase game, posisi) |

Struktur ringkas:

```
scripts/fetch-osm.mjs     # Overpass API → public/data/city.json (jalan + gedung, meter lokal)
scripts/mock-city.mjs     # grid sintetis untuk dev tanpa jaringan
scripts/screenshot.mjs    # CDP: chrome headless + real-time wait + Page.captureScreenshot
src/world/                # road graph + A*, city builder (ekstrusi gedung OSM), minimap
src/game/                 # night controller, order/anomali, chat, ekonomi, penumpang, ambient
src/ui/                   # HUD, ponsel ojol, layar, jumpscare prosedural
src/audio/synth.ts        # seluruh audio disintesis WebAudio (tanpa file audio)
```

## Kredit

- Data peta: © **OpenStreetMap** contributors (Overpass API) — snapshot area Alun-Alun–Braga–Dipatiukur, Bandung.

## Roadmap (Malam 2–5)

- 8 arketipe anomali sisanya (Bayangan di Spion, Refleksi Hilang, Anomali Halus, dst.) dengan kurva kemunculan per malam.
- Event mid-ride penuh + kombinasi tell bertentangan.
- Interlude cerita antar malam, radio berita, dan **twist malam ke-5**: orderan terakhir yang tidak bisa ditolak.
