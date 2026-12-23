import { randomUUID } from 'node:crypto';
import { PrismaService } from '../src/db/prisma.service';
import { setBusinessModel, signup } from './helpers';
import { istDay } from './pos5-kit';
import { Till, tillKit } from './pos-kasa-gun-kit';

jest.setTimeout(180000);

const zero = { cash: 0, card: 0, mobile: 0 };

describe('Kasa sayılır, gün sürer', () => {
  let k: Till, first: any, second: any, paid: any, table: any, expense: string;
  beforeAll(async () => { k = await tillKit('Erken sayılan kasa', ['FINANCE']); });
  afterAll(async () => k?.close());

  it('yalnız kasa sayılır: açık adisyon durdurmaz, finans kapanışı ve Z oluşmaz', async () => {
    const { M, A, kit, items, methods, open, pay, sell, count, state, rows } = k;
    first = await open(10000);
    expect(first).toMatchObject({ part: 1, opening: 10000 });
    paid = await pay(await k.ticketWith(M(), [[items.kebap, 1], [items.cay, 1]]), methods.cash);
    await sell(items.tatli, methods.card);
    await k.panelPay();
    const categoryId = (await state()).categories[0].id;
    expense = (await kit.api(A).post('/finance/expenses').send({ branchId: A.branchId, categoryId, businessDate: istDay(), amount: 700, paymentMethod: 'CASH_REGISTER' }).expect(201)).body.id;
    table = await pay(await k.ticketWith(M(), [[items.cay, 1]]), methods.cash, { mode: 'AMOUNT', amount: 500 });

    const input = { cash: 41500, banks: [{ name: 'Garanti', amount: 10000 }], carryOver: 5000, endDay: false };
    expect((await count(first.id, input, 422)).code).toBe('REASON_REQUIRED');
    expect((await count(randomUUID(), { ...input, reason: 'Eksik' }, 404)).message).toBeTruthy();
    const closed = await count(first.id, { ...input, reason: 'Eksik', print: true });
    expect(closed).toEqual({
      dayEnded: false, sessionId: first.id, drawer: { id: k.drawerId, name: 'Ana kasa' }, cash: 41500, banks: [{ name: 'Garanti', amount: 10000 }], card: 10000, mobile: 0,
      denominations: [], diff: { cash: -300, card: 0, mobile: 0 }, totalDiff: -300, note: 'Eksik',
      // Panelden alınan kart bu kasaya girmedi, panelden girilen gider bu kasadan düştü.
      system: { cash: 41800, card: 10000, mobile: 0, cashPayout: 0, expenses: 700, flow: 0, collections: 0, courier: 0, refund: 0 },
      share: { total: 42500, cash: 32500, card: 10000, mobile: 0, other: 0, refund: 0, currencyTotals: [] }, job: null,
      paymentBreakdown: { currency: 'TRY', rows: [{ kind: 'CASH', name: 'Nakit', gross: 32500, refunded: 0 }, { kind: 'CARD', name: expect.any(String), gross: 10000, refunded: 0 }] },
    });
    expect(await rows('SELECT 1 FROM cash_closings WHERE branch_id = $1')).toEqual([]);
    expect(await rows('SELECT 1 FROM pos_day_closes WHERE branch_id = $1')).toEqual([]);
    expect(await rows('SELECT 1 FROM pos_drawer_days WHERE branch_id = $1')).toEqual([]);
    const [{ snapshot }] = await rows('SELECT snapshot FROM pos_drawer_sessions WHERE branch_id = $1');
    expect(snapshot).not.toHaveProperty('dayCloseId');
    const s = await state();
    expect(s).toMatchObject({ session: null, closed: false, suggested: 5000, part: 1, canFinishDay: true, finishBlock: 'OPEN_TICKETS', unfinishedDays: [],
      drawer: { id: k.drawerId, name: 'Ana kasa', main: true }, tills: [{ id: k.drawerId, name: 'Ana kasa', main: true, countedToday: 1, session: null }] });
    expect(s.timeline.map((r: any) => [r.kind, r.amount])).toContainEqual(['TILL_CLOSE', 41500]);
    expect((await kit.api(A).get('/pos-admin/drawers').expect(200)).body[0]).toMatchObject({ diff: -300, alerts: expect.arrayContaining(['POS_CASH_DIFF']) });
  });

  it('sayılan kasanın ödemesi ve gideri değişmez; gün bitmeden finans, şube ve modül kapanmaz', async () => {
    const { M, A, kit, methods, finish, state } = k;
    const panel = kit.api(A);
    const paymentId = table.payments[0].id;
    // Cihazdan geçmeyen yemek kartı: yöntem düzeltme kuralı kasaya kadar gelir.
    await k.db.query(`UPDATE pos_payment_methods SET terminal_type = 'NONE', allow_close_without_integration = true WHERE id = $1`, [methods.meal.id]);
    expect(await kit.cmd(M(), table, { type: 'PAYMENT_VOID', paymentId, reason: 'Yanlış yöntem' }, 409))
      .toMatchObject({ code: 'TILL_CLOSED', message: 'Bu ödemenin kasası sayılıp kapandı. Ödemeyi silmek yerine iade yapın.' });
    expect((await kit.cmd(M(), table, { type: 'PAYMENT_EDIT', paymentId, paymentMethodId: methods.meal.id, externalCardConfirmed: true }, 409)).code).toBe('TILL_CLOSED');
    expect((await kit.cmd(M(), table, { type: 'PAY', paymentMethodId: methods.cash.id }, 409)).code).toBe('DRAWER_REQUIRED');
    expect((await panel.patch('/finance/expenses/' + expense).send({ amount: 800 }).expect(409)).body).toMatchObject({ code: 'TILL_CLOSED', message: 'Bu giderin kasası sayılıp kapandı. Gider artık değiştirilemez.' });
    await panel.delete('/finance/expenses/' + expense).expect(409);
    await panel.patch('/finance/expenses/' + expense).send({ description: 'Pazar' }).expect(200);

    const closing = await panel.put('/finance/closings').send({ branchId: A.branchId, businessDate: istDay(), openingFloat: 0, countedCash: 0, carryOver: 0, lines: [] }).expect(409);
    expect(closing.body.message).toBe('Önce açık adisyonları kapatın.');
    expect((await finish({}, 409)).code).toBe('OPEN_TICKETS');
    // Kasa kapalıyken alınan kart kaybolmaz.
    table = await k.pay(table, methods.card);
    expect(table.status).toBe('PAID');
    expect((await panel.put('/finance/closings').send({ branchId: A.branchId, businessDate: istDay(), openingFloat: 0, countedCash: 0, carryOver: 0, lines: [] }).expect(409)).body.message)
      .toBe('Önce satış ekranında gün sonunu alın.');
    expect(await finish({}, 409)).toMatchObject({ code: 'UNCOUNTED_PAYMENTS', message: 'Ana kasa kapalıyken 1 ödeme alındı. Kasayı açıp sayın.',
      tills: [{ drawerId: k.drawerId, name: 'Ana kasa', count: 1, amount: 1500 }] });
    expect(await state()).toMatchObject({ canFinishDay: true, finishBlock: 'UNCOUNTED_PAYMENTS' });

    const message = 'Kasa sayıldı ama gün sonu alınmadı. Önce satış ekranında gün sonunu alın.';
    expect((await panel.put('/modules/POS').send({ enabled: false }).expect(409)).body.message).toBe(message);
    await setBusinessModel(A.accountId, 'MULTI_BRANCH');
    const url = '/modules/branches/' + A.branchId + '/policy';
    const { revision } = (await panel.get(url).expect(200)).body;
    expect((await panel.put(url).send({ revision, blocked: ['POS'] }).expect(409)).body.message).toBe(message);
    const preview = (await panel.post('/modules/branch-batches/preview').send({ key: 'POS', blocked: true, branchIds: [A.branchId] }).expect(r => expect(r.status).toBeLessThan(300))).body;
    expect(JSON.stringify(preview)).toMatch(/"issue":"[^"]+"/);
    expect((await panel.get('/pos-admin/mobile/notices').expect(200)).body).toMatchObject({ sessions: [], unfinishedDays: [{ branchId: A.branchId, businessDate: istDay() }] });
  });

  it('aynı kasa aynı gün yeniden açılır; geç gelen çevrimdışı nakit ve iade açık olan açılışa yazılır', async () => {
    const { M, A, kit, items, open, state, sell, payment, drawerId } = k;
    second = await open(4000);
    expect(await open(0, 409)).toMatchObject({ code: 'ALREADY_OPEN', message: 'Şubede açık bir kasa var.', cashier: 'Mine Müdür' });
    expect(await state()).toMatchObject({ session: { id: second.id, part: 1 }, finishBlock: 'TILLS_OPEN', canFinishDay: false });
    expect(await k.finish({}, 409)).toMatchObject({ code: 'TILLS_OPEN', message: 'Önce diğer kasaları kapatın: Ana kasa (Mine Müdür).', tills: [{ drawerId, name: 'Ana kasa', cashier: 'Mine Müdür' }] });
    const tea = paid.lines.find((l: any) => l.menuItemId === items.cay);
    paid = (await kit.cmd(M(), paid, { type: 'REFUND', lines: [{ lineId: tea.id }], reason: 'Ürün hatalı' })).ticket;
    const sold = await sell(items.tatli);
    expect(await payment(sold.id)).toMatchObject({ drawer_id: drawerId, drawer_session_id: second.id, terminal_id: expect.any(String) });
    const late = await k.offlineSale(items.cay, 2000, new Date(Date.now() - 10 * 60_000));
    expect(late.results.map(r => r.status)).toEqual(['ok', 'ok', 'ok']);
    expect((await payment(late.id)).drawer_session_id).toBe(second.id);
    expect((await state()).tillControl).toEqual({ pending: 0, pendingVoid: 0, couriers: 0, offline: { queues: [] }, lateOffline: { count: 1, cash: 2000 } });
    const categoryId = (await state()).categories[0].id;
    await M().post(`/pos/drawers/${drawerId}/expenses`).send({ description: 'Sarf', categoryId, amount: 200 }).expect(200);
    expect((await M().post(`/pos/drawers/${drawerId}/spot-counts`).send({ clientRequestId: randomUUID(), sessionId: (await state()).session.id, cash: 13800 }).expect(200)).body).toMatchObject({ expected: 13800, diff: 0 });
    expect((await kit.api(A).get('/pos-admin/drawers').expect(200)).body[0].diff).toBe(-300);
  });

  it('gün sonu iki sayımı birleştirir: paylar fiş toplamına, finans kapanışı sayımlara eşittir', async () => {
    const { M, A, kit, count, finish, open, rows, state, drawerId } = k;
    const end = await count(second.id, { cash: 13800, banks: [{ name: 'GARANTİ', amount: 1500 }], carryOver: 6000 });
    const noTill = { count: 1, card: 2000, mobile: 0, share: { total: 2000, cash: 0, card: 2000, mobile: 0, other: 0, refund: 0, currencyTotals: [] } };
    expect(end).toMatchObject({
      dayEnded: true, part: 1, cash: 50300, card: 13500, mobile: 0, banks: [{ name: 'Garanti', amount: 11500 }], denominations: [], diff: { cash: -300, card: 0, mobile: 0 }, totalDiff: -300, note: 'Eksik',
      system: { cash: 50600, card: 13500, mobile: 0, cashPayout: 0, expenses: 900, flow: 0, collections: 0, courier: 0, refund: 2000 },
      z: { total: 56000 }, unassignedExpenses: 0, noTill, dayDifference: 0,
      tills: [{ drawerId, name: 'Ana kasa', sessionId: first.id, cashier: 'Mine Müdür', opening: 10000, cash: 41500, carryOver: 5000, diff: { ...zero, cash: -300 }, totalDiff: -300, share: { total: 42500 } },
        { sessionId: second.id, opening: 4000, cash: 13800, carryOver: 6000, diff: zero, totalDiff: 0, share: { total: 11500, cash: 10000, card: 1500, refund: 2000 } }],
    });
    expect(end).not.toHaveProperty('lateRefunds');
    const [closing] = await rows('SELECT * FROM cash_closings WHERE branch_id = $1');
    expect(closing).toMatchObject({ opening_float: 9000, counted_cash: 50300, carry_over: 6000, cash_expenses: 900, denominations: [], status: 'SUBMITTED' });
    expect(closing.counted_cash - closing.opening_float).toBe(41500 - 10000 + 13800 - 4000);
    expect(closing.system_snapshot).toMatchObject({ tills: [{ sessionId: first.id }, { sessionId: second.id }], unassignedExpenses: 0, noTill, dayCloseId: end.z.id });
    const form = (await kit.api(A).get('/finance/closings/form').query({ branchId: A.branchId, businessDate: istDay() }).expect(200)).body.closing;
    expect(form.totalDiff).toBe(-300);
    expect(form.lines.find((l: any) => l.kind === 'CARD')).toMatchObject({ declared: 13500, system: 13500, diff: 0 });

    const sessions = await rows('SELECT snapshot FROM pos_drawer_sessions WHERE branch_id = $1');
    expect(sessions.map(s => s.snapshot.dayCloseId)).toEqual([end.z.id, end.z.id]);
    expect(await rows('SELECT part, closed_by, day_close_id, cash_closing_id, reopened_at, snapshot FROM pos_drawer_days WHERE branch_id = $1')).toEqual([
      { part: 1, closed_by: 'Mine Müdür', day_close_id: end.z.id, cash_closing_id: end.closingId, reopened_at: null, snapshot: expect.objectContaining({ receiptTotal: 56000, receipts: 6, dayDifference: 0, from: expect.any(String) }) }]);
    expect(await state()).toMatchObject({ closed: true, finishBlock: 'DAY_CLOSED', canFinishDay: false, unfinishedDays: [], fiscalZ: { status: 'NOT_CONFIGURED' } });

    // Kapanan gün: önce gün kuralı konuşur.
    expect((await finish({}, 409)).code).toBe('DAY_CLOSED');
    expect((await open(0, 409)).code).toBe('DAY_CLOSED');
    expect((await kit.cmd(M(), paid, { type: 'REFUND', reason: 'Ürün hatalı' }, 409)).code).toBe('DAY_CLOSED');
    await kit.api(A).put('/modules/POS').send({ enabled: false }).expect(200);
    await kit.api(A).put('/modules/POS').send({ enabled: true }).expect(200);
  });

  it('ÖKC Z\'si sonradan alınınca günün bütün sayımlarına yazılır', async () => {
    const { A, kit, rows } = k;
    const url = '/pos/fiscal/' + A.branchId;
    await kit.api(A).put(url + '/device').send({ name: 'Deneme ÖKC', brand: 'Beko', deviceModel: 'Deneme', serial: 'TEST-S', registration: 'TEST-R', connection: 'CLOUD', protocol: 'GMP-3', mode: 'OK', pin: '8642' }).expect(200);
    await kit.api(A).put(url + '/config').send({ integration: 'AUTO', fiscalOnSend: 'skip', profiles: [], threshold: 0, accounting: 'NONE', mappings: [] }).expect(200);
    const z = (await kit.api(A).post(`/pos-admin/drawers/${A.branchId}/sessions/${first.id}/z`).expect(200)).body;
    const sessions = await rows('SELECT snapshot FROM pos_drawer_sessions WHERE branch_id = $1');
    expect(sessions.map(s => s.snapshot.fiscalZ)).toEqual([z, z]);
    expect(sessions.every(s => s.snapshot.totalDiff !== undefined && s.snapshot.system)).toBe(true);
  });
});

describe('Gün sonunu sayımdan sonra almak', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('Sonradan biten gün', ['FINANCE']); });
  afterAll(async () => k?.close());

  it('sayılmış kasa yokken ve bozuk tarihte gün bitmez', async () => {
    expect(await k.finish({}, 409)).toMatchObject({ code: 'NO_SESSION', message: 'Bu gün için sayılmış kasa yok.' });
    expect((await k.state()).finishBlock).toBe('NO_SESSION');
    for (const businessDate of ['dün', '2026-02-31', '2026-13-01']) await k.finish({ businessDate }, 400);
  });

  it('kasada aranmayan tahsilat ve sonradan girilen gider ayrı satırda gün toplamına katılır', async () => {
    const { A, kit, items, methods, open, sell, count, finish, panelPay, rows, state } = k;
    const s = await open(5000);
    await sell(items.kebap, methods.card);
    await count(s.id, { denominations: [{ value: 5000, count: 1 }], cash: undefined, banks: [{ name: 'Garanti', amount: 30000 }], carryOver: 5000, endDay: false });
    // Kasa kapalı: yemek kartı ve panel ödemesi sayım istemez.
    await sell(items.tatli, methods.meal, { externalCardConfirmed: true, amount: 10000 });
    await panelPay();
    const categoryId = (await state()).categories[0].id;
    await kit.api(A).post('/finance/expenses').send({ branchId: A.branchId, categoryId, businessDate: istDay(), amount: 400, paymentMethod: 'CASH_REGISTER' }).expect(201);
    expect((await state()).finishBlock).toBeNull();
    const end = await finish();
    expect(end).toMatchObject({ dayEnded: true, cash: 5000, card: 32000, denominations: [{ value: 5000, count: 1 }], diff: { cash: 400, card: 0, mobile: 0 }, totalDiff: 400,
      system: { cash: 4600, card: 32000, expenses: 400 }, unassignedExpenses: 400, noTill: { count: 2, card: 2000, mobile: 0, share: { total: 12000, card: 2000, other: 10000 } },
      dayDifference: 0, z: { total: 42000 }, tills: [{ sessionId: s.id, share: { total: 30000 } }] });
    const lines = await rows('SELECT l.kind, l.declared_amount FROM cash_closing_lines l JOIN cash_closings c ON c.id = l.closing_id WHERE c.branch_id = $1 AND l.declared_amount > 0 ORDER BY l.kind::text');
    expect(lines).toEqual([{ kind: 'CARD', declared_amount: 32000 }, { kind: 'MEAL_CARD', declared_amount: 10000 }]);
    // Gün sonu personelin oturumunu bitirmez, ikinci istek aynı günü yeniden kapatmaz.
    expect((await finish({}, 409)).code).toBe('DAY_CLOSED');
  });
});

describe('Unutulan gün', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('Dünkü kasa'); });
  afterAll(async () => k?.close());

  it('dün sayılan kasa bugün açılır, dünün gün sonu ayrıca alınır', async () => {
    const { items, methods, open, sell, count, finish, state, dayBack, rows } = k;
    const old = await open(1000);
    await sell(items.tatli);
    await count(old.id, { cash: 11000, carryOver: 3000, endDay: false });
    // Kasa kapalıyken alınan kart: dünün kasası artık açılamaz, satır kasaya sayılmadan gün toplamına girer.
    await sell(items.cay, methods.card);
    expect((await finish({}, 409)).code).toBe('UNCOUNTED_PAYMENTS');
    await dayBack();
    expect(await state()).toMatchObject({ day: istDay(), closed: false, suggested: 3000, canFinishDay: false, finishBlock: 'NO_SESSION', unfinishedDays: [istDay(1)] });
    const s = await open(3000);
    await sell(items.kebap);
    expect(await state()).toMatchObject({ session: { id: s.id }, unfinishedDays: [istDay(1)] });
    expect((await finish({}, 409)).code).toBe('TILLS_OPEN');
    const end = await finish({ businessDate: istDay(1) });
    expect(end).toMatchObject({ cash: 11000, card: 2000, totalDiff: 0, z: { total: 12000 }, noTill: { count: 1, card: 2000 }, dayDifference: 0, tills: [{ sessionId: old.id }] });
    expect(await rows('SELECT business_date::text AS day FROM pos_drawer_days WHERE branch_id = $1')).toEqual([{ day: istDay(1) }]);
    expect((await state()).unfinishedDays).toEqual([]);
    expect((await finish({ businessDate: istDay(1) }, 409)).code).toBe('DAY_CLOSED');
    // Bugünün satışı sürer; bugün tek sayımlıdır ve bugünkü hesapla kapanır.
    await sell(items.cay);
    expect(await count(s.id, { cash: 35000 })).toMatchObject({ dayEnded: true, cash: 35000, totalDiff: 0, z: { total: 32000 }, dayDifference: 0, noTill: null });
  });
});

describe('Yetki ve personel girişi', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('Yetkili kasa'); });
  afterAll(async () => k?.close());

  it('kasayı kapatma ve günü bitirme yetkisi kişiye ve cihaza göre ayrı gelir', async () => {
    const { M, W, A, kit, db, open, state } = k;
    const seen = async (who: () => any) => { const { canCloseTill, canFinalizeDay } = (await who().get('/pos/day-end').expect(200)).body; return { canCloseTill, canFinalizeDay }; };
    expect(await seen(M)).toEqual({ canCloseTill: false, canFinalizeDay: true });
    const s = await open(0);
    expect(await seen(M)).toEqual({ canCloseTill: true, canFinalizeDay: true });
    // Ali ödeme alır ama kasa Mine'nin: sunucu kapatmayı da reddeder.
    expect(await seen(W)).toEqual({ canCloseTill: false, canFinalizeDay: true });
    await W().post(`/pos/drawers/${k.drawerId}/close`).send({ sessionId: s.id, cash: 0, banks: [], mobile: 0, carryOver: 0, endDay: false }).expect(403);

    const profile = (await kit.api(A).post('/pos/terminal-profiles').send({ businessId: A.businessId, name: 'Sipariş', role: 'ORDER' }).expect(201)).body.id;
    await db.query('UPDATE pos_terminals SET profile_id = $2 WHERE branch_id = $1', [A.branchId, profile]);
    expect(await seen(M)).toEqual({ canCloseTill: false, canFinalizeDay: false });
    await db.query('UPDATE pos_terminals SET profile_id = NULL WHERE branch_id = $1', [A.branchId]);

    // Yalnız rapor gören kişi ekranı açar, kasayı kapatamaz, günü bitiremez.
    const override = `/members/${k.manager.membershipId}/permission-overrides/POS_TAKE_PAYMENT`;
    await kit.api(A).put(override).send({ effect: 'REVOKE', scope: 'BRANCH', note: 'Yalnız rapor' }).expect(200);
    await k.login();
    expect(await state()).toMatchObject({ canReport: true, canCloseTill: false, canFinalizeDay: false, session: { id: s.id } });
    await k.count(s.id, { endDay: false }, 403);
    await k.finish({}, 403);
    await kit.api(A).delete(override).expect(r => expect(r.status).toBeLessThan(300));
    await k.login();
    await k.count(s.id, { endDay: false });
  });

  it('bugün bitince cihazdaki bütün girişler biter; unutulan gün bitince bugünün kasiyeri çalışır', async () => {
    const { open, sell, count, finish, dayBack, items, state } = k;
    await dayBack();
    const s = await open(0);
    const before = [k.M(), k.W()];
    await finish({ businessDate: istDay(1) });
    for (const staff of before) await staff.get('/pos/day-end').expect(200);
    await sell(items.cay);
    expect(await state()).toMatchObject({ session: { id: s.id }, canCloseTill: true });

    await count(s.id, { cash: 2000, endDay: false });
    const signedIn = [k.M(), k.W()];
    await k.M().post('/pos/day-end/finish').send({ businessDate: istDay() }).expect(200);
    for (const staff of signedIn) await staff.get('/pos/day-end').expect(401);
    await k.login();
    expect(await state()).toMatchObject({ closed: true });
  });
});

describe('Unutulan kasa', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('Dünden açık kasa'); });
  afterAll(async () => k?.close());

  it('dünden açık kalan kasa kendi gününe sayılır; önce açık kasa engeli görünür', async () => {
    const { items, open, sell, count, finish, dayBack } = k;
    const s = await open(0);
    await sell(items.cay);
    await dayBack();
    expect(await finish({ businessDate: istDay(1) }, 409)).toMatchObject({ code: 'TILLS_OPEN', tills: [{ cashier: 'Mine Müdür' }] });
    expect(await count(s.id, { cash: 2000, endDay: false })).toMatchObject({ dayEnded: false, totalDiff: 0 });
    expect(await finish({ businessDate: istDay(1) })).toMatchObject({ dayEnded: true, cash: 2000, z: { total: 2000 } });
  });
});

describe('Farklı para birimleri', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('İki birimli gün'); });
  afterAll(async () => k?.close());

  it('farklı birimlerin payı toplanmaz, çekmecedeki nakit bugünkü kuralla sayılır', async () => {
    const { db, items, methods, open, sell, count, finish } = k;
    const s = await open(0);
    const euro = await sell(items.tatli);
    await sell(items.cay);
    await db.query(`UPDATE sales SET currency = 'EUR' WHERE external_id = $1`, [euro.id]);
    const only = await count(s.id, { cash: 12000, endDay: false });
    const mixed = { total: null, cash: null, card: null, mobile: null, other: null, refund: null };
    expect(only).toMatchObject({ system: { cash: 12000 }, totalDiff: 0, share: { ...mixed, currencyTotals: [{ currency: 'EUR', total: 10000 }, { currency: 'TRY', total: 2000 }] } });
    const a = await sell(items.tatli, methods.card);
    await sell(items.cay, methods.card);
    await db.query(`UPDATE sales SET currency = 'EUR' WHERE external_id = $1`, [a.id]);
    expect(await finish({}, 409)).toMatchObject({ code: 'UNCOUNTED_PAYMENTS', tills: [{ count: 2, amount: null, currencyTotals: [{ currency: 'EUR', total: 10000 }, { currency: 'TRY', total: 2000 }] }] });
    const next = await open(0);
    const end = await count(next.id, { banks: [{ name: 'Garanti', amount: 12000 }] });
    expect(end).toMatchObject({ dayEnded: true, dayDifference: null, tills: [{ share: mixed }, { share: mixed }] });
  });
});

describe('Kapandıktan sonra kesinleşen cihaz iadesi', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('Geç iade'); });
  afterAll(async () => { jest.restoreAllMocks(); await k?.close(); });

  it('bekleyen iade kasa sayımını durdurur, onaylanınca açık olan açılışa yazılır', async () => {
    const { M, db, fake, kit, items, methods, open, sell, rows, count } = k;
    const s = await open(0);
    const t = await sell(items.tatli, methods.card);
    const real = fake.refund.bind(fake);
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    let asked!: () => void;
    const started = new Promise<void>(r => { asked = r; });
    jest.spyOn(fake, 'refund').mockImplementationOnce(async (...a) => { asked(); await gate; return real(...a); });
    const pending = kit.cmd(M(), t, { type: 'REFUND', reason: 'Hatalı tahsilat' });
    await started;
    expect((await rows('SELECT drawer_session_id FROM pos_refunds WHERE branch_id = $1'))[0].drawer_session_id).toBeNull();
    expect((await count(s.id, { endDay: false }, 409)).code).toBe('PENDING_PAYMENTS');
    release();
    expect((await pending).ticket.refundedTotal).toBe(10000);
    expect((await rows('SELECT drawer_session_id, drawer_id FROM pos_refunds WHERE branch_id = $1'))[0]).toEqual({ drawer_session_id: s.id, drawer_id: k.drawerId });

    // Banka, gün kapandıktan sonra onaylar: para geri gitti, kayıt durmaz ve sıradaki sayıma geç iade olarak yazılır.
    const other = await sell(items.tatli, methods.card);
    let releaseLate!: () => void, lateAsked!: () => void;
    const lateGate = new Promise<void>(r => { releaseLate = r; }), lateStarted = new Promise<void>(r => { lateAsked = r; });
    jest.spyOn(fake, 'refund').mockImplementationOnce(async (...a) => { lateAsked(); await lateGate; return real(...a); });
    const late = kit.cmd(M(), other, { type: 'REFUND', reason: 'Hatalı tahsilat' });
    await lateStarted;
    await db.query(`UPDATE pos_drawer_sessions SET closed_at = now(), closed_by = 'Mine Müdür' WHERE id = $1`, [s.id]);
    await db.query(`INSERT INTO pos_drawer_days(id, account_id, branch_id, business_date, closed_at, closed_by) VALUES (gen_random_uuid(), $1, $2, $3, now(), 'Mine Müdür')`, [k.A.accountId, k.A.branchId, istDay()]);
    releaseLate();
    expect((await late).ticket.refundedTotal).toBe(10000);
    const waiting = async () => rows('SELECT id, drawer_session_id FROM pos_refunds WHERE branch_id = $1 AND ticket_id = $2', [other.id]);
    expect((await waiting())[0].drawer_session_id).toBeNull();
    await k.dayBack();
    const next = await open(0);
    await sell(items.kebap, methods.card);
    const end = await count(next.id, { banks: [{ name: 'Garanti', amount: 20000 }] });
    expect(end).toMatchObject({ totalDiff: 0, system: { card: 20000, refund: 10000 }, lateRefunds: { count: 1, amount: 10000 }, z: { total: 30000 }, dayDifference: 10000, tills: [{ share: { total: 20000 } }] });
    expect((await waiting())[0].drawer_session_id).toBe(next.id);
  });
});

describe('Kayıtların korunması', () => {
  let k: Till, other: Awaited<ReturnType<typeof signup>>;
  beforeAll(async () => { k = await tillKit('Korunan kasa'); other = await signup(k.app, 'Komşu işletme'); });
  afterAll(async () => k?.close());

  it('kasa kapalıyken yapılan iade sonraki sayıma yazılır, tamamlanan iadenin parası değişmez', async () => {
    const { M, db, kit, items, methods, open, sell, count, rows } = k;
    const a = await open(0);
    const t = await sell(items.tatli, methods.card);
    await count(a.id, { banks: [{ name: 'Garanti', amount: 10000 }], endDay: false });
    await kit.cmd(M(), t, { type: 'REFUND', reason: 'Hatalı tahsilat' });
    const refund = async () => (await rows('SELECT * FROM pos_refunds WHERE branch_id = $1'))[0];
    expect(await refund()).toMatchObject({ drawer_session_id: null, sale_id: expect.any(String) });
    expect(await k.finish({}, 409)).toMatchObject({ code: 'UNCOUNTED_PAYMENTS', tills: [{ count: 1, amount: -10000 }] });
    const b = await open(0);
    await sell(items.kebap, methods.card);
    const end = await count(b.id, { banks: [{ name: 'Garanti', amount: 20000 }] });
    expect(end).toMatchObject({ dayEnded: true, card: 30000, totalDiff: 0, z: { total: 30000 }, dayDifference: 0, tills: [{ share: { total: 10000 } }, { share: { total: 20000, refund: 10000 } }] });
    const { id } = await refund();
    expect((await refund()).drawer_session_id).toBe(b.id);
    const immutable = /değiştirilemez/;
    await expect(db.query('UPDATE pos_refunds SET amount = amount + 1 WHERE id = $1', [id])).rejects.toThrow(immutable);
    await expect(db.query(`UPDATE pos_refunds SET payments = '[]' WHERE id = $1`, [id])).rejects.toThrow(immutable);
    await expect(db.query('UPDATE pos_refunds SET drawer_session_id = $2 WHERE id = $1', [id, a.id])).rejects.toThrow(immutable);
  });

  it('komşu hesap gün satırını göremez, yazamaz; ödeme komşunun açılışına bağlanamaz', async () => {
    const { app, db, A, rows } = k;
    const prisma = app.get(PrismaService);
    expect(await prisma.run({ accountId: other.accountId }, tx => tx.$queryRaw`SELECT id FROM pos_drawer_days`)).toEqual([]);
    expect(await prisma.run({ accountId: other.accountId }, tx => tx.$executeRaw`UPDATE pos_drawer_days SET closed_by = 'x'`)).toBe(0);
    expect(await prisma.run({ accountId: A.accountId }, tx => tx.$queryRaw`SELECT id FROM pos_drawer_days`)).toHaveLength(1);
    await expect(prisma.run({ accountId: other.accountId }, tx => tx.$executeRaw`INSERT INTO pos_drawer_days(id, account_id, branch_id, business_date, closed_at, closed_by)
      VALUES (gen_random_uuid(), ${A.accountId}::uuid, ${A.branchId}::uuid, '2020-01-01', now(), 'x')`)).rejects.toThrow(/row-level security/);
    const [{ relrowsecurity, relforcerowsecurity }] = (await db.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'pos_drawer_days'::regclass`)).rows;
    expect([relrowsecurity, relforcerowsecurity]).toEqual([true, true]);
    await db.query(`INSERT INTO expense_categories(id, account_id, business_id, name, updated_at) VALUES (gen_random_uuid(), $1, $2, 'Komşu gideri', now())`, [other.accountId, other.businessId]);
    // Bileşik anahtar: başka hesabın açılış kimliği kabul edilmez.
    const [{ id }] = await rows('SELECT id FROM pos_drawer_sessions WHERE branch_id = $1 LIMIT 1');
    await expect(db.query(`INSERT INTO expenses(id, account_id, business_id, branch_id, category_id, business_date, amount, payment_method, created_by_id, created_by_name, updated_at, drawer_session_id)
      SELECT gen_random_uuid(), $1, $2, $3, c.id, '2020-01-01', 1, 'CASH_REGISTER', gen_random_uuid(), 'x', now(), $4 FROM expense_categories c WHERE c.account_id = $1 LIMIT 1`,
    [other.accountId, other.businessId, other.branchId, id])).rejects.toThrow(/foreign key/);
  });

  it('açılış silinince para kaydı kalır, yalnız bağı boşalır; hesap bütünüyle silinebilir', async () => {
    const { db, A, rows } = k;
    const [refund] = await rows('SELECT id, drawer_session_id FROM pos_refunds WHERE branch_id = $1');
    await db.query('DELETE FROM pos_drawer_sessions WHERE id = $1', [refund.drawer_session_id]);
    expect((await rows('SELECT account_id, drawer_session_id FROM pos_refunds WHERE branch_id = $1'))[0]).toEqual({ account_id: A.accountId, drawer_session_id: null });
    expect(await rows('SELECT DISTINCT y.account_id, y.drawer_session_id FROM pos_ticket_payments y JOIN pos_tickets t ON t.id = y.ticket_id WHERE t.branch_id = $1 AND y.drawer_session_id IS NULL')).toEqual([{ account_id: A.accountId, drawer_session_id: null }]);
    await db.query('DELETE FROM accounts WHERE id = $1', [A.accountId]);
    expect(await rows('SELECT 1 FROM pos_drawer_days WHERE branch_id = $1')).toEqual([]);
  });
});
