import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(120000);
const base = { cash: 0, banks: [], mobile: 0, carryOver: 0 };

describe('POS-8 gün sonu ve finans kapanışı', () => {
  let k: Pos5;
  beforeAll(async () => { k = await pos5Setup('Deneme kapanışı', ['FINANCE'], false); });
  afterAll(async () => k?.close());

  it('47. aşama formu satış ve sayımla dolar, onay sonrası gerekçeli açılır', async () => {
    const { kit, A, M } = k;
    const panel = kit.api(A);
    await panel.post('/pos/printers').send({ branchId: A.branchId, name: 'Kasa', connection: 'CLOUD', isDefault: true }).expect(201);
    const id = (await M().get('/pos/day-end').expect(200)).body.id;
    const url = '/pos/drawers/' + id;
    const sessionId = (await M().post(url + '/open').send({ opening: 10000 }).expect(200)).body.id;
    const state = (await M().get('/pos/day-end').expect(200)).body;
    await M().post(url + '/expenses').send({ description: 'Sarf', categoryId: state.categories[0].id, amount: 500 }).expect(200);
    await M().post(url + '/movements').send({ kind: 'DROP', amount: 1000, reason: 'Kasaya teslim' }).expect(200);
    await panel.put('/pos/ops/policy').send({ businessId: A.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0,
      serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true }).expect(200);
    const party = (await M().post('/pos/accounts').send({ name: 'Örnek cari' }).expect(200)).body;
    await M().post('/pos/accounts/' + party.id + '/collect').send({ amount: 300, method: 'CASH' }).expect(200);
    const t = await k.ticketWith(M(),[[k.items.cay,1]]);
    await kit.cmd(M(),t,{ type: 'PAY', paymentMethodId: k.methods.card.id });
    const x = await M().get('/pos/reports/x?scope=branch&print=yes').expect(200);
    expect(x.body.job.id).toBeTruthy();
    const result = (await M().post('/pos/day-end').send({ ...base, sessionId, print: true, cash: 8800, banks: [{ name: 'Deneme', amount: 2000 }] }).expect(200)).body;
    expect(result.job.id).toBeTruthy();
    expect(result.system).toMatchObject({ card: 2000, cash: 8800, expenses: 500, collections: 300 });
    const form = (await panel.get('/finance/closings/form').query({ branchId: A.branchId, businessDate: state.day }).expect(200)).body;
    expect(form.closing).toMatchObject({ openingFloat: 10000, countedCash: 8800, system: { total: 2000 }, totalDiff: 0 });
    expect(form.cashExpensesTotal).toBe(500);
    const path = '/finance/closings/' + result.closingId;
    await panel.post(path + '/approve').send({}).expect(200);
    await kit.api(k.cashier).post(path + '/reopen').send({ reason: 'Denetim' }).expect(403);
    await panel.post(path + '/reopen').send({ reason: '    ' }).expect(400);
    expect((await panel.post(path + '/reopen').send({ reason: 'Denetim' }).expect(200)).body.status).toBe('REOPENED');
  });
});

describe('POS-8 gün sonu engelleri', () => {
  let k: Pos5;
  beforeAll(async () => { k = await pos5Setup('Örnek denetim', [], false); });
  afterAll(async () => k?.close());

  it('finans kapalıyken bekleyen kart ve cihaz iptali Z almayı engeller', async () => {
    const { M, kit, A } = k;
    const state = (await M().get('/pos/day-end').expect(200)).body;
    const sessionId = (await M().post('/pos/drawers/' + state.id + '/open').send({ opening: 0 }).expect(200)).body.id;
    const t = await k.ticketWith(M(),[[k.items.cay,1]]);
    await k.db.query("UPDATE pos_tickets SET opened_at=(now() AT TIME ZONE 'UTC') - interval '50 hours' WHERE id=$1",[t.id]);
    const pulse = (await kit.api(A).get('/pos-admin/drawers').expect(200)).body[0];
    expect(pulse.alerts).toContain('POS_LONG_OPEN');
    const home = (await kit.api(A).get('/overview/today').expect(200)).body;
    expect(home.attention.items).toContainEqual(expect.objectContaining({ kind: 'POS_LONG_OPEN', branchId: A.branchId }));
    expect(pulse.total).toBe(t.total);
    k.fake.queue('TIMEOUT');
    await kit.cmd(M(),t,{ type: 'PAY', paymentMethodId: k.methods.card.id });
    for (const status of ['PENDING','PENDING_DEVICE_VOID']) {
      await k.db.query('UPDATE pos_ticket_payments SET status=$1 WHERE ticket_id=$2',[status,t.id]);
      const r = await M().post('/pos/day-end').send({ ...base, sessionId }).expect(409);
      expect(r.body.code).toBe('PENDING_PAYMENTS');
    }
  });
});
