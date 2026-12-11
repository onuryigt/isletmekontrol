/**
 * Konum yardımcıları: iki nokta arası mesafe ve şube çemberi kontrolü.
 * Saf mantık; birim testleri `geo.spec.ts` içinde.
 */

const EARTH_RADIUS_M = 6_371_000;

/** İki enlem/boylam arası mesafe (metre, haversine). */
export function distanceM(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Telefonun bildirdiği konum belirsizliğinden en fazla bu kadarı lehte sayılır. */
export const MAX_ACCURACY_ALLOWANCE_M = 50;

export interface GeoBranch {
  latitude: number | null;
  longitude: number | null;
  geofenceRadiusM: number | null;
}

export interface GeoPosition {
  latitude?: number | null;
  longitude?: number | null;
  accuracyM?: number | null;
}

export type GeofenceResult =
  | { ok: true; distanceM: number | null }
  | { ok: false; reason: 'LOCATION_REQUIRED' }
  | { ok: false; reason: 'TOO_FAR'; distanceM: number; radiusM: number };

/** Şubede konum ve çember tanımlıysa giriş için konum zorunludur. */
export function requiresLocation(branch: GeoBranch): boolean {
  return branch.latitude != null && branch.longitude != null && branch.geofenceRadiusM != null;
}

function hasPosition(pos?: GeoPosition): pos is { latitude: number; longitude: number; accuracyM?: number | null } {
  return pos?.latitude != null && pos?.longitude != null;
}

/** Konum verildiyse şubeye uzaklık (metre), verilmediyse ya da şubenin konumu yoksa null. */
export function distanceToBranch(branch: GeoBranch, pos?: GeoPosition): number | null {
  if (branch.latitude == null || branch.longitude == null || !hasPosition(pos)) return null;
  return Math.round(distanceM({ latitude: branch.latitude, longitude: branch.longitude }, pos));
}

/**
 * Giriş için çember kontrolü. Şubede çember yoksa her zaman geçer (konum
 * verildiyse uzaklık yine kaydedilir). Çember varsa konum gerekir ve
 * mesafe, çember + konum belirsizliği (en fazla 50 m) içinde olmalıdır.
 */
export function checkGeofence(branch: GeoBranch, pos?: GeoPosition): GeofenceResult {
  const distance = distanceToBranch(branch, pos);
  if (!requiresLocation(branch)) return { ok: true, distanceM: distance };
  if (distance === null) return { ok: false, reason: 'LOCATION_REQUIRED' };
  const allowance = Math.min(Math.max(pos?.accuracyM ?? 0, 0), MAX_ACCURACY_ALLOWANCE_M);
  const radius = branch.geofenceRadiusM!;
  if (distance - allowance > radius) return { ok: false, reason: 'TOO_FAR', distanceM: distance, radiusM: radius };
  return { ok: true, distanceM: distance };
}
