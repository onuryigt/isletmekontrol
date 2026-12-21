import { t as translate } from '../../i18n';
/** Vardiya şablonu özetleri: gün gün yük, kişi başı saat, yasal sınır uyarıları. */

/** 4857 sayılı İş Kanunu: haftalık çalışma en çok 45 saat, günlük en çok 11 saat. */
export const WEEKLY_LIMIT_H = 45;
export const DAILY_LIMIT_H = 11;

type SlotLike = { weekday: number; start: string; end: string; headcount: number; membershipId?: string | null; personName?: string | null; personActive?: boolean | null };

const minutesOf = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + (m || 0);
};

/** Bir satırın süresi (saat). Bitiş başlangıçtan önce ya da eşitse ertesi gün biter; "24:00" ve "00:00" gece yarısıdır. */
export function slotHours(s: Pick<SlotLike, 'start' | 'end'>): number {
  const a = minutesOf(s.start);
  let b = s.end === '00:00' ? 24 * 60 : minutesOf(s.end);
  if (b <= a) b += 24 * 60;
  return (b - a) / 60;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export interface DayLoad {
  weekday: number;
  shifts: number;
  people: number;
  open: number;
  hours: number;
}

/** Haftanın her günü için vardiya, kişi, açık kişi ve kişi-saat toplamı (Pazartesi → Pazar). */
export function weekLoad(slots: SlotLike[]): DayLoad[] {
  const days: DayLoad[] = Array.from({ length: 7 }, (_, i) => ({ weekday: i + 1, shifts: 0, people: 0, open: 0, hours: 0 }));
  for (const s of slots) {
    const d = days[s.weekday - 1];
    if (!d) continue;
    d.shifts += 1;
    d.people += s.headcount;
    if (!s.membershipId) d.open += s.headcount;
    d.hours = round1(d.hours + slotHours(s) * s.headcount);
  }
  return days;
}

export interface PersonLoad {
  membershipId: string;
  name: string;
  hours: number;
  days: number;
  longestDay: number;
  active: boolean;
  overWeekly: boolean;
  overDaily: boolean;
}

/** Şablonda adı geçen her kişinin haftalık saati; en çok saatten aza. */
export function personLoads(slots: SlotLike[], names: Record<string, string> = {}): PersonLoad[] {
  const map = new Map<string, { name: string; perDay: number[]; active: boolean }>();
  for (const s of slots) {
    if (!s.membershipId) continue;
    let p = map.get(s.membershipId);
    if (!p) {
      p = { name: s.personName ?? names[s.membershipId] ?? translate('Kişi'), perDay: Array(7).fill(0), active: s.personActive !== false };
      map.set(s.membershipId, p);
    }
    p.perDay[s.weekday - 1] += slotHours(s);
  }
  return [...map.entries()]
    .map(([membershipId, p]) => {
      const hours = round1(p.perDay.reduce((a, b) => a + b, 0));
      const longestDay = round1(Math.max(...p.perDay));
      return {
        membershipId,
        name: p.name,
        hours,
        days: p.perDay.filter((h) => h > 0).length,
        longestDay,
        active: p.active,
        overWeekly: hours > WEEKLY_LIMIT_H,
        overDaily: longestDay > DAILY_LIMIT_H,
      };
    })
    .sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name, 'tr'));
}

/** Şablonda dikkat edilecekler, kısa cümlelerle. */
export function templateWarnings(slots: SlotLike[], names: Record<string, string> = {}): string[] {
  const out: string[] = [];
  for (const p of personLoads(slots, names)) {
    if (!p.active) out.push(translate('{name} artık çalışmıyor; uygularken satırları açık vardiya olur.', { name: p.name }));
    if (p.overWeekly) out.push(translate('{name} haftada {hours} sa çalışıyor; yasal üst sınır {WEEKLY_LIMIT_H} sa.', { name: p.name, hours: p.hours, WEEKLY_LIMIT_H }));
    if (p.overDaily) out.push(translate('{name} bir günde {longestDay} sa çalışıyor; günlük üst sınır {DAILY_LIMIT_H} sa.', { name: p.name, longestDay: p.longestDay, DAILY_LIMIT_H }));
  }
  const empty = weekLoad(slots).filter((d) => d.shifts === 0).length;
  if (slots.length > 0 && empty > 0 && empty < 7) out.push(translate('{empty} gün boş kalıyor.', { empty }));
  return out;
}

/** En yoğun gün (kişi-saate göre); hiç vardiya yoksa null. */
export function busiestDay(days: DayLoad[]): DayLoad | null {
  return days.reduce<DayLoad | null>((best, d) => (d.hours > 0 && (!best || d.hours > best.hours) ? d : best), null);
}
