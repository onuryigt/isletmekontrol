/**
 * "Personel maliyeti neden değişti?" (saf mantık): iki dönem arasındaki farkı
 * çalışma süresi, saat ücreti, yeni başlayan ve çalışmayan kişilere ayırır.
 * Etkilerin toplamı her zaman maliyet farkına eşittir.
 *
 * Kişinin ücretini göremeyen yönetici için o kişi tek tek anlatılmaz;
 * görülmeyenlerin yalnız toplam farkı verilir (raporda zaten görünen tutar).
 */
import { costRatio } from './cost';

export type LaborEffectKey = 'hours' | 'rate' | 'started' | 'absent' | 'rateGap' | 'hidden';

interface Side {
  cost: number;
  minutes: number;
}

export interface LaborWhyPerson {
  membershipId: string;
  personName: string;
  before: Side;
  after: Side;
  /** Dönemlerin geçerli ücreti olmayan günlerinde çalıştığı dakika. */
  unpaid?: { before: number; after: number };
}

export interface LaborWhyInput {
  before: Side & { net: number | null; ratio: number | null };
  after: Side & { net: number | null; ratio: number | null };
  people: LaborWhyPerson[];
}

export interface LaborWhy {
  diff: number;
  effects: { key: LaborEffectKey; effect: number; people: number }[];
  people: { items: (Omit<LaborWhyPerson, 'unpaid'> & { diff: number; cause: LaborEffectKey; hours: number; rate: number; gap: number; hourly: { before: number; after: number } | null })[]; rest: { count: number; diff: number } };
  /** Ciroya oranın değişimi: `costOnly` ciro aynı kalsaydı oranın ne olacağıdır. */
  ratio: { before: number; after: number; costOnly: number } | null;
}

const ORDER: LaborEffectKey[] = ['hours', 'rate', 'started', 'absent', 'rateGap', 'hidden'];
export const WHY_PEOPLE = 6;

/** Çalışılan saat başına maliyet (kuruş). */
export const hourlyCost = (c: Side) => Math.round((c.cost / c.minutes) * 60);

/**
 * Bir kişinin farkı: çalışma süresi eski ücretle, ücret farkı yeni süreyle
 * çarpılır. Ücreti girilmemiş günler kendi döneminin saat ücretiyle ayrı
 * yazılır (`gap`): ne zam gibi görünür ne de gerçek zammı örter.
 */
export function personEffect(before: Side, after: Side, unpaid = { before: 0, after: 0 }): { cause: LaborEffectKey; hours: number; rate: number; gap: number; hourly: { before: number; after: number } | null } {
  const diff = after.cost - before.cost;
  const none = { hours: 0, rate: 0, gap: 0, hourly: null };
  if (!before.minutes) return { cause: 'started', ...none };
  if (!after.minutes) return { cause: 'absent', ...none };
  const paid = { before: before.minutes - unpaid.before, after: after.minutes - unpaid.after };
  // Dönemlerden birinde hiç ücreti yok: saat ücreti kıyaslanamaz.
  if (!before.cost || !after.cost || paid.before <= 0 || paid.after <= 0) return { cause: 'rateGap', ...none, gap: diff };
  const old = before.cost / paid.before;
  const now = after.cost / paid.after;
  const gap = Math.round(unpaid.before * old - unpaid.after * now);
  const hours = Math.round((after.minutes - before.minutes) * old);
  const rate = diff - hours - gap;
  const top = Math.max(Math.abs(hours), Math.abs(rate), Math.abs(gap));
  return { cause: Math.abs(hours) === top ? 'hours' : Math.abs(rate) === top ? 'rate' : 'rateGap', hours, rate, gap, hourly: { before: Math.round(old * 60), after: Math.round(now * 60) } };
}

export function laborWhy({ before, after, people }: LaborWhyInput): LaborWhy {
  const diff = after.cost - before.cost;
  const sums = new Map<LaborEffectKey, { effect: number; people: number }>();
  const put = (key: LaborEffectKey, effect: number, count = 1) => {
    if (!effect) return;
    const s = sums.get(key) ?? { effect: 0, people: 0 };
    sums.set(key, { effect: s.effect + effect, people: s.people + count });
  };
  const moved = people.map(({ unpaid, ...p }) => ({ ...p, diff: p.after.cost - p.before.cost, ...personEffect(p.before, p.after, unpaid) }));
  for (const p of moved) {
    // Ücretin kuruş kesiri "ücret değişti" sayılmaz.
    if (p.hourly) {
      const steady = Math.abs(p.rate) <= Math.max(2, Math.abs(p.after.cost) * 0.0005);
      if (steady) {
        p.hours += p.rate;
        p.rate = 0;
        p.cause = Math.abs(p.gap) > Math.abs(p.hours) ? 'rateGap' : 'hours';
      }
      put('hours', p.hours);
      put('rate', p.rate);
      put('rateGap', p.gap);
    } else put(p.cause, p.diff);
  }
  // Kişiler ayrı ayrı, toplam bir kez yuvarlanır: birkaç kuruşluk artık "görülmeyen kişi" değildir.
  const left = diff - moved.reduce((a, p) => a + p.diff, 0);
  const top = [...sums.values()].sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect))[0];
  if (top && Math.abs(left) <= people.length + 1) top.effect += left;
  else put('hidden', left, 0);
  const ranked = moved.filter((p) => p.diff).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || a.personName.localeCompare(b.personName, 'tr'));
  const rest = ranked.slice(WHY_PEOPLE);
  return {
    diff,
    effects: ORDER.flatMap((key) => (sums.has(key) ? [{ key, ...sums.get(key)! }] : [])),
    people: { items: ranked.slice(0, WHY_PEOPLE), rest: { count: rest.length, diff: rest.reduce((a, p) => a + p.diff, 0) } },
    ratio: before.ratio === null || after.ratio === null || !before.net || !after.net ? null : { before: before.ratio, after: after.ratio, costOnly: costRatio(Math.round((after.ratio * after.net) / 100), before.net)! },
  };
}
