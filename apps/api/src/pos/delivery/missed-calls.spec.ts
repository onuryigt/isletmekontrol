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
  it('beş dakikada açılan ya da yarım saatte siparişi girilen arama kaçmış sayılmaz', () => {
    expect(outcomes([call('a', AT, 2), call('b', AT, 40), call('c'), call('d'), call('e')], [order('c', 10), order('d', 180), order('e', 25 * 60)]))
      .toEqual(['a-0 ANSWERED', 'b-0 LOST', 'c-0 ANSWERED', 'd-0 ORDERED', 'e-0 LOST']);
  });

  it('art arda arayan bir kez sayılır, birini açmak yeter; kayıtları birlikte silinir', () => {
    expect(settle([call('a'), call('a', AT + 10 * MIN, 1), call('b')])).toMatchObject({ attempts: [{ id: 'a-0', outcome: 'ANSWERED' }, { id: 'b-0', outcome: 'LOST' }], done: ['a-0', 'a-10', 'b-0'] });
    expect(outcomes([call('a', AT - 3 * HOUR), call('a')])).toEqual(['a--180 LOST', 'a-0 LOST']);
  });

  it('24 saati dolmayan arama bekler; daha önce sipariş vermiş olan bilinir', () => {
    expect(settle([call('a', AT + 2 * MIN)])).toEqual({ attempts: [], done: [] });
    expect(settle([call('a'), call('b')], [order('a', -50_000)]).attempts.map((a) => a.known)).toEqual([true, false]);
  });

  it('çok kaçan saat ve gün yazılır; her saatte aynı kaçıyorsa yazılmaz', () => {
    const many = (n: number, hour: number, miss: number, day = 0) => Array.from({ length: n }, (_, i) => ({ id: '', at: new Date(AT - day * DAY + hour * HOUR + i * 1000), outcome: (i >= miss ? 'ANSWERED' : i ? 'LOST' : 'ORDERED') as Outcome, known: i < 3 }));
    const sum = (rows: ReturnType<typeof many>) => summarizeCalls(rows, 'Europe/Istanbul');
    expect(sum([...many(20, 0, 12), ...many(40, -5, 2), ...many(40, -3, 2)])).toEqual({ calls: 100, missed: 16, ordered: 3, lost: 13, lostKnown: 4, worst: [{ kind: 'HOUR', key: '19', total: 20, missed: 12 }] });
    expect(sum([...many(20, 0, 4), ...many(20, -3, 4), ...many(20, 0, 4, 1)]).worst).toEqual([]);
    expect(sum([...many(20, 0, 12), ...many(40, 0, 2, 1), ...many(40, 0, 2, 2)]).worst).toEqual([{ kind: 'DAY', key: '3', total: 20, missed: 12 }]);
  });
});
