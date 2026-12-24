/**
 * Kasada bırakılandan farklı tutarla açılan kasa yöneticiye görünür; sayılan
 * nakit ve fark yalnız rapor yetkisi olana ya da sayımın sahibine gider
 * (docs/pos-8.md "Uçlar").
 */
import { Till, tillKit } from './pos-kasa-gun-kit';
import { secretScan } from './helpers';
import { istDay } from './pos5-kit';

jest.setTimeout(240000);

describe('kasa açılış farkı ve sayım gizliliği', () => {
  let k: Till;
  afterEach(async () => { await k?.close(); });
  const panel = async () => (await k.kit.api(k.A).get(`/pos-admin/drawers/${k.A.branchId}`).expect(200)).body;
  const finance = (path: string, query: object) => k.kit.api(k.A).get('/finance/closings' + path).query({ branchId: k.A.branchId, ...query }).expect(200);

  it('aynı gün eksik ya da fazla açılan kasa panel kartında, gün sonunda ve finans kapanışında yazar; gün farkı değişmez', async () => {
    k = await tillKit('Eksik açılış', ['FINANCE']);
    const { open, count, state } = k;
    const first = await open(10000);
    await count(first.id, { cash: 10000, carryOver: 10000, endDay: false });
    const second = await open(7000);
    expect((await state()).session).toMatchObject({ previousCarryOver: 10000, openingDifference: -3000 });
    await count(second.id, { cash: 7000, carryOver: 7000, endDay: false });
    const third = await open(7500);
    const end = await count(third.id, { cash: 7500, carryOver: 0 });
    expect(end).toMatchObject({ dayEnded: true, totalDiff: 0, dayDifference: 0,
      tills: [{ openingDifference: null }, { openingDifference: -3000 }, { openingDifference: 500 }] });

    const cards = (await panel()).sessions;
    expect(cards.map((s: any) => [s.id, s.previousCarryOver, s.openingDifference])).toEqual([[third.id, 7000, 500], [second.id, 10000, -3000], [first.id, null, null]]);
    const day = { businessDate: istDay() };
    const expected = [{ sessionId: second.id, name: 'Ana kasa', previousCarryOver: 10000, opening: 7000, openingDifference: -3000 },
      { sessionId: third.id, previousCarryOver: 7000, opening: 7500, openingDifference: 500 }].map(x => expect.objectContaining(x));
    expect((await finance('/form', day)).body.openingDifferences).toEqual(expected);
    const list = (await finance('', { from: istDay(), to: istDay() })).body;
    expect(list.items.find((r: any) => r.businessDate === istDay()).openingDifferences).toEqual(expected);
  });

  it('tam bırakılan tutarla açılan kasada satır yoktur', async () => {
    k = await tillKit('Tam açılış', ['FINANCE']);
    const { open, count } = k;
    const first = await open(5000);
    await count(first.id, { cash: 5000, carryOver: 5000, endDay: false });
    await count((await open(5000)).id, { cash: 5000 });
    expect((await finance('/form', { businessDate: istDay() })).body.openingDifferences).toEqual([]);
  });

  it('rapor yetkisi olmayan kasiyer günü bitirince yalnız kendi sayımını görür; yönetici hepsini görür', async () => {
    k = await tillKit('Gizli sayım', []);
    const { open, count, pay, methods, items, M, W } = k;
    // Müdürün kasası.
    const first = await open(1000);
    await pay(await k.ticketWith(M(), [[items.cay, 1]]), methods.cash);
    await count(first.id, { cash: 2500, carryOver: 0, reason: 'Eksik para', endDay: false });
    // Kasiyerin kasası.
    const second = (await W().post(`/pos/drawers/${k.drawerId}/open`).send({ opening: 0 }).expect(200)).body;
    const own = (await W().post('/pos/day-end').send({ sessionId: second.id, cash: 0, mobile: 0, carryOver: 0, banks: [], endDay: false }).expect(200)).body;
    expect(own).toMatchObject({ cash: 0, totalDiff: 0 });
    await k.login();
    const res = (await W().post('/pos/day-end/finish').send({}).expect(200)).body;
    expect(res).toMatchObject({ dayEnded: true, dayDifference: 0, countHidden: true });
    for (const key of ['cash', 'card', 'mobile', 'banks', 'denominations', 'diff', 'totalDiff', 'note', 'system']) expect(res).not.toHaveProperty(key);
    const [theirs, mine] = res.tills;
    expect(Object.keys(theirs).sort()).toEqual(['cashier', 'drawerId', 'name', 'sessionId', 'share']);
    expect(mine).toMatchObject({ sessionId: second.id, cash: 0, totalDiff: 0, openingDifference: 0 });
    expect(secretScan(res)).not.toContain('-500');
    // Müdürün fark nedeni Z kaydının notundan da okunmaz.
    expect(JSON.stringify(res)).not.toContain('Eksik para');
    // Kayıt tamdır: yönetici panelde her şeyi görür, geçmişte kapanış ve Z farkı yazar.
    const data = await panel();
    expect(data.sessions.find((s: any) => s.id === first.id).snapshot).toMatchObject({ cash: 2500, totalDiff: -500 });
    expect(data.timeline.filter((r: any) => r.kind === 'TILL_CLOSE').map((r: any) => r.diff)).toEqual([-500, 0]);
    expect(data.timeline.find((r: any) => r.kind === 'Z').diff).toBe(-500);
  });

  it('rapor yetkisi olmayan kasiyer tek adımda kapatırken başkasının sayımını görmez, kendi sayımını görür', async () => {
    k = await tillKit('Tek adım gizli', []);
    const { open, count, W } = k;
    const first = await open(1000);
    await count(first.id, { cash: 700, carryOver: 0, reason: 'Eksik para', endDay: false });
    const second = (await W().post(`/pos/drawers/${k.drawerId}/open`).send({ opening: 0 }).expect(200)).body;
    const res = (await W().post('/pos/day-end').send({ sessionId: second.id, cash: 100, mobile: 0, carryOver: 0, banks: [], reason: 'Fazla' }).expect(200)).body;
    expect(res).toMatchObject({ dayEnded: true, countHidden: true, tills: [{ sessionId: first.id }, { sessionId: second.id, cash: 100, totalDiff: 100 }] });
    expect(res.tills[0]).not.toHaveProperty('cash');
    expect(res).not.toHaveProperty('totalDiff');
  });

  it('kasiyer günün tek kasasını sayınca bugünkü yanıtı aynen alır', async () => {
    k = await tillKit('Tek kasiyer', []);
    const only = (await k.W().post(`/pos/drawers/${k.drawerId}/open`).send({ opening: 0 }).expect(200)).body;
    const res = (await k.W().post('/pos/day-end').send({ sessionId: only.id, cash: 100, mobile: 0, carryOver: 0, banks: [], reason: 'Fazla' }).expect(200)).body;
    expect(res).toMatchObject({ dayEnded: true, cash: 100, totalDiff: 100, tills: [{ cash: 100, totalDiff: 100 }] });
    expect(res).not.toHaveProperty('countHidden');
  });
});
