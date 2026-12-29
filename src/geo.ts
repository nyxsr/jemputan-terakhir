import type { OsmMeta } from './types';

export interface WorldBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/**
 * city.json already stores geometry in local meters (x = east, z = south),
 * so the runtime only needs the world bounds derived from the snapshot meta.
 */
export function worldBounds(meta: OsmMeta): WorldBounds {
  const { south, west, north, east } = meta.bbox;
  const { lat, lon } = meta.center;
  const minX = (west - lon) * meta.mPerDegLon;
  const maxX = (east - lon) * meta.mPerDegLon;
  // local z = (lat0 - lat) * mPerDeg → north (bigger lat) is the most negative z
  const minZ = (lat - north) * meta.mPerDegLat;
  const maxZ = (lat - south) * meta.mPerDegLat;
  return { minX, maxX, minZ, maxZ };
}
