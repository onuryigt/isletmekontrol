/**
 * POS-10b: çevrimdışı ödeme uçtan uca (docs/pos-cevrimdisi.md §14–§18).
 *
 * - Kuyruktan (`POST /pos/replay`) gelen nakit ödeme: tek ödeme satırı,
 *   adisyon kapanır, para üstü doğru, ödeme ve adisyon "çevrimdışı".
 * - Aynı ödeme iki kez (toplu yeniden oynatma, doğrudan uç) → tek ödeme.
 * - Yanıtı kaybolan ödeme: `GET /pos/ops/:clientOpId` uygulandığını söyler;
 *   aynı anahtarla yeniden deneme yine tek ödeme.
 * - Çakışmalar: adisyon başka cihazda değişti (409 POS_OFFLINE_PAY_STALE,
 *   ödeme yazılmaz), adisyon kapandı (TICKET_CLOSED) → kasa farkı kaydı
 *   (tekil; işlenmiş ödemeye fark yazılmaz).
 * - Nakit dışı çevrimdışı ödeme reddedilir; kart "sonra eşle" yalnız
 *   kuyruktan ve panelde eşlenir.
 * - Kapanış anı cihaz saatinden (güvenli sınırlarda), raporlarda işaret ve
 *   süzgeç, gün sonu uyarıları (kuyrukta ödeme, çevrimdışı ödemeler), hesap
 *   yalıtımı (yeni `pos_cash_diffs` tablosu RLS'li; bkz. rls-coverage).
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('POS-10b çevrimdışı ödeme', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  let cashier: Person;
  let deviceToken: string;
  let sC: string;
  let cayId: string;
  let kebapId: string;
  let cash: { id: string };
  let card: { id: string };
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const C = () => terminal(deviceToken, sC);

  const replay = async (ops: object[]) => {
    const res = await C().post('/pos/replay').send({ ops });
    if (res.status !== 200) throw new Error(`Beklenen 200, gelen ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body.results as any[];
  };
  const paymentsOf = async (ticketId: string) => (await db.query(`SELECT * FROM pos_ticket_payments WHERE ticket_id = $1 ORDER BY created_at`, [ticketId])).rows;
  const get = async (id: string) => (await C().get(`/pos/tickets/${id}`).expect(200)).body;

  /**
   * Cihaz saati, bugünün içinde kalarak. Dünden kalan ödemenin satışı süren güne yazılır; test gece
   * yarısından hemen sonra koşarsa birkaç dakika öncesi dündür (İstanbul, gün 00.00'da başlar).
   */
  const minutesAgo = (n: number) => {
    const now = Date.now();
    const midnight = now - ((now + 3 * 3600_000) % (24 * 3600_000));
    return new Date(Math.max(now - n * 60_000, midnight));
  };
  /** Kesikte açılan hızlı satış: açılış + ürünler (kuyruk sırası). */
  function offlineSale(items: string[], at = minutesAgo(10)) {
    const id = randomUUID();
    const clientAt = at.toISOString();
    const ops: any[] = [{ kind: 'OPEN', body: { clientOpId: randomUUID(), id, offline: true, clientAt, tempNumber: 1 } }];
    items.forEach((menuItemId, i) => ops.push({ kind: 'COMMAND', ticketId: id, body: { clientOpId: randomUUID(), version: 1 + i, type: 'ADD_ITEM', menuItemId, offline: true, clientAt } }));
    return { id, ops, nextVersion: 1 + items.length, clientAt };
  }
  const payOp = (ticketId: string, version: number, body: Record<string, unknown>) => ({ kind: 'COMMAND', ticketId, body: { clientOpId: randomUUID(), version, type: 'PAY', paymentMethodId: cash.id, mode: 'AMOUNT', offline: true, clientAt: minutesAgo(5).toISOString(), ...body } });

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kesintisiz Kafe');
    B = await signup(app, 'Başka Kafe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    cashier = await invite('Personel', [{ branchId: A.branchId }], 'Ayşe Kasiyer');
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '1357' }).expect(200);
    cayId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 2_000, taxRateBp: 1000 }).expect(201)).body.id;
    kebapId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kebap', price: 30_000, taxRateBp: 1000 }).expect(201)).body.id;
    const methods = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods;
    cash = methods.find((m: any) => m.kind === 'CASH');
    card = methods.find((m: any) => m.kind === 'CARD');
    const paired = await pairedTerminal(A, A.branchId, 'Kasa');
    deviceToken = paired.deviceToken;
    sC = await login(deviceToken, cashier.membershipId, '1357');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('kuyruktan gelen nakit ödeme: tek ödeme satırı, adisyon kapanır, para üstü doğru, çevrimdışı işaretli; aynı paket ikinci kez → tek ödeme', async () => {
    const sale = offlineSale([kebapId, cayId]);
    const pay = payOp(sale.id, sale.nextVersion, { amount: 32_000, tendered: 50_000, expectedRemaining: 32_000 });
    const res = await replay([...sale.ops, pay]);
    expect(res.map((r) => r.status)).toEqual(['ok', 'ok', 'ok', 'ok']);
    const t = res[3].ticket;
    expect(t).toMatchObject({ id: sale.id, status: 'PAID', total: 32_000, paidTotal: 32_000, changeGiven: 18_000, offline: true });
    expect(t.payments).toEqual([expect.objectContaining({ kind: 'CASH', amount: 32_000, tendered: 50_000, change: 18_000, status: 'SUCCESS', offline: true })]);
    const rows = await paymentsOf(sale.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ client_op_id: pay.body.clientOpId, offline: true, change: 18_000, mode: 'AMOUNT' });
    // Kapanış anı cihaz saati (güvenli sınırlarda): satış internet varken düşeceği güne düşer.
    expect(new Date(t.closedAt).toISOString()).toBe(pay.body.clientAt);
    expect(t.businessDate).not.toBeNull();

    // Yanıt kayboldu, kuyruk aynı paketi yeniden gönderdi: hepsi tekrar, ödeme yine tek.
    const again = await replay([...sale.ops, pay]);
    expect(again.map((r) => r.status)).toEqual(['duplicate', 'duplicate', 'duplicate', 'duplicate']);
    // Doğrudan uçtan aynı anahtarla da tekrar.
    const direct = (await C().post(`/pos/tickets/${sale.id}/commands`).send(pay.body).expect(200)).body;
    expect(direct.duplicate).toBe(true);
    expect(await paymentsOf(sale.id)).toHaveLength(1);
    expect((await db.query(`SELECT count(*)::int AS n FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'PAY'`, [sale.id])).rows[0].n).toBe(1);
  });

  it('yanıtı kaybolan ödeme: önce anahtarla sorulur (uygulandı + ödeme), aynı anahtarla yeniden deneme ikinci ödeme yazmaz; bilinmeyen anahtar "uygulanmadı"', async () => {
    const t0 = (await C().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const t1 = (await cmd(C(), t0, { type: 'ADD_ITEM', menuItemId: cayId, quantity: 2 })).ticket;
    const key = randomUUID();
    // İstek sunucuya ulaştı, yanıt kayboldu (istemci yanıtı görmedi).
    await C().post(`/pos/tickets/${t1.id}/commands`).send({ clientOpId: key, version: t1.version, type: 'PAY', paymentMethodId: cash.id, mode: 'AMOUNT', amount: 4_000, tendered: 5_000, expectedRemaining: 4_000 }).expect(200);
    const st = (await C().get(`/pos/ops/${key}`).expect(200)).body;
    expect(st.ticket.appliedOps.filter((op: string) => op === key)).toHaveLength(1);
    expect(st).toMatchObject({ clientOpId: key, applied: true, type: 'PAY', ticketId: t1.id, payment: { kind: 'CASH', amount: 4_000, change: 1_000, status: 'SUCCESS' } });
    expect(st.ticket).toMatchObject({ id: t1.id, status: 'PAID' });
    // Eski sürümle yeniden deneme bile tekrar sayılır (anahtar sürüm denetiminden önce bakılır).
    const retry = (await C().post(`/pos/tickets/${t1.id}/commands`).send({ clientOpId: key, version: t1.version, type: 'PAY', paymentMethodId: cash.id, mode: 'AMOUNT', amount: 4_000, tendered: 5_000, expectedRemaining: 4_000 }).expect(200)).body;
    expect(retry.duplicate).toBe(true);
    expect(await paymentsOf(t1.id)).toHaveLength(1);

    const unknown = (await C().get(`/pos/ops/${randomUUID()}`).expect(200)).body;
    expect(unknown).toMatchObject({ applied: false, cashDiff: null });
    await C().get('/pos/ops/bozuk').expect(400);
  });

  it('"alınmadı" diye kapatılan ödeme geç gelse de işlenmez; işlenmiş ödeme kapatılamaz; ikisi aynı anda gelirse biri kazanır', async () => {
    const open = async () => {
      const t0 = (await C().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
      return (await cmd(C(), t0, { type: 'ADD_ITEM', menuItemId: cayId })).ticket;
    };
    const direct = (t: any, key: string) => ({ clientOpId: key, version: t.version, type: 'PAY', paymentMethodId: cash.id, mode: 'AMOUNT', amount: 2_000, tendered: 2_000, expectedRemaining: 2_000 });
    const abandon = (t: any, key: string, more = {}) => C().post(`/pos/ops/${key}/abandon`).send({ ticketId: t.id, startedByMembershipId: cashier.membershipId, amount: 2_000, ...more });

    const t = await open();
    const key = randomUUID();
    const closed = (await abandon(t, key).expect(200)).body;
    expect(closed).toMatchObject({ clientOpId: key, applied: false, abandoned: { byName: 'Ayşe Kasiyer' }, ticket: { id: t.id, version: t.version, remaining: 2_000 } });
    expect(closed.ticket.appliedOps).not.toContain(key);
    expect((await abandon(t, key).expect(200)).body.abandoned).toEqual(closed.abandoned);
    expect((await C().get(`/pos/ops/${key}`).expect(200)).body).toMatchObject({ applied: false, abandoned: { byName: 'Ayşe Kasiyer' } });
    // Yolda kalan istek ve kuyruk kopyası sonradan geldi.
    expect((await C().post(`/pos/tickets/${t.id}/commands`).send(direct(t, key)).expect(409)).body.code).toBe('POS_PAYMENT_ABANDONED');
    expect((await replay([payOp(t.id, t.version, { ...direct(t, key) })]))[0]).toMatchObject({ status: 'error', error: { status: 409, code: 'POS_PAYMENT_ABANDONED' } });
    expect(await paymentsOf(t.id)).toHaveLength(0);
    // Hesap yeni bir ödemeyle kapanır.
    await C().post(`/pos/tickets/${t.id}/commands`).send(direct(t, randomUUID())).expect(200);
    expect(await paymentsOf(t.id)).toHaveLength(1);
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'pos.payment_abandoned' AND entity_id = $1`, [t.id])).rows[0].n).toBe(1);

    const paid = await open();
    const done = randomUUID();
    await C().post(`/pos/tickets/${paid.id}/commands`).send(direct(paid, done)).expect(200);
    const late = (await abandon(paid, done).expect(200)).body;
    expect(late).toMatchObject({ applied: true, type: 'PAY', payment: { amount: 2_000, status: 'SUCCESS' } });
    expect(late.abandoned).toBeUndefined();

    for (let i = 0; i < 6; i++) {
      const race = await open();
      const op = randomUUID();
      const [p, a] = await Promise.all([C().post(`/pos/tickets/${race.id}/commands`).send(direct(race, op)), abandon(race, op)]);
      expect(a.status).toBe(200);
      expect(await paymentsOf(race.id)).toHaveLength(a.body.applied ? 1 : 0);
      expect(p.status).toBe(a.body.applied ? 200 : 409);
    }
  });

  it('başkasının başlattığı ödemeyi yalnız onay yetkisi olan kapatır; başka hesap kapatamaz', async () => {
    const t0 = (await C().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const boss = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Meral Müdür');
    await api(A).put(`/pos/staff/${boss.membershipId}/pin`).send({ pin: '8642' }).expect(200);
    const key = randomUUID();
    const body = { ticketId: t0.id, startedByMembershipId: boss.membershipId, amount: 2_000 };
    const url = `/pos/ops/${key}/abandon`;
    expect((await C().post(url).send(body).expect(403)).body.code).toBe('POS_ABANDON_APPROVAL_REQUIRED');
    expect((await C().post(url).send({ ...body, approval: { membershipId: cashier.membershipId, pin: '1357' } }).expect(403)).body.code).toBe('POS_APPROVER_INVALID');
    expect((await C().get(`/pos/ops/${key}`).expect(200)).body.abandoned).toBeUndefined();
    expect((await C().post(url).send({ ...body, approval: { membershipId: boss.membershipId, pin: '8642' } }).expect(200)).body).toMatchObject({ applied: false, abandoned: { byName: 'Ayşe Kasiyer' } });
    const log = (await db.query(`SELECT meta FROM audit_logs WHERE action = 'pos.payment_abandoned' AND entity_id = $1`, [t0.id])).rows;
    expect(log).toEqual([{ meta: expect.objectContaining({ approvedBy: 'Meral Müdür', staff: 'Ayşe Kasiyer', amount: 2_000 }) }]);

    const other = await invite('Personel', [{ branchId: B.branchId }], 'Bora Kasa', B);
    await api(B, B).put(`/pos/staff/${other.membershipId}/pin`).send({ pin: '9753' }).expect(200);
    const term = await pairedTerminal(B, B.branchId, 'B Yedek Kasa');
    const sB = await login(term.deviceToken, other.membershipId, '9753');
    await terminal(term.deviceToken, sB).post(`/pos/ops/${randomUUID()}/abandon`).send({ ...body, startedByMembershipId: other.membershipId }).expect(404);
  });

  it('adisyon başka cihazda değişti: 409 POS_OFFLINE_PAY_STALE (güncel kalanla), ödeme yazılmaz; aynı tutarla kalan değişmediyse uygulanır', async () => {
    const t0 = (await C().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const t1 = (await cmd(C(), t0, { type: 'ADD_ITEM', menuItemId: cayId })).ticket;
    // Cihaz 20,00 ₺ kalan gördü; bu arada başka cihaz bir kebap ekledi.
    const t2 = (await cmd(C(), t1, { type: 'ADD_ITEM', menuItemId: kebapId })).ticket;
    const res = await replay([payOp(t1.id, t2.version, { amount: 2_000, tendered: 2_000, expectedRemaining: 2_000 })]);
    expect(res[0]).toMatchObject({ status: 'error', error: { status: 409, code: 'POS_OFFLINE_PAY_STALE', details: { remaining: 32_000, expectedRemaining: 2_000, amount: 2_000 } } });
    expect(await paymentsOf(t1.id)).toHaveLength(0);
    // "Alınan nakdi işle": cihaz güncel kalanı onaylayıp yeni beklentiyle gönderir; tutar yine alınan nakit.
    const ok = await replay([payOp(t1.id, t2.version, { amount: 2_000, tendered: 2_000, expectedRemaining: 32_000 })]);
    expect(ok[0].status).toBe('ok');
    expect(ok[0].ticket).toMatchObject({ status: 'OPEN', paidTotal: 2_000, remaining: 30_000 });
  });

  // Aynı örnek ve tutarlar kasanın kendi hesabında: apps/web/src/pages/pos/kesintiTutari.test.ts
  it('yüzde servis, yüzde indirim ve kampanyada kuyruktaki ürünle bulunan kalan sunucununkiyle aynı; kısmi ödemeden sonra kampanya değişmez', async () => {
    const policy = { businessId: A.businessId, serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: true, serviceChargeOrderTypes: ['TAKEAWAY'], allowedDiscountRates: [], onlyDefinedDiscounts: false };
    await api(A).put('/pos/ops/policy').send(policy).expect(200);
    const promo = (await api(A).post('/pos/ops/promotions').send({ businessId: A.businessId, name: 'Çay indirimi', itemIds: [cayId], effectType: 'PERCENT', effectValue: 2500 }).expect(201)).body;
    // Kesintideki sipariş kampanya açıldıktan sonra verilmiş olsun.
    await db.query(`UPDATE pos_promotions SET created_at = now() - interval '1 day' WHERE id = $1`, [promo.id]);
    try {
      const ops = (await C().get('/pos/terminal/ops').expect(200)).body;
      expect(ops.policy).toMatchObject({ serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: true, serviceChargeOrderTypes: ['TAKEAWAY'] });
      expect(ops.autoPromotions.items).toEqual([expect.objectContaining({ id: promo.id, effectValue: 2500 })]);
      const t0 = (await C().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
      await db.query(`UPDATE pos_tickets SET discount_type = 'PERCENT', discount_value = 1000 WHERE id = $1`, [t0.id]);
      const t1 = (await cmd(C(), t0, { type: 'ADD_ITEM', menuItemId: kebapId })).ticket;
      expect(t1).toMatchObject({ total: 29_700, serviceCharge: { type: 'PERCENT', value: 1000 }, discount: { type: 'PERCENT', value: 1000, maxAmount: null } });
      const later = (menuItemId: string, version: number) => ({ kind: 'COMMAND', ticketId: t0.id, body: { clientOpId: randomUUID(), version, type: 'ADD_ITEM', menuItemId, offline: true, clientAt: new Date().toISOString() } });
      // (300 + 15) − %10 + %10 servis = 311,85; sonra çay indirimsiz: (300 + 15 + 20) → 331,65.
      const res = await replay([later(cayId, t1.version), payOp(t0.id, t1.version + 1, { amount: 10_000, tendered: 10_000, expectedRemaining: 31_185 }), later(cayId, t1.version + 2), payOp(t0.id, t1.version + 3, { amount: 23_165, tendered: 23_165, expectedRemaining: 23_165 })]);
      expect(res.map((r) => r.error ?? r.status)).toEqual(['ok', 'ok', 'ok', 'ok']);
      expect(res[3].ticket).toMatchObject({ status: 'PAID', total: 33_165, promoTotal: 500, paidTotal: 33_165 });
    } finally {
      await db.query(`UPDATE pos_promotions SET active = false WHERE id = $1`, [promo.id]);
      await api(A).put('/pos/ops/policy').send({ ...policy, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false }).expect(200);
    }
  });

  it('adisyon başka cihazda kapandı: TICKET_CLOSED; kasa farkı kaydı tekil ve RLS\'li; işlenmiş ödemeye fark yazılmaz', async () => {
    const t0 = (await C().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const t1 = (await cmd(C(), t0, { type: 'ADD_ITEM', menuItemId: cayId })).ticket;
    const paid = (await cmd(C(), t1, { type: 'PAY', paymentMethodId: card.id })).ticket;
    expect(paid.status).toBe('PAID');
    const queued = payOp(t1.id, t1.version, { amount: 2_000, tendered: 5_000, expectedRemaining: 2_000 });
    // Eski sürümle: 409 TICKET_VERSION (güncel adisyonla); istemci güncel sürümle yeniden gönderir → TICKET_CLOSED.
    const first = await replay([queued]);
    expect(first[0]).toMatchObject({ status: 'error', error: { status: 409, code: 'TICKET_VERSION', details: { ticket: { status: 'PAID' } } } });
    const res = await replay([{ ...queued, body: { ...queued.body, version: paid.version } }]);
    expect(res[0]).toMatchObject({ status: 'error', error: { status: 409, code: 'TICKET_CLOSED' } });
    expect((await paymentsOf(t1.id)).filter((p) => p.kind === 'CASH')).toHaveLength(0);

    const body = { clientOpId: queued.body.clientOpId, ticketId: t1.id, paymentMethodId: cash.id, amount: 2_000, resolution: 'REFUNDED', reason: 'TICKET_CLOSED', note: 'Müşteriye geri verildi', clientAt: queued.body.clientAt };
    const d1 = (await C().post('/pos/offline/cash-diffs').send(body).expect(201)).body;
    expect(d1).toMatchObject({ duplicate: false, diff: { amount: 2_000, resolution: 'REFUNDED', reason: 'TICKET_CLOSED', ticketNumber: t1.number, staffName: 'Ayşe Kasiyer' } });
    const d2 = (await C().post('/pos/offline/cash-diffs').send(body).expect(201)).body;
    expect(d2).toMatchObject({ duplicate: true, diff: { id: d1.diff.id } });
    expect((await db.query(`SELECT count(*)::int AS n FROM pos_cash_diffs WHERE client_op_id = $1`, [body.clientOpId])).rows[0].n).toBe(1);
    expect((await C().get(`/pos/ops/${body.clientOpId}`).expect(200)).body).toMatchObject({ applied: false, cashDiff: { id: d1.diff.id, amount: 2_000 } });
    await C().post('/pos/offline/cash-diffs').send({ ...body, amount: 0 }).expect(400);
    await C().post('/pos/offline/cash-diffs').send({ ...body, clientOpId: randomUUID(), resolution: 'LOST' }).expect(400);

    // Ödeme o anahtarla işlendiyse fark yazılmaz (aynı para iki yere gitmez).
    const t3 = (await cmd(C(), (await C().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket, { type: 'ADD_ITEM', menuItemId: cayId })).ticket;
    const key = randomUUID();
    await C().post(`/pos/tickets/${t3.id}/commands`).send({ clientOpId: key, version: t3.version, type: 'PAY', paymentMethodId: cash.id, mode: 'AMOUNT', amount: 2_000 }).expect(200);
    const taken = await C().post('/pos/offline/cash-diffs').send({ ...body, clientOpId: key, ticketId: t3.id, reason: 'AMOUNT_CHANGED' }).expect(409);
    expect(taken.body.code).toBe('POS_OP_APPLIED');
    const excess = await C().post('/pos/offline/cash-diffs').send({ ...body, clientOpId: key, ticketId: t3.id, reason: 'OVERPAID' }).expect(409);
    expect(excess.body.code).toBe('POS_OP_APPLIED');
    const mismatch = await C().post('/pos/offline/cash-diffs').send({ ...body, amount: 1500 }).expect(409);
    expect(mismatch.body.code).toBe('POS_CASH_DIFF_CONFLICT');
    expect((await db.query('SELECT count(*)::int AS n FROM pos_cash_diffs WHERE client_op_id = $1', [key])).rows[0].n).toBe(0);

    // Hesap yalıtımı: başka hesabın terminali bu anahtarı göremez.
    const pairedB = await pairedTerminal(B, B.branchId, 'B Kasa');
    const ownerB = await invite('Personel', [{ branchId: B.branchId }], 'Bora Kasiyer', B);
    await api(B, B).put(`/pos/staff/${ownerB.membershipId}/pin`).send({ pin: '2468' }).expect(200);
    const sB = await login(pairedB.deviceToken, ownerB.membershipId, '2468');
    expect((await terminal(pairedB.deviceToken, sB).get(`/pos/ops/${body.clientOpId}`).expect(200)).body).toMatchObject({ applied: false, cashDiff: null });
    expect((await terminal(pairedB.deviceToken, sB).get(`/pos/ops/${key}`).expect(200)).body).toMatchObject({ applied: false });
  });

  it('nakit dışı çevrimdışı ödeme reddedilir; kart "sonra eşle" yalnız kuyruktan, terminale gitmez, panelde eşlenir', async () => {
    const sale = offlineSale([cayId]);
    const res = await replay([...sale.ops, payOp(sale.id, sale.nextVersion, { paymentMethodId: card.id, amount: 2_000, expectedRemaining: 2_000 })]);
    expect(res.at(-1)).toMatchObject({ status: 'error', error: { status: 400, code: 'POS_OFFLINE_PAYMENT_KIND' } });
    // Kalem ya da bölme biçimi kesikte yok.
    const items = await replay([payOp(sale.id, sale.nextVersion, { mode: 'ITEMS', lines: [{ lineId: (await get(sale.id)).lines[0].id, quantity: 1 }] })]);
    expect(items[0]).toMatchObject({ status: 'error', error: { code: 'POS_OFFLINE_PAYMENT_MODE' } });

    const blocked = await replay([payOp(sale.id, sale.nextVersion, { paymentMethodId: card.id, amount: 2_000, expectedRemaining: 2_000, matchLater: true })]);
    expect(blocked[0]).toMatchObject({ status: 'error', error: { code: 'POS_CARD_LATER_DISABLED' } });
    expect(await paymentsOf(sale.id)).toEqual([]);
    await api(A).put('/pos/settings').send({ businessId: A.businessId, offline: { cardLater: true } }).expect(200);
    const wrongKind = await replay([payOp(sale.id, sale.nextVersion, {amount: 2_000, matchLater: true})]);
    expect(wrongKind[0]).toMatchObject({status:'error',error:{code:'POS_OFFLINE_PAYMENT_KIND'}});
    const later = await replay([payOp(sale.id, sale.nextVersion, { paymentMethodId: card.id, amount: 2_000, expectedRemaining: 2_000, matchLater: true })]);
    expect(later[0].status).toBe('ok');
    expect(later[0].ticket).toMatchObject({ status: 'PAID' });
    expect(later[0].ticket.payments[0]).toMatchObject({ kind: 'CARD', status: 'SUCCESS', source: 'MANUAL', matchStatus: 'UNMATCHED', offline: true });

    // İnternet varken "sonra eşle" yok (kart terminalden çekilir).
    const t0 = (await C().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const t1 = (await cmd(C(), t0, { type: 'ADD_ITEM', menuItemId: cayId })).ticket;
    const online = await cmd(C(), t1, { type: 'PAY', paymentMethodId: card.id, matchLater: true }, 400);
    expect(online.code).toBe('POS_MATCH_LATER_ONLINE');

    // Panel: eşlenecek kartlar listesi ve eşleme.
    const list = (await api(A).get('/pos-admin/reports/payments').query({ businessId: A.businessId, match: 'UNMATCHED' }).expect(200)).body;
    expect(list.rows.map((r: any) => r.ticketId)).toEqual([sale.id]);
    expect(list.rows[0]).toMatchObject({ matchStatus: 'UNMATCHED', matchLabel: 'Eşlenecek', offline: true, offlineLabel: 'Çevrimdışı' });
    const paymentId = later[0].ticket.payments[0].id;
    await api(A).post(`/pos-admin/tickets/${sale.id}/payments/${paymentId}/match`).send({ result: 'MATCHED', cardLast4: '12a4' }).expect(400);
    const matched = (await api(A).post(`/pos-admin/tickets/${sale.id}/payments/${paymentId}/match`).send({ result: 'MATCHED', cardLast4: '4242', authCode: 'A1B2', note: 'Gün sonu raporunda var' }).expect(200)).body;
    expect(matched.ticket.payments[0]).toMatchObject({ matchStatus: 'MATCHED', cardLast4: '4242', authCode: 'A1B2' });
    const detail = (await api(A).get(`/pos-admin/tickets/${sale.id}`).expect(200)).body;
    expect(detail.events.map((e: any) => e.type)).toContain('PAYMENT_MATCH');
    expect(detail.panel.can.matchPayment).toBe(true);
    const cashPm = detail.ticket.payments[0];
    expect(cashPm.offline).toBe(true);
    // Eşlenmeyecek ödeme (sonra eşle değil) 409.
    const plain = (await paymentsOf(t1.id))[0];
    if (plain) await api(A).post(`/pos-admin/tickets/${t1.id}/payments/${plain.id}/match`).send({ result: 'MATCHED' }).expect(409);
    // Yetkisiz personel eşleyemez.
    await api(cashier).post(`/pos-admin/tickets/${sale.id}/payments/${paymentId}/match`).send({ result: 'NOT_FOUND' }).expect(403);
  });

  it('cihaz saati güvenli sınır dışındaysa kapanış sunucu saatidir; raporda "Çevrimdışı" süzgeci ve terminal fiş listesinde işaret', async () => {
    const sale = offlineSale([cayId], new Date(Date.now() - 15 * 3600_000));
    const pay = payOp(sale.id, sale.nextVersion, { amount: 2_000, expectedRemaining: 2_000, clientAt: new Date(Date.now() - 14 * 3600_000).toISOString() });
    const res = await replay([...sale.ops, pay]);
    expect(res.at(-1).status).toBe('ok');
    expect(Math.abs(new Date(res.at(-1).ticket.closedAt).getTime() - Date.now())).toBeLessThan(60_000);

    const only = (await api(A).get('/pos-admin/reports/payments').query({ businessId: A.businessId, offline: 'only' }).expect(200)).body;
    expect(only.rows.length).toBeGreaterThan(0);
    expect(only.rows.every((r: any) => r.offline === true)).toBe(true);
    const none = (await api(A).get('/pos-admin/reports/payments').query({ businessId: A.businessId, offline: 'exclude' }).expect(200)).body;
    expect(none.rows.every((r: any) => r.offline === false)).toBe(true);
    const csv = await api(A).get('/pos-admin/reports/payments').query({ businessId: A.businessId, offline: 'only', format: 'csv' }).expect(200);
    expect(csv.text).toContain('Çevrimdışı');
    await api(A).get('/pos-admin/reports/payments').query({ businessId: A.businessId, offline: 'belki' }).expect(400);

    const receipts = (await C().get('/pos/receipts').query({ offline: 'only' }).expect(200)).body;
    expect(receipts.rows.some((r: any) => r.id === sale.id && r.offline === true)).toBe(true);
    const onlineOnly = (await C().get('/pos/receipts').query({ offline: 'exclude' }).expect(200)).body;
    expect(onlineOnly.rows.some((r: any) => r.id === sale.id)).toBe(false);

    const diffs = (await api(A).get('/pos-admin/reports/cash-diffs').query({ businessId: A.businessId }).expect(200)).body;
    expect(diffs.rows[0]).toMatchObject({ amount: 2_000, resolutionLabel: 'Müşteriye iade edildi', reasonLabel: 'Adisyon başka cihazda kapandı' });
  });

  it('gün sonu: cihaz kuyruğunda ödeme bildirdiyse onay gerekçe ister; çevrimdışı alınan ödemeler sayılır', async () => {
    await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    const sale = offlineSale([cayId]);
    const res = await replay([...sale.ops, payOp(sale.id, sale.nextVersion, { amount: 2_000, expectedRemaining: 2_000 })]);
    const day = res.at(-1).ticket.businessDate;
    await C().post('/pos/terminal/queue-status').send({ pending: 3, payments: 1, paymentTotal: 4_500, oldestAt: new Date().toISOString() }).expect(200);
    await C().post('/pos/terminal/queue-status').send({ pending: -1, payments: 0, paymentTotal: 0 }).expect(400);
    const form = (await api(A).get('/finance/closings/form').query({ branchId: A.branchId, businessDate: day }).expect(200)).body;
    const codes = form.warnings.map((w: any) => w.code);
    expect(codes).toEqual(expect.arrayContaining(['POS_OFFLINE_QUEUE', 'POS_OFFLINE_PAYMENTS']));
    expect(form.warnings.find((w: any) => w.code === 'POS_OFFLINE_QUEUE').message).toContain('Kasa: 1 ödeme');
    // Uyarılar ekranın dilinde gelir.
    const en = (await api(A).get('/finance/closings/form').query({ branchId: A.branchId, businessDate: day }).set('Accept-Language', 'en').expect(200)).body.warnings;
    expect(en.find((w: any) => w.code === 'POS_OFFLINE_QUEUE').message).toMatch(/^There are offline payments not yet sent .*Kasa: payments 1 \(/);
    expect(en.find((w: any) => w.code === 'POS_OFFLINE_PAYMENTS').message).toMatch(/^Payments taken offline this day: \d+ \(/);
    // Kuyruk boşaldı: uyarı kalkar, terminalin son eşitlemesi yenilenir.
    await C().post('/pos/terminal/queue-status').send({ pending: 0, payments: 0, paymentTotal: 0, oldestAt: null }).expect(200);
    const after = (await api(A).get('/finance/closings/form').query({ branchId: A.branchId, businessDate: day }).expect(200)).body;
    expect(after.warnings.map((w: any) => w.code)).not.toContain('POS_OFFLINE_QUEUE');
    const term = (await db.query(`SELECT queue_pending, last_sync_at FROM pos_terminals WHERE id = (SELECT terminal_id FROM pos_tickets WHERE id = $1)`, [sale.id])).rows[0];
    expect(term.queue_pending).toBe(0);
    expect(term.last_sync_at).not.toBeNull();
  });

  it('POS-8 gün sonu: cihaz kuyruğunda ödeme varken Z "POS_OFFLINE_QUEUE" ile durur, bilerek kapatılır; sonra gelen kuyruk nakdi DAY_CLOSED (409) ile döner, kuyruk durmaz', async () => {
    const sale = offlineSale([cayId]);
    const paidRes = await replay([...sale.ops, payOp(sale.id, sale.nextVersion, { amount: 2_000, tendered: 5_000, expectedRemaining: 2_000 })]);
    expect(paidRes.at(-1)).toMatchObject({ status: 'ok' });
    // Kalan açık adisyonlar başka senaryolardan: gün sonu bunları zaten durdurur (POS-8), burada temizlenir.
    await db.query(`UPDATE pos_tickets SET status = 'CANCELLED' WHERE branch_id = $1 AND status = 'OPEN'`, [A.branchId]);
    const late = offlineSale([cayId]);
    await replay(late.ops);
    await C().post('/pos/terminal/queue-status').send({ pending: 1, payments: 1, paymentTotal: 2_000, oldestAt: new Date().toISOString() }).expect(200);
    const state = (await C().get('/pos/day-end').expect(200)).body;
    expect(state.control.offline).toMatchObject({ queues: [expect.objectContaining({ payments: 1, amount: 2_000 })], payments: { count: expect.any(Number) } });
    expect(state.control.offline.payments.count).toBeGreaterThanOrEqual(1);
    // Açık adisyon olarak "late" var: önce o da kapatılır (kuyruktaki ödemesi cihazda bekliyor varsayımı).
    await db.query(`UPDATE pos_tickets SET status = 'CANCELLED' WHERE id = $1`, [late.id]);
    const body = { sessionId: state.session.id, cash: 0, banks: [], mobile: 0, carryOver: 0, reason: 'Deneme sayımı' };
    const blocked = await C().post('/pos/day-end').send(body).expect(409);
    expect(blocked.body.code).toBe('POS_OFFLINE_QUEUE');
    expect(blocked.body.message).toContain('1 ödeme');
    await C().post('/pos/day-end').send({ ...body, offlineQueueAck: true }).expect(200);
    const z = (await db.query(`SELECT detail FROM pos_cash_movements WHERE branch_id = $1 AND kind = 'Z' ORDER BY created_at DESC LIMIT 1`, [A.branchId])).rows[0];
    expect(z.detail.offlineQueue).toEqual([expect.objectContaining({ payments: 1 })]);

    // Gün kapandıktan sonra cihaz bağlanır: kuyruktaki nakit o güne yazılamaz → 409 DAY_CLOSED (istemci kasa farkı sunar).
    sC = await login(deviceToken, cashier.membershipId, '1357');
    const other = offlineSale([cayId]);
    const after = await replay([payOp(sale.id, paidRes.at(-1).ticket.version, { amount: 1_000, expectedRemaining: 0 })]);
    expect(after[0]).toMatchObject({ status: 'error' });
    expect(['DAY_CLOSED', 'TICKET_CLOSED']).toContain(after[0].error.code);
    const opened = await replay(other.ops);
    expect(opened[0].status).toBe('error');
    expect(opened[0].error).toMatchObject({ status: 409, code: 'DAY_CLOSED' });
  });
});
