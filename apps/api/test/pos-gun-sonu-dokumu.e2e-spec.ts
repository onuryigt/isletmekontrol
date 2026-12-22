/**
 * Gün sonu dökümü: X, gün sonu yanıtı ve geçmiş aynı ödeme dökümünü verir;
 * cari satış havale kaleminde görünmez, sayılmayan kalem "fark yok" sayılmaz;
 * yazar kasası olmayan şubede Z beklenmez.
 */
import { Pos5, pos5Setup } from './pos5-kit';
import { setup } from './pos9-kit';

jest.setTimeout(180000);

const net = (b: any) => b.rows.reduce((a: number, r: any) => a + r.gross - r.refunded, 0);

describe('gün sonu dökümü', () => {
  let k: Pos5;
  let partyId: string;
  let account: string;
  let other: string;
  let x: any;
  let end: any;
  let sessionId: string;
  let day: string;
  const panel = () => k.kit.api(k.A);
  const pay = async (item: string, paymentMethodId: string, extra: object = {}) => {
    const t = await k.ticketWith(k.M(), [[item, 1]]);
    return (await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId, ...extra })).ticket;
  };

  beforeAll(async () => {
    k = await pos5Setup('Döküm kasası', ['FINANCE'], false);
    const { A, M } = k;
    await panel().post('/pos/printers').send({ branchId: A.branchId, name: 'Kasa', connection: 'CLOUD', isDefault: true }).expect(201);
    await panel().put('/pos/ops/policy').send({ businessId: A.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0,
      serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true }).expect(200);
    const method = async (kind: string, name: string) => (await panel().post('/pos/payment-methods').send({ businessId: A.businessId, kind, name }).expect(201)).body.id;
    account = await method('ACCOUNT', 'Cari');
    other = await method('OTHER', 'Hediye çeki');
    const eft = await method('OTHER', 'Havale');
    const drawer = (await M().get('/pos/day-end').expect(200)).body;
    day = drawer.day;
    sessionId = (await M().post('/pos/drawers/' + drawer.id + '/open').send({ opening: 0 }).expect(200)).body.id;
    partyId = (await M().post('/pos/accounts').send({ name: 'Örnek cari' }).expect(200)).body.id;
    await panel().patch('/finance/parties/' + partyId).send({ allowNegative: true }).expect(200);

    const cash = await pay(k.items.kebap, k.methods.cash.id);
    const card = await pay(k.items.tatli, k.methods.card.id);
    await pay(k.items.tatli, k.methods.meal.id, { externalCardConfirmed: true, amount: 10_000 });
    const meal = await pay(k.items.cay, k.methods.meal.id, { externalCardConfirmed: true, amount: 2_000 });
    await pay(k.items.kebap, account, { partyId });
    await pay(k.items.cay, other);
    await pay(k.items.cay, eft);
    await pay(k.items.cay, k.methods.unpaid.id, { reason: 'İşletme hesabı' });
    for (const t of [cash, card, meal]) await k.kit.cmd(M(), t, { type: 'REFUND', reason: 'Ürün hatalı' });
    x = (await M().get('/pos/reports/x?scope=branch&print=yes').expect(200)).body;
  });
  afterAll(async () => k?.close());

  const rows = [
    { kind: 'CASH', name: 'Nakit', gross: 30_000, refunded: 30_000 },
    { kind: 'CARD', name: 'Kredi kartı', gross: 10_000, refunded: 10_000 },
    { kind: 'MEAL_CARD', name: 'Multinet', gross: 12_000, refunded: 2_000 },
    { kind: 'ACCOUNT', name: 'Cari', gross: 30_000, refunded: 0 },
    { kind: 'OTHER', name: 'Hediye çeki', gross: 2_000, refunded: 0 },
    { kind: 'OTHER', name: 'Havale', gross: 2_000, refunded: 0 },
  ];

  it('X yanıtı bütün ödeme türlerini brüt ve iadesiyle verir, toplam net fiş toplamıdır', async () => {
    expect(x.paymentBreakdown).toEqual({ currency: 'TRY', rows });
    expect(net(x.paymentBreakdown)).toBe(x.receiptTotal);
    // Vardiya kapsamı aynı kişinin ödeme ve iadelerinden kurulur; başkasınınki girmez.
    expect((await k.M().get('/pos/reports/x').expect(200)).body.paymentBreakdown).toEqual({ currency: 'TRY', rows });
    const none = (await k.M().get('/pos/reports/x').query({ scope: 'branch', memberId: k.cashier.membershipId }).expect(200)).body;
    expect(none.paymentBreakdown).toEqual({ currency: 'TRY', rows: [] });
  });

  it('X fişi türleri brüt yazar, iadeyi ve neti ayrıca basar', async () => {
    const job = (await k.db.query('SELECT * FROM pos_print_jobs WHERE id=$1', [x.job.id])).rows[0];
    const paper = JSON.stringify(job);
    for (const text of ['Brüt toplam', 'İade: Nakit', 'İade: Multinet', 'Ödenmez ve puan', 'Net ödeme']) expect(paper).toContain(text);
  });

  it('yazar kasası olmayan şubede gün sonu Z beklemez, döküm yanıtta ve geçmiştedir', async () => {
    end = (await k.M().post('/pos/day-end').send({ sessionId, cash: 0, banks: [], mobile: 0, carryOver: 0, print: true }).expect(200)).body;
    expect(end.paymentBreakdown).toEqual({ currency: 'TRY', rows });
    expect(net(end.paymentBreakdown)).toBe(end.z.total);
    expect(end).toMatchObject({ zNo: null, fiscalZ: { status: 'NOT_CONFIGURED', devices: [] } });
    const paper = JSON.stringify((await k.db.query('SELECT * FROM pos_print_jobs WHERE id=$1', [end.job.id])).rows[0]);
    expect(paper).not.toContain('Z bekliyor');
    const url = '/pos-admin/drawers/' + k.A.branchId;
    const history = (await panel().get(url).expect(200)).body.sessions[0];
    expect(history.snapshot).toMatchObject({ paymentBreakdown: { currency: 'TRY', rows }, fiscalZ: { status: 'NOT_CONFIGURED' } });
    expect((await panel().post(url + '/sessions/' + sessionId + '/z').send({}).expect(200)).body).toMatchObject({ status: 'NOT_CONFIGURED', devices: [] });
    // Eski kayıt: döküm alanı yoktur, geçmiş boş verir.
    await k.db.query(`UPDATE pos_drawer_sessions SET snapshot = snapshot - 'paymentBreakdown' WHERE id=$1`, [sessionId]);
    const old = (await panel().get(url).expect(200)).body.sessions[0].snapshot;
    expect(old.paymentBreakdown).toBeNull();
    expect(old.cash).toBe(0);
  });

  it('cari satış kendi kalemindedir, havale yalnız havaledir, sayılmayan kalem işaretlenir ve toplam tutar', async () => {
    const { closing } = (await panel().get('/finance/closings/form').query({ branchId: k.A.branchId, businessDate: day }).expect(200)).body;
    const lines = closing.lines.filter((l: any) => l.declared || l.system).map((l: any) => [l.name, l.kind, l.declared, l.system, l.undeclared, l.diff]);
    expect(lines).toEqual([
      ['Yemek kartı', 'MEAL_CARD', 10_000, 10_000, 10_000, null],
      ['Havale / EFT', 'TRANSFER', 2_000, 2_000, 2_000, null],
      ['Cari hesap', 'OTHER', 30_000, 30_000, 30_000, null],
      ['Diğer', 'OTHER', 2_000, 2_000, 2_000, null],
    ]);
    expect(closing).toMatchObject({ declaredTotal: 44_000, totalDiff: 0, verdict: 'OK', undeclaredTotal: 44_000, system: { total: 44_000, unallocated: 0 } });
    expect(closing.lines.find((l: any) => l.kind === 'CASH')).toMatchObject({ undeclared: 0, diff: 0 });
    const list = (await panel().get('/finance/closings').query({ from: day, to: day, branchId: k.A.branchId }).expect(200)).body.items[0];
    expect(list).toMatchObject({ totalDiff: 0, undeclaredTotal: 44_000 });
    // Yetkili kişi tutarı değiştirirse o kalem artık beyandır, farkı görünür.
    const send = closing.lines.filter((l: any) => l.kind !== 'CASH').map((l: any) => ({ lineId: l.lineId, declared: l.kind === 'MEAL_CARD' ? 9_000 : l.declared }));
    const saved = (await panel().put('/finance/closings').send({ branchId: k.A.branchId, businessDate: day, openingFloat: 0, countedCash: 0, carryOver: 0, lines: send, submit: true, acknowledgeWarnings: true })).body;
    expect(saved.lines.find((l: any) => l.kind === 'MEAL_CARD')).toMatchObject({ declared: 9_000, undeclared: 0, diff: -1_000 });
    expect(saved).toMatchObject({ totalDiff: -1_000, undeclaredTotal: 34_000 });
  });
});

describe('yazar kasa tanımlıyken', () => {
  let k: Pos5;
  beforeAll(async () => { k = await pos5Setup('Cihazlı döküm', [], false); });
  afterAll(async () => k?.close());

  it('cihaz yanıt vermezse Z beklenir, bağlantı kapatılsa da aynı kalır', async () => {
    const fiscal = await setup(k);
    const drawer = (await k.M().get('/pos/day-end').expect(200)).body;
    const sessionId = (await k.M().post('/pos/drawers/' + drawer.id + '/open').send({ opening: 0 }).expect(200)).body.id;
    await fiscal.pay(await fiscal.sale());
    await fiscal.set('OFFLINE');
    const result = (await k.M().post('/pos/day-end').send({ sessionId, cash: 2000, banks: [], mobile: 0, carryOver: 0 }).expect(200)).body;
    expect(result.fiscalZ.status).toBe('ERROR');
    await fiscal.cfg({ integration: 'NONE' });
    const retry = (await k.kit.api(k.A).post('/pos-admin/drawers/' + k.A.branchId + '/sessions/' + sessionId + '/z').send({}).expect(200)).body;
    expect(retry).toMatchObject({ status: 'ERROR', message: 'ÖKC bağlantısını etkinleştirin.' });
  });
});
