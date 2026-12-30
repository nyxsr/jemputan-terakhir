import type { OrderDef } from '../types';

export type ChatStep =
  | { type: 'msg'; text: string }
  | { type: 'wait'; dur: number }
  | { type: 'typing'; dur: number; silent?: boolean }
  | { type: 'sys'; text: string };

export interface ChatScene {
  steps: ChatStep[];
  choices: ChatChoice[];
}

export interface ChatChoice {
  label: string;
  response: ChatScene;
}

export interface ChatScript {
  pickup: ChatScene;
  ride: ChatScene;
}

const msg = (text: string): ChatStep => ({ type: 'msg', text });
const wait = (dur: number): ChatStep => ({ type: 'wait', dur });
const typing = (dur: number, silent = false): ChatStep => ({ type: 'typing', dur, silent });
const sys = (text: string): ChatStep => ({ type: 'sys', text });
const scene = (steps: ChatStep[], ...choices: ChatChoice[]): ChatScene => ({ steps, choices });
const reply = (label: string, steps: ChatStep[], ...choices: ChatChoice[]): ChatChoice =>
  ({ label, response: scene(steps, ...choices) });

// Stable across replays with the same order data, without consuming gameplay RNG.
function alternateTake({ id, pickup, dest }: OrderDef): boolean {
  let hash = 0;
  for (const char of `${id}|${pickup.x},${pickup.z}|${dest.x},${dest.z}`) {
    hash = (Math.imul(31, hash) + char.charCodeAt(0)) | 0;
  }
  return ((hash ^ (hash >>> 16)) & 1) === 1;
}

export function makeChatScript(order: OrderDef): ChatScript {
  const alt = alternateTake(order);
  const dest = order.destLabel;
  const street = order.pickupLabel.slice(order.customer.length + ' • '.length);
  const atPin = street && street !== 'titik jemput' ? `di ${street}` : 'di titik jemput';

  if (order.final) {
    return {
      pickup: scene(
        alt ? [msg('Saya tunggu di pin. Pelan saja.')] : [msg('Malam, Bang.'), wait(1.1), msg('Saya masih di titik jemput.')],
        reply('Saya ke pin, ya.', [typing(1.4), msg(alt ? 'Iya. Jalannya masih sama.' : 'Iya, saya tunggu di sini.')]),
        reply('Sudah lama nunggu?', [wait(1.8), msg(alt ? 'Lumayan. Saya sudah biasa.' : 'Dari sebelum ordernya masuk.')]),
      ),
      ride: scene(
        [msg(`Ke ${dest}, Bang.`), wait(3.2), msg('Kamu sudah antar aku lima malam.'), typing(2.1), msg('Malam ini kamu pulang. Aku yang antar.')],
        reply('Kita pernah ketemu?', [wait(1.4), msg('Setiap malam. Kamu saja yang lupa setiap bangun.')]),
        reply('Maksudnya kamu yang antar?', [msg('Iya. Kamu sudah cukup lama nyetir.')]),
      ),
    };
  }

  switch (order.tpl) {
    case 'bunga':
      return {
        pickup: scene(
          alt
            ? [msg('Bang makasih udah ambil. Aku bawa kue, tangan suka kepencet layar 😅')]
            : [msg('Bang, aku di pin ya'), msg('bentar, benerin kotak kuenya dulu')],
          reply('Aku merapat ke pin, ya.', [msg(`Iya, aku ${atPin}. Nanti aku samperin motornya.`)]),
          reply('Kuenya aman dibawa di motor?', [typing(0.9), msg('Harusnya aman. Kue ultah anakku, kotaknya agak lebar.'), msg(alt ? 'kupegang sendiri kok' : 'kalau aku duduk agak miring gapapa ya')],
            reply('Aman, nanti kita pelan.', [msg('Sip. Tadi di mobil aja udah miring satu sisi, kasian tulisannya 😭')])),
        ),
        ride: scene(
          alt ? [msg(`Ke ${dest} ya. Aduh, baru inget lilinnya belum dipasang.`)]
            : [msg(`Ke ${dest}, Bang.`), wait(1.3), msg('moga anaknya belum tidur')],
          reply('Kuambil jalan pelan.', [msg(alt ? 'Makasih. Besok kalau hancur bilang aja desainnya abstrak.' : 'Makasih, Bang. Aku pegang kotaknya pake dua tangan nih.')]),
        ),
      };

    case 'mama':
      return {
        pickup: scene(
          alt ? [msg('Selamat malam, Pak. Ibu sudah siap.')] : [msg('Nak, Ibu tunggu di titiknya. Jangan buru-buru, ya.')],
          reply('Ibu masih di titik jemput?', [typing(1.1), msg(`Iya, Nak, masih ${atPin}. Nanti Ibu yang mendekat.`)]),
          reply('Perlu waktu buat siap-siap?', [msg(alt ? 'Sudah beres, Pak. Tinggal cari kunci sebentar.' : 'Sebentar ya, Ibu kunci pintu dulu.')],
            reply('Kalau sudah siap kabari, Bu.', [wait(1.1), msg('Sudah, Nak. Terima kasih sudah menunggu.') ])),
        ),
        ride: scene(
          alt ? [msg(`Tujuannya ${dest}, ya, Pak. Terima kasih.`)]
            : [msg(`Ke ${dest}, Nak.`), wait(2.3), msg('Kalau jalannya gelap, pelan saja.')],
          reply('Baik, Bu. Kita pelan.', [msg('Iya, Nak. Ibu juga nggak dikejar waktu.')]),
        ),
      };

    case 'pekerja':
      return {
        pickup: scene(
          alt ? [msg('Udah di pin, Mas. Baru bisa buka HP abis shift.')] : [msg('Sip mas. Udah absen pulang, aku ke pin sekarang.')],
          reply('Tak jemput di pin, Mas.', [msg(alt ? 'Sip. Tak tunggu situ aja.' : 'Oke. Aku jalan bentar, bentar lagi di situ.')]),
          reply('Kalau udah di luar kabarin.', [wait(1), msg(alt ? 'Udah di luar. Dingin juga ternyata.' : 'Udah, Mas. Akhirnya bisa nyalain HP tanpa diliatin mandor.')]),
        ),
        ride: scene(
          alt ? [msg(`Ke ${dest}, Mas. Aku agak ngantuk, kalau diem terus maklum ya.`)]
            : [msg(`Ke ${dest}, Mas.`), msg('Besok masuk pagi lagi. Nyesel ambil lembur.')],
          reply('Santai aja, Mas.', [msg(alt ? 'Sip, aku simpen HP dulu.' : 'Enak nih, akhirnya bisa diem lima menit.')]),
        ),
      };

    case 'mirrorshade':
      return {
        pickup: scene(
          alt ? [msg('Bang, kalau sudah dekat kabarin. Aku nyamper dari belakang.')]
            : [msg('Saya di pin.'), wait(0.9), msg('Kalau lewat, jangan mundur. Saya bisa nyusul.')],
          reply('Nanti saya berhenti di pin.', [msg(alt ? 'Iya. Tatap depan aja, nanti aku kelihatan.' : 'Baik. Jangan cari saya di kiri.')]),
          reply('Mau saya kasih tanda?', [typing(1.5), msg(alt ? 'Nggak perlu. Kaca kananmu cukup.' : 'Kalau sudah lihat saya di spion, berhenti aja.')]),
        ),
        ride: scene(
          [msg(`Ke ${dest}, Bang.`), wait(alt ? 1.2 : 2.6), msg(alt ? 'Spionnya biarin di posisi itu ya.' : 'Kaca kananmu goyang. Jangan dibetulin dulu.')],
          reply('Spion kenapa?', [msg(alt ? 'Nanti aku hilang dari situ.' : 'Aku masih kelihatan, kan?')]),
        ),
      };

    case 'reversed':
      return {
        pickup: scene(
          alt ? [msg('bang boleh minta satu hal pas naik?')]
            : [msg('mas aku tunggu di pin. pas udah naik jangan langsung jalan ya')],
          reply('Perlu waktu buat naik?', [msg(alt ? 'iya biasa nyari posisi dulu' : 'iya. bentar aja kok, kalo udah pas aku bilang')],
            reply('Posisi gimana?', [typing(1.6), msg('yang penting aku masih bisa lihat tempat tadi') ])),
          reply('Aku berhenti di pin, ya.', [msg(alt ? 'sip. nanti bilang kalau udah ngadep jalan' : 'siap mas. motornya jangan diputer dulu')]),
        ),
        ride: scene(
          [msg(alt ? `aku udah pas. ke ${dest} ya` : `ke ${dest} mas. udah bisa jalan`), wait(1.2), msg('aku liatin belakang aja')],
          reply('Sudah duduk nyaman?', [msg('udah mas. dari sini kelihatan semua yang kita tinggalin')]),
        ),
      };

    case 'tall':
      return {
        pickup: scene(
          alt ? [msg('Mas, helmnya nanti saya coba dulu, ya. Sering nggak muat.')]
            : [msg('Malam. Kalau sudah ketemu nanti pelan sedikit pas saya naik, ya, Mas.')],
          reply('Ada yang perlu dibantu?', [typing(1.2), msg(alt ? 'Helmnya biasanya mentok di atas kepala.' : 'Saya harus nunduk agak lama. Saya kabari kalau sudah siap.')]),
          reply('Saya berhenti di pin, ya.', [msg(alt ? 'Baik. Saya masih di situ.' : 'Baik, Mas. Yang penting bisa berhenti tegak.')]),
        ),
        ride: scene(
          [msg(`Ke ${dest}, Mas.`), wait(alt ? 2.2 : 1.4), msg(alt ? 'Kalau ada dahan rendah, kabari saya dulu.' : 'Kepala saya masih bisa saya tundukkan sedikit lagi.')],
          reply('Kalau nggak nyaman bilang, Mas.', [msg(alt ? 'Selama jalannya terbuka, saya aman.' : 'Nggak apa. Saya sudah biasa nunduk.')]),
        ),
      };

    case 'knownname':
      return {
        pickup: scene(
          alt ? [msg('Bang, ini motor yang biasa kamu pakai antar Ibu ke Ledeng, kan?')]
            : [msg('Oh, Bang. Aku kira malam ini kamu gantian jaga Ibu di rumah.')],
          reply('Kita pernah ketemu?', [typing(1.7), msg(alt ? 'Kamu pernah berhenti di Ledeng. Ibumu nunggu di luar.' : 'Pernah. Waktu itu kamu cuma pamit sama Ibu.')],
            reply('Kenapa nyebut Ibu?', [msg('Beliau biasa nunggu sampai suara motormu hilang.') ])),
          reply('Saya ambil di pin.', [msg(alt ? 'Iya. Biasanya kamu langsung tahu aku di mana.' : 'Iya. Jangan matikan mesin. Ibu selalu bilang begitu, kan?')]),
        ),
        ride: scene(
          [msg(`Lewat ${dest} aja, Bang.`), wait(alt ? 1.7 : 2.4), msg(alt ? 'Ibumu masih nunggu di rumah.' : 'Kalau sampai rumah nanti bilang aku titip salam buat Ibu.')],
          reply('Dari mana kamu tahu rumah saya?', [typing(1.4), msg('Aku ingat kapan lampu depan rumahmu dimatikan.')]),
        ),
      };

    case 'noreflection':
      return {
        pickup: scene(
          alt ? [msg('Saya di pin. Kalau nggak kelihatan, panggil saja.')]
            : [msg('Kalau sudah sampai jangan tunggu sampai kelihatan dari spion, Bang. Saya yang mendekat.')],
          reply('Biar gampang, ada ciri-cirinya?', [typing(1), msg(alt ? 'Nggak ada yang mencolok. Nanti lirik langsung aja.' : 'Nanti pas saya dekat kelihatan. Lihat langsung, ya.')]),
          reply('Saya tunggu pas di pin.', [msg(alt ? 'Iya, saya samperin. Jangan geser kalau kelihatannya masih kosong.' : 'Baik. Saya di sebelah kanan begitu motor berhenti.')]),
        ),
        ride: scene(
          [msg(`Ke ${dest} ya.`), wait(alt ? 2.8 : 1.1), msg(alt ? 'Kalau mau pastiin aku masih di sini, panggil aja.' : 'Masih di sini, Bang. Spionnya nggak rusak.')],
          reply('Masih nyaman?', [msg('Masih. Nggak perlu ditengok lagi.')]),
        ),
      };

    case 'silhouette':
      return {
        pickup: scene(
          alt ? [msg('bang kalau udah dekat kasih kabar. aku agak susah kelihatan')]
            : [msg('Aku di titiknya.'), wait(1.2), msg('Jangan disorot lampu lama-lama ya, Bang.')],
          reply('Aku merapat. Posisi di pin?', [msg(alt ? 'iya, aku deketin pas motornya berhenti' : 'Iya. Aku kelihatan kok kalau lampunya lewat.')]),
          reply('Perlu aku kasih tanda?', [typing(0.7), msg(alt ? 'nggak usah. siluetnya aja udah keliatan' : 'Jangan lampu jauh. Cahaya dekat juga cukup.')]),
        ),
        ride: scene(
          [msg(`Ke ${dest} aja, Bang.`), wait(alt ? 1.1 : 2.1), msg(alt ? 'Aku nggak apa-apa kalau di jalan gelap.' : 'Kalau gelap gini aku nggak perlu pindah-pindah lagi.')],
          reply('Kabari kalau mau berhenti.', [msg('Aku diam aja, Bang. Jalan terus.')]),
        ),
      };

    case 'twin':
      return {
        pickup: scene(
          alt ? [msg('Kak, aku udah di titiknya.'), msg('eh kami maksudnya')]
            : [msg('Bang, aku udah di pin. Adik juga.'), wait(0.7), msg('Eh. Yang naik sesuai order, kok.')],
          reply('Yang naik satu orang, ya?', [typing(1.3), msg(alt ? 'Iya, ordernya satu.' : 'Iya. Adik selalu ikut, tapi pesannya tetap satu.')],
            reply('Adiknya ikut naik juga?', [wait(1), msg(alt ? 'Kalau aku naik dia biasanya sudah di atas.' : 'Nggak perlu nungguin dia naik. Dia selalu ikut.') ])),
          reply('Tunggu aku di pin, ya.', [msg(alt ? 'iya kak. kita dua-duanya masih di sini' : 'Iya, Bang. Nanti aku yang nyapa duluan.')]),
        ),
        ride: scene(
          alt ? [msg(`Ke ${dest}, Kak. Adik bilang pelan ya.`)]
            : [msg(`Ke ${dest}, Bang.`), typing(0.8), msg('Adik duduknya mepet. Kalau berat bilang ke aku aja.')],
          reply('Kalian sudah siap?', [msg('Udah. Jawabnya biar aku aja.')]),
        ),
      };

    case 'subtle':
      return {
        pickup: scene(
          alt ? [msg('siap bang, saya ke pin'), wait(1), msg('eh. itu tadi harusnya chat dari abang ya')]
            : [msg('Bang, chat dari HP-ku kok masuk lagi atas nama kamu?'), msg('Yang “saya ke pin” itu punyaku.')],
          reply('Saya baru mau kirim pesan.', [typing(1.1), msg(alt ? 'iya. tadi udah masuk duluan.' : 'Udah masuk kok, Bang. Sekarang jadi ada dua.')],
            reply('Isi pesannya apa?', [msg('“Saya baru mau kirim pesan.” Yang ini juga ada dua.') ])),
          reply('Saya jemput di pin, ya.', [msg(alt ? 'iya. yang versi ini aku balas.' : 'Iya. Pesan yang satunya jangan dihapus dulu.')]),
        ),
        ride: scene(
          [msg(`Ke ${dest} ya, Bang.`), wait(alt ? 1.5 : 2.6), msg(alt ? 'Yang ngetik pakai namaku tadi bukan aku.' : 'Bang, di HP-ku abang masih di titik jemput.')],
          reply('Saya sudah jalan.', [typing(1), msg(alt ? 'Yang di chatku juga bilang begitu.' : 'Iya. Dua-duanya lagi jalan sekarang.')]),
        ),
      };

    case 'faceless':
      return {
        pickup: scene(
          alt ? [msg('bang kalau udah sampai jangan panggil namaku ya. klakson aja')]
            : [msg('Bang, aku di pin. Kalau udah dekat bilang aja. Aku yang nyapa.')],
          reply('Biar gampang, cirinya apa?', [typing(1.4), msg(alt ? 'Aku angkat tangan aja nanti.' : 'Aku tunggu di situ. Nanti lihat tanganku aja, Bang.')]),
          reply('Aku merapat ke pin.', [msg(alt ? 'oke. sekali aja klaksonnya' : 'Sip, Bang. Aku hadap jalan.')]),
        ),
        ride: scene(
          [msg(alt ? `Ke ${dest}. Suaraku kedengeran kan, Bang?` : `Ke ${dest} ya, Bang.`), wait(1.8), msg(alt ? 'Syukurlah kalau masih kedengeran.' : 'Kalau mau tanya sesuatu, ketik aja.')],
          reply('Ada yang perlu dibantu?', [msg('Nggak. Tetap hadap depan aja, Bang.')]),
        ),
      };

    case 'deadchat':
      return {
        pickup: scene(
          alt ? [sys('Nomor penumpang tidak aktif.'), wait(0.7), typing(1.7, true), msg('sebentar')]
            : [typing(1.4, true), sys('Nomor penumpang tidak aktif.'), wait(0.7), msg('sudah di titik')],
          reply('Pesan saya masuk?', [typing(1.3, true), sys('Pesan gagal terkirim.'), wait(1), msg(alt ? 'yang ini masuk' : 'masuk, bang')]),
          reply('Saya tetap ke pin, ya.', [sys('Pesan gagal terkirim.'), typing(1.8, true), msg(alt ? 'masih di sini' : 'iya, saya tunggu')]),
        ),
        ride: scene(
          alt ? [sys('Nomor penumpang tidak aktif.'), typing(2, true), msg('bang, HP saya nggak saya bawa')]
            : [typing(1.4, true), sys('Nomor penumpang tidak aktif.'), wait(0.8), msg('jangan menoleh')],
          reply('Siapa yang balas?', [sys('Pesan gagal terkirim.'), wait(1.2), msg('yang duduk di belakang')]),
        ),
      };

    case 'creepydest':
      return {
        pickup: scene(
          alt ? [msg('bang aku tunggu di titik jemput. nanti kalo soal jalan aku arahin ya')]
            : [msg('Malam, Bang. Nanti pas udah naik aku tunjukin beloknya. Maps suka salah.')],
          reply('Ada patokan pas jemput?', [msg(`Aku ${atPin}. Pas jemput ikutin pin aja.`)]),
          reply('Maps biasanya salah di mana?', [typing(1.4), msg(alt ? 'Dia masih suruh puter di tempat yang udah nggak ada.' : 'Gang rumah Abah udah lama nggak muncul di situ.')],
            reply('Masih bisa masuk motor?', [msg(alt ? 'Bisa. Kalau sama aku, nanti kebuka.' : 'Bisa. Nanti kalau ujungnya kelihatan buntu, pelanin aja.') ])),
        ),
        ride: scene(
          [msg(`Ke ${dest}, Bang.`), wait(alt ? 2.3 : 1.2), msg(alt ? 'Rumah Abah dulu di balik temboknya.' : 'Lewat gerbang belakang. Abah biasa buka dari dalam.')],
          reply('Nanti berhenti di gerbang?', [msg('Iya. Yang rumahnya biar aku sendiri.')]),
        ),
      };

    case 'goldfare':
      return {
        pickup: scene(
          alt ? [msg('Malam, Pak. Tarif yang di layar sudah benar.')]
            : [msg('Terima kasih diambil, Bang.'), msg('Yang muncul di aplikasi saya bayar penuh.')],
          reply('Tarifnya tinggi. Memang segitu?', [typing(1.5), msg(alt ? 'Betul, Pak. Saya cuma perlu satu orang yang mau sampai ujung.' : 'Iya. Yang sebelum Bang juga saya tawari. Cuma nggak ada yang sampai.')]),
          reply('Ada permintaan khusus?', [msg(alt ? 'Tidak ada. Bahkan kalau sinyal hilang, tolong lanjut.' : 'Jangan ganti pengemudi di tengah. Sisanya terserah Bang.')]),
        ),
        ride: scene(
          alt ? [msg(`Silakan ke ${dest}, Pak.`), wait(1.7), msg('Pembayaran beres kalau sudah sampai.')]
            : [msg(`Ke ${dest}, Bang. Pelan nggak apa. Pokoknya sampai.`)],
          reply('Saya kabari kalau hampir sampai.', [msg(alt ? 'Oh, saya akan tahu.' : 'Tidak perlu. Saya bisa rasakan kalau sudah dekat.')]),
        ),
      };

    default: // mahasiswa
      return {
        pickup: scene(
          alt ? [msg('kak aku udah di pin. hp tinggal 4% jadi kalau nggak bales aku masih di sini ya')]
            : [msg('halo kak, aku otw ke pin'), msg('barusan turun tangga, bentar ya')],
          reply('Siap, tunggu di pin ya.', [msg(alt ? 'aman kak aku tunggu. hemat batre dulu wkwk' : 'okee, aku udah di luar')]),
          reply('Perlu aku tunggu dulu?', [typing(0.8), msg(alt ? 'nggak usah kak, aku udah siap' : 'bentarrr. tadi balik lagi ambil charger, udah turun sekarang')]),
        ),
        ride: scene(
          alt ? [msg(`ke ${dest} ya kak. thank youu, tadinya kukira hp keburu mati`)]
            : [msg(`ke ${dest} ya kak`), wait(1.5), msg('asli besok ujian. baru inget catetannya masih di tas temen')],
          reply('Siap, Kak.', [msg(alt ? 'makasih kak. aku matiin layar dulu ya' : 'makasihh. aku coba chat temenku dulu')]),
        ),
      };
  }
}

/** Shown after a correct reject/avoid, as a subtle confirmation. */
export function tellReveal(tell: string): string {
  switch (tell) {
    case 'physical': return 'Ada yang tidak bisa dijelaskan tentang penumpang itu.';
    case 'chat': return 'Obrolan itu tidak pernah sepenuhnya manusia.';
    case 'dest': return 'Tujuan itu bukan untuk orang yang masih bernafas.';
    case 'fare': return 'Tarif segitu bukan untuk perjalanan biasa.';
    default: return 'Kamu menghindari sesuatu.';
  }
}
