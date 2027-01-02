/** Kartını göstermeyi unutan müşteri, dijital fişinden o adisyonun puanını alır: süre, tek kullanım, günlük sınır, iade. */
import request from 'supertest';

import { receiptTrackingUrl } from '../src/pos/qr/receipt-tracking';
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('fişten puan', () => {
  let k: Pos5;
  let appToken: string;
  let n = 0;
  const http = () => request(k.app.getHttpServer());
  const link = (ticketId: string) => receiptTrackingUrl({ accountId: k.A.accountId, branchId: k.A.branchId, ticketId }, Date.now(), 'receipt').split('#')[1];
  const receipt = async (ticketId: string) => (await http().post('/pos/qr/receipt').send({ token: link(ticketId) }).expect(200)).body;
  const join = async () => (await http().post('/mobile-app/join').set('x-app-token', appToken).send({ name: `Üye ${++n}`, consent: true }).expect(201)).body as { code: string; session: string };
  const claim = (session: string, token: string) => http().post('/mobile-app/receipt-claim').set('x-member-session', session).send({ token });
  const me = async (session: string) => (await http().get('/mobile-app/me').set('x-member-session', session).expect(200)).body.member;
  const open = (qty = 1) => k.ticketWith(k.M(), [[k.items.kebap, qty]]);
  const pay = async (t: any) => (await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
  const paid = async (qty = 1) => pay(await open(qty));
  const setting = (receiptClaim: boolean) => k.kit.api(k.A).put('/pos-admin/loyalty/control/receipt-claim').send({ businessId: k.A.businessId, receiptClaim });

  beforeAll(async () => {
    k = await pos5Setup('Fiş Puan Kafe');
    await k.kit.api(k.A).put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    await k.kit.api(k.A).put('/loyalty/program').send({ businessId: k.A.businessId, type: 'POINTS', active: true, name: 'Puan', earnRateBp: 500 }).expect(200);
    appToken = (await k.kit.api(k.A).get('/mobile-admin').query({ businessId: k.A.businessId }).expect(200)).body.appToken;
  });
  afterAll(async () => k?.close());

  it('ayar kapalı gelir: fişte düğme yoktur, istek puan yazmaz', async () => {
    const t = await paid();
    expect((await receipt(t.id)).claim).toBeNull();
    const m = await join();
    await claim(m.session, link(t.id)).expect(409);
    expect((await me(m.session)).balance).toBe(0);
  });

  it('açılınca fişin puanı karta bir kez yazılır; satışın müşterisi de o üyedir', async () => {
    await setting(true).expect(200);
    expect((await k.kit.api(k.A).get('/pos-admin/loyalty/control/insights').query({ businessId: k.A.businessId }).expect(200)).body.receiptClaim).toBe(true);
    const t = await paid(2);
    expect((await receipt(t.id)).claim).toEqual({ appToken });
    const m = await join();
    expect((await claim(m.session, link(t.id)).expect(200)).body).toEqual({ points: 3_000, balance: 3_000 });
    // Bağlantı koparsa yeniden denenir: ikinci puan yazılmaz.
    expect((await claim(m.session, link(t.id)).expect(200)).body).toEqual({ points: 3_000, balance: 3_000 });
    expect(await me(m.session)).toMatchObject({ balance: 3_000, visitCount: 1 });
    expect((await k.db.query(`SELECT t.total, t.customer_ref, s.customer_ref AS sale_ref, s.total AS sale_total FROM pos_tickets t JOIN sales s ON s.id = t.sale_id WHERE t.id = $1`, [t.id])).rows[0])
      .toEqual({ total: 60_000, customer_ref: `c:${m.code}`, sale_ref: `c:${m.code}`, sale_total: 60_000 });
    // Alınan fişte düğme kalmaz; fişi bulan başkası da alamaz.
    expect((await receipt(t.id)).claim).toBeNull();
    const other = await join();
    await claim(other.session, link(t.id)).expect(409);
    expect((await me(other.session)).balance).toBe(0);
  });

  it('aynı fişi aynı anda isteyen iki kişiden yalnız biri alır', async () => {
    const t = await paid();
    const two = [await join(), await join()];
    const res = await Promise.all(two.map((m) => claim(m.session, link(t.id))));
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    const balances = await Promise.all(two.map(async (m) => (await me(m.session)).balance));
    expect(balances.sort()).toEqual([0, 1_500]);
  });

  it('bir üye bir günde bir fişin puanını alır: aynı anda iki fiş de sınırı geçmez', async () => {
    const [x, y] = [await paid(), await paid()];
    const m = await join();
    const res = await Promise.all([claim(m.session, link(x.id)), claim(m.session, link(y.id))]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await me(m.session)).balance).toBe(1_500);
  });

  it('ödenmemiş, iade edilmiş, müşterisi olan ve iki günden eski fiş puan vermez', async () => {
    const m = await join();
    const unpaid = await open();
    expect((await receipt(unpaid.id)).claim).toBeNull();
    await claim(m.session, link(unpaid.id)).expect(409);

    const old = await paid();
    await k.db.query(`UPDATE pos_tickets SET closed_at = now() - interval '49 hours' WHERE id = $1`, [old.id]);
    expect((await receipt(old.id)).claim).toBeNull();
    await claim(m.session, link(old.id)).expect(409);

    const refunded = await paid();
    await k.db.query(`UPDATE pos_tickets SET refunded_total = 100 WHERE id = $1`, [refunded.id]);
    expect((await receipt(refunded.id)).claim).toBeNull();
    await claim(m.session, link(refunded.id)).expect(409);

    const t = await open();
    const owned = await pay((await k.kit.cmd(k.M(), t, { type: 'SET_CUSTOMER', customer: '05321112233' })).ticket);
    expect((await receipt(owned.id)).claim).toBeNull();
    await claim(m.session, link(owned.id)).expect(409);
    expect((await me(m.session)).balance).toBe(0);
  });

  it('sonradan iade edilirse alınan puan geri alınır', async () => {
    const t = await paid();
    const m = await join();
    await claim(m.session, link(t.id)).expect(200);
    // Puan yazılınca adisyonun sürümü arttı: güncel hâli çakışma yanıtından alınır.
    const fresh = (await k.kit.cmd(k.M(), t, { type: 'SET_TICKET_NOTE', ticketNote: '-' }, 409)).ticket ?? t;
    await k.kit.cmd(k.M(), fresh, { type: 'REFUND', reason: 'Müşteri iade etti' });
    expect((await me(m.session)).balance).toBe(0);
  });

  it('kartı dondurulan üye, puan kazandırmayan fiş, bozuk kod ve oturumsuz istek puan almaz', async () => {
    const m = await join();
    const t = await paid();
    await k.db.query(`UPDATE loyalty_members SET frozen_at = now() WHERE code = $1`, [m.code]);
    await claim(m.session, link(t.id)).expect(409);
    await k.db.query(`UPDATE loyalty_members SET frozen_at = NULL WHERE code = $1`, [m.code]);
    await claim(m.session, 'x'.repeat(112)).expect(404);
    await claim('yok', link(t.id)).expect(401);
    await k.db.query(`UPDATE loyalty_programs SET min_spend = 999999`);
    await claim(m.session, link(t.id)).expect(409);
    expect((await k.db.query('SELECT customer_ref FROM pos_tickets WHERE id = $1', [t.id])).rows[0].customer_ref).toBeNull();
    await k.db.query(`UPDATE loyalty_programs SET min_spend = 0`);
    await claim(m.session, link(t.id)).expect(200);
  });
});
