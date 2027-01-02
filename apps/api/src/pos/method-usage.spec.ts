import { methodUsage, type MethodUse, type UsedMethod } from './method-usage';

const m = (id: string, kind = 'CARD', extra: Partial<UsedMethod> = {}): UsedMethod => ({ id, kind, provider: null, restricted: false, ...extra });
const TODAY = '2027-01-30';
const day = (i: number) => `2027-01-${String(30 - i).padStart(2, '0')}`;
/** Son 15 güne eşit dağılan `n` ödeme. */
const uses = (methodId: string, n: number, branchId = 'b1', from = 0): MethodUse[] =>
  Array.from({ length: 15 }, (_, i) => ({ methodId, branchId, day: day(from + i), count: Math.floor(n / 15) + (i < n % 15 ? 1 : 0) })).filter((u) => u.count);
const swap = (methods: UsedMethod[], ...rows: MethodUse[][]) => methodUsage(rows.flat(), methods, TODAY).swap;

describe('ödeme yöntemlerinin kasadaki kullanımı', () => {
  const two = [m('nakit', 'CASH'), m('k1'), m('k2')];

  it('her yöntemin ödeme sayısını verir, kullanılmayan sıfırdır', () => {
    expect(methodUsage([...uses('k1', 20), ...uses('k1', 10, 'b2')], two, TODAY).uses).toEqual([{ id: 'nakit', count: 0 }, { id: 'k1', count: 30 }, { id: 'k2', count: 0 }]);
  });

  it('ikinci kart belirgin çok kullanılıyorsa ilk kartla yer değiştirmesi önerilir', () => {
    expect(swap(two, uses('k1', 20), uses('k2', 90))).toEqual({ reason: 'MAIN', from: 'k1', to: 'k2', fromCount: 20, toCount: 90 });
    expect(swap(two, uses('k1', 90), uses('k2', 20))).toBeNull();
  });

  it('fark küçükse, ödeme azsa ya da birkaç güne sıkışmışsa önerilmez', () => {
    expect(swap(two, uses('k1', 60), uses('k2', 80))).toBeNull();
    expect(swap(two, uses('k1', 20), uses('k2', 32))).toBeNull();
    expect(swap(two, uses('k2', 29))).toBeNull();
    expect(swap(two, [{ methodId: 'k2', branchId: 'b1', day: day(0), count: 200 }])).toBeNull();
  });

  it('son haftada öndeki yöntem kullanılıyorsa eski alışkanlık öneri çıkarmaz', () => {
    expect(swap(two, uses('k2', 150, 'b1', 8), uses('k1', 20))).toBeNull();
    expect(swap(two, uses('k2', 150, 'b1', 8))).toBeNull();
  });

  it('bir şubede öndeki yöntem daha çok kullanılıyorsa önerilmez', () => {
    expect(swap(two, uses('k2', 150), uses('k1', 30, 'b2'))).toBeNull();
  });

  it('yalnız bazı rollere açık yöntem yer değiştirmez', () => {
    expect(swap([m('nakit', 'CASH'), m('k1'), m('k2', 'CARD', { restricted: true })], uses('k2', 90))).toBeNull();
    expect(swap([m('nakit', 'CASH'), m('k1', 'CARD', { restricted: true }), m('k2')], uses('k2', 90))).toBeNull();
  });

  describe('dörtten çok yöntem: ilk üçü düğme, kalanı menüde', () => {
    const five = [m('nakit', 'CASH'), m('kart'), m('havale', 'OTHER'), m('y1', 'MEAL_CARD'), m('y2', 'MEAL_CARD')];
    it('menüdeki yöntem üçüncü düğmeden çok kullanılıyorsa onunla yer değiştirir', () => {
      expect(swap(five, uses('y2', 75), uses('havale', 15))).toEqual({ reason: 'MENU', from: 'havale', to: 'y2', fromCount: 15, toCount: 75 });
    });
    it('dört yöntemde hepsi düğmedir, önerilmez', () => {
      expect(swap(five.slice(0, 4), uses('y1', 75))).toBeNull();
    });
    it('ilk nakit ve ilk kart yerinden oynamaz', () => {
      expect(swap(five, uses('y2', 75), uses('havale', 75))).toBeNull();
    });
    it('kimi adisyonda görünmeyen cari, sadakat ve ödenmez sayılmaz; hediye kartı sayılır', () => {
      const special = [m('cari', 'ACCOUNT'), m('puan', 'LOYALTY'), ...five.slice(0, 4)];
      expect(swap(special, uses('y1', 75))).toBeNull();
      expect(swap([...special, m('hediye', 'ACCOUNT', { provider: 'GIFT_CARD' })], uses('hediye', 75))).toMatchObject({ reason: 'MENU', from: 'havale', to: 'hediye' });
      expect(swap([...five, m('cari', 'ACCOUNT')], uses('cari', 75))).toBeNull();
    });
  });
});
