/**
 * Bahşiş havuzu: prim paylaşımının havuzu tahsil edilen net bahşişle açılır,
 * aynı şube gününün bahşişi ikinci havuza giremez.
 */
import { randomUUID } from 'node:crypto';

import { as, signup, SignedUp } from './helpers';
import { istDay, Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(120_000);

describe('bahşiş havuzu', () => {
  let k: Pos5;
  let B: SignedUp;
  let branch2: string;
  let seed: string;
  const api = () => k.kit.api(k.A);
  const base = (from: string, to: string, extra: object = {}) => ({ businessId: k.A.businessId, branchId: k.A.branchId, name: 'Bahşiş', periodStart: from, periodEnd: to, method: 'EQUAL', tipPool: true, ...extra });
  const create = (body: object, status = 201) => api().post('/bonus/shares').send(body).expect(status);
  const pool = (q: object) => api().get('/bonus/shares/tip-pool').query({ businessId: k.A.businessId, ...q });

  /** Geçmiş güne ödenmiş adisyon ve bahşişli ödeme. */
  async function tip(ago: number, amount: number, o: { status?: string; kind?: string; branchId?: string } = {}) {
    const id = randomUUID();
    await k.db.query(
      `INSERT INTO pos_tickets (id, account_id, business_id, branch_id, number, status, opened_by_membership_id, opened_by_name, opened_at, closed_at, business_date, total, paid_total, updated_at)
       SELECT $1, account_id, business_id, $4, 500000 + (random() * 1e6)::int, 'PAID', opened_by_membership_id, opened_by_name, $3::date + interval '12 hours', $3::date + interval '12 hours', $3::date, 1000, 1000, now() FROM pos_tickets WHERE id = $2`,
      [id, seed, istDay(ago), o.branchId ?? k.A.branchId],
    );
    await k.db.query(
      `INSERT INTO pos_ticket_payments (id, account_id, ticket_id, kind, name, amount, tip, status, source, taken_by_name, created_at)
       VALUES (gen_random_uuid(), $1, $2, $3::"SalePaymentMethod", 'Ödeme', 1000, $4, $5, 'PANEL', 'Ali Kasa', $6::date + interval '12 hours')`,
      [k.A.accountId, id, o.kind ?? 'CARD', amount, o.status ?? 'SUCCESS', istDay(ago)],
    );
  }

  beforeAll(async () => {
    k = await pos5Setup('Bahşiş Kafe', ['BONUS']);
    B = await signup(k.app, 'Başka Bahşiş');
    for (const m of ['POS', 'BONUS']) await as(k.app, B.token, B.accountId).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    branch2 = (await api().post('/branches').send({ businessId: k.A.businessId, name: 'Moda' }).expect(201)).body.id;
    seed = (await k.ticketWith(k.W(), [[k.items.cay, 1]])).id;
    await tip(10, 1500);
    await tip(10, 500, { kind: 'CASH' });
    await tip(9, 301);
    await tip(9, 9_999, { status: 'VOIDED' });
    await tip(9, 9_999, { status: 'FAILED' });
    await tip(9, 9_999, { status: 'PENDING' });
    await tip(9, 700, { branchId: branch2 });
  });
  afterAll(() => k.close());

  it('öneri: bahşiş raporuyla aynı net tutar, gün gün; öteki şube ve silinen ödeme girmez', async () => {
    const r = (await pool({ branchId: k.A.branchId, periodStart: istDay(10), periodEnd: istDay(8) }).expect(200)).body;
    expect(r).toMatchObject({ amount: 2301, cashPayout: 1801, ended: true, taken: [], rule: 'TAKER' });
    expect(r.days).toEqual([
      { branchId: k.A.branchId, businessDate: istDay(10), amount: 2000 },
      { branchId: k.A.branchId, businessDate: istDay(9), amount: 301 },
    ]);
    const report = (await api().get('/pos-admin/reports/tips').query({ branchId: k.A.branchId, from: istDay(10), to: istDay(8) }).expect(200)).body;
    expect(report.totals.tip).toBe(r.amount);
    expect((await pool({ periodStart: istDay(10), periodEnd: istDay(8) }).expect(200)).body.amount).toBe(3001);
  });

  it('bahşiş raporu önerilen oranların sonucunu yazar; uygulamadan ödenen ve bahşiş almayan yöntem sayılmaz', async () => {
    const q = { branchId: k.A.branchId, from: istDay(40), to: istDay(40) };
    const rates = async (over: object = {}) => (await api().get('/pos-admin/reports/tips').query({ ...q, ...over }).expect(200)).body.rates;
    for (let i = 0; i < 12; i++) await tip(40, 200);
    for (let i = 0; i < 4; i++) await tip(40, i < 2 ? 100 : 0);
    expect(await rates()).toBeNull();
    await k.db.query('UPDATE pos_payment_methods SET allow_tip = true WHERE id = $1', [k.methods.card.id]);
    await k.db.query(`UPDATE pos_ticket_payments y SET payment_method_id = $1, taken_by_membership_id = t.opened_by_membership_id FROM pos_tickets t WHERE t.id = y.ticket_id AND t.business_date = $2::date`, [k.methods.card.id, istDay(40)]);
    await tip(40, 150);
    await k.putSettings({ tipPresets: [5, 10] });
    expect(await rates()).toEqual({ offered: 16, tipped: 14, tip: 2600, base: 14000, presets: [{ rate: 5, count: 0 }, { rate: 10, count: 2 }], typed: 12, left: 0, add: { rate: 20, count: 12 }, unused: [] });
    // Kasaya özel oran önerilmiştir; bahşişi kapalı ya da kaldırılmış kasanınki önerilmemiştir.
    const till = (settings: object) => k.db.query('UPDATE pos_terminals SET settings = $2 WHERE branch_id = $1', [k.A.branchId, settings]);
    await till({ tipPresets: [10, 20] });
    expect(await rates()).toMatchObject({ presets: [{ rate: 10, count: 2 }, { rate: 20, count: 12 }], typed: 0, add: null });
    await till({ tipsEnabled: false });
    expect(await rates()).toBeNull();
    await till({});
  });

  it('havuz tahsil edilen bahşişle açılır; aynı günler ikinci havuza giremez, kaldırılınca açılır', async () => {
    const stale = await create(base(istDay(10), istDay(9), { poolAmount: 5000 }), 409);
    expect(stale.body).toMatchObject({ code: 'TIP_POOL_CHANGED', amount: 2301 });
    await create({ ...base(istDay(10), istDay(9)), tipPool: undefined }, 400);
    const s = (await create(base(istDay(10), istDay(9)))).body;
    expect(s).toMatchObject({ tipPool: true, poolAmount: 2301, status: 'DRAFT', tips: { collected: 2301, difference: 0, ended: true } });
    expect(s.totals.distributed).toBe(2301);

    const clash = await create(base(istDay(9), istDay(7)), 409);
    expect(clash.body).toMatchObject({ code: 'TIP_DAYS_TAKEN', taken: [{ branchId: k.A.branchId, from: istDay(9), to: istDay(9), shareId: s.id, shareName: 'Bahşiş' }] });
    // İşletme havuzu da o şubenin ayrılmış gününü alamaz.
    await create(base(istDay(9), istDay(9), { branchId: null }), 409);
    const other = (await create(base(istDay(9), istDay(9), { branchId: branch2 }))).body;
    expect(other.poolAmount).toBe(700);
    // Elle yazılan havuz bugünkü gibi çalışır.
    const manual = (await create({ ...base(istDay(10), istDay(9)), tipPool: undefined, poolAmount: 123 })).body;
    expect(manual).toMatchObject({ tipPool: false, tips: null, poolAmount: 123 });

    expect((await pool({ branchId: k.A.branchId, periodStart: istDay(10), periodEnd: istDay(9) }).expect(200)).body.taken).toHaveLength(1);
    expect((await pool({ branchId: k.A.branchId, periodStart: istDay(10), periodEnd: istDay(9), shareId: s.id }).expect(200)).body.taken).toEqual([]);
    for (const id of [s.id, other.id]) await api().delete(`/bonus/shares/${id}`).expect(200);
    const again = (await create(base(istDay(10), istDay(9), { branchId: null }))).body;
    expect(again.poolAmount).toBe(3001);
    await api().delete(`/bonus/shares/${again.id}`).expect(200);
  });

  it('aynı anda açılan iki havuzdan yalnız biri kaydedilir', async () => {
    const send = () => api().post('/bonus/shares').send(base(istDay(10), istDay(9)));
    const rs = await Promise.all([send(), send(), send()]);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    await api().delete(`/bonus/shares/${rs.find((r) => r.status === 201)!.body.id}`).expect(200);
  });

  it('dönem değişince havuz yenilenir; tutar elle bozulamaz; elle havuza dönünce günler açılır', async () => {
    const s = (await create(base(istDay(10), istDay(10)))).body;
    expect(s.poolAmount).toBe(2000);
    // Bugünkü ekran kayıtlı tutarı aynen geri gönderir.
    const u = (await api().put(`/bonus/shares/${s.id}`).send({ periodEnd: istDay(9), poolAmount: 2000 }).expect(200)).body;
    expect(u).toMatchObject({ poolAmount: 2301, tips: { difference: 0 } });
    expect((await api().put(`/bonus/shares/${s.id}`).send({ poolAmount: 9 }).expect(409)).body.code).toBe('TIP_POOL_CHANGED');
    await api().put(`/bonus/shares/${s.id}`).send({ tipPool: false, poolAmount: 9 }).expect(200);
    const free = (await create(base(istDay(9), istDay(9)))).body;
    expect((await api().put(`/bonus/shares/${s.id}`).send({ tipPool: true }).expect(409)).body.code).toBe('TIP_DAYS_TAKEN');
    // Çakışan değişiklik hiçbir şey yazmaz.
    expect((await api().get(`/bonus/shares/${s.id}`).expect(200)).body).toMatchObject({ tipPool: false, poolAmount: 9 });
    for (const id of [s.id, free.id]) await api().delete(`/bonus/shares/${id}`).expect(200);
  });

  it('sonradan gelen bahşiş: aktarım eski tutarla geçmez, aktarılmış havuz uyarır, günler ayrılı kalır', async () => {
    await tip(6, 400);
    const s = (await create(base(istDay(6), istDay(5)))).body;
    await tip(5, 100);
    const d = (await api().get(`/bonus/shares/${s.id}`).set('Accept-Language', 'en').expect(200)).body;
    expect(d.tips).toMatchObject({ collected: 500, difference: 100 });
    expect(d.warnings.join(' ')).toContain('have changed');
    expect((await api().post(`/bonus/shares/${s.id}/finalize`).expect(409)).body).toMatchObject({ code: 'TIP_POOL_CHANGED', amount: 500 });
    expect((await api().post(`/bonus/shares/${s.id}/calculate`).expect(200)).body.poolAmount).toBe(500);
    const f = (await api().post(`/bonus/shares/${s.id}/finalize`).expect(200)).body;
    expect(f).toMatchObject({ status: 'FINAL', poolAmount: 500 });
    const ledger = await k.db.query(`SELECT sum(amount)::int AS total, min(description) AS text FROM staff_ledger_entries WHERE source_key LIKE $1 AND deleted_at IS NULL`, [`bshare:${s.id}:%`]);
    expect(ledger.rows[0]).toEqual({ total: 500, text: 'Bahşiş havuzu: Bahşiş' });
    await tip(5, 50);
    const late = (await api().get(`/bonus/shares/${s.id}`).expect(200)).body;
    expect(late).toMatchObject({ poolAmount: 500, tips: { difference: 50 } });
    expect(late.warnings.join(' ')).toContain('aktarımdan sonra değişti');
    await create(base(istDay(5), istDay(5)), 409);
  });

  it('gün bitmeden aktarılmaz; bahşişsiz dönem ve prim planıyla birlikte açılmaz', async () => {
    const t = await k.ticketWith(k.W(), [[k.items.tatli, 1]]);
    await k.kit.cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.card.id, tip: 1_500 });
    const s = (await create(base(istDay(0), istDay(0)))).body;
    expect(s).toMatchObject({ poolAmount: 1500, tips: { ended: false } });
    expect((await api().post(`/bonus/shares/${s.id}/finalize`).expect(409)).body.code).toBe('TIP_PERIOD_OPEN');
    expect((await create(base(istDay(30), istDay(29)), 400)).body.code).toBe('TIP_POOL_EMPTY');
    await create(base(istDay(10), istDay(9), { sourcePlanId: randomUUID() }), 400);
  });

  it('yetki: personel, başka hesap ve şubesi dışındaki yönetici göremez, açamaz', async () => {
    const q = { businessId: k.A.businessId, branchId: k.A.branchId, periodStart: istDay(10), periodEnd: istDay(9) };
    await k.kit.api(k.cashier).get('/bonus/shares/tip-pool').query(q).expect(403);
    await as(k.app, B.token, B.accountId).get('/bonus/shares/tip-pool').query(q).expect(404);
    await as(k.app, B.token, B.accountId).post('/bonus/shares').send(base(istDay(10), istDay(9))).expect(404);
    const role = (await api().post('/roles').send({ name: 'İşletme primcisi', permissions: [{ permission: 'BONUS_MANAGE', scope: 'BUSINESS' }] }).expect(201)).body;
    const biz2 = (await api().post('/businesses').send({ name: 'Öteki İşletme' }).expect(201)).body.id;
    const outsider = k.kit.api(await k.kit.invite(role.name, [{ businessId: biz2 }], 'Öteki Yönetici'));
    await outsider.get('/bonus/shares/tip-pool').query(q).expect(403);
    await outsider.post('/bonus/shares').send(base(istDay(10), istDay(9))).expect(403);
    await outsider.get('/bonus/shares/tip-pool').query({ ...q, businessId: biz2 }).expect(400);
    const insider = k.kit.api(await k.kit.invite(role.name, [{ businessId: k.A.businessId }], 'Yönetici'));
    expect((await insider.get('/bonus/shares/tip-pool').query(q).expect(200)).body.amount).toBe(2301);
    // Satış ekranı modülü kapalı hesapta bahşiş havuzu yoktur.
    const own = { ...q, businessId: B.businessId, branchId: B.branchId };
    await as(k.app, B.token, B.accountId).get('/bonus/shares/tip-pool').query(own).expect(200);
    await as(k.app, B.token, B.accountId).put('/modules/POS').send({ enabled: false }).expect(200);
    await as(k.app, B.token, B.accountId).get('/bonus/shares/tip-pool').query(own).expect(403);
  });
});
