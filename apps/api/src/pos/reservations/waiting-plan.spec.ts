import { remainingStay, type SeatedTable, usualStay, waitingPlan } from './waiting-plan';

const now = new Date('2027-01-08T17:00:00Z');
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
/** 41, 42 … 100 dakika: ortanca 70. */
const stays = Array.from({ length: 60 }, (_, i) => 41 + i);
const table = (id: string, seats: number, since: Date | null = null, extra: Partial<SeatedTable> = {}): SeatedTable => ({ id, areaId: 'salon', seats, x: 0, y: 0, since, dirty: false, booked: [], ...extra });
const plan = (tables: SeatedTable[], parties: number[] = [], known = stays) => {
  const r = waitingPlan(tables, known, 70, parties.map((partySize, i) => ({ id: String(i), partySize })), now);
  return { fits: parties.map((_, i) => r.fits.get(String(i))), walkIns: r.walkIns.map((w) => w.minutes) };
};

describe('bekleme listesi planı', () => {
  it('kalan süre, en az bu kadar oturmuş masaların ortancasından okunur', () => {
    expect(usualStay(stays)).toBe(70);
    expect(remainingStay(stays, 0)).toBe(70);
    expect(remainingStay(stays, 80)).toBe(10);
    expect(remainingStay(stays, 96)).toBeNull();
    expect(remainingStay(stays.slice(0, 19), 0)).toBeNull();
    expect(usualStay(stays.slice(0, 19))).toBeNull();
  });

  it('boş masa sıradaki ilk sığana verilir; sonraki kalan masaya ya da beklemeye düşer', () => {
    expect(plan([table('m2', 2), table('m4', 4), table('dolu', 4, ago(60))], [4, 4, 2]).fits).toEqual([
      { tableIds: ['m4'], minutes: 0 }, { tableIds: [], minutes: 20 }, { tableIds: ['m2'], minutes: 0 }]);
  });

  it('sığmayan büyük grup küçük grubun önünü kesmez', () => {
    expect(plan([table('m2', 2)], [8, 2]).fits).toEqual([{ tableIds: [], minutes: null }, { tableIds: ['m2'], minutes: 0 }]);
  });

  it('bekleyecek büyük grup, boşalacak masayla birleştireceği boş masayı tutmaz', () => {
    const r = plan([table('m1', 4), table('dolu', 4, ago(60))], [6, 2]);
    expect(r.fits).toEqual([{ tableIds: [], minutes: 70 }, { tableIds: ['m1'], minutes: 0 }]);
    // Küçük grup yokken kapıya gelen ikili de boş masaya oturur.
    expect(plan([table('m1', 4), table('dolu', 4, ago(60))], [6])).toEqual({ fits: [{ tableIds: [], minutes: 20 }], walkIns: [0, 0, null] });
  });

  it('bir boş masa bekleyecek tek gruba sayılır; kapıdan gelen küçük grup yine oturur', () => {
    const tables = [table('m1', 4), table('d1', 4, ago(60)), table('d2', 4, ago(60))];
    expect(plan(tables, [6, 6]).fits).toEqual([{ tableIds: [], minutes: 20 }, { tableIds: [], minutes: null }]);
    expect(plan(tables, [6]).walkIns).toEqual([0, 0, null]);
  });

  it('temizlenecek masa boş sayılmaz, birkaç dakika sonrasına yazılır', () => {
    expect(plan([table('kirli', 4, null, { dirty: true })], [2]).fits).toEqual([{ tableIds: [], minutes: 5 }]);
  });

  it('oturma süresi içinde rezervasyonu olan masa önerilmez; sonrasına verilmiş masa önerilir', () => {
    const at = (minutes: number) => ({ from: ago(-minutes), to: ago(-minutes - 120) });
    expect(plan([table('m', 4, null, { booked: [at(60)] })], [2]).fits).toEqual([{ tableIds: [], minutes: null }]);
    expect(plan([table('m', 4, null, { booked: [at(70)] })], [2]).fits).toEqual([{ tableIds: ['m'], minutes: 0 }]);
    // Kalkınca boşalacak masa da o andan sonrasına bakar.
    expect(plan([table('m', 4, ago(60), { booked: [at(80)] })], [2]).fits).toEqual([{ tableIds: [], minutes: null }]);
  });

  it('kapıya gelene sıradakilerden sonrası söylenir', () => {
    expect(plan([table('m2', 2), table('m4', 4), table('dolu', 6, ago(80))], [2]).walkIns).toEqual([0, 0, 10]);
    expect(plan([table('m4', 4), table('dolu', 6, ago(80))], [2]).walkIns).toEqual([10, 10, 10]);
  });

  it('yeterli geçmiş yoksa süre uydurulmaz, boş masa yine söylenir', () => {
    expect(plan([table('m4', 4), table('dolu', 4, ago(30))], [2, 2], [])).toEqual({ fits: [{ tableIds: ['m4'], minutes: 0 }, { tableIds: [], minutes: null }], walkIns: [null, null, null] });
  });
});
