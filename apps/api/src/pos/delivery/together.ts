/**
 * Birlikte gidecek paketler (docs/sozlesme/teslimat-bolgesi.md): kuryeye verilen paketin mahallesine giden
 * öteki hazır paketler ve o mahalleye çıkacak kurye. Yalnız öneridir; kendiliğinden atama yapmaz.
 */
import { neighborhoodKey } from './zones';

const SOON_MINUTES = 10;
const MAX_ORDERS = 5;

export interface TogetherOrder {
  id: string; number: number; status: string; courier: string; shiftId: string | null;
  /** Platform iptal etti. */ stopped: boolean; scheduled: boolean; createdAt: Date;
  /** Mutfaktan çıkacağı söylenen an; bilinmiyorsa `null`. */ readyAt: Date | null;
  place: string | null; zone: string | null;
}
export interface Together {
  /** `COURIER`: paketler zaten aynı kuryede, birlikte yola çıkarılabilir. */
  by: 'PLACE' | 'ZONE' | 'COURIER'; name: string | null;
  orders: { id: string; number: number }[];
  soon: { number: number; minutes: number }[];
  couriers: { shiftId: string; numbers: number[] }[];
}

const MARK = /^(.*?)(?:^|[\s.]+)(?:mahallesi|mahalle|mah|mh)(?![\p{L}\p{N}])/u;
const lower = (text: string) => text.toLocaleLowerCase('tr-TR');

/** Mahalle alanı; boşsa adreste "… Mah." yazımından önceki ad. En çok üç kelimedir, anlaşılmıyorsa `null`. */
export function placeName({ neighborhood, address }: { neighborhood?: string | null; address?: string | null }): string | null {
  const strip = (text: string) => {
    const hit = MARK.exec(lower(text));
    return hit && hit[1].length ? text.slice(0, hit[1].length).trim() : null;
  };
  const given = neighborhood?.trim();
  if (given) return strip(given) || given;
  for (const part of (address ?? '').split(/[,;/\n]/)) {
    const before = strip(part.trim());
    if (!before) continue;
    // Kapı ya da ada numarasından sonrası mahallenin adıdır.
    const name = before.split(/\s+/).reduce<string[]>((words, w) => (/\d/.test(w) ? [] : [...words, w]), []);
    return name.length && name.length <= 3 ? name.join(' ') : null;
  }
  return null;
}

export function together(rows: TogetherOrder[], shifts: { id: string; full: boolean }[], now: Date): Map<string, Together> {
  const list = rows.filter(r => ['ACCEPTED', 'READY', 'CALLED'].includes(r.status) && r.courier === 'OWN' && !r.stopped && !r.scheduled)
    .map(r => ({ ...r, key: r.place && neighborhoodKey(r.place) }))
    .sort((a, b) => +a.createdAt - +b.createdAt || a.number - b.number);
  const ref = (r: TogetherOrder) => ({ id: r.id, number: r.number });
  const result = new Map<string, Together>();
  for (const one of list) {
    const others = list.filter(r => r.id !== one.id);
    if (one.status === 'CALLED' && one.shiftId) {
      const orders = others.filter(r => r.status === 'CALLED' && r.shiftId === one.shiftId).map(ref);
      if (orders.length) result.set(one.id, { by: 'COURIER', name: null, orders, soon: [], couriers: [] });
      continue;
    }
    if (one.status !== 'READY') continue;
    const near = (same: typeof others) => ({
      orders: same.filter(r => r.status === 'READY').slice(0, MAX_ORDERS).map(ref),
      soon: same.flatMap(r => {
        const minutes = r.status === 'ACCEPTED' && r.readyAt ? Math.max(0, Math.ceil((+r.readyAt - +now) / 60000)) : Infinity;
        return minutes <= SOON_MINUTES ? [{ number: r.number, minutes }] : [];
      }).sort((a, b) => a.minutes - b.minutes).slice(0, MAX_ORDERS),
      couriers: shifts.filter(s => !s.full).flatMap(s => {
        const numbers = same.filter(r => r.status === 'CALLED' && r.shiftId === s.id).map(r => r.number);
        return numbers.length ? [{ shiftId: s.id, numbers }] : [];
      }),
    });
    const some = (found: ReturnType<typeof near>) => found.orders.length + found.soon.length + found.couriers.length > 0;
    const place = one.key ? near(others.filter(r => r.key === one.key)) : null;
    if (place && some(place)) { result.set(one.id, { by: 'PLACE', name: one.place, ...place }); continue; }
    // Bölge birkaç mahalleyi kapsar: iki mahalle de biliniyor ve farklıysa aynı yol sayılmaz.
    const zone = one.zone ? near(others.filter(r => r.zone === one.zone && !(one.key && r.key))) : null;
    if (zone && some(zone)) result.set(one.id, { by: 'ZONE', name: one.zone, ...zone });
  }
  return result;
}
