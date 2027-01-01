import { firstDrop, type Standing, tierMoves } from './tier-moves';

const tier = (name: string, threshold: number) => ({ name, threshold, rateBp: 100, minSpend: null, cap: null });
const TIERS = [tier('Dost', 0), tier('Müdavim', 100_000), tier('Yıldız', 300_000)];
const who = (id: string, spend: number, buys: number, later = spend): Standing => ({ id, spend, buys, later });

describe('kademesi değişmek üzere olan üyeler', () => {
  it('süresi dolacak harcama çıkınca alt kademeye düşen, düşmemek için gereken tutarla gelir', () => {
    expect(tierMoves(TIERS, [who('a', 320_000, 8, 270_000), who('b', 320_000, 8, 40_000), who('c', 320_000, 8, 300_000)]).falling).toEqual([
      { id: 'a', tier: 'Yıldız', to: 'Müdavim', amount: 30_000 }, { id: 'b', tier: 'Yıldız', to: 'Dost', amount: 260_000 }]);
  });

  it('kalan tutar her zamanki alışverişini aşmayan üst kademeye yakındır, en az kalan önce', () => {
    expect(tierMoves(TIERS, [who('a', 90_000, 9), who('b', 95_000, 9), who('c', 89_000, 9), who('d', 90_000, 2), who('e', 400_000, 4)]).near).toEqual([
      { id: 'b', tier: 'Dost', to: 'Müdavim', amount: 5_000 }, { id: 'a', tier: 'Dost', to: 'Müdavim', amount: 10_000 }]);
  });

  it('düşecek üye yakınlar arasında yinelenmez', () => {
    const r = tierMoves(TIERS, [who('a', 290_000, 10, 90_000)]);
    expect([r.falling.length, r.near.length]).toEqual([1, 0]);
  });

  it('düşeceği an, toplamı sınırın altına indiren alışverişin dolduğu andır; ilk düşüşün kademesi yazılır', () => {
    const at = (d: string) => new Date(d);
    const buys = [{ at: at('2027-01-03T17:00:00Z'), amount: 10_000 }, { at: at('2027-01-06T17:00:00Z'), amount: 50_000 }, { at: at('2027-01-25T17:00:00Z'), amount: 240_000 }];
    expect(firstDrop(TIERS, 320_000, buys)).toEqual({ at: at('2027-01-06T17:00:00Z'), to: 'Müdavim' });
    expect(firstDrop(TIERS, 400_000, buys.slice(0, 2))).toBeNull();
  });
});
