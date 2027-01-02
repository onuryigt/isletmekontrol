import { methodUsage, type MethodUse, type UsedMethod } from './method-usage';

const m = (id: string, kind = 'CARD', extra: Partial<UsedMethod> = {}): UsedMethod => ({ id, kind, provider: null, restricted: false, fast: true, ...extra });
const TODAY = '2027-01-30';
const day = (i: number) => `2027-01-${String(30 - i).padStart(2, '0')}`;
/** Son 15 güne eşit dağılan `n` ödeme. */
const uses = (methodId: string, n: number, branchId = 'b1', from = 0): MethodUse[] =>
  Array.from({ length: 15 }, (_, i) => ({ methodId, branchId, day: day(from + i), count: Math.floor(n / 15) + (i < n % 15 ? 1 : 0) })).filter((u) => u.count);
const off = { fast: false };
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

  it('büyük düğme hızlı ödemesi açık ilk karttır: kapalı kart için söz verilmez', () => {
    expect(swap([m('nakit', 'CASH'), m('k1'), m('k2', 'CARD', off)], uses('k2', 90))).toBeNull();
    expect(swap([m('nakit', 'CASH'), m('k1', 'CARD', off), m('k2')], uses('k2', 90))).toBeNull();
    expect(swap([m('nakit', 'CASH'), m('k0', 'CARD', off), m('k1'), m('k2')], uses('k2', 90))).toMatchObject({ from: 'k1', to: 'k2' });
    expect(methodUsage(uses('k2', 90), two, TODAY, { fastPayment: false, accounts: true }).swap).toBeNull();
  });

  it('toplam, listede olmayan (arşivdeki) yöntemi de sayar', () => {
    expect(methodUsage([...uses('k1', 20), ...uses('eski', 30)], two, TODAY).total).toBe(50);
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
    it('öne geçen kart büyük düğmeyi öteki karttan almaz', () => {
      const list = [m('yemek', 'MEAL_CARD'), m('kart'), m('nakit', 'CASH'), m('havale', 'OTHER'), m('mavi')];
      expect(swap(list, uses('kart', 201), uses('mavi', 121))).toBeNull();
      const later = [m('kart'), m('nakit', 'CASH'), m('yemek', 'MEAL_CARD'), m('havale', 'OTHER'), m('mavi')];
      expect(swap(later, uses('kart', 201), uses('mavi', 121))).toMatchObject({ reason: 'MENU', from: 'yemek', to: 'mavi' });
    });
    it('hızlı ödeme kapalıyken de F9 alan ilk kart yerinden oynamaz', () => {
      const list = [m('nakit', 'CASH'), m('yemek', 'MEAL_CARD'), m('kart'), m('mavi'), m('havale', 'OTHER')];
      const read = (rows: MethodUse[]) => methodUsage(rows, list, TODAY, { fastPayment: false, accounts: true }).swap;
      expect(read([...uses('havale', 75), ...uses('yemek', 75)])).toBeNull();
      expect(read(uses('havale', 75))).toMatchObject({ from: 'yemek', to: 'havale' });
    });
    it('hızlı ödemesi açık kart, F9 alan hızlı ödemesi kapalı kartın önüne geçmez', () => {
      const list = [m('nakit', 'CASH'), m('yemek', 'MEAL_CARD'), m('kart', 'CARD', off), m('havale', 'OTHER'), m('mavi')];
      expect(swap(list, uses('mavi', 75))).toBeNull();
    });
    it('kendi tuşu olmayan ilk kart boştaki F9u alır: yerinden oynamaz, önüne de geçilmez', () => {
      const list = [m('nakit', 'CASH'), m('kart', 'CARD', { keyed: true }), m('k2'), m('havale', 'OTHER'), m('k3')];
      expect(swap(list, uses('kart', 100), uses('k3', 75))).toBeNull();
      expect(swap(list, uses('kart', 100), uses('havale', 75))).toBeNull();
    });
    it('role kapalı kartın ardındaki kart, onu görmeyen kasiyerin büyük düğmesidir', () => {
      const list = [m('ozel', 'CARD', { restricted: true }), m('nakit', 'CASH'), m('kart'), m('havale', 'OTHER'), m('y1', 'MEAL_CARD'), m('y2', 'MEAL_CARD')];
      expect(swap(list, uses('y2', 75))).toBeNull();
    });
    it('sadakat ve ödenmez menüyü doldurmuş sayılmaz ama ardındaki yer düğme de sayılmaz', () => {
      const special = [m('puan', 'LOYALTY', off), m('odenmez', 'UNPAID', off), ...five];
      expect(swap(special.slice(0, 6), uses('y1', 75))).toBeNull();
      // İlk üç: puan, ödenmez, nakit. Öne alınacak yer yok.
      expect(swap(special, uses('y2', 75))).toBeNull();
      expect(swap([...five, m('puan', 'LOYALTY', off)], uses('puan', 75))).toBeNull();
    });
    it('cari açıksa yer kaplar, kapalıysa hiç görünmez; hediye kartı sıradan yöntemdir', () => {
      const list = [m('nakit', 'CASH'), m('kart'), m('cari', 'ACCOUNT', off), m('havale', 'OTHER'), m('y1', 'MEAL_CARD'), m('y2', 'MEAL_CARD')];
      const read = (accounts: boolean) => methodUsage(uses('y2', 75), list, TODAY, { fastPayment: true, accounts }).swap;
      expect(read(true)).toMatchObject({ from: 'cari', to: 'y2' });
      expect(read(false)).toMatchObject({ from: 'havale', to: 'y2' });
      expect(swap([...five.slice(0, 4), m('hediye', 'ACCOUNT', { provider: 'GIFT_CARD' })], uses('hediye', 75))).toMatchObject({ from: 'havale', to: 'hediye' });
    });
    it('role kapalı yöntem dörtten çok sayısına girmez', () => {
      expect(swap([...five.slice(0, 3), m('ozel', 'OTHER', { restricted: true }), five[4]], uses('y2', 75))).toBeNull();
    });
  });
});
