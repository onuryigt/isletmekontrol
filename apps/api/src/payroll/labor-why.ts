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
  /** Dönemlerden birinde çalıştığı bir günde geçerli ücreti yoktu. */
  gap?: boolean;
}

export interface LaborWhyInput {
  before: Side & { net: number | null; ratio: number | null };
  after: Side & { net: number | null; ratio: number | null };
  people: LaborWhyPerson[];
}

export interface LaborWhy {
  diff: number;
  effects: { key: LaborEffectKey; effect: number; people: number }[];
  people: { items: (Omit<LaborWhyPerson, 'gap'> & { diff: number; cause: LaborEffectKey; hours: number; rate: number })[]; rest: { count: number; diff: number } };
  /** Ciroya oranın değişimi: `costOnly` ciro aynı kalsaydı oranın ne olacağıdır. */
  ratio: { before: number; after: number; costOnly: number } | null;
}

const ORDER: LaborEffectKey[] = ['hours', 'rate', 'started', 'absent', 'rateGap', 'hidden'];
export const WHY_PEOPLE = 6;

/** Çalışılan saat başına maliyet (kuruş). */
export const hourlyCost = (c: Side) => Math.round((c.cost / c.minutes) * 60);

/** Bir kişinin farkı: çalışma süresi eski ücretle, ücret farkı yeni süreyle çarpılır. */
export function personEffect(before: Side, after: Side, gap = false): { cause: LaborEffectKey; hours: number; rate: number } {
  const diff = after.cost - before.cost;
  if (!before.minutes) return { cause: 'started', hours: 0, rate: 0 };
  if (!after.minutes) return { cause: 'absent', hours: 0, rate: 0 };
  // Çalıştığı günlerin hepsinde ya da bir kısmında ücreti girilmemiş: zam gibi gösterilmez.
  if (gap || !before.cost || !after.cost) return { cause: 'rateGap', hours: 0, rate: 0 };
  const hours = Math.round((after.minutes - before.minutes) * (before.cost / before.minutes));
  const rate = diff - hours;
  return { cause: Math.abs(rate) > Math.abs(hours) ? 'rate' : 'hours', hours, rate };
}

export function laborWhy({ before, after, people }: LaborWhyInput): LaborWhy {
  const diff = after.cost - before.cost;
  const sums = new Map<LaborEffectKey, { effect: number; people: number }>();
  const put = (key: LaborEffectKey, effect: number, count = 1) => {
    if (!effect) return;
    const s = sums.get(key) ?? { effect: 0, people: 0 };
    sums.set(key, { effect: s.effect + effect, people: s.people + count });
  };
  const moved = people.map(({ gap, ...p }) => ({ ...p, diff: p.after.cost - p.before.cost, ...personEffect(p.before, p.after, gap) }));
  for (const p of moved) {
    // Ücretin kuruş kesiri "ücret değişti" sayılmaz.
    if (p.cause === 'hours' || p.cause === 'rate') {
      const steady = Math.abs(p.rate) <= Math.max(2, Math.abs(p.after.cost) * 0.0005);
      if (steady) {
        p.hours += p.rate;
        p.rate = 0;
        p.cause = 'hours';
      }
      put('hours', p.hours);
      put('rate', p.rate);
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
