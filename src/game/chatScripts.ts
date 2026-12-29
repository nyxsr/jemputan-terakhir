import type { OrderDef } from '../types';

export type ChatStep =
  | { type: 'msg'; from: 'cust'; text: string }
  | { type: 'wait'; dur: number }
  | { type: 'typing'; dur: number; silent?: boolean }
  | { type: 'sys'; text: string };

export interface ChatScript {
  onAccept: ChatStep[];
  onSeated: ChatStep[];
  /** preset reply id -> response steps */
  replies: Record<string, ChatStep[]>;
}

export const PRESET_REPLIES = [
  { id: 'r1', label: 'Oke, 5 menit sampai' },
  { id: 'r2', label: 'Sudah di lokasi, di mana?' },
  { id: 'r3', label: 'Jalanan sepi bang' },
  { id: 'r4', label: 'Titiknya rada aneh' },
] as const;

const NORMAL_REPLIES: Record<string, ChatStep[]> = {
  r1: [{ type: 'msg', from: 'cust', text: 'siap bang, makasih' }],
  r2: [{ type: 'msg', from: 'cust', text: 'aku di deket pangkalan, pake jaket warna gelap' }],
  r3: [{ type: 'msg', from: 'cust', text: 'iya, semoga aman bang' }],
  r4: [{ type: 'msg', from: 'cust', text: 'hehe iya wajar jam segini bang' }],
};

export function makeChatScript(order: OrderDef): ChatScript {
  switch (order.tpl) {
    case 'faceless':
      return {
        onAccept: [
          { type: 'msg', from: 'cust', text: 'oke bang, aku tunggu di tepi jalan' },
          { type: 'wait', dur: 3 },
          { type: 'msg', from: 'cust', text: 'bang, kamu sering lewat sini jam segini?' },
        ],
        onSeated: [
          { type: 'msg', from: 'cust', text: 'jangan telat ya' },
          { type: 'typing', dur: 1.6 },
          { type: 'msg', from: 'cust', text: 'kamu tidak akan telat. aku yang atur.' },
        ],
        replies: {
          ...NORMAL_REPLIES,
          r1: [{ type: 'msg', from: 'cust', text: 'bagus.' }],
          r4: [{ type: 'msg', from: 'cust', text: 'titik ini memang bukan untuk dilihat terlalu lama.' }],
        },
      };

    case 'deadchat':
      return {
        onAccept: [
          { type: 'typing', dur: 2.5, silent: true },
          { type: 'wait', dur: 2.5 },
          { type: 'typing', dur: 3.5, silent: true },
          { type: 'sys', text: 'nomor tidak dapat dihubungi' },
        ],
        onSeated: [
          { type: 'typing', dur: 2, silent: true },
          { type: 'msg', from: 'cust', text: '…' },
          { type: 'wait', dur: 4 },
          { type: 'msg', from: 'cust', text: '… jangan menoleh …' },
        ],
        replies: {
          r1: [{ type: 'sys', text: 'pesan gagal terkirim' }],
          r2: [{ type: 'sys', text: 'pesan gagal terkirim' }],
          r3: [{ type: 'sys', text: 'pesan gagal terkirim' }],
          r4: [{ type: 'sys', text: 'pesan gagal terkirim' }],
        },
      };

    case 'creepydest':
      return {
        onAccept: [
          { type: 'msg', from: 'cust', text: 'bang nanti aku tunjukin jalannya ya' },
          { type: 'wait', dur: 2 },
          { type: 'msg', from: 'cust', text: 'jangan pakai map ya. aku yang tunjuk.' },
        ],
        onSeated: [
          { type: 'msg', from: 'cust', text: `ke ${order.destLabel} ya bang` },
          { type: 'wait', dur: 3 },
          { type: 'msg', from: 'cust', text: 'rumah abah lama diroboh, di belakangnya. aku cuma mau pulang.' },
        ],
        replies: {
          ...NORMAL_REPLIES,
          r1: [{ type: 'msg', from: 'cust', text: 'jangan terlalu cepat. kamu tetap akan sampai.' }],
          r4: [{ type: 'msg', from: 'cust', text: 'aku yang pilih titiknya.' }],
        },
      };

    case 'goldfare':
      return {
        onAccept: [
          { type: 'msg', from: 'cust', text: 'bayaran kubilang dobel. uang bukan masalah.' },
          { type: 'wait', dur: 2.5 },
          { type: 'msg', from: 'cust', text: 'yang penting sampai.' },
        ],
        onSeated: [
          { type: 'msg', from: 'cust', text: 'aku gak nanya jalanan. aku cuma mau sampai.' },
          { type: 'wait', dur: 3 },
          { type: 'msg', from: 'cust', text: 'kamu juga mau sampai, kan?' },
        ],
        replies: {
          ...NORMAL_REPLIES,
          r1: [{ type: 'msg', from: 'cust', text: 'pelan-pelan saja. kamu tidak perlu buru-buru pulang.' }],
          r4: [{ type: 'msg', from: 'cust', text: 'tarifnya mahal karena kamu tidak akan turun di tempat lain.' }],
        },
      };

    case 'bunga':
      return {
        onAccept: [
          { type: 'msg', from: 'cust', text: 'terima kasih banyak bang ya, kue ultah anakku' },
        ],
        onSeated: [
          { type: 'msg', from: 'cust', text: `antar pelan-pelan ya ke ${order.destLabel}` },
          { type: 'msg', from: 'cust', text: 'hati-hati di jalan, gelap banget malam ini' },
        ],
        replies: NORMAL_REPLIES,
      };

    case 'mama':
      return {
        onAccept: [{ type: 'msg', from: 'cust', text: 'iya bang, ibunya tunggu depan indomaret' }],
        onSeated: [
          { type: 'msg', from: 'cust', text: `ke ${order.destLabel} ya bang` },
          { type: 'msg', from: 'cust', text: 'pelan aja bang, tidak buru-buru' },
        ],
        replies: NORMAL_REPLIES,
      };

    case 'pekerja':
      return {
        onAccept: [{ type: 'msg', from: 'cust', text: 'sip bang, baru keluar shift, mampir dulu beli kopi' }],
        onSeated: [
          { type: 'msg', from: 'cust', text: `tolong antar ke ${order.destLabel}` },
          { type: 'msg', from: 'cust', text: 'bangun banget masih, tadi tidur di kantin' },
        ],
        replies: NORMAL_REPLIES,
      };

    default: // mahasiswa
      return {
        onAccept: [{ type: 'msg', from: 'cust', text: 'halo kak, tunggu di kosan ya, cepeetan soalnya besok ujian' }],
        onSeated: [
          { type: 'msg', from: 'cust', text: `ke ${order.destLabel} dulu ya kak` },
          { type: 'msg', from: 'cust', text: 'bang mau nanya, bapak pernah dapet orderan aneh gak?' },
        ],
        replies: {
          ...NORMAL_REPLIES,
          r4: [{ type: 'msg', from: 'cust', text: 'iya ya… semoga cuma feeling aja' }],
        },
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
