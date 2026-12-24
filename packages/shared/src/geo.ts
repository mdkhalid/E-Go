import { ApiError } from "./errors.js";

export interface LatLng {
  lat: number;
  lng: number;
}

export function validateLatLng(point: LatLng): void {
  if (!Number.isFinite(point.lat) || point.lat < -90 || point.lat > 90) {
    throw new ApiError("VALIDATION_FAILED", `Invalid latitude: ${point.lat}`);
  }
  if (!Number.isFinite(point.lng) || point.lng < -180 || point.lng > 180) {
    throw new ApiError("VALIDATION_FAILED", `Invalid longitude: ${point.lng}`);
  }
}

const EARTH_RADIUS_M = 6_371_000;

/** Great-circle distance in metres. */
export function haversineM(a: LatLng, b: LatLng): number {
  validateLatLng(a);
  validateLatLng(b);
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** LLD §3 last-resort distance source: great-circle × 1.3 (road circuity). */
export function fallbackDistanceM(a: LatLng, b: LatLng): number {
  return haversineM(a, b) * 1.3;
}

/** GPS points with accuracy worse than this are not trusted for pins/traces (LLD §3/§10). */
export const MAX_USABLE_ACCURACY_M = 65;

export function isUsableAccuracy(accuracyM: number): boolean {
  return Number.isFinite(accuracyM) && accuracyM >= 0 && accuracyM <= MAX_USABLE_ACCURACY_M;
}

// --- Geohash (no external deps; precision 6 ≈ 1.2 km × 0.6 km cells, LLD §10) ---

const BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";

export function encodeGeohash(point: LatLng, precision = 6): string {
  validateLatLng(point);
  if (!Number.isSafeInteger(precision) || precision < 1 || precision > 12) {
    throw new ApiError("VALIDATION_FAILED", `Invalid geohash precision: ${precision}`);
  }
  let latRange: [number, number] = [-90, 90];
  let lngRange: [number, number] = [-180, 180];
  let hash = "";
  let bit = 0;
  let ch = 0;
  let even = true;
  while (hash.length < precision) {
    if (even) {
      const mid = (lngRange[0] + lngRange[1]) / 2;
      if (point.lng >= mid) {
        ch |= 1 << (4 - bit);
        lngRange = [mid, lngRange[1]];
      } else {
        lngRange = [lngRange[0], mid];
      }
    } else {
      const mid = (latRange[0] + latRange[1]) / 2;
      if (point.lat >= mid) {
        ch |= 1 << (4 - bit);
        latRange = [mid, latRange[1]];
      } else {
        latRange = [latRange[0], mid];
      }
    }
    even = !even;
    if (bit < 4) {
      bit++;
    } else {
      hash += BASE32[ch];
      bit = 0;
      ch = 0;
    }
  }
  return hash;
}

export function decodeGeohash(hash: string): LatLng & { latErr: number; lngErr: number } {
  let latRange: [number, number] = [-90, 90];
  let lngRange: [number, number] = [-180, 180];
  let even = true;
  for (const c of hash.toLowerCase()) {
    const idx = BASE32.indexOf(c);
    if (idx === -1) {
      throw new ApiError("VALIDATION_FAILED", `Invalid geohash character: ${c}`);
    }
    for (let mask = 16; mask > 0; mask >>= 1) {
      if (even) {
        const mid = (lngRange[0] + lngRange[1]) / 2;
        lngRange = idx & mask ? [mid, lngRange[1]] : [lngRange[0], mid];
      } else {
        const mid = (latRange[0] + latRange[1]) / 2;
        latRange = idx & mask ? [mid, latRange[1]] : [latRange[0], mid];
      }
      even = !even;
    }
  }
  return {
    lat: (latRange[0] + latRange[1]) / 2,
    lng: (lngRange[0] + lngRange[1]) / 2,
    latErr: (latRange[1] - latRange[0]) / 2,
    lngErr: (lngRange[1] - lngRange[0]) / 2,
  };
}
