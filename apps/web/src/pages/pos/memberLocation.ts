/**
 * k4-sadakat 15 · kartta konum: üyenin konumuna göre şube sıralaması. Hesap
 * yalnız tarayıcıda yapılır; konum sunucuya gönderilmez, saklanmaz.
 */

export interface Point { lat: number; lng: number }

const EARTH_DIAMETER_KM = 12742;

/** İki nokta arası kuş uçuşu mesafe (km), haversine. */
export function distanceKm(a: Point, b: Point): number {
  const r = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return EARTH_DIAMETER_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

const validPoint = (lat: number | null, lng: number | null): lat is number =>
  lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);

/**
 * Konum varsa en yakın üstte (koordinatı olmayan şubeler sonda, ada göre);
 * konum yoksa karttaki seçili şube üstte, kalanı ada göre.
 */
export function orderBranches<B extends { id: string; name: string; latitude: number | null; longitude: number | null }>(
  items: readonly B[], here: Point | null, cardBranchId: string | null = null,
): (B & { distance: number | null })[] {
  const withDistance = items.map((b) => ({ ...b, distance: here && validPoint(b.latitude, b.longitude) ? distanceKm(here, { lat: b.latitude, lng: b.longitude! }) : null }));
  const byName = (x: B, y: B) => x.name.localeCompare(y.name, 'tr');
  return withDistance.sort((x, y) => {
    if (here) return (x.distance ?? Infinity) - (y.distance ?? Infinity) || byName(x, y);
    const cx = x.id === cardBranchId ? 0 : 1, cy = y.id === cardBranchId ? 0 : 1;
    return cx - cy || byName(x, y);
  });
}

/** Mesafe metni: 1 km altı metre (10 m'ye yuvarlı), üstü bir ondalık km. */
export function formatDistance(km: number, locale = 'tr-TR'): string {
  if (km < 1) return `${Math.max(10, Math.round((km * 1000) / 10) * 10)} m`;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1, minimumFractionDigits: km < 10 ? 1 : 0 }).format(km)} km`;
}
