import { type Outcome, settleCalls, summarizeCalls } from './missed-calls';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 86_400_000;
/** 3 Mart 2027 çarşamba, İstanbul'da 19.00. */
const AT = +new Date('2027-03-03T16:00:00Z');
const NOW = new Date(AT + DAY + MIN);
const call = (phone: string, at = AT, answered?: number) => ({ id: `${phone}-${(at - AT) / MIN}`, phone, at: new Date(at), answeredAt: answered === undefined ? null : new Date(at + answered * MIN) });
const order = (phone: string, minutes: number) => ({ phone, at: new Date(AT + minutes * MIN) });
const settle = (calls: ReturnType<typeof call>[], orders: ReturnType<typeof order>[] = []) => settleCalls(calls, orders, NOW);
const outcomes = (calls: ReturnType<typeof call>[], orders: ReturnType<typeof order>[] = []) => settle(calls, orders).attempts.map((a) => a.id + ' ' + a.outcome);

describe('gelen telefonun sonucu', () => {
  it('24 saat içinde sipariş vermeyen arama siparişe dönmemiştir; kasada açılmış olması sonucu değiştirmez', () => {
    expect(outcomes([call('a', AT, 2), call('b'), call('c'), call('d')], [order('b', 10), order('c', 23 * 60), order('d', 25 * 60)]))
      .toEqual(['a-0 LOST', 'b-0 ORDERED', 'c-0 ORDERED', 'd-0 LOST']);
  });

  it('son üç saatte siparişi olan, siparişini sormak için arıyordur', () => {
    expect(outcomes([call('a'), call('b'), call('c')], [order('a', -170), order('b', -190), order('c', -60), order('c', 30)]))
      .toEqual(['a-0 EXISTING', 'b-0 LOST', 'c-0 ORDERED']);
  });

  it('art arda arayan bir kez sayılır, kayıtları birlikte silinir', () => {
    expect(settle([call('a'), call('a', AT + 10 * MIN), call('b')], [order('a', 15)])).toMatchObject({ attempts: [{ id: 'a-0', outcome: 'ORDERED' }, { id: 'b-0', outcome: 'LOST' }], done: ['a-0', 'a-10', 'b-0'] });
    expect(outcomes([call('a', AT - 3 * HOUR), call('a')])).toEqual(['a--180 LOST', 'a-0 LOST']);
  });

  it('24 saati dolmayan arama bekler; daha önce sipariş vermiş olan bilinir', () => {
    expect(settle([call('a', AT + 2 * MIN)])).toEqual({ attempts: [], done: [] });
    expect(settle([call('a'), call('b')], [order('a', -50_000)]).attempts.map((a) => a.known)).toEqual([true, false]);
  });

  const many = (n: number, hour: number, lost: number, day = 0, rest: Outcome = 'ORDERED') => Array.from({ length: n }, (_, i) => ({ id: '', at: new Date(AT - day * DAY + hour * HOUR + i * 1000), outcome: i >= lost ? rest : 'LOST' as Outcome, known: i < 3 }));
  const sum = (rows: ReturnType<typeof many>, shift = 0) => summarizeCalls(rows, 'Europe/Istanbul', shift);

  it('siparişe en az dönen saat ve gün yazılır; her saatte aynıysa yazılmaz', () => {
    expect(sum([...many(20, 0, 12), ...many(40, -5, 2), ...many(40, -3, 2)])).toEqual({ calls: 100, existing: 0, lost: 16, lostKnown: 7, worst: [{ kind: 'HOUR', key: '19', total: 20, lost: 12 }] });
    expect(sum([...many(20, 0, 4), ...many(20, -3, 4), ...many(20, 0, 4, 1)]).worst).toEqual([]);
    expect(sum([...many(20, 0, 12), ...many(40, 0, 2, 1), ...many(40, 0, 2, 2)]).worst).toEqual([{ kind: 'DAY', key: '3', total: 20, lost: 12 }]);
  });

  it('pazar 7. gündür', () => {
    expect(sum([...many(20, 0, 12, 3), ...many(40, 0, 2, 1), ...many(40, 0, 2, 2)]).worst).toEqual([{ kind: 'DAY', key: '7', total: 20, lost: 12 }]);
  });

  it('süren siparişi için arayan hiçbir orana girmez', () => {
    expect(sum([...many(10, 0, 5), ...many(30, 0, 0, 0, 'EXISTING')])).toEqual({ calls: 10, existing: 30, lost: 5, lostKnown: 3, worst: [] });
  });

  it('gece yarısından sonraki arama iş gününe yazılır, saati değişmez', () => {
    // Çarşamba gecesi 00.30 (takvimde perşembe); gün 05.00'te döner.
    expect(sum([...many(20, 5.5, 12), ...many(40, 0, 2, 1), ...many(40, 0, 2, 2)], 300).worst).toEqual([{ kind: 'HOUR', key: '0', total: 20, lost: 12 }, { kind: 'DAY', key: '3', total: 20, lost: 12 }]);
  });
});
