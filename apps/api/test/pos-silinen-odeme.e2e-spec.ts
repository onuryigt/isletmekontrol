/**
 * Yanlışlıkla silinen ödemenin geri alınması: aynı kayıt geçerli olur, adisyon ve kasa toplamı
 * eski hâline döner; parası başka yolla geri verilmiş ya da yeri dolmuş ödeme geri gelmez.
 */
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('silinen ödemeyi geri alma', () => {
  let k: Pos5;
  const run = (t: any, body: object, status = 200, who = k.M()) => k.kit.cmd(who, t, body as any, status);
  const pay = async (t: any, body: object = {}) => (await run(t, { type: 'PAY', paymentMethodId: k.methods.cash.id, ...body })).ticket;
  const del = async (t: any, n = 0) => (await run(t, { type: 'PAYMENT_VOID', paymentId: t.payments[n].id, reason: 'Yanlış tutar' })).ticket;
  const restore = (t: any, n = 0) => ({ type: 'PAYMENT_RESTORE', paymentId: t.payments[n].id });

  beforeAll(async () => {
    k = await pos5Setup('Geri Ödeme Kafe');
  });
  afterAll(async () => k?.close());

  it('ödeme aynı kayıtla döner, tam ödenince adisyon kapanır ve satışa yansır', async () => {
    let t = await pay(await k.ticketWith(k.M(), [[k.items.kebap, 2]]), { mode: 'AMOUNT', amount: 20_000 });
    const first = t.payments[0];
    t = await del(t);
    expect(t).toMatchObject({ paidTotal: 0, payments: [{ status: 'VOIDED' }] });
    t = (await run(t, restore(t))).ticket;
    expect(t).toMatchObject({ status: 'OPEN', paidTotal: 20_000 });
    expect(t.payments[0]).toMatchObject({ id: first.id, status: 'SUCCESS', takenByName: first.takenByName });
    t = await pay(t);
    expect(t).toMatchObject({ status: 'PAID', paidTotal: 60_000 });
    t = (await run(t, { type: 'REOPEN', reason: 'Ödeme düzeltme' })).ticket;
    t = await del(t, 1);
    const back = await run(t, restore(t, 1));
    expect(back.ticket).toMatchObject({ status: 'PAID', total: 60_000, paidTotal: 60_000 });
    const sale = await k.saleOf(t.id);
    expect((await k.db.query('SELECT sum(amount)::int AS n FROM sale_payments WHERE sale_id = $1', [sale.id])).rows[0].n).toBe(60_000);
    expect((await k.db.query(`SELECT count(*)::int AS n FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'PAYMENT_RESTORE'`, [t.id])).rows[0].n).toBe(2);
  });

  it('kalem bazlı ödeme kalemleriyle döner; ürün başka ödemeyle ödendiyse dönmez', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 1], [k.items.tatli, 1]]);
    const items = { mode: 'ITEMS', lines: [{ lineId: t.lines[0].id, quantity: 1 }] };
    t = await del(await pay(t, items));
    const again = (await run(t, restore(t))).ticket;
    expect(again.lines[0]).toMatchObject({ paidQuantity: 1 });
    t = await pay(await del(again), items);
    expect(['POS_PAYMENT_EXCEEDS', 'POS_PAYMENT_LINES_CHANGED']).toContain((await run(t, restore(t), 409)).code);
  });

  it('panelde eski sayfadan verilen onay, adisyon bu arada değiştiyse hiçbir şey yazmaz', async () => {
    let t = await pay(await k.ticketWith(k.M(), [[k.items.kebap, 2]]), { mode: 'AMOUNT', amount: 20_000 });
    const panel = k.kit.api(k.A), url = (what: string) => `/pos-admin/tickets/${t.id}/payments/${t.payments[0].id}/${what}`;
    const read = async () => (await panel.get('/pos-admin/tickets/' + t.id).expect(200)).body.ticket;
    t = await del(t);
    const unlock = () => k.M().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    const old = (await read()).version;
    expect(old).toBe(t.version);
    // Öbür yönetici geri alır ve yeniden siler: kayıt aynı görünür ama onay eskidir.
    t = await del((await run(t, restore(t))).ticket);
    await unlock();
    const res = (await panel.post(url('restore')).send({ expectedVersion: old }).expect(409)).body;
    expect(res).toMatchObject({ code: 'TICKET_VERSION', ticket: { version: t.version, paidTotal: 0 } });
    expect(await read()).toMatchObject({ version: t.version, paidTotal: 0 });
    const back = (await panel.post(url('restore')).send({ expectedVersion: t.version }).expect(200)).body.ticket;
    expect(back.payments[0]).toMatchObject({ status: 'SUCCESS' });
    for (const what of ['void', 'return']) {
      expect((await panel.post(url(what)).send({ reason: 'Yanlış tutar', expectedVersion: old }).expect(409)).body.code).toBe('TICKET_VERSION');
    }
    await panel.post(url('restore')).send({ expectedVersion: 'x' }).expect(400);
    expect(await read()).toMatchObject({ version: back.version, paidTotal: 20_000 });
  });

  it('geçerli ödeme, puan ve ödenmez gibi türler, yetkisiz kişi ve kasası sayılmış ödeme geri çevrilir', async () => {
    let t = await pay(await k.ticketWith(k.M(), [[k.items.kebap, 1]]), { mode: 'AMOUNT', amount: 10_000 });
    expect((await run(t, restore(t), 400)).code).toBe('POS_PAYMENT_STATE');
    t = await del(t);
    await k.M().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    expect((await run(t, restore(t), 403, k.W())).code).toBe('POS_PAYMENT_NOT_ALLOWED');
    await k.W().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    let u = (await run(await k.ticketWith(k.M(), [[k.items.kebap, 1]]), { type: 'PAY', paymentMethodId: k.methods.unpaid.id, reason: 'Personel yemeği' })).ticket;
    if (u.status === 'PAID') u = (await run(u, { type: 'REOPEN', reason: 'Ödeme düzeltme' })).ticket;
    u = await del(u);
    expect((await run(u, restore(u), 409)).code).toBe('POS_PAYMENT_NOT_RESTORABLE');
    await k.db.query(`UPDATE pos_drawer_sessions SET closed_at = now() WHERE branch_id = $1 AND closed_at IS NULL`, [k.A.branchId]);
    await run(t, restore(t), 409);
    expect((await k.db.query('SELECT status FROM pos_ticket_payments WHERE id = $1', [t.payments[0].id])).rows[0].status).toBe('VOIDED');
  });

  it('panelden de geri alınır', async () => {
    const s = await pos5Setup('Panel Geri Kafe');
    try {
      let t = await s.ticketWith(s.M(), [[s.items.kebap, 1]]);
      t = (await s.kit.cmd(s.M(), t, { type: 'PAY', paymentMethodId: s.methods.cash.id, mode: 'AMOUNT', amount: 10_000 })).ticket;
      t = (await s.kit.cmd(s.M(), t, { type: 'PAYMENT_VOID', paymentId: t.payments[0].id, reason: 'Yanlış tutar' })).ticket;
      await s.M().post(`/pos/tickets/${t.id}/unlock`).expect(200);
      const res = await s.kit.api(s.A).post(`/pos-admin/tickets/${t.id}/payments/${t.payments[0].id}/restore`).send({}).expect(200);
      expect(res.body.ticket).toMatchObject({ paidTotal: 10_000 });
    } finally {
      await s.close();
    }
  });
});
