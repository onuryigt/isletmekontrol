import { randomUUID } from 'node:crypto';
import { signup } from './helpers';
import { Pos5, pos5Setup } from './pos5-kit';
import { PosEventsService } from '../src/pos/events.service';

jest.setTimeout(120000);

it('D·S6/02 · işlem yapılmamış vardiya açılış ve sıfır beyanıyla izlenir, yabancı hesaba kapalıdır', async () => {
  const k = await pos5Setup('Boş vardiya', ['FINANCE'], false);
  try {
    const { M, A, kit } = k;
    const state = (await M().get('/pos/day-end').expect(200)).body;
    const sessionId = (await M().post('/pos/drawers/' + state.id + '/open').send({ opening: 0 }).expect(200)).body.id;
    await M().post('/pos/day-end').send({ sessionId, cash: 0, banks: [], mobile: 0, carryOver: 0 }).expect(200);
    const path = '/pos-admin/drawers/' + A.branchId;
    const result = (await kit.api(A).get(path).expect(200)).body;
    expect(result.sessions[0]).toMatchObject({ id: sessionId, opening: 0, snapshot: { receipts: 0, cash: 0 } });
    expect(result.timeline.map((r: { kind: string }) => r.kind)).toEqual(['OPEN', 'Z']);
    const other = await signup(k.app, 'Başka deneme kasası');
    await kit.api(other, other).put('/modules/POS').send({ enabled: true }).expect(200);
    await kit.api(other, other).get(path).expect(404);
  } finally { await k.close(); }
});

describe('POS-8 kasa vardiyası', () => {
  let k: Pos5;
  beforeAll(async () => { k = await pos5Setup('Örnek vardiya', [], false); });
  afterAll(async () => k?.close());

  it('nakit için açılış gerekir, üç satışın para üstü kasa ve panelde aynı düşer', async () => {
    const { W, M, kit, A } = k;
    await kit.api(A).put('/modules/FINANCE').send({ enabled: false }).expect(200);
    expect((await W().get('/pos/drawers/status').expect(200)).body.open).toBe(false);
    // Kapanış uyarısı masa planını gören herkese gider; tutar taşımaz.
    const dayClosed = async (t: ReturnType<typeof W>) => (await t.get('/pos/floor').expect(200)).body.dayClosed;
    expect(await dayClosed(W())).toBe(false);
    const state = (await W().get('/pos/day-end').expect(200)).body;
    const url = '/pos/drawers/' + state.id;
    const pay = { type: 'PAY', paymentMethodId: k.methods.cash.id, tendered: 5000 };
    const ticket = await k.ticketWith(W(), [[k.items.cay, 1]]);
    expect((await kit.cmd(W(),ticket,pay,409)).code).toBe('DRAWER_REQUIRED');
    const s = (await W().post(url + '/open').send({ opening: 50050 }).expect(200)).body;
    expect((await W().get('/pos/drawers/status').expect(200)).body.open).toBe(true);
    await M().post(url + '/open').send({ opening: 1 }).expect(409);
    expect(await dayClosed(W())).toBe(false);
    const events: { type: string }[] = [];
    const off = k.app.get(PosEventsService).subscribe(A.branchId, (e) => events.push(e));
    const end = { sessionId: s.id, mobile: 0, carryOver: 5000, banks: [],
      denominations: [{ value: 20000,count: 2 },{ value: 10000,count: 1 },{ value: 50,count: 1 },{ value: 2000,count: 3 }] };
    expect((await W().post('/pos/day-end').send(end).expect(409)).body.code).toBe('OPEN_TICKETS');
    await kit.cmd(W(), ticket, pay);
    for (let i=0; i<2; i++) await kit.cmd(W(),await k.ticketWith(W(),[[k.items.cay,1]]),pay);
    await W().get('/pos/reports/x').expect(403);
    const report = (await M().get('/pos/reports/x?scope=branch').expect(200)).body;
    expect(report.cards).toHaveLength(10);
    expect(report.revenue).toBe(6000);
    const before = (await W().get('/pos/day-end').expect(200)).body;
    expect(before).not.toHaveProperty('system');
    expect(before.timeline).toEqual([]);
    // Dolaşımda 500 liralık banknot yok; aynı tutar ancak toplam olarak girilir.
    await W().post('/pos/day-end').send({ ...end, denominations: [{ value: 50000,count: 1 }] }).expect(400);
    const wrong = await W().post(url + '/close').send({ ...end, mobile: 100, reason: ' ' }).expect(422);
    expect(wrong.body.code).toBe('REASON_REQUIRED');
    const done = (await W().post(url + '/close').send(end).expect(200)).body;
    expect(done).toMatchObject({ cash: 56050, system: { cash: 56050 }, totalDiff: 0, z: { total: 6000, receiptCount: 3 } });
    // Açık ekranlar kapanışı beklemeden öğrenir.
    expect(events).toContainEqual(expect.objectContaining({ type: 'floor' }));
    off();
    await W().get('/pos/day-end').expect(401);
    const panel = kit.api(A);
    const rows = (await panel.get('/pos-admin/drawers').expect(200)).body;
    expect(rows[0]).toMatchObject({ closing: 'SUBMITTED', diff: 0, channels: expect.arrayContaining([expect.objectContaining({ name: 'Satış ekranı', total: 6000 })]) });
    const history = (await panel.get('/pos-admin/drawers/' + A.branchId).expect(200)).body;
    expect(history.timeline.map((r: { kind: string }) => r.kind)).toEqual(['OPEN','X','Z']);
    const session = await kit.login(k.deviceToken,k.manager.membershipId,'8642');
    const retry = await kit.terminal(k.deviceToken,session).post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(409);
    expect(retry.body.code).toBe('DAY_CLOSED');
    expect(await dayClosed(kit.terminal(k.deviceToken,session))).toBe(true);
    // Dünkü kapanış bugünü kapatmaz.
    await k.db.query('UPDATE pos_drawer_sessions SET business_date = business_date - 1 WHERE branch_id = $1', [A.branchId]);
    await k.db.query('UPDATE pos_drawer_days SET business_date = business_date - 1 WHERE branch_id = $1', [A.branchId]);
    expect(await dayClosed(kit.terminal(k.deviceToken,session))).toBe(false);
  });
});

describe('POS-8 gider ve hesap sınırı', () => {
  let k: Pos5;
  beforeAll(async () => { k = await pos5Setup('Örnek gider', [], false); });
  afterAll(async () => k?.close());

  it('yabancı şube, kasa, personel ve oturumla okuma ve yazma engellenir', async () => {
    const { kit, A, M, W } = k;
    const other = await signup(k.app,'İkinci deneme');
    const panel = kit.api(other,other);
    await panel.put('/modules/POS').send({ enabled: true }).expect(200);
    const foreign = await kit.invite('Şube Müdürü', [{ branchId: other.branchId }], 'Yetkili İki', other);
    await panel.put('/pos/staff/' + foreign.membershipId + '/pin').send({ pin: '2648' }).expect(200);
    const { deviceToken } = await kit.pairedTerminal(other,other.branchId);
    const session = await kit.login(deviceToken,foreign.membershipId,'2648');
    const otherTerminal = kit.terminal(deviceToken,session);
    await kit.terminal(k.deviceToken,session).get('/pos/day-end').expect(401);
    const id = (await W().get('/pos/day-end').expect(200)).body.id;
    const url = '/pos/drawers/' + id;
    const s = (await W().post(url + '/open').send({ opening: 1000 }).expect(200)).body;
    await otherTerminal.post(url + '/open').send({ opening: 1000 }).expect(404);
    await panel.get('/pos-admin/drawers/' + A.branchId).expect(404);
    await panel.get('/pos-admin/drawers').query({ branchId: A.branchId }).expect(404);
    await panel.put('/pos-admin/drawers/' + A.branchId + '/rules').send({ noSaleLimit: 1, treatPoints: 1, deviation: 10, resetStock: true }).expect(404);
    await panel.post('/pos-admin/drawers/' + A.branchId + '/resolve').send({ saleId: randomUUID(), note: 'Deneme' }).expect(404);
    await W().post(url + '/movements').send({ kind: 'HANDOVER', reason: 'Devir', cashierId: foreign.membershipId }).expect(404);
    const otherId = (await otherTerminal.get('/pos/day-end').expect(200)).body.id;
    await otherTerminal.post('/pos/drawers/' + otherId + '/open').send({ opening: 0 }).expect(200);
    await otherTerminal.post(url + '/movements').send({ kind: 'IN', amount: 1, reason: 'Deneme' }).expect(404);
    await otherTerminal.post('/pos/day-end').send({ sessionId: s.id, cash: 0, banks: [], mobile: 0, carryOver: 0 }).expect(404);
    for (const kind of ['IN','OUT','DROP']) await W().post(url + '/movements').send({ kind, amount: 100, reason: 'Sayım' }).expect(200);
    const state = (await W().get('/pos/day-end')).body;
    const body = { categoryId: state.categories[0].id, description: 'Sarf', amount: 250 };
    await otherTerminal.post('/pos/drawers/' + otherId + '/expenses').send(body).expect(404);
    await W().post(url + '/expenses').send({ ...body, amount: 0 }).expect(400);
    await W().post(url + '/expenses').send({ ...body, description: ' ' }).expect(400);
    const expense = (await W().post(url + '/expenses').send(body).expect(200)).body;
    const remove = { id: expense.id, reason: 'Yanlış giriş', remove: true };
    await W().post(url + '/expenses').send(remove).expect(403);
    await W().post(url + '/expenses').send({ ...remove, ...k.approve() }).expect(200);
    await W().post(url + '/movements').send({ kind: 'HANDOVER', reason: 'Devir', cashierId: k.manager.membershipId }).expect(200);
    const result = (await M().get('/pos/day-end').expect(200)).body;
    expect(result.expenses).toHaveLength(0);
    expect(result.timeline.map((r: { kind: string }) => r.kind)).toEqual(['OPEN','IN','OUT','DROP','EXPENSE','EXPENSE_DELETE','HANDOVER']);
    expect((await otherTerminal.get('/pos/day-end')).body.timeline).toHaveLength(1);
  });
});
