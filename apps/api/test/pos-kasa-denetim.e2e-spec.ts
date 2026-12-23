/** Kasa ve gün denetiminde bulunan hatalar ve o güne dek hiçbir testin yakalamadığı kurallar. */
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { PrismaService } from '../src/db/prisma.service';
import { tillWindow } from '../src/pos/drawer/sessions';
import { InvoiceEffects } from '../src/finance/invoice-effects';
import { defaults } from '../src/pos/delivery/settings';
import { seedMappings } from '../src/pos/sales-bridge';
import { testEnv } from './helpers';
import { istDay } from './pos5-kit';
import { Till, tillKit } from './pos-kasa-gun-kit';

jest.setTimeout(180000);

const TILL_CLOSED = { code: 'TILL_CLOSED', message: 'Bu giderin kasası sayılıp kapandı. Gider artık değiştirilemez.' };
const category = async (k: Till) => (await k.state()).categories[0].id as string;
const panelExpense = async (k: Till, amount: number, paymentMethod = 'CASH_REGISTER') => (await k.kit.api(k.A).post('/finance/expenses')
  .send({ branchId: k.A.branchId, categoryId: await category(k), businessDate: istDay(), amount, paymentMethod }).expect(201)).body.id as string;
/** Kart ve mobil ödeme cihaz istemesin: panelden alınabilir, yöntemi düzeltilebilir. */
const freeMethods = (k: Till) => k.db.query(`UPDATE pos_payment_methods SET terminal_type = 'NONE', allow_close_without_integration = true WHERE account_id = $1`, [k.A.accountId]);

describe('Sayılmış kasanın gideri', () => {
  let k: Till, session: any;
  beforeAll(async () => { k = await tillKit('Gideri korunan kasa', ['FINANCE']); });
  afterAll(async () => k?.close());

  it('sabit maliyet ödemesi, banka satırı ve fatura geri alınarak silinemez', async () => {
    const { A, app, db, kit, items, open, sell, count, finish, rows } = k;
    const panel = kit.api(A);
    session = await open(10000);
    await sell(items.kebap);
    const cost = (await panel.post('/finance/recurring-costs').send({ branchId: A.branchId, categoryId: await category(k), name: 'Ekmek', amount: 700, schedule: 'DAILY', startDate: istDay(), paymentMethod: 'CASH_REGISTER' }).expect(201)).body;
    const due = (await panel.get('/finance/recurring-costs/occurrences').query({ from: istDay(), to: istDay() }).expect(200)).body.items.find((o: any) => o.recurringCostId === cost.id || o.name === 'Ekmek');
    const reset = () => panel.post(`/finance/recurring-costs/occurrences/${due.id}/reset`);
    // Kasa açıkken geri alma serbesttir.
    await panel.post(`/finance/recurring-costs/occurrences/${due.id}/pay`).send({}).expect(200);
    await reset().expect(200);
    await panel.post(`/finance/recurring-costs/occurrences/${due.id}/pay`).send({}).expect(200);
    const bankExpense = await panelExpense(k, 200), invoiceExpense = await panelExpense(k, 100);
    expect(await count(session.id, { cash: 39000, endDay: false })).toMatchObject({ totalDiff: 0, system: { cash: 39000, expenses: 1000 } });

    expect((await reset().expect(409)).body).toMatchObject(TILL_CLOSED);
    const bank = (await panel.post('/finance/bank-accounts').send({ branchId: A.branchId, name: 'Hesap', openingBalance: 0, openingDate: istDay() }).expect(201)).body.id, line = randomUUID();
    await db.query(`INSERT INTO bank_statement_lines(id, account_id, business_id, bank_account_id, txn_date, description, amount, fingerprint, status, match_kind, expense_id, expense_created)
      VALUES ($1, $2, $3, $4, $5, 'Masraf', -200, 'x', 'MATCHED', 'EXPENSE', $6, true)`, [line, A.accountId, A.businessId, bank, istDay(), bankExpense]);
    expect((await panel.post(`/finance/bank-lines/${line}/unmatch`).send({ reason: 'Yanlış eşleme' }).expect(409)).body).toMatchObject(TILL_CLOSED);
    const invoiceId = randomUUID();
    await db.query('SET session_replication_role = replica');
    await db.query('UPDATE expenses SET invoice_id = $2 WHERE id = $1', [invoiceExpense, invoiceId]);
    await db.query('SET session_replication_role = DEFAULT');
    const revert = app.get(PrismaService).run({ accountId: A.accountId }, tx => app.get(InvoiceEffects, { strict: false }).onReverted(tx, { accountId: A.accountId, membershipId: null } as never, { id: invoiceId, accountId: A.accountId, kind: 'DISPATCH' } as never, 'Ayşe'));
    await expect(revert).rejects.toMatchObject({ response: TILL_CLOSED });

    // Kural veritabanındadır: denetimi unutan bir yol da kayıtlı farkı bozamaz.
    for (const change of [`deleted_at = now()`, `amount = amount + 1`, `payment_method = 'CARD'`, `business_date = business_date - 1`, `drawer_session_id = NULL`]) {
      await expect(db.query(`UPDATE expenses SET ${change} WHERE id = $1`, [bankExpense])).rejects.toThrow('POS8_EXPENSE_TILL_CLOSED');
    }
    await db.query(`UPDATE expenses SET description = 'Not' WHERE id = $1`, [bankExpense]);

    const end = await finish();
    expect(end).toMatchObject({ totalDiff: 0, unassignedExpenses: 0, system: { expenses: 1000 } });
    expect((await rows('SELECT cash_expenses FROM cash_closings WHERE branch_id = $1'))[0].cash_expenses).toBe(1000);
    expect((await rows('SELECT sum(amount)::int AS n FROM expenses WHERE branch_id = $1 AND deleted_at IS NULL'))[0].n).toBe(1000);
    // Gün kapandı: finans kapanışı onaylanana dek bugünkü kural geçerlidir.
    await reset().expect(200);
  });
});

describe('Giderin kasası', () => {
  let k: Till, gate: Client;
  beforeAll(async () => {
    k = await tillKit('Gideri taşınan kasa', ['FINANCE']);
    gate = new Client({ connectionString: testEnv().ownerUrl });
    await gate.connect();
  });
  afterAll(async () => { await gate?.end(); await k?.close(); });
  const waiting = async (pattern: string) => {
    for (let i = 0; i < 200; i++) {
      const { rows } = await k.db.query(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE $1`, [pattern]);
      if (rows.length) return true;
      await new Promise(r => setTimeout(r, 15));
    }
    return false;
  };

  it('günü ya da ödeme biçimi değişen gider eski açılışından ayrılır, taşındığı günün kasasından düşer', async () => {
    const { A, kit, open, count, finish, rows, dayBack } = k;
    const a = await open(1000);
    const [dated, moved, kept] = [await panelExpense(k, 100), await panelExpense(k, 200), await panelExpense(k, 300)];
    await count(a.id, { cash: 400, endDay: false });
    await finish();
    await dayBack();
    const b = await open(0);
    await kit.api(A).patch('/finance/expenses/' + dated).send({ businessDate: istDay() }).expect(200);
    await kit.api(A).patch('/finance/expenses/' + moved).send({ paymentMethod: 'CARD' }).expect(200);
    const list = await rows('SELECT id, drawer_session_id FROM expenses WHERE branch_id = $1');
    expect(Object.fromEntries(list.map(r => [r.id, r.drawer_session_id]))).toEqual({ [dated]: null, [moved]: null, [kept]: a.id });
    expect(await count(b.id, { cash: 0, reason: 'Eksik', endDay: false })).toMatchObject({ system: { cash: -100, expenses: 100 } });
  });

  it('başka açılışın gideri satış ekranından da değişmez', async () => {
    const { M, open, count, drawerId } = k;
    const till = `/pos/drawers/${drawerId}/expenses`;
    const a = await open(0);
    const categoryId = await category(k);
    const { id } = (await M().post(till).send({ description: 'Sarf', categoryId, amount: 300 }).expect(200)).body;
    await count(a.id, { cash: 0, reason: 'Eksik', endDay: false });
    const b = await open(0);
    expect((await M().post(till).send({ id, description: 'Sarf', categoryId, amount: 400, reason: 'Düzeltme' }).expect(409)).body).toMatchObject(TILL_CLOSED);
    expect((await M().post(till).send({ id, remove: true, reason: 'Düzeltme' }).expect(409)).body).toMatchObject(TILL_CLOSED);
    await count(b.id, { cash: 0, endDay: false });
  });

  it('sayım sürerken girilen gider bir kez düşer', async () => {
    const { A, db, open, count, rows, finish, kit } = k;
    const s = await open(1000);
    await panelExpense(k, 500);
    const categoryId = await category(k);
    // Sayım, giderleri açılışa bağladıktan hemen sonra testin kilidinde bekler.
    await db.query(`CREATE FUNCTION test_gider_bekle() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN PERFORM pg_advisory_xact_lock(77001); RETURN NULL; END $f$`);
    await db.query(`CREATE TRIGGER test_gider_bekle AFTER UPDATE ON expenses FOR EACH STATEMENT EXECUTE FUNCTION test_gider_bekle()`);
    try {
      await gate.query('BEGIN');
      await gate.query('SELECT pg_advisory_xact_lock(77001)');
      const running = count(s.id, { cash: 500, endDay: false });
      running.catch(() => {});
      expect(await waiting('%UPDATE expenses SET drawer_session_id%')).toBe(true);
      await kit.api(A).post('/finance/expenses').send({ branchId: A.branchId, categoryId, businessDate: istDay(), amount: 400, paymentMethod: 'CASH_REGISTER' }).expect(201);
      await gate.query('COMMIT');
      expect(await running).toMatchObject({ totalDiff: 0, system: { cash: 500, expenses: 500 } });
    } finally {
      await gate.query('ROLLBACK');
      await db.query('DROP TRIGGER test_gider_bekle ON expenses');
      await db.query('DROP FUNCTION test_gider_bekle()');
    }
    const end = await finish();
    // Taşınan 100, satış ekranından 300, bu sayımdan 500 ve kasası seçilmemiş 400.
    expect(end).toMatchObject({ unassignedExpenses: 400, system: { expenses: 1300 } });
    expect((await rows(`SELECT sum(amount)::int AS n FROM expenses WHERE branch_id = $1 AND deleted_at IS NULL AND payment_method = 'CASH_REGISTER' AND business_date = $2`, [istDay()]))[0].n).toBe(1300);
  });
});

describe('Sayımla yarışan gider silme', () => {
  let k: Till, gate: Client;
  beforeAll(async () => {
    k = await tillKit('Yarışan gider', ['FINANCE']);
    gate = new Client({ connectionString: testEnv().ownerUrl });
    await gate.connect();
  });
  afterAll(async () => { await gate?.end(); await k?.close(); });

  it('silme sayımın bitmesini bekler ve anlaşılır yanıt alır', async () => {
    const { A, db, kit, open, rows } = k;
    const s = await open(0);
    const id = await panelExpense(k, 300);
    await db.query('UPDATE expenses SET drawer_session_id = $2 WHERE id = $1', [id, s.id]);
    // Süren sayım: kilit tutulur, kasa kapatılır ama işlem henüz bitmez.
    await gate.query('BEGIN');
    await gate.query(`SELECT pg_advisory_xact_lock(hashtextextended('pos-kasa:' || $1, 0))`, [A.branchId]);
    await gate.query(`UPDATE pos_drawer_sessions SET closed_at = now(), closed_by = 'Ayşe', snapshot = '{}' WHERE id = $1`, [s.id]);
    const removing = kit.api(A).delete('/finance/expenses/' + id).then(r => r);
    await new Promise(r => setTimeout(r, 700));
    await gate.query('COMMIT');
    const res = await removing;
    expect([res.status, res.body.code]).toEqual([409, 'TILL_CLOSED']);
    expect((await rows('SELECT deleted_at FROM expenses WHERE branch_id = $1'))[0].deleted_at).toBeNull();
  });
});

describe('Kasaya girmeyen paranın iadesi ve düzeltilmesi', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('Kasasız para'); await freeMethods(k); });
  afterAll(async () => k?.close());

  it('panelden alınan mobil ödemenin kasadaki iadesi kasadan beklenmez', async () => {
    const { M, kit, items, methods, open, sell, count, finish, panelPay, pay, rows, db, A } = k;
    const s = await open(0);
    const { id } = await panelPay(items.tatli, methods.mobile);
    const read = async (ticketId: string) => (await M().get('/pos/tickets/' + ticketId).expect(200)).body;
    const ticket = async (ticketId: string) => { const b = await read(ticketId); return b.ticket ?? b; };
    await kit.cmd(M(), await ticket(id), { type: 'REFUND', reason: 'Hatalı tahsilat' });
    expect((await rows('SELECT drawer_session_id, drawer_id FROM pos_refunds WHERE branch_id = $1'))[0]).toEqual({ drawer_session_id: null, drawer_id: null });

    // Yarısı kasada nakit, yarısı panelden mobil alınan adisyonun iadesi: her parça parayı alan yerden düşer.
    let both = await k.k.ticketWith(M(), [[items.tatli, 1]]);
    both = await pay(both, methods.cash, { mode: 'AMOUNT', amount: 4000 });
    await kit.api(A).post(`/pos-admin/tickets/${both.id}/payments`).send({ paymentMethodId: methods.mobile.id }).expect(r => expect(r.status).toBeLessThan(300));
    await kit.cmd(M(), await ticket(both.id), { type: 'REFUND', reason: 'Hatalı tahsilat' });
    expect((await rows('SELECT drawer_session_id FROM pos_refunds WHERE branch_id = $1 AND ticket_id = $2', [both.id]))[0].drawer_session_id).toBe(s.id);

    // Panelden alınan nakit çekmeceye girer; karta çevrilince o kasada aranmaz.
    const cash = await panelPay(items.cay, methods.cash);
    const payment = async () => (await db.query('SELECT kind, source, terminal_id, drawer_id, drawer_session_id FROM pos_ticket_payments WHERE ticket_id = $1', [cash.id])).rows[0];
    expect(await payment()).toMatchObject({ kind: 'CASH', source: 'PANEL', terminal_id: null, drawer_session_id: s.id });
    const paid = await ticket(cash.id);
    await kit.cmd(M(), paid, { type: 'PAYMENT_EDIT', paymentId: paid.payments[0].id, paymentMethodId: methods.card.id, externalCardConfirmed: true });
    expect(await payment()).toMatchObject({ kind: 'CARD', drawer_id: null, drawer_session_id: null });
    await sell(items.kebap);

    expect(await count(s.id, { cash: 30000, endDay: false })).toMatchObject({ totalDiff: 0, system: { cash: 30000, card: 0, mobile: 0, refund: 4000 }, share: { total: 30000, cash: 30000, mobile: 0 } });
    expect(await finish()).toMatchObject({ totalDiff: 0, dayDifference: 0, z: { total: 32000 }, card: 2000, mobile: 0,
      noTill: { card: 2000, mobile: 0, currencyTotals: [], share: { total: 2000, card: 2000, mobile: 0 } }, system: { refund: 20000 } });
  });

  it('cihazsız kart tahsilatı kasada aranmaz, gün toplamına ayrı satırda katılır', async () => {
    const { db, A, kit, dayBack, open, count, finish, rows } = k;
    await kit.api(A).put('/pos/ops/policy').send({ businessId: A.businessId, serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: false,
      serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true }).expect(200);
    await dayBack();
    const s = await open(0);
    const { id: partyId } = (await k.M().post('/pos/accounts').send({ name: 'Örnek cari' }).expect(200)).body;
    await db.query(`INSERT INTO pos_account_entries(id, account_id, business_id, party_id, branch_id, kind, amount, method, by_name, business_date)
      VALUES (gen_random_uuid(), $1, $2, $3, $4, 'COLLECTION', 3000, 'CARD', 'Ayşe', $5)`, [A.accountId, A.businessId, partyId, A.branchId, istDay()]);
    expect((await rows(`SELECT drawer_session_id FROM pos_account_entries WHERE branch_id = $1 AND amount = 3000`))[0].drawer_session_id).toBeNull();
    expect(await count(s.id, { endDay: false })).toMatchObject({ totalDiff: 0, system: { card: 0, collections: 0 } });
    expect(await finish()).toMatchObject({ totalDiff: 0, card: 3000, system: { collections: 3000 }, noTill: { count: expect.any(Number), card: 3000 }, dayDifference: 0 });
  });
});

describe('Kapanışın engelleri', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('Engelli kapanış'); await freeMethods(k); });
  afterAll(async () => k?.close());

  it('gönderilmemiş çevrimdışı ödeme kasa sayımını ve gün sonunu ayrı ayrı durdurur', async () => {
    const { db, A, kit, open, count, finish } = k;
    const s = await open(0);
    const queue = (n: number) => db.query('UPDATE pos_terminals SET queue_payments = $2, queue_payment_total = $2 * 100 WHERE branch_id = $1', [A.branchId, n]);
    await queue(1);
    expect((await count(s.id, { endDay: false }, 409)).code).toBe('POS_OFFLINE_QUEUE');
    await count(s.id, { endDay: false, offlineQueueAck: true });
    expect((await finish({}, 409)).code).toBe('POS_OFFLINE_QUEUE');

    // Sipariş cihazı ödeme alamaz, günü de kapatamaz.
    const profile = (await kit.api(A).post('/pos/terminal-profiles').send({ businessId: A.businessId, name: 'Sipariş', role: 'ORDER' }).expect(201)).body.id;
    await db.query('UPDATE pos_terminals SET profile_id = $2 WHERE branch_id = $1', [A.branchId, profile]);
    await finish({ offlineQueueAck: true }, 403);
    await db.query('UPDATE pos_terminals SET profile_id = NULL WHERE branch_id = $1', [A.branchId]);

    // Gün sonu bekleyen şube arşive alınmaz.
    await kit.api(A).post('/branches').send({ businessId: A.businessId, name: 'İkinci şube' }).expect(r => expect(r.status).toBeLessThan(300));
    expect((await kit.api(A).post(`/branches/${A.branchId}/archive`).expect(409)).body.message).toBe('Kasa sayıldı ama gün sonu alınmadı. Önce satış ekranında gün sonunu alın.');
    expect(await finish({ offlineQueueAck: true })).toMatchObject({ dayEnded: true });
  });
});

describe('Kapanmış günün adisyonu', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('Dünü kapanan kasa'); await freeMethods(k); });
  afterAll(async () => k?.close());

  it('yeni günün kasası açıkken de değişmez; o günün iadesi geç iade sayılmaz', async () => {
    const { M, kit, items, methods, dayBack, open, sell, count, panelPay, rows } = k;
    const a = await open(0);
    const sold = await sell(items.tatli, methods.card, { externalCardConfirmed: true, amount: 10000 });
    const { id } = await panelPay(items.cay, methods.card);
    const read = (await M().get('/pos/tickets/' + id).expect(200)).body;
    await kit.cmd(M(), read.ticket ?? read, { type: 'REFUND', reason: 'Hatalı tahsilat' });
    await count(a.id, { banks: [{ name: 'Garanti', amount: 10000 }], endDay: false });
    await k.finish();
    // İadenin parası dünün gün sonunda kasasız satırda sayıldı, hiçbir açılışa yazılmadı.
    expect((await rows('SELECT drawer_session_id FROM pos_refunds WHERE branch_id = $1'))[0].drawer_session_id).toBeNull();
    await dayBack();
    const b = await open(0);
    expect((await kit.cmd(M(), sold, { type: 'REOPEN', reason: 'Yanlış kapatıldı' }, 409)).code).toBe('DAY_CLOSED');
    expect((await kit.cmd(M(), sold, { type: 'PAYMENT_EDIT', paymentId: sold.payments[0].id, paymentMethodId: methods.cash.id }, 409)).code).toBe('DAY_CLOSED');
    const end = await count(b.id, { endDay: false });
    expect(end).toMatchObject({ totalDiff: 0, system: { card: 0, refund: 0 } });
    expect(end).not.toHaveProperty('lateRefunds');
  });
});

describe('Dün kasasız alınan kart', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('Kasası açılmayan gün'); await freeMethods(k); });
  afterAll(async () => k?.close());

  it('bugün düzeltilince kendi gününde kalır, bugünkü kasada aranmaz; nakde çevrilen çekmecede sayılır', async () => {
    const { M, kit, items, methods, dayBack, open, sell, count, finish, payment } = k;
    const edit = (t: any, method: { id: string }) => kit.cmd(M(), t, { type: 'PAYMENT_EDIT', paymentId: t.payments[0].id, paymentMethodId: method.id, externalCardConfirmed: true });
    // Dünün kasası sayıldıktan sonra iki kart alındı; dünün gün sonu bekliyor.
    const a = await open(0);
    await count(a.id, { endDay: false });
    const mobile = await sell(items.tatli, methods.card, { externalCardConfirmed: true, amount: 10000 });
    const cash = await sell(items.cay, methods.card, { externalCardConfirmed: true, amount: 2000 });
    await dayBack();
    const today = await sell(items.cay, methods.card, { externalCardConfirmed: true, amount: 2000 });

    const b = await open(0);
    await edit(mobile, methods.mobile);
    await edit(cash, methods.cash);
    await edit(today, methods.mobile);
    expect(await payment(mobile.id)).toMatchObject({ kind: 'MOBILE', drawer_session_id: null });
    expect(await payment(cash.id)).toMatchObject({ kind: 'CASH', drawer_session_id: b.id });
    expect(await payment(today.id)).toMatchObject({ kind: 'MOBILE', drawer_session_id: b.id });
    expect(await count(b.id, { cash: 2000, mobile: 2000, endDay: false })).toMatchObject({ totalDiff: 0, system: { cash: 2000, card: 0, mobile: 2000 } });
    expect(await finish({ businessDate: new Date(Date.parse(istDay()) - 86400_000).toISOString().slice(0, 10) }))
      .toMatchObject({ totalDiff: 0, z: { total: 12000 }, noTill: { count: 1, mobile: 10000 } });
    expect(await finish()).toMatchObject({ totalDiff: 0, z: { total: 2000 } });
  });
});

describe('Bırakılan para ve açılış', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('Eksik açılan kasa', ['FINANCE']); });
  afterAll(async () => k?.close());

  it('bırakılandan az parayla açılan kasa satırda görünür, finans kapanışında avans eksiye düşmez', async () => {
    const { items, open, sell, count, finish, rows, state } = k;
    const a = await open(0);
    expect((await state()).session).toMatchObject({ previousCarryOver: null, openingDifference: null });
    await sell(items.tatli);
    await count(a.id, { cash: 10000, carryOver: 10000, endDay: false });
    const b = await open(2000);
    expect((await state()).session).toMatchObject({ previousCarryOver: 10000, openingDifference: -8000 });
    await sell(items.cay);
    await count(b.id, { cash: 4000, carryOver: 1000, endDay: false });
    const end = await finish();
    expect(end).toMatchObject({ totalDiff: 0, cash: 12000, tills: [{ previousCarryOver: null, openingDifference: null }, { opening: 2000, previousCarryOver: 10000, openingDifference: -8000 }] });
    const [closing] = await rows('SELECT opening_float, counted_cash, carry_over, system_snapshot FROM cash_closings WHERE branch_id = $1');
    expect(closing).toMatchObject({ opening_float: 0, counted_cash: 12000, carry_over: 1000, system_snapshot: { tills: [{}, { openingDifference: -8000 }] } });
    // Yeni günün ilk açılışı dünün son sayımıyla karşılaştırılır.
    await k.dayBack();
    const c = await open(1000);
    expect(await count(c.id, { cash: 1000 })).toMatchObject({ dayEnded: true, tills: [{ previousCarryOver: 1000, openingDifference: 0 }] });
  });
});

describe('Kasaya girmeyen paranın birimi', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('Birimi ayrı kasasız para'); await freeMethods(k); });
  afterAll(async () => k?.close());

  it('farklı birimler toplanmaz; tek yabancı birim adıyla yazılır', async () => {
    const { db, items, methods, open, count, finish, panelPay, dayBack } = k;
    const euro = (id: string) => db.query(`UPDATE sales SET currency = 'EUR' WHERE external_id = $1`, [id]);
    let s = await open(0);
    await euro((await panelPay(items.tatli, methods.card)).id);
    await panelPay(items.cay, methods.card);
    await count(s.id, { endDay: false });
    expect(await finish()).toMatchObject({ card: 12000, dayDifference: null,
      noTill: { count: 2, card: null, mobile: null, currencyTotals: [{ currency: 'EUR', card: 10000, mobile: 0 }, { currency: 'TRY', card: 2000, mobile: 0 }], share: { total: null } } });
    await dayBack();

    s = await open(0);
    await euro((await panelPay(items.tatli, methods.card)).id);
    await k.sell(items.cay);
    await count(s.id, { cash: 2000, endDay: false });
    // Her payın birimi tek ama birbirinden farklı: fark yine hesaplanmaz.
    expect(await finish()).toMatchObject({ dayDifference: null, tills: [{ share: { total: 2000, currencyTotals: [] } }],
      noTill: { card: 10000, mobile: 0, currencyTotals: [{ currency: 'EUR', card: 10000, mobile: 0 }], share: { total: 10000, currencyTotals: [{ currency: 'EUR', total: 10000 }] } } });
  });
});

describe('Paket ödemesinin cihazı', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('Paketli kasa'); });
  afterAll(async () => k?.close());

  it('cihazdan teslim edilen paketin ödemesi cihazı ve açılışı taşır', async () => {
    const { M, A, kit, items, open, count, payment, rows } = k;
    const s = await open(0);
    await kit.api(A).post(`/pos/delivery/${A.branchId}/settings`).send(defaults.branch).expect(201);
    const post = async (path: string, data: object) => (await M().post('/pos/terminal/delivery' + path).send(data).expect(201)).body;
    const order = await post('/orders', { clientOpId: randomUUID(), items: [{ menuItemId: items.tatli, quantity: 1 }], orderType: 'TAKEAWAY', paymentChannel: 'CARD' });
    for (const [action, extra] of [['approve', { minutes: 15 }], ['prepared', {}], ['deliver', {}]] as const) await post('/orders/' + order.id, { action, ...extra });
    const [{ id }] = await rows('SELECT id FROM pos_tickets WHERE branch_id = $1');
    expect(await payment(id)).toMatchObject({ source: 'DELIVERY', terminal_id: expect.any(String), drawer_session_id: s.id });
    expect(await count(s.id, { banks: [{ name: 'Garanti', amount: 10000 }], endDay: false })).toMatchObject({ totalDiff: 0, system: { card: 10000 } });
  });
});

describe('Günün ödemeleri', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('Geçmişi uzun kasa'); });
  afterAll(async () => k?.close());

  it('uygulama rolüyle, işletmenin bütün geçmişi okunmadan dizinden bulunur', async () => {
    // 300 günlük geçmiş: seçim ancak yeterli satır varken anlamlıdır.
    const { id } = await k.k.ticketWith(k.M(), [[k.items.cay, 1]]);
    await k.db.query('SET session_replication_role = replica');
    await k.db.query(`INSERT INTO pos_ticket_payments(id, account_id, ticket_id, kind, name, amount, taken_by_name, status, source, created_at)
      SELECT gen_random_uuid(), $1, $2, 'CARD', 'Kart', 1, 'Ayşe', 'VOIDED', 'MANUAL', now() - n * interval '2 hours' FROM generate_series(1, 3600) n`, [k.A.accountId, id]);
    await k.db.query('SET session_replication_role = DEFAULT');
    await k.db.query('ANALYZE pos_ticket_payments');
    const where = tillWindow({ from: new Date(Date.now() - 3600_000), to: new Date() });
    const plan = await k.app.get(PrismaService).run({ accountId: k.A.accountId }, tx =>
      tx.$queryRaw<object[]>(Prisma.sql`EXPLAIN (FORMAT JSON) SELECT y.id FROM pos_ticket_payments y WHERE true ${where.payments}`));
    const text = JSON.stringify(plan);
    expect(text).toContain('pos_ticket_payments_account_id_time_idx');
    expect(text).toMatch(/Index Cond":"[^"]*settled_at/);
  });
});

describe('Ortak eşleme satırları', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('Yoğun satış'); });
  afterAll(async () => k?.close());

  it('aynı ürünleri farklı sırayla satan iki adisyon karşılıklı beklemez', async () => {
    const { app, db, A } = k;
    const source = randomUUID();
    await db.query(`INSERT INTO sales_sources(id, account_id, business_id, branch_id, name, kind, updated_at) VALUES ($1, $2, $3, $4, 'Deneme', 'POS', now())`, [source, A.accountId, A.businessId, A.branchId]);
    const products = Array.from({ length: 1500 }, (_, i) => ({ productKey: 'ürün-' + i, label: 'Ürün ' + i, productCategoryId: null }));
    const prisma = app.get(PrismaService);
    const write = (list: typeof products) => prisma.run({ accountId: A.accountId }, tx => seedMappings(tx, A.accountId, source, { products: list, payments: [], staff: [] }));
    await write(products);
    for (let i = 0; i < 4; i++) await Promise.all([write(products), write([...products].reverse()), write(products), write([...products].reverse())]);
    expect((await db.query('SELECT count(*)::int AS n FROM pos_mappings WHERE source_id = $1', [source])).rows[0].n).toBe(1500);
  });
});
