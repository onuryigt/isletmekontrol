/** Aynı şubede birden çok kasa (docs/sozlesme/cok-kasa.md). Tek kasalı günün değişmediğini `pos-tek-kasa-altin` gösterir. */
import { randomUUID } from 'node:crypto';

import { defaults } from '../src/pos/delivery/settings';
import { createTestApp, signup } from './helpers';
import { deliveryKit } from './pos-delivery-kit';
import { istDay } from './pos5-kit';
import { Till, tillKit } from './pos-kasa-gun-kit';

jest.setTimeout(180000);

const zero = { cash: 0, card: 0, mobile: 0 };
type Terminal = ReturnType<Till['M']>;

/** İkinci cihaz ve kendi kasası. Kasa kapanınca giriş biter; `at()` her seferinde yeniden girer. */
async function garden(k: Till) {
  const { kit, A } = k;
  const url = '/pos-admin/drawers/' + A.branchId + '/tills';
  const till = (await kit.api(A).post(url).send({ name: 'Bahçe kasası' }).expect(201)).body;
  const device = await kit.pairedTerminal(A, A.branchId, 'Bahçe');
  await kit.api(A).patch('/pos/terminals/' + device.id).send({ drawerId: till.id }).expect(200);
  const at = async (who: 'M' | 'W' = 'M') => kit.terminal(device.deviceToken,
    await kit.login(device.deviceToken, who === 'M' ? k.manager.membershipId : k.cashier.membershipId, who === 'M' ? '8642' : '1357'));
  const open = async (t: Terminal, opening = 0, status = 200) => (await t.post(`/pos/drawers/${till.id}/open`).send({ opening }).expect(status)).body;
  const close = async (t: Terminal, sessionId: string, body: object, status = 200) => {
    const res = await t.post(`/pos/drawers/${till.id}/close`).send({ sessionId, cash: 0, banks: [], mobile: 0, carryOver: 0, ...body });
    if (res.status !== status) throw new Error(`Beklenen ${status}, gelen ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body;
  };
  return { url, till, device, at, open, close };
}

describe('Kasaları yönetmek', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('Kasa yönetimi'); });
  afterAll(async () => k?.close());

  it('kasa eklenir, adı değişir, kaldırılır; ana kasa ve açık kasa kaldırılamaz', async () => {
    const { kit, A, M, drawerId } = k;
    const api = kit.api(A);
    expect(await k.state()).toMatchObject({ multi: false, drawer: { id: drawerId, name: 'Ana kasa', main: true } });
    expect((await M().get('/pos/drawers/status').expect(200)).body).toEqual({ open: false, overdue: false });
    const g = await garden(k);
    expect(g.till).toEqual({ id: expect.any(String), name: 'Bahçe kasası', main: false, sortOrder: 1, open: false, terminals: [] });
    for (const name of ['BAHÇE KASASI ', 'ana kasa']) expect((await api.post(g.url).send({ name }).expect(409)).body.code).toBe('TILL_NAME_TAKEN');
    await api.post(g.url).send({ name: '  ' }).expect(400);
    await api.post(g.url).send({ name: 'a'.repeat(41) }).expect(400);
    const list = async () => (await api.get(g.url).expect(200)).body;
    expect(await list()).toMatchObject({ limit: 20, tills: [{ id: drawerId, main: true, terminals: [{ name: 'Kasa' }] }, { id: g.till.id, terminals: [{ id: g.device.id, name: 'Bahçe' }] }] });
    expect((await api.patch(g.url + '/' + g.till.id).send({ name: 'Teras' }).expect(200)).body.name).toBe('Teras');

    expect((await api.delete(g.url + '/' + drawerId).expect(409)).body.code).toBe('MAIN_TILL');
    const t = await g.at();
    const session = await g.open(t);
    // Para almamış cihaz açık kasadan ayrılabilir, para alan ayrılamaz.
    await api.patch('/pos/terminals/' + g.device.id).send({ drawerId: null }).expect(200);
    await api.patch('/pos/terminals/' + g.device.id).send({ drawerId: g.till.id }).expect(200);
    await kit.cmd(t, await k.ticketWith(t, [[k.items.cay, 1]]), { type: 'PAY', paymentMethodId: k.methods.cash.id });
    expect((await api.delete(g.url + '/' + g.till.id).expect(409)).body.code).toBe('TILL_OPEN');
    expect((await api.patch('/pos/terminals/' + g.device.id).send({ drawerId: null }).expect(409)).body.code).toBe('TILL_OPEN');
    await g.close(t, session.id, { cash: 2000, endDay: false });
    expect((await api.delete(g.url + '/' + g.till.id).expect(200)).body).toEqual({ ok: true });
    expect((await list()).tills).toMatchObject([{ id: drawerId, terminals: [{ name: 'Kasa' }, { name: 'Bahçe' }] }]);
    expect((await api.patch('/pos/terminals/' + g.device.id).send({ drawerId: g.till.id }).expect(400)).body.code).toBe('POS_TILL_INVALID');
    // Kaldırılan kasanın sayımı adıyla kalır.
    expect((await api.get('/pos-admin/drawers/' + A.branchId).expect(200)).body.sessions).toMatchObject([{ id: session.id, drawerName: 'Teras' }]);
    const actions = await k.db.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND action LIKE 'pos.till_%' ORDER BY created_at`, [A.accountId]);
    expect(actions.rows.map(r => r.action)).toEqual(['pos.till_created', 'pos.till_updated', 'pos.till_archived']);
    // Boşalan ad yeniden kullanılabilir.
    await api.post(g.url).send({ name: 'Teras' }).expect(201);
  });

  it('bir şubede en çok 20 kasa olur; başka hesap kasaları göremez ve değiştiremez', async () => {
    const { kit, A, app } = k;
    const url = '/pos-admin/drawers/' + A.branchId + '/tills';
    for (let i = 3; i <= 20; i++) await kit.api(A).post(url).send({ name: 'Kasa ' + i }).expect(201);
    expect((await kit.api(A).post(url).send({ name: 'Fazla' }).expect(409)).body.code).toBe('TILL_LIMIT');
    const B = await signup(app, 'Komşu kasa');
    await kit.api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    await kit.api(B, B).get(url).expect(404);
    await kit.api(B, B).post(url).send({ name: 'Sızma' }).expect(404);
    const [theirs] = (await kit.api(B, B).get('/pos-admin/drawers/' + B.branchId + '/tills').expect(200)).body.tills;
    const { id } = await kit.pairedTerminal(A, A.branchId, 'Üçüncü');
    expect((await kit.api(A).patch('/pos/terminals/' + id).send({ drawerId: theirs.id }).expect(400)).body.code).toBe('POS_TILL_INVALID');
  });
});

describe('İki kasalı gün', () => {
  let k: Till, g: Awaited<ReturnType<typeof garden>>, b: Terminal, main: any, side: any, late: any;
  beforeAll(async () => { k = await tillKit('İki kasa', ['FINANCE']); g = await garden(k); });
  afterAll(async () => k?.close());
  const stateOf = async (t: Terminal, query = '') => (await t.get('/pos/day-end' + query).expect(200)).body;
  const pay = (t: Terminal, ticket: any, extra: object, status = 200) => k.kit.cmd(t, ticket, { type: 'PAY', ...extra }, status);

  it('nakit için cihazın kendi kasası açık olmalıdır; öteki kasa satışı sürdürür', async () => {
    const { methods, items, drawerId } = k;
    main = await k.open(10000);
    b = await g.at('W');
    expect(await stateOf(b)).toMatchObject({ multi: true, session: null, id: g.till.id, drawer: { name: 'Bahçe kasası', main: false }, suggested: null, finishBlock: 'TILLS_OPEN', canFinishDay: false,
      tills: [{ id: drawerId, name: 'Ana kasa', session: { id: main.id } }, { id: g.till.id, session: null }] });
    expect((await b.get('/pos/drawers/status').expect(200)).body).toEqual({ drawerId: g.till.id, drawerName: 'Bahçe kasası', open: false, overdue: false });
    const t = await k.ticketWith(b, [[items.cay, 1]]);
    expect((await pay(b, t, { paymentMethodId: methods.cash.id }, 409)).code).toBe('DRAWER_REQUIRED');
    await k.sell(items.kebap);

    // Kasiyer yalnız kendi cihazının kasasında çalışır, yönetici ötekine de bakar.
    expect((await b.get('/pos/day-end?drawerId=' + drawerId).expect(403)).body.code).toBe('TILL_OTHER');
    expect((await b.post(`/pos/drawers/${drawerId}/movements`).send({ kind: 'OUT', amount: 100, reason: 'x' }).expect(403)).body.code).toBe('TILL_OTHER');
    expect(await stateOf(k.M(), '?drawerId=' + g.till.id)).toMatchObject({ id: g.till.id, session: null });
    await k.M().get('/pos/day-end?drawerId=' + randomUUID()).expect(404);

    side = await g.open(b, 3000);
    expect(await g.open(b, 0, 409)).toMatchObject({ code: 'ALREADY_OPEN', message: 'Bu kasa zaten açık.', cashier: 'Ali Kasa' });
    await pay(b, t, { paymentMethodId: methods.cash.id });
    expect(await k.payment(t.id)).toMatchObject({ drawer_id: g.till.id, drawer_session_id: side.id });
    expect((await k.kit.api(k.A).get('/pos-admin/mobile/notices').expect(200)).body.sessions).toMatchObject([{ drawerName: 'Ana kasa' }, { drawerName: 'Bahçe kasası' }]);
    expect((await k.kit.api(k.A).get('/pos-admin/drawers').expect(200)).body[0].tills).toMatchObject([{ name: 'Ana kasa', open: true }, { name: 'Bahçe kasası', open: true, cashier: 'Ali Kasa' }]);
  });

  it('iki kasada ödenen adisyonun parası alındığı kasalara ayrılır; aktarım şube toplamını değiştirmez', async () => {
    const { methods, items, M, drawerId } = k;
    let t = await k.ticketWith(M(), [[items.tatli, 1]]);
    t = (await pay(b, t, { paymentMethodId: methods.cash.id, mode: 'AMOUNT', amount: 4000 })).ticket;
    // Adisyonu bu cihaz kullanıyordu; öteki cihaz devralmadan önce kilit bırakılır.
    t = (await b.post(`/pos/tickets/${t.id}/unlock`).expect(200)).body.ticket;
    await pay(M(), t, { paymentMethodId: methods.card.id });

    const move = (body: object, status: number) => M().post(`/pos/drawers/${drawerId}/movements`).send({ kind: 'TRANSFER', amount: 5000, reason: 'Bozuk para', ...body }).expect(status);
    for (const toDrawerId of [undefined, drawerId]) expect((await move({ toDrawerId }, 400)).body.code).toBe('TRANSFER_SAME_TILL');
    expect((await move({ toDrawerId: randomUUID() }, 409)).body.code).toBe('TRANSFER_TARGET_CLOSED');
    const clientRequestId = randomUUID();
    // Ekranın gördüğü hedef oturum artık açık değilse para yeni açılışa yazılmaz.
    expect((await move({ toDrawerId: g.till.id, toSessionId: randomUUID(), clientRequestId }, 409)).body).toMatchObject({ code: 'TRANSFER_TARGET_CHANGED', message: expect.stringContaining('Bu işlem kaydedilmedi') });
    const asked = async (id: string) => (await M().get('/pos/drawers/requests/' + id).expect(200)).body;
    expect(await asked(clientRequestId)).toEqual({ recorded: false });
    await move({ toDrawerId: g.till.id, toSessionId: side.id.toUpperCase(), clientRequestId }, 200);
    // Yazılmış istek, hedef bu arada değişmiş görünse de ikinci kez yazılmaz.
    for (const toSessionId of [undefined, side.id, randomUUID()]) expect((await move({ toDrawerId: g.till.id, toSessionId, clientRequestId }, 200)).body).toEqual({ ok: true, duplicate: true });
    expect(await asked(clientRequestId)).toEqual({ recorded: true, kind: 'OUT', amount: 5000, createdAt: expect.any(String), sessionId: main.id,
      transfer: { drawerId: g.till.id, name: 'Bahçe kasası', sessionId: side.id } });
    const moves = await k.rows(`SELECT kind, amount, session_id, reference, detail->'transfer'->'to'->>'name' AS to FROM pos_cash_movements WHERE branch_id = $1 AND kind IN ('IN','OUT') ORDER BY kind`);
    expect(moves).toEqual([{ kind: 'IN', amount: 5000, session_id: side.id, reference: clientRequestId, to: 'Bahçe kasası' }, { kind: 'OUT', amount: 5000, session_id: main.id, reference: clientRequestId, to: 'Bahçe kasası' }]);

    // Kasadaki para sınır tanımlı olmasa da rapor yetkisi olana gelir; yetkisi olmayana hiç gelmez.
    expect(await stateOf(M())).toMatchObject({ canReport: true, expectedCash: 35000 });
    expect(await stateOf(b)).toMatchObject({ canReport: false });
    expect(await stateOf(b)).not.toHaveProperty('expectedCash');

    // Hareket listesinde iki satır da paranın hangi kasadan hangisine geçtiğini söyler.
    const transfer = { from: { drawerId, name: 'Ana kasa' }, to: { drawerId: g.till.id, name: 'Bahçe kasası' } };
    const listed = (await stateOf(M())).timeline as { kind: string; transfer?: unknown }[];
    expect(listed.filter((x) => x.kind === 'IN' || x.kind === 'OUT').map((x) => [x.kind, x.transfer]).sort()).toEqual([['IN', transfer], ['OUT', transfer]]);
    expect(listed.filter((x) => x.kind !== 'IN' && x.kind !== 'OUT').every((x) => !('transfer' in x))).toBe(true);

    const { categories } = await stateOf(b);
    await b.post(`/pos/drawers/${g.till.id}/expenses`).send({ description: 'Buz', categoryId: categories[0].id, amount: 500 }).expect(200);
    await k.kit.api(k.A).post('/finance/expenses').send({ branchId: k.A.branchId, categoryId: categories[0].id, businessDate: istDay(), amount: 700, paymentMethod: 'CASH_REGISTER' }).expect(201);
    expect((await stateOf(b)).expenses).toMatchObject([{ description: 'Buz' }]);
    const spot = async (drawer: string, sessionId: string, cash: number) => (await M().post(`/pos/drawers/${drawer}/spot-counts`).send({ clientRequestId: randomUUID(), sessionId, cash }).expect(200)).body;
    // Ana: 10000 + 30000 - 5000. Bahçe: 3000 + 2000 + 4000 + 5000 - 500. Panel gideri hiçbir kasadan düşmez.
    expect(await spot(drawerId, main.id, 35000)).toMatchObject({ expected: 35000, diff: 0 });
    expect(await spot(g.till.id, side.id, 13500)).toMatchObject({ expected: 13500, diff: 0 });
  });

  it('bir kasa sayılır, öteki satışı sürdürür; hepsi kapanmadan gün bitmez', async () => {
    const { methods, items } = k;
    const body = { cash: 13500, carryOver: 3500 };
    expect(await g.close(b, side.id, body, 409)).toMatchObject({ code: 'TILLS_OPEN', message: 'Önce diğer kasaları kapatın: Ana kasa (Mine Müdür).' });
    expect(await k.rows('SELECT 1 FROM pos_drawer_sessions WHERE branch_id = $1 AND closed_at IS NOT NULL')).toEqual([]);
    expect(await g.close(b, side.id, { ...body, endDay: false })).toMatchObject({ dayEnded: false, drawer: { id: g.till.id, name: 'Bahçe kasası' }, card: 0, totalDiff: 0, share: { total: 6000, cash: 6000 } });
    expect(await k.finish({}, 409)).toMatchObject({ code: 'TILLS_OPEN', tills: [{ name: 'Ana kasa' }] });

    b = await g.at();
    expect(await stateOf(b)).toMatchObject({ session: null, suggested: 3500, finishBlock: 'TILLS_OPEN' });
    const t = await k.ticketWith(b, [[items.cay, 1]]);
    expect((await pay(b, t, { paymentMethodId: methods.cash.id }, 409)).code).toBe('DRAWER_REQUIRED');
    late = (await pay(b, t, { paymentMethodId: methods.card.id })).ticket;
    expect(await k.payment(late.id)).toMatchObject({ drawer_id: g.till.id, drawer_session_id: null });
    await k.sell(items.cay);
  });

  it('gün sonu kasaları toplar; kapalı kasada alınan kart önce o kasada sayılır', async () => {
    const { drawerId } = k;
    const body = { cash: 37000, banks: [{ name: 'Garanti', amount: 6000 }], carryOver: 10000 };
    // Bahçedeki kart ana kasada aranmaz; gün onu bekler ve hiçbir şey kaydedilmez.
    expect(await k.count(main.id, body, 409)).toMatchObject({ code: 'UNCOUNTED_PAYMENTS', message: 'Bahçe kasası kapalıyken 1 ödeme alındı. Kasayı açıp sayın.', tills: [{ drawerId: g.till.id, count: 1, amount: 2000 }] });
    const again = await g.open(b, 3500);
    expect(await g.close(b, again.id, { cash: 3500, carryOver: 3500, banks: [{ name: 'Garanti', amount: 2000 }], endDay: false })).toMatchObject({ totalDiff: 0, share: { total: 2000, card: 2000 } });
    const end = await k.count(main.id, { ...body, reason: 'Panel gideri' });
    expect(end).toMatchObject({ dayEnded: true, totalDiff: 700, unassignedExpenses: 700, dayDifference: 0, noTill: null, z: { total: 46000 } });
    expect(end.tills.map((t: any) => [t.drawerId, t.name, t.totalDiff, t.share.total, t.carryOver])).toEqual([
      [drawerId, 'Ana kasa', 0, 38000, 10000], [g.till.id, 'Bahçe kasası', 0, 6000, 3500], [g.till.id, 'Bahçe kasası', 0, 2000, 3500]]);
    const [closing] = await k.rows('SELECT opening_float, counted_cash, carry_over FROM cash_closings WHERE branch_id = $1');
    // Bahçede bırakılan 3500 ikinci açılışta yeniden sayıldı, iki kez toplanmaz; iki kasada kalan para toplanır.
    expect(closing).toEqual({ opening_float: 13000, counted_cash: 50500, carry_over: 13500 });
    expect(closing.counted_cash - closing.opening_float).toBe((37000 - 10000) + (13500 - 3000) + (3500 - 3500));
    expect(await k.state()).toMatchObject({ closed: true, suggested: 10000 });
  });
});

describe('Kaldırılan kasa ve kasa sınırları', () => {
  let k: Till, g: Awaited<ReturnType<typeof garden>>;
  beforeAll(async () => { k = await tillKit('Kaldırılan kasa'); g = await garden(k); });
  afterAll(async () => k?.close());

  it('bir kasada bekleyen kart ötekinin sayımını durdurmaz; kaldırılan kasanın parasını ana kasa üstlenir', async () => {
    const { M, items, methods, kit, A, db } = k;
    const main = await k.open();
    const b = await g.at();
    const t = await k.ticketWith(b, [[items.cay, 1]]);
    await kit.cmd(b, t, { type: 'PAY', paymentMethodId: methods.card.id });
    await db.query(`UPDATE pos_ticket_payments SET status = 'PENDING' WHERE ticket_id = $1`, [t.id]).catch(() => undefined);
    const [{ status }] = await k.rows('SELECT y.status FROM pos_ticket_payments y JOIN pos_tickets t ON t.id = y.ticket_id WHERE t.branch_id = $1');
    if (status === 'PENDING') {
      expect((await k.state()).tillControl.pending).toBe(0);
      expect((await b.get('/pos/day-end').expect(200)).body.tillControl.pending).toBe(1);
      await db.query(`UPDATE pos_ticket_payments SET status = 'SUCCESS' WHERE ticket_id = $1`, [t.id]);
    }
    await k.count(main.id, { endDay: false });
    await kit.api(A).delete(g.url + '/' + g.till.id).expect(200);
    expect(await k.finish({}, 409)).toMatchObject({ code: 'UNCOUNTED_PAYMENTS', tills: [{ drawerId: k.drawerId, name: 'Ana kasa', count: 1, amount: 2000 }] });
    const again = await k.open();
    const end = await k.count(again.id, { banks: [{ name: 'Garanti', amount: 2000 }] });
    expect(end).toMatchObject({ dayEnded: true, totalDiff: 0, z: { total: 2000 } });
    expect((await M().get('/pos/day-end').expect(200)).body.multi).toBe(false);
  });
});

describe('Kesintide alınan para', () => {
  let k: Till, g: Awaited<ReturnType<typeof garden>>;
  beforeAll(async () => { k = await tillKit('Kesintide iki kasa'); g = await garden(k); });
  afterAll(async () => k?.close());

  it('kasa kapanışında yalnız o kasanın çevrimdışı ödemesi ve farkı görünür; şube toplamı ayrı kalır', async () => {
    const { M, A, db, items } = k;
    await k.open();
    const b = await g.at();
    await g.open(b);
    await k.offlineSale(items.cay, 2000, new Date());
    const [{ terminal_id: mainDevice }] = await k.rows('SELECT terminal_id FROM pos_ticket_payments WHERE ticket_id IN (SELECT id FROM pos_tickets WHERE branch_id = $1)');
    const diff = (terminalId: string | null, amount: number, resolution: string) => db.query(`INSERT INTO pos_cash_diffs
      (id, account_id, business_id, branch_id, terminal_id, client_op_id, amount, resolution, reason, staff_name)
      VALUES (gen_random_uuid(), $1, $2, $3, $4, gen_random_uuid(), $5, $6, 'TICKET_CLOSED', 'Kasiyer')`, [A.accountId, A.businessId, A.branchId, terminalId, amount, resolution]);
    await diff(mainDevice, 300, 'KEPT');
    await diff(null, 40, 'KEPT');
    await diff(g.device.id, 500, 'REFUNDED');

    const none = { count: 0, amount: 0 };
    const main = (await M().get('/pos/day-end').expect(200)).body;
    const garden_ = (await b.get('/pos/day-end').expect(200)).body;
    expect(main.tillControl.offline).toEqual({ queues: [], payments: { count: 1, amount: 2000 }, unmatched: none, diffs: { count: 2, kept: 340, refunded: 0 } });
    expect(garden_.tillControl.offline).toEqual({ queues: [], payments: none, unmatched: none, diffs: { count: 1, kept: 0, refunded: 500 } });
    for (const s of [main, garden_]) expect(s.control.offline).toMatchObject({ payments: { count: 1, amount: 2000 }, diffs: { count: 3, kept: 340, refunded: 500 } });
  });
});

describe('Kurye nakdi', () => {
  it('teslimatı başka kasa yazmışsa vardiya bitince para teslim alan kasaya geçer', async () => {
    const app = await createTestApp();
    try {
      const a = await deliveryKit(app, 'Kurye iki kasa');
      const second = (await a.kit.invite('Şube Müdürü', [{ branchId: a.branchId }], 'İkinci Kurye')).membershipId;
      await a.save('/settings', { ...defaults.branch, assign: true, couriers: [a.membershipId, second] });
      const where = await a.address();
      const till = (await a.api.post(`/pos-admin/drawers/${a.branchId}/tills`).send({ name: 'Paket kasası' }).expect(201)).body;
      const device = await a.kit.pairedTerminal(a.owner, a.branchId, 'Paket');
      await a.api.patch('/pos/terminals/' + device.id).send({ drawerId: till.id }).expect(200);
      const t2 = a.kit.terminal(device.deviceToken, await a.kit.login(device.deviceToken, a.membershipId, '8642'));

      const shift = (await a.post('/shift/open', { membershipId: a.membershipId })).body.id;
      const { id } = (await a.post('/orders', a.order({ ...where, orderType: 'DELIVERY' }))).body;
      await a.act(id, 'approve', { minutes: 15 });
      for (const [step, extra] of [['prepared', {}], ['call', { shiftId: shift }], ['handover', {}], ['deliver', {}]] as const) await a.act(id, step, extra);
      const main = (await a.t.get('/pos/day-end').expect(200)).body;
      const end = { sessionId: main.session.id, cash: 0, banks: [], mobile: 0, carryOver: 0, endDay: false };
      expect(main.tillControl.couriers).toBe(1);
      expect((await a.t.post(`/pos/drawers/${main.id}/close`).send(end).expect(409)).body.code).toBe('COURIER_CASH_PENDING');

      const finish = (status: number) => t2.post(a.root + '/shift/close').send({ membershipId: a.membershipId }).expect(status);
      expect((await finish(409)).body.code).toBe('TRANSFER_TARGET_CLOSED');
      await t2.post(`/pos/drawers/${till.id}/open`).send({ opening: 0 }).expect(200);
      expect((await finish(201)).body.receivedBy).toEqual({ drawerId: till.id, name: 'Paket kasası', cash: 10000 });
      const paket = (await t2.get('/pos/day-end').expect(200)).body;
      expect((await t2.post(`/pos/drawers/${till.id}/spot-counts`).send({ clientRequestId: randomUUID(), sessionId: paket.session.id, cash: 10000 }).expect(200)).body).toMatchObject({ expected: 10000, diff: 0, courierOutside: 0 });
      expect((await a.t.post(`/pos/drawers/${main.id}/close`).send(end).expect(200)).body).toMatchObject({ diff: zero, share: { total: 0 } });
      expect(paket.timeline).toContainEqual(expect.objectContaining({ kind: 'COURIER', amount: 10000 }));
    } finally { await app.close(); }
  });
});

describe('İki kasanın küpür dökümü', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('Küpür dökümü'); });
  afterAll(async () => k?.close());

  it('ikisi de küpürle sayılınca gün kapanışına toplam döküm yazılır', async () => {
    const g = await garden(k);
    const b = await g.at();
    const main = await k.open(50000), side = await g.open(b, 30000);
    await g.close(b, side.id, { cash: undefined, denominations: [{ value: 20000, count: 1 }, { value: 10000, count: 1 }], endDay: false });
    const end = await k.count(main.id, { cash: undefined, denominations: [{ value: 20000, count: 2 }, { value: 5000, count: 2 }] });
    const sum = [{ value: 20000, count: 3 }, { value: 10000, count: 1 }, { value: 5000, count: 2 }];
    expect(end).toMatchObject({ dayEnded: true, cash: 80000, totalDiff: 0, denominations: sum });
    expect(await k.rows('SELECT counted_cash, denominations FROM cash_closings WHERE branch_id = $1')).toEqual([{ counted_cash: 80000, denominations: sum }]);
  });
});
