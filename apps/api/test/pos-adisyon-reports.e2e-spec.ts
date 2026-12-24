/**
 * Adisyon denetimi raporları uçtan uca: satılan ürünler (ikram / iptal / atık /
 * indirim süzgeçleri, ekleyen ve silen personel, kalem indirimi, CSV), günlük
 * hesap (gün × ödeme yöntemi, KDV, iptal/atık/ikram, XLSX) ve tutar hatalı
 * adisyonlar (fazla / eksik ödenmiş, tolerans, ödeme listesi). Gerçek PostgreSQL.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('Adisyon denetimi raporları', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let manager: Person;
  let waiter: Person;
  let deviceToken: string;
  let sM: string;
  let sW: string;
  let kebapId: string;
  let cayId: string;
  let ayranId: string;
  let cash: { id: string };
  let card: { id: string };
  let unpaid: { id: string };
  let t0: any;
  let t1: any;
  let t2: any;
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const M = () => terminal(deviceToken, sM);
  const W = () => terminal(deviceToken, sW);
  const report = (name: string, q: Record<string, string> = {}, who: { token: string } = A) => api(who).get(`/pos-admin/reports/${name}`).query(q);

  async function ticketWith(t: ReturnType<typeof terminal>, items: [string, number][]) {
    let tk = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    for (const [id, quantity] of items) tk = (await cmd(t, tk, { type: 'ADD_ITEM', menuItemId: id, quantity })).ticket;
    return tk;
  }
  const lineOf = (t: any, id: string) => t.lines.find((l: any) => l.menuItemId === id && !l.removedAt);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Adisyon Lokanta');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    waiter = await invite('Personel', [{ branchId: A.branchId }], 'Ali Garson');
    for (const [p, pin] of [[manager, '8642'], [waiter, '1357']] as const) await api(A).put(`/pos/staff/${p.membershipId}/pin`).send({ pin }).expect(200);
    kebapId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kebap', price: 30_000, taxRateBp: 1000 }).expect(201)).body.id;
    cayId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 2_000, taxRateBp: 1000 }).expect(201)).body.id;
    ayranId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Ayran', price: 3_000, taxRateBp: 1000 }).expect(201)).body.id;
    cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');
    const c = (await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'CARD', name: 'Kart (elle)', terminalType: 'NONE' }).expect(201)).body;
    card = { id: c.id ?? c.method?.id };
    const u = (await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'UNPAID', name: 'Ödenmez' }).expect(201)).body;
    unpaid = { id: u.id ?? u.method?.id };
    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
    sM = await login(deviceToken, manager.membershipId, '8642');
    sW = await login(deviceToken, waiter.membershipId, '1357');

    // T0 (garson): ayran, nakit.
    t0 = await ticketWith(W(), [[ayranId, 1]]);
    t0 = (await cmd(W(), t0, { type: 'PAY', mode: 'FULL', paymentMethodId: cash.id })).ticket;
    expect(t0.status).toBe('PAID');
    // T1 (müdür): kebap %10 kalem indirimi, çay ikram; nakit.
    t1 = await ticketWith(M(), [[kebapId, 1], [cayId, 2]]);
    t1 = (await cmd(M(), t1, { type: 'DISCOUNT', lineId: lineOf(t1, kebapId).id, discountType: 'PERCENT', discountValue: 1000, reason: 'Sadık müşteri' })).ticket;
    t1 = (await cmd(M(), t1, { type: 'TREAT', lineId: lineOf(t1, cayId).id, reason: 'İşletme ikramı' })).ticket;
    t1 = (await cmd(M(), t1, { type: 'PAY', mode: 'FULL', paymentMethodId: cash.id })).ticket;
    expect(t1.status).toBe('PAID');
    // T2 (müdür): ayran iptal, çay atık, kebap kartla.
    t2 = await ticketWith(M(), [[ayranId, 1], [cayId, 1], [kebapId, 1]]);
    // Gönderilmeden silinen kalem taslaktır, satış sayılmaz: iptal gönderilmiş kalemde.
    t2 = (await cmd(M(), t2, { type: 'SEND' })).ticket;
    t2 = (await cmd(M(), t2, { type: 'VOID_LINE', lineId: lineOf(t2, ayranId).id, reason: 'Yanlış giriş' })).ticket;
    t2 = (await cmd(M(), t2, { type: 'WASTE_LINE', lineId: lineOf(t2, cayId).id, quantity: 1, reason: 'Kırılma ya da dökülme' })).ticket;
    t2 = (await cmd(M(), t2, { type: 'PAY', mode: 'FULL', paymentMethodId: card.id, amount: t2.total, externalCardConfirmed: true })).ticket;
    expect(t2.status).toBe('PAID');
    // T3 (müdür): ödenmez.
    let t3 = await ticketWith(M(), [[ayranId, 1]]);
    t3 = (await cmd(M(), t3, { type: 'PAY', mode: 'FULL', paymentMethodId: unpaid.id, reason: 'İşletme hesabı' })).ticket;
    expect(t3.status).toBe('PAID');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('satılan ürünler: durumlar, kalem indirimi, ikram/iptal/atık süzgeçleri ve toplamları', async () => {
    const all = (await report('sold-lines').expect(200)).body;
    expect(all.count).toBe(7);
    const kebap1 = all.rows.find((r: any) => r.ticketId === t1.id && r.name === 'Kebap');
    expect(kebap1).toMatchObject({ state: 'SOLD', stateLabel: 'Satıldı', amount: 30_000, discount: 3_000, net: 27_000, reason: 'Sadık müşteri', addedByName: 'Mine Müdür', ticketNumber: t1.number });
    expect(all.rows.find((r: any) => r.ticketId === t1.id && r.name === 'Çay')).toMatchObject({ state: 'TREAT', quantity: 2, amount: 4_000, net: 0, discount: 0, reason: 'İşletme ikramı' });
    expect(all.rows.find((r: any) => r.ticketId === t2.id && r.name === 'Ayran')).toMatchObject({ state: 'VOID', removedByName: 'Mine Müdür', reason: 'Yanlış giriş', net: 0 });
    expect(all.rows.find((r: any) => r.ticketId === t2.id && r.name === 'Çay')).toMatchObject({ state: 'WASTE', reason: 'Kırılma ya da dökülme' });
    expect(all.totals).toMatchObject({ treat: { count: 1, amount: 4_000 }, voided: { count: 1, amount: 3_000 }, waste: { count: 1, amount: 2_000 } });
    expect(all.options.staff).toEqual(['Ali Garson', 'Mine Müdür']);
    expect(all.options.removers).toEqual(['Mine Müdür']);

    expect((await report('sold-lines', { treat: 'yes' }).expect(200)).body.rows.map((r: any) => r.name)).toEqual(['Çay']);
    expect((await report('sold-lines', { voided: 'yes' }).expect(200)).body.rows.map((r: any) => r.name)).toEqual(['Ayran']);
    expect((await report('sold-lines', { waste: 'yes' }).expect(200)).body.count).toBe(1);
    expect((await report('sold-lines', { discounted: 'yes' }).expect(200)).body.rows.map((r: any) => r.ticketId)).toEqual([t1.id]);
    expect((await report('sold-lines', { voided: 'no', waste: 'no', treat: 'no' }).expect(200)).body.count).toBe(4);
    expect((await report('sold-lines', { staff: 'Ali Garson' }).expect(200)).body.rows.map((r: any) => r.ticketId)).toEqual([t0.id]);
    expect((await report('sold-lines', { removedBy: 'Mine Müdür' }).expect(200)).body.count).toBe(2);
    expect((await report('sold-lines', { q: 'keb' }).expect(200)).body.count).toBe(2);
    await report('sold-lines', { treat: 'belki' }).expect(400);
    const page = (await report('sold-lines', { limit: '2', offset: '0' }).expect(200)).body;
    expect(page).toMatchObject({ count: 7 });
    expect(page.rows).toHaveLength(2);

    const csv = await report('sold-lines', { format: 'csv' }).expect(200);
    expect(csv.headers['content-disposition']).toMatch(/pos-sold-lines-/);
    expect(csv.text).toContain('İndirim (TL);Net (TL);Durum');
    expect(csv.text).toContain('Kırılma ya da dökülme');
  });

  it('günlük hesap: gün × yöntem, tahsilat (ödenmez hariç), KDV, iptal/atık/ikram; XLSX', async () => {
    const r = (await report('daily-methods').expect(200)).body;
    expect(r.count).toBe(1);
    const day = r.rows[0];
    const names = r.methods.map((m: any) => m.name);
    expect(names).toEqual(['Kart (elle)', 'Nakit', 'Ödenmez']);
    const key = (n: string) => r.methods.find((m: any) => m.name === n).key;
    expect(day.methods[key('Nakit')]).toBe(t0.total + t1.total);
    expect(day.methods[key('Kart (elle)')]).toBe(30_000);
    expect(day).toMatchObject({ ticketCount: 4, collected: t0.total + t1.total + 30_000, unpaid: 3_000, voided: 3_000, waste: 2_000 });
    // Satış: kapanmış adisyon toplamları (ödenmezle kapanan dahil; tahsilata girmez).
    expect(day.sales).toBe(t0.total + t1.total + 30_000 + 3_000);
    expect(day.tax).toBeGreaterThan(0);
    expect(day.net).toBe(day.sales - day.tax);
    expect(day.treat).toBe(4_000);
    expect(day.discount).toBe(3_000);
    expect(r.methods.find((m: any) => m.name === 'Ödenmez')).toMatchObject({ unpaid: true, share: 0 });
    const shares = r.methods.filter((m: any) => !m.unpaid).reduce((a: number, m: any) => a + m.share, 0);
    expect(Math.round(shares)).toBe(100);
    expect(r.totals.collected).toBe(day.collected);
    expect(typeof r.openTickets).toBe('number');

    const xlsx = await report('daily-methods', { format: 'xlsx' }).buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    }).expect(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    const csv = await report('daily-methods', { format: 'csv' }).expect(200);
    expect(csv.text).toContain('Kart (elle) (TL);Nakit (TL);Ödenmez (TL);Tahsilat (TL)');
    expect((await report('daily-methods', { from: '2020-01-01', to: '2020-01-31' }).expect(200)).body).toMatchObject({ count: 0, rows: [] });
  });

  it('tutar hatalı: fazla / eksik ödenmiş ayrımı, tolerans, masa ve ödeme listesi', async () => {
    expect((await report('mismatch-count').expect(200)).body).toMatchObject({ count: 0, rows: [] });
    // Bozulmuş kayıtlar (yalnız raporun kanıtı için; geri alınır).
    await db.query(`UPDATE pos_tickets SET total = total - 150 WHERE id = $1`, [t1.id]);
    await db.query(`UPDATE pos_tickets SET total = total + 5000 WHERE id = $1`, [t2.id]);
    try {
      const r = (await report('mismatch-count').expect(200)).body;
      expect(r.count).toBe(2);
      expect(r.totals).toEqual({ over: { count: 1, amount: 150 }, under: { count: 1, amount: 5_000 } });
      const over = r.rows.find((x: any) => x.ticketId === t1.id);
      expect(over).toMatchObject({ side: 'OVER', sideLabel: 'Fazla ödenmiş', diff: 150, closedByName: 'Mine Müdür' });
      expect(over.payments).toEqual([expect.objectContaining({ name: 'Nakit', status: 'SUCCESS', statusLabel: 'Başarılı' })]);
      expect((await report('mismatch-count', { side: 'under' }).expect(200)).body.rows.map((x: any) => x.ticketId)).toEqual([t2.id]);
      expect((await report('mismatch-count', { side: 'over' }).expect(200)).body.count).toBe(1);
      // 2 TL'ye kadar fark yok sayılır: yalnız 50 TL'lik eksik kalır.
      const tol = (await report('mismatch-count', { tolerance: '200' }).expect(200)).body;
      expect(tol).toMatchObject({ count: 1, tolerance: 200 });
      expect(tol.rows[0].ticketId).toBe(t2.id);
      await report('mismatch-count', { side: 'yan' }).expect(400);
      const csv = await report('mismatch-count', { format: 'csv' }).expect(200);
      expect(csv.text).toContain('Eksik ödenmiş');
    } finally {
      await db.query(`UPDATE pos_tickets SET total = total + 150 WHERE id = $1`, [t1.id]);
      await db.query(`UPDATE pos_tickets SET total = total - 5000 WHERE id = $1`, [t2.id]);
    }
  });

  it('kasa kapanışı formu: paket servis kanalları (bilgi; çevrim içi ödenen ayrı)', async () => {
    const day = (await db.query(`SELECT to_char(business_date, 'YYYY-MM-DD') AS d FROM pos_tickets WHERE id = $1`, [t2.id])).rows[0].d as string;
    await db.query(
      `INSERT INTO pos_deliveries (id, account_id, branch_id, ticket_id, client_op_id, channel, courier, payment_channel, items, note, timeline, commission_bp)
       VALUES (gen_random_uuid(), $1, $2, $3, gen_random_uuid(), 'GETIR', 'PLATFORM', 'ONLINE', '[]', '', '[]', 0)`,
      [A.accountId, A.branchId, t2.id],
    );
    await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    try {
      const form = (await api(A).get('/finance/closings/form').query({ branchId: A.branchId, businessDate: day }).expect(200)).body;
      expect(form.deliveries).toEqual([{ channel: 'GETIR', label: 'Getir', count: 1, total: 30_000, online: 30_000, cash: 0, card: 0, net: 30_000 }]);
      // Sistemi görmeyen kapanışçı kanal tutarlarını görmez.
      const sM2 = await api(manager).get('/finance/closings/form').query({ branchId: A.branchId, businessDate: day });
      if (sM2.status === 200 && !sM2.body.permissions?.seesSystem) expect(sM2.body.deliveries).toEqual([]);
    } finally {
      await db.query(`DELETE FROM pos_deliveries WHERE ticket_id = $1`, [t2.id]);
    }
  });

  it('yetki: POS kapalıyken 403; başka hesabın şubesi 404', async () => {
    const outsider = await signup(app, 'Başka Lokanta');
    await api(outsider, outsider).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(outsider, outsider).get('/pos-admin/reports/sold-lines').query({ branchId: A.branchId }).expect(404);
    await api(outsider, outsider).get('/pos-admin/reports/daily-methods').query({ branchId: A.branchId }).expect(404);
    await api(outsider, outsider).put('/modules/POS').send({ enabled: false }).expect(200);
    await api(outsider, outsider).get('/pos-admin/reports/daily-methods').expect(403);
  });
});
