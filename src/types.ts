export interface OsmMeta {
  bbox: { south: number; west: number; north: number; east: number };
  center: { lat: number; lon: number };
  mPerDegLat: number;
  mPerDegLon: number;
  source: string;
  fetchedAt: string;
}

export interface RoadData {
  /** OSM way id */ i: number;
  /** name */ n: string;
  /** highway kind */ k: string;
  /** oneway */ o: 0 | 1;
  /** points [[x,z],...] in local meters */ p: number[][];
}

export interface BuildingData {
  /** closed ring without duplicate end point */ p: number[][];
  /** height in meters */ h: number;
}

export interface CityData {
  meta: OsmMeta;
  roads: RoadData[];
  buildings: BuildingData[];
}

export type ArchId =
  | 'faceless'      // wajah kosong/rata
  | 'deadchat'      // typing tanpa pesan, nomor tidak aktif
  | 'creepydest'    // tujuan tidak masuk akal
  | 'goldfare'      // tarif absurd
  | 'mirrorshade'   // terlihat di spion, kursi kosong saat menoleh
  | 'reversed'      // duduk menghadap belakang, menatapmu
  | 'tall'          // terlalu tinggi, kepala menempel
  | 'knownname'     // chat menyebut hal pribadimu
  | 'noreflection'  // terlihat saat menoleh, TIDAK muncul di spion
  | 'silhouette'    // siluet hitam pekat tak bergerak
  | 'twin'          // dua penumpang padahal order satu
  | 'subtle';       // tampak normal; detail-detail salah
export type OrderKind = 'normal' | 'anom';
export type TellKind = 'physical' | 'chat' | 'dest' | 'fare';

export interface Vec2 {
  x: number;
  z: number;
}

export interface OrderDef {
  id: string;
  kind: OrderKind;
  arch: ArchId | null;
  /** authoring template id (flavor variety) */
  tpl: string;
  customer: string;
  /** rupiah */ fare: number;
  pickupLabel: string;
  /** hidden until the passenger is seated */ destLabel: string;
  pickup: Vec2;
  dest: Vec2;
  routeLenM: number;
  etaSec: number;
  /** what gives the anomaly away; null for normal orders */
  tell: TellKind | null;
  /** normal orders that merely look suspicious (high fare noise) */
  noise: boolean;
  /** malam 5: orderan terakhir yang tidak bisa ditolak */
  final?: boolean;
}
