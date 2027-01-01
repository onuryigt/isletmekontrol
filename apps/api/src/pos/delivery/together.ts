/**
 * Birlikte gidecek paketler (docs/sozlesme/teslimat-bolgesi.md): kuryeye verilen paketin mahallesine giden
 * öteki hazır paketler ve o mahalleye çıkacak kurye. Yalnız öneridir; kendiliğinden atama yapmaz.
 */
import { foldTr } from '../../db/tr-search';
import { MAX_TOGETHER } from './delivery.dto';
import { neighborhoodKey } from './zones';

const SOON_MINUTES = 10;
/** Hazır olacağı an bundan çok geçmişse ne zaman çıkacağı bilinmez. */
const OVERDUE_MINUTES = 5;

export interface TogetherOrder {
  id: string; number: number; status: string; courier: string; shiftId: string | null;
  /** Platform iptal etti. */ stopped: boolean; scheduled: boolean; createdAt: Date;
  /** Mutfaktan çıkacağı söylenen an; bilinmiyorsa `null`. */ readyAt: Date | null;
  place: string | null; /** Birkaç mahallelik bölgenin adı; bütün adresleri alan bölgede `null`. */ zone: string | null; zoneId: string | null; address: string | null;
}
export interface Together {
  /** `COURIER`: paketler zaten aynı kuryede, birlikte yola çıkarılabilir. */
  by: 'PLACE' | 'ZONE' | 'COURIER'; name: string | null;
  /** Adres, kasiyer yanlış eşleşmeyi görsün diye gelir: aynı adlı mahalle başka ilçede olabilir. */
  orders: { id: string; number: number; address: string | null }[];
  soon: { number: number; minutes: number }[];
  couriers: { shiftId: string; numbers: number[] }[];
}

const MARK = /^(.*?)(?:^|[\s.]+)(?:mahallesi|mahalle|mah|mh)(?![\p{L}\p{N}])\.?/u;
/** Türkçe harfsiz yazım da tanınır (`foldTr`). Bunlardan sonra yeni bir ad başlar: "Moda Cad. Caferağa Mah." */
const STREET = /^(cad|cd|caddesi|cadde|sok|sk|sokak|sokagi|bulv|blv|bulvari|bulvar|apt|apartmani|sitesi|no|kat|daire|ada|parsel)\.?$/;
/** Başındaki sayıyla birlikte ad olan kelimeler: "19 Mayıs", "50. Yıl", "500 Evler". */
const NUMBERED = /^(yil|evler|ocak|subat|mart|nisan|mayis|haziran|temmuz|agustos|eylul|ekim|kasim|aralik)$/;
const lower = (text: string) => text.toLocaleLowerCase('tr-TR');

/** Mahalle alanı; boşsa adreste "… Mah." yazımından önceki ad. En çok üç kelimedir, anlaşılmıyorsa `null`. */
export function placeName({ neighborhood, address }: { neighborhood?: string | null; address?: string | null }): string | null {
  const given = neighborhood?.trim();
  if (given) {
    // İlçe ayraçta kalır: "Cumhuriyet Mah. (Şişli)" ile "(Kartal)" ayrı mahalledir.
    const hit = MARK.exec(lower(given));
    return hit?.[1] ? (given.slice(0, hit[1].length) + given.slice(hit[0].length)).trim() : given;
  }
  for (const part of (address ?? '').split(/[,;\n]/)) {
    const text = part.trim();
    const hit = MARK.exec(lower(text));
    if (!hit?.[1]) continue;
    const words = text.slice(0, hit[1].length).trim().split(/\s+/);
    // Cadde adı ve kapı numarası mahallenin adına girmez; ada ait sayı kalır.
    const cut = words.map((w, k) => STREET.test(foldTr(w)) || (/\d/.test(w) && !(/^\d+\.?$/.test(w) && NUMBERED.test(foldTr(words[k + 1] ?? '')))));
    const start = cut.lastIndexOf(true) + 1;
    const name = words.slice(start);
    return name.length && name.length <= 3 ? name.join(' ') : null;
  }
  return null;
}

export function together(rows: TogetherOrder[], shifts: { id: string; full: boolean }[], now: Date): Map<string, Together> {
  const list = rows.filter(r => ['ACCEPTED', 'READY', 'CALLED'].includes(r.status) && r.courier === 'OWN' && !r.stopped && !r.scheduled)
    .map(r => ({ ...r, key: r.place && neighborhoodKey(r.place) }))
    .sort((a, b) => +a.createdAt - +b.createdAt || a.number - b.number);
  const ref = (r: TogetherOrder) => ({ id: r.id, number: r.number, address: r.address });
  const result = new Map<string, Together>();
  for (const one of list) {
    const others = list.filter(r => r.id !== one.id);
    if (one.status === 'CALLED' && one.shiftId) {
      const orders = others.filter(r => r.status === 'CALLED' && r.shiftId === one.shiftId).slice(0, MAX_TOGETHER).map(ref);
      if (orders.length) result.set(one.id, { by: 'COURIER', name: null, orders, soon: [], couriers: [] });
      continue;
    }
    if (one.status !== 'READY') continue;
    const near = (same: typeof others) => ({
      orders: same.filter(r => r.status === 'READY').slice(0, MAX_TOGETHER).map(ref),
      soon: same.flatMap(r => {
        const minutes = r.status === 'ACCEPTED' && r.readyAt ? Math.ceil((+r.readyAt - +now) / 60000) : Infinity;
        return minutes <= SOON_MINUTES && minutes >= -OVERDUE_MINUTES ? [{ number: r.number, minutes: Math.max(0, minutes) }] : [];
      }).sort((a, b) => a.minutes - b.minutes).slice(0, 5),
      couriers: shifts.filter(s => !s.full).flatMap(s => {
        const numbers = same.filter(r => r.status === 'CALLED' && r.shiftId === s.id).map(r => r.number);
        return numbers.length ? [{ shiftId: s.id, numbers }] : [];
      }),
    });
    const some = (found: ReturnType<typeof near>) => found.orders.length + found.soon.length + found.couriers.length > 0;
    const place = one.key ? near(others.filter(r => r.key === one.key && !(one.zoneId && r.zoneId && one.zoneId !== r.zoneId))) : null;
    if (place && some(place)) { result.set(one.id, { by: 'PLACE', name: one.place, ...place }); continue; }
    // Bölge birkaç mahalleyi kapsar: iki mahalle de biliniyor ve farklıysa aynı yol sayılmaz.
    const zone = one.zone ? near(others.filter(r => r.zone && r.zoneId === one.zoneId && !(one.key && r.key))) : null;
    if (zone && some(zone)) result.set(one.id, { by: 'ZONE', name: one.zone, ...zone });
  }
  return result;
}
