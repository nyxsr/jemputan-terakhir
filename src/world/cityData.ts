import type { CityData } from '../types';

export async function loadCityData(url = 'data/city.json'): Promise<CityData> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Gagal memuat data kota (${res.status}). Jalankan 'pnpm fetch-osm' lebih dulu.`);
  return (await res.json()) as CityData;
}
