import { laborWhy, personEffect } from './labor-why';

const side = (hours: number, hourly: number) => ({ minutes: hours * 60, cost: hours * hourly });
const person = (personName: string, before: { minutes: number; cost: number }, after: { minutes: number; cost: number }) => ({ membershipId: personName, personName, before, after });
const total = (list: ReturnType<typeof person>[], k: 'before' | 'after') => ({ cost: list.reduce((a, p) => a + p[k].cost, 0), minutes: list.reduce((a, p) => a + p[k].minutes, 0) });
const why = (list: ReturnType<typeof person>[], net: [number | null, number | null] = [null, null], extra: [number, number] = [0, 0]) => {
  const b = total(list, 'before');
  const a = total(list, 'after');
  b.cost += extra[0];
  a.cost += extra[1];
  const ratio = (cost: number, n: number | null) => (n ? Math.round((cost / n) * 1000) / 10 : null);
  return laborWhy({ before: { ...b, net: net[0], ratio: ratio(b.cost, net[0]) }, after: { ...a, net: net[1], ratio: ratio(a.cost, net[1]) }, people: list });
};
const effects = (w: ReturnType<typeof laborWhy>) => Object.fromEntries(w.effects.map((e) => [e.key, [e.effect, e.people]]));

describe('personel maliyeti neden değişti', () => {
  it('süre ve ücret etkisi ayrılır, toplamı farka eşittir', () => {
    const w = why([person('Ayşe', side(40, 10_000), side(45, 12_000)), person('Burak', side(40, 10_000), side(30, 10_000))]);
    expect(w.diff).toBe(140_000 - 100_000);
    expect(effects(w)).toEqual({ hours: [50_000 - 100_000, 2], rate: [90_000, 1] });
    expect(w.effects.reduce((a, e) => a + e.effect, 0)).toBe(w.diff);
    expect(w.people.items.map((p) => [p.personName, p.diff, p.cause])).toEqual([['Ayşe', 140_000, 'rate'], ['Burak', -100_000, 'hours']]);
  });

  it('ücreti dönemin ortasında girilen kişi zam almış görünmez', () => {
    const w = laborWhy({ before: { ...side(40, 5_000), net: null, ratio: null }, after: { ...side(40, 10_000), net: null, ratio: null }, people: [{ ...person('Ece', side(40, 5_000), side(40, 10_000)), unpaid: { before: 20 * 60, after: 0 } }] });
    expect(effects(w)).toEqual({ rateGap: [200_000, 1] });
    expect(w.people.items[0]).toMatchObject({ cause: 'rateGap', rate: 0, gap: 200_000, hourly: { before: 10_000, after: 10_000 } });
  });

  it('ücretsiz tek gün gerçek zammı örtmez', () => {
    // 160 saat; ilk dönemin 8 saati ücretsiz, saat ücreti 200'den 300'e çıktı.
    const b = { minutes: 160 * 60, cost: 152 * 20_000 };
    const a = side(160, 30_000);
    const w = laborWhy({ before: { ...b, net: null, ratio: null }, after: { ...a, net: null, ratio: null }, people: [{ ...person('Ayşe', b, a), unpaid: { before: 480, after: 0 } }] });
    expect(effects(w)).toEqual({ rate: [1_600_000, 1], rateGap: [160_000, 1] });
    expect(w.people.items[0]).toMatchObject({ cause: 'rate', hourly: { before: 20_000, after: 30_000 } });
    expect(w.diff).toBe(1_760_000);
  });

  it('yeni başlayan, çalışmayan ve ücreti sonradan girilen kişi zam gibi gösterilmez', () => {
    const w = why([person('Yeni', side(0, 0), side(10, 10_000)), person('Giden', side(20, 10_000), side(0, 0)), person('Ücretsiz', { minutes: 600, cost: 0 }, side(10, 9_000))]);
    expect(effects(w)).toEqual({ started: [100_000, 1], absent: [-200_000, 1], rateGap: [90_000, 1] });
    expect(personEffect({ minutes: 600, cost: 0 }, side(10, 9_000)).cause).toBe('rateGap');
  });

  it('kuruş kesiri ücret değişimi sayılmaz', () => {
    // Aylık 33.000 TL / 225 saat = 146,666… TL
    const at = (minutes: number) => ({ minutes, cost: Math.round((minutes / 60) * (3_300_000 / 225)) });
    const w = why([person('Aylıklı', at(2_437), at(2_611))]);
    expect(w.effects.map((e) => e.key)).toEqual(['hours']);
    expect(w.effects[0].effect).toBe(w.diff);
  });

  it('yuvarlama artığı görülmeyen kişi gibi yazılmaz, toplam yine tutar', () => {
    const w = why([person('Ayşe', side(10, 10_000), side(12, 10_000)), person('Burak', side(10, 10_000), side(11, 10_000))], [null, null], [0, -1]);
    expect(effects(w)).toEqual({ hours: [29_999, 2] });
    expect(w.diff).toBe(29_999);
  });

  it('ücreti görülmeyen kişiler yalnız toplam farkla anlatılır', () => {
    const w = why([person('Ayşe', side(10, 10_000), side(10, 10_000))], [null, null], [70_000, 95_000]);
    expect(effects(w)).toEqual({ hidden: [25_000, 0] });
    expect(w.people).toEqual({ items: [], rest: { count: 0, diff: 0 } });
  });

  it('oranın ne kadarı maliyetten geldiği söylenir', () => {
    const w = why([person('Ayşe', side(20, 10_000), side(24, 10_000))], [1_000_000, 800_000]);
    expect(w.ratio).toEqual({ before: 20, after: 30, costOnly: 24 });
    expect(why([person('Ayşe', side(20, 10_000), side(24, 10_000))]).ratio).toBeNull();
    expect(why([person('Ayşe', side(20, 10_000), side(24, 10_000))], [0, 800_000]).ratio).toBeNull();
  });

  it('altıdan çok kişi değiştiyse kalanlar toplanır', () => {
    const w = why(Array.from({ length: 8 }, (_, i) => person(`K${i}`, side(10, 10_000), side(11 + i, 10_000))));
    expect(w.people.items).toHaveLength(6);
    expect(w.people.rest).toEqual({ count: 2, diff: 30_000 });
  });
});
