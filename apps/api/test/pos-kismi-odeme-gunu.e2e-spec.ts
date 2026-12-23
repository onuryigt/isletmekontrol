/**
 * Bir kısmı ödenmiş adisyon sonraki güne kalınca finans kapanışı (docs/pos-8.md
 * "Günler arası adisyon tahsilatı"). Para alındığı günün kasasında, satış
 * adisyonun kapandığı gündedir; aradaki tutar kapanışta ayrı gösterilir ve fark
 * yalnız gerçek açığı ya da fazlayı verir.
 *
 * Nakit kapısı veritabanının saatine bakar: her gün önce bugün yaşanır, sonra
 * kasası, ödemeleri ve satışlarıyla birlikte geçmişe taşınır ve orada kapatılır.
 */
import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(240000);

const HOUR = 3600_000;

describe('günler arası adisyon tahsilatı', () => {
  let k: Pos5;
  let drawer: string;
  let sessionId: string;
  let M: Pos5['M'];
  /** Sabit saat dilimi: UTC. */
  const today = () => Date.parse(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
  const day = (ago = 0) => new Date(today() - ago * 24 * HOUR).toISOString().slice(0, 10);
  const at = (ago: number, h: number) => new Date(today() - ago * 24 * HOUR + h * HOUR);

  const setup = async (name: string) => {
    k = await pos5Setup(name, ['FINANCE'], false);
    M = k.M;
    await k.db.query(`UPDATE branches SET timezone='Etc/UTC' WHERE id=$1`, [k.A.branchId]);
    drawer = '/pos/drawers/' + (await M().get('/pos/day-end').expect(200)).body.id;
  };
  const login = async () => {
    const s = await k.kit.login(k.deviceToken, k.manager.membershipId, '8642');
    M = () => k.kit.terminal(k.deviceToken, s);
  };
  const open = async (opening = 0) => { sessionId = (await M().post(drawer + '/open').send({ opening }).expect(200)).body.id; };
  const ticket = (item: keyof Pos5['items'], quantity = 1) => k.ticketWith(M(), [[k.items[item], quantity]]);
  const cmd = async (t: any, body: Record<string, unknown>) => (await k.kit.cmd(M(), t, body as any)).ticket;
  const pay = (t: any, kind: keyof Pos5['methods'] = 'cash', amount?: number, extra: Record<string, unknown> = {}) =>
    cmd(t, { type: 'PAY', paymentMethodId: k.methods[kind].id, ...(amount ? { mode: 'AMOUNT', amount } : {}), ...extra });
  /** Bugün yaşanan her şeyi `ago` gün önceye taşır; daha önce taşınmışlara dokunmaz. */
  const moveBack = async (ago: number) => {
    const branch = k.A.branchId;
    const recent = new Date(Date.now() - 2 * HOUR);
    const noon = at(ago, 12);
    await k.db.query('UPDATE pos_drawer_sessions SET business_date=$2, opened_at=$3 WHERE branch_id=$1 AND closed_at IS NULL', [branch, day(ago), at(ago, 9)]);
    await k.db.query(`UPDATE pos_ticket_payments y SET settled_at=$2, created_at=$2 FROM pos_tickets t WHERE t.id=y.ticket_id AND t.branch_id=$1 AND coalesce(y.settled_at,y.created_at)>$3`, [branch, noon, recent]);
    await k.db.query(`UPDATE sales SET sold_at=$2 WHERE branch_id=$1 AND status='COMPLETED' AND sold_at>$3`, [branch, noon, recent]);
    await k.db.query(`UPDATE pos_tickets SET business_date=$4, closed_at=$2 WHERE branch_id=$1 AND closed_at>$3`, [branch, noon, recent, day(ago)]);
    await k.db.query('UPDATE pos_tickets SET opened_at=$2 WHERE branch_id=$1 AND opened_at>$3', [branch, at(ago, 11), recent]);
  };
  const end = async (body: { cash: number; card?: number; mobile?: number; reason?: string }) => {
    const { card = 0, mobile = 0, ...rest } = body;
    const done = (await M().post('/pos/day-end').send({ sessionId, banks: card ? [{ name: 'Banka', amount: card }] : [], mobile, carryOver: 0, ...rest }).expect(200)).body;
    await login();
    return done;
  };
  const panel = () => k.kit.api(k.A);
  const get = async (url: string, q: object) => (await panel().get(url).query(q).expect(200)).body;
  const form = (ago = 0) => get('/finance/closings/form', { branchId: k.A.branchId, businessDate: day(ago) });
  /** Aynı farkı gösteren bütün ekranlar: form, liste, günlük özet, gün dökümü ve gider raporu. */
  const diffs = async (ago = 0) => {
    const range = { from: day(ago), to: day(ago), branchId: k.A.branchId };
    const list = await get('/finance/closings', range);
    const daily = await get('/finance/reports/daily', range);
    const one = await get('/finance/reports/daily/day', { branchId: k.A.branchId, businessDate: day(ago) });
    const all = [(await form(ago)).closing.totalDiff, list.items[0].totalDiff, list.summary.totalDiff, daily.days[0].branches[0].diff, one.closing.totalDiff];
    expect(new Set(all).size).toBe(1);
    expect(one.closing.carriedCollections).toEqual(list.items[0].carriedCollections);
    return all[0];
  };
  /** Taslak raporlara girmez; yalnız liste. */
  const listed = async (ago: number) => (await get('/finance/closings', { from: day(ago), to: day(ago), branchId: k.A.branchId })).items[0].totalDiff;
  afterEach(async () => k?.close());

  it('iki güne bölünen 300 TL fark doğurmaz; aradaki 100 TL iki kapanışta da adisyonuyla görünür', async () => {
    await setup('Bölünen hesap');
    await open();
    const table = await pay(await ticket('kebap'), 'cash', 10_000);
    await moveBack(3);
    expect(await end({ cash: 10_000 })).toMatchObject({ totalDiff: 0, z: { total: 0, cashTotal: 10_000 } });
    await open();
    expect((await pay(table)).status).toBe('PAID');
    expect(await end({ cash: 20_000 })).toMatchObject({ totalDiff: 0, z: { total: 30_000, cashTotal: 20_000 } });

    const tickets = (n: { open: number; earlier: number }) => [{ ticketId: table.id, number: table.number, ...n }];
    const first = (await form(3)).closing;
    expect(first).toMatchObject({ totalDiff: 0, verdict: 'OK', declaredTotal: 10_000, system: { total: 0 },
      carriedCollections: { total: 10_000, open: 10_000, earlier: 0, tickets: tickets({ open: 10_000, earlier: 0 }) } });
    const second = (await form()).closing;
    expect(second).toMatchObject({ totalDiff: 0, verdict: 'OK', declaredTotal: 20_000, system: { total: 30_000 },
      carriedCollections: { total: -10_000, open: 0, earlier: 10_000, tickets: tickets({ open: 0, earlier: 10_000 }) } });
    expect(await diffs(3)).toBe(0);
    expect(await diffs()).toBe(0);

    // Ciro günü değişmez: satış ödendiği gündedir.
    const daily = await get('/finance/reports/daily', { from: day(3), to: day(), branchId: k.A.branchId });
    expect(daily.days.map((d: any) => d.revenue)).toEqual([30_000, 0, 0, 0]);
    const summary = (await get('/finance/closings', { from: day(3), to: day(), branchId: k.A.branchId })).summary;
    expect(summary).toMatchObject({ diffDays: 0, totalDiff: 0 });

    // Beyanın düzeltilmesi ve onay açıklamayı korur; gerçek eksik görünür.
    const save = (countedCash: number) => panel().put('/finance/closings').send({ branchId: k.A.branchId, businessDate: day(3), openingFloat: 0, countedCash, carryOver: 0, lines: [] }).expect(200);
    expect((await save(9_500)).body).toMatchObject({ totalDiff: -500, verdict: 'DIFF', carriedCollections: { total: 10_000 } });
    expect((await save(10_000)).body).toMatchObject({ totalDiff: 0 });
    const approved = (await panel().post(`/finance/closings/${first.id}/approve`).send({}).expect(200)).body;
    expect(approved).toMatchObject({ status: 'APPROVED', totalDiff: 0, carriedCollections: { total: 10_000 } });

    // Açıklama kaydedilmeden önce saklanan kapanış eskisi gibi okunur.
    await k.db.query(`UPDATE cash_closings SET system_snapshot=system_snapshot-'carriedCollections' WHERE branch_id=$1`, [k.A.branchId]);
    expect((await form(3)).closing).toMatchObject({ totalDiff: 10_000, carriedCollections: null });
    expect(await diffs(3)).toBe(10_000);
    expect(await diffs()).toBe(-10_000);

    // Satış ekranının kapanışı silinip panelden yeniden girilirse açıklama adisyonlardan hesaplanır.
    await panel().delete(`/finance/closings/${second.id}`).expect(204);
    const again = (await panel().put('/finance/closings').send({ branchId: k.A.branchId, businessDate: day(), openingFloat: 0, countedCash: 20_000, carryOver: 0, lines: [], submit: true, acknowledgeWarnings: true }).expect(200)).body;
    expect(again).toMatchObject({ totalDiff: 0, verdict: 'OK', system: { total: 30_000 }, carriedCollections: { total: -10_000 } });
    expect(await diffs()).toBe(0);

    // Kör beyan: yalnız kapanış giren kişi sistem tutarı gibi bunu da görmez.
    const role = (await panel().post('/roles').send({ name: 'Kapanış', permissions: [{ permission: 'CASH_CLOSE_SUBMIT', scope: 'BRANCH' }] }).expect(201)).body;
    expect(role.id).toBeTruthy();
    const clerk = await k.kit.invite('Kapanış', [{ branchId: k.A.branchId }], 'Kapanış Giren');
    const blind = (await k.kit.api(clerk).get('/finance/closings/form').query({ branchId: k.A.branchId, businessDate: day() }).expect(200)).body;
    expect(blind).toMatchObject({ system: null, carriedCollections: null, closing: { totalDiff: null, carriedCollections: null } });
  });

  it('kasanın süresi dolduktan sonra, gün sonundan önce kartla kapanan adisyon da iki güne ayrılır', async () => {
    await setup('Geç gün sonu');
    await open();
    const table = await pay(await ticket('kebap'), 'cash', 10_000);
    await moveBack(3);
    expect((await pay(table, 'card')).status).toBe('PAID');
    expect(await end({ cash: 10_000 })).toMatchObject({ totalDiff: 0, carriedTickets: 0, z: { total: 0 } });
    await open();
    expect(await end({ cash: 0, card: 20_000 })).toMatchObject({ totalDiff: 0, z: { total: 30_000 } });
    expect((await form(3)).closing).toMatchObject({ totalDiff: 0, carriedCollections: { total: 10_000, open: 10_000 } });
    expect((await form()).closing).toMatchObject({ totalDiff: 0, carriedCollections: { total: -10_000, earlier: 10_000 } });
  });

  it('üç kapanış, birden çok masa ve yöntem, bahşiş, indirim, iade ve gerçek eksik', async () => {
    await setup('Uzun hesap');
    await panel().put('/pos/ops/policy').send({ businessId: k.A.businessId, serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: false,
      serviceChargeOrderTypes: ['DINE_IN', 'TAKEAWAY'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true }).expect(200);
    // 1. gün: iki açık masa, bir kapanan satış. Kart bahşişi nakitten ödenir.
    await open(5_000);
    let kebap = await pay(await ticket('kebap'), 'cash', 10_000);
    kebap = await pay(kebap, 'card', 5_000, { tip: 700 });
    let big = await pay(await ticket('buyuk'), 'card', 40_000);
    await pay(await ticket('cay'));
    await moveBack(6);
    expect(await end({ cash: 5_000 + 10_000 + 2_000 - 700, card: 45_700 })).toMatchObject({ totalDiff: 0, z: { total: 2_000 } });
    // 2. gün: büyük masadan bir ödeme daha; kasada gerçekten 300 kuruş eksik.
    await open();
    big = await pay(big, 'cash', 20_000);
    await moveBack(4);
    expect(await end({ cash: 19_700, reason: 'Sayımda eksik' })).toMatchObject({ totalDiff: -300 });
    // 3. gün: ilk ödemeden sonra indirim ve servis ücreti; iki masa kapanır, biri ilk günün parasıyla birlikte iade edilir.
    await open();
    kebap = await cmd(kebap, { type: 'DISCOUNT', discountType: 'PERCENT', discountValue: 1000, reason: 'Sadık müşteri' });
    big = await cmd(big, { type: 'SERVICE_CHARGE', serviceCharge: 'APPLY' });
    kebap = await pay(kebap);
    big = await pay(big, 'card');
    expect([kebap.status, big.status]).toEqual(['PAID', 'PAID']);
    const total = kebap.total + big.total;
    await k.kit.cmd(M(), kebap, { type: 'REFUND', reason: 'Ürün hatalı', restock: false });
    const refund = (await k.db.query('SELECT payments FROM pos_refunds WHERE ticket_id=$1', [kebap.id])).rows[0].payments as { kind: string; amount: number }[];
    const back = (kind: string) => refund.filter(r => r.kind === kind).reduce((a, r) => a + r.amount, 0);
    const kebapCash = kebap.total - 15_000;
    const lastCash = kebapCash - back('CASH');
    // İlk günün nakdi bugünkü kasadan iade edilir; kasada karşılığı olsun diye para girişi yapılır.
    await M().post(drawer + '/movements').send({ kind: 'IN', amount: 20_000, reason: 'Bozuk para' }).expect(200);
    const bigCard = big.total - 60_000;
    const last = await end({ cash: 20_000 + lastCash, card: bigCard - back('CARD') });
    expect(last).toMatchObject({ totalDiff: 0, z: { total: total - kebap.total } });

    expect((await form(6)).closing).toMatchObject({ totalDiff: 0, verdict: 'OK', carriedCollections: { total: 55_000, open: 55_000, earlier: 0 } });
    expect((await form(6)).closing.carriedCollections.tickets).toEqual([
      { ticketId: kebap.id, number: kebap.number, open: 15_000, earlier: 0 }, { ticketId: big.id, number: big.number, open: 40_000, earlier: 0 }]);
    expect((await form(4)).closing).toMatchObject({ totalDiff: -300, verdict: 'DIFF', carriedCollections: { total: 20_000, open: 20_000, earlier: 0 } });
    expect((await form()).closing).toMatchObject({ totalDiff: 0, verdict: 'OK', carriedCollections: { total: -75_000, open: 0, earlier: 75_000 } });
    expect([await diffs(6), await diffs(4), await diffs()]).toEqual([0, -300, 0]);
    const summary = (await get('/finance/closings', { from: day(6), to: day(), branchId: k.A.branchId })).summary;
    expect(summary).toMatchObject({ diffDays: 1, totalDiff: -300 });
  });

  it('kasa açılmadan alınan kartlar: panelden girilen kapanış aynı açıklamayı kullanır', async () => {
    await setup('Kartlı şube');
    const table = await pay(await ticket('kebap'), 'card', 10_000);
    await pay(await ticket('cay'), 'card');
    await moveBack(1);
    expect((await pay(table, 'card')).status).toBe('PAID');
    const before = await form(1);
    expect(before).toMatchObject({ closing: null, system: { total: 2_000 }, carriedCollections: { total: 10_000 } });
    const card = before.lines.find((l: any) => l.kind === 'CARD').lineId;
    const put = async (ago: number, declared: number, submit = true) => (await panel().put('/finance/closings').send({ branchId: k.A.branchId, businessDate: day(ago),
      openingFloat: 0, countedCash: 0, carryOver: 0, lines: [{ lineId: card, declared }], submit, acknowledgeWarnings: true }).expect(200)).body;
    expect(await put(1, 12_000, false)).toMatchObject({ status: 'DRAFT', totalDiff: 0, verdict: 'OK', carriedCollections: { total: 10_000 } });
    expect(await listed(1)).toBe(0);
    const sent = await put(1, 12_000);
    expect(sent).toMatchObject({ status: 'SUBMITTED', totalDiff: 0, verdict: 'OK', systemChanged: false, system: { total: 2_000 } });
    expect(sent.lines.find((l: any) => l.lineId === card)).toMatchObject({ declared: 12_000, system: 12_000, diff: 0 });
    expect(await put(0, 19_000)).toMatchObject({ totalDiff: -1_000, verdict: 'DIFF', system: { total: 30_000 }, carriedCollections: { total: -10_000, earlier: 10_000 } });
    expect(await diffs(1)).toBe(0);
    expect(await diffs()).toBe(-1_000);
    expect((await panel().post(`/finance/closings/${sent.id}/approve`).send({ overrideStale: true, reason: 'Deneme' }).expect(200)).body)
      .toMatchObject({ status: 'APPROVED', totalDiff: 0, carriedCollections: { total: 10_000 } });
    // Gönderilmiş eski kapanışta açıklama yoktur; okuma değişmez.
    await k.db.query(`UPDATE cash_closings SET system_snapshot=system_snapshot-'carriedCollections' WHERE id=$1`, [sent.id]);
    expect(await diffs(1)).toBe(10_000);
  });

  it('gün bitmeden gönderilen panel kapanışı düzeltilince sonradan alınan kısmi ödeme de sayılır', async () => {
    await setup('Erken gönderilen');
    await pay(await ticket('cay'), 'card');
    const card = (await form()).lines.find((l: any) => l.kind === 'CARD').lineId;
    const put = async (ago: number, declared: number) => (await panel().put('/finance/closings').send({ branchId: k.A.branchId, businessDate: day(ago),
      openingFloat: 0, countedCash: 0, carryOver: 0, lines: [{ lineId: card, declared }], submit: true, acknowledgeWarnings: true }).expect(200)).body;
    expect(await put(0, 2_000)).toMatchObject({ totalDiff: 0, carriedCollections: null });
    const table = await pay(await ticket('kebap'), 'card', 10_000);
    await moveBack(1);
    await k.db.query('UPDATE cash_closings SET business_date=$2 WHERE branch_id=$1', [k.A.branchId, day(1)]);
    expect((await pay(table, 'card')).status).toBe('PAID');
    expect(await put(1, 12_000)).toMatchObject({ totalDiff: 0, verdict: 'OK', carriedCollections: { total: 10_000 } });
    expect(await diffs(1)).toBe(0);
    expect(await put(1, 11_000)).toMatchObject({ totalDiff: -1_000, verdict: 'DIFF', carriedCollections: { total: 10_000 } });
    expect(await diffs(1)).toBe(-1_000);
  });
});
