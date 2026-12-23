import { randomUUID } from 'node:crypto';
import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(120000);

/** Panelden adisyona parça ödeme eklenirken yanıt kaybolursa aynı kimlikle gelen tekrar ikinci ödeme yazmaz. */
describe('Panelden adisyona ödeme tekrarı', () => {
  let k: Pos5;
  beforeAll(async () => { k = await pos5Setup('Panel tekrar', ['FINANCE']); });
  afterAll(async () => k?.close());
  const pay = (id: string, body: object) => k.kit.api(k.A).post(`/pos-admin/tickets/${id}/payments`).send(body);
  const rows = async (id: string) => (await k.db.query('SELECT amount, note, source FROM pos_ticket_payments WHERE ticket_id=$1 ORDER BY created_at', [id])).rows;
  const part = (extra: object = {}) => ({ clientRequestId: randomUUID(), paymentMethodId: k.methods.cash.id, amount: 10000, note: 'Telefon', ...extra });

  it('parça ödemenin tekrarı bir kez yazılır; başka içerik ve başka adisyon reddedilir', async () => {
    const t = await k.ticketWith(k.M(), [[k.items.kebap, 1]]), other = await k.ticketWith(k.M(), [[k.items.kebap, 1]]);
    const detail = (await k.kit.api(k.A).get(`/pos-admin/tickets/${t.id}`).expect(200)).body;
    expect(detail.panel).toMatchObject({ acceptsRequestId: true });
    const body = part();
    const first = (await pay(t.id, body).expect(200)).body;
    expect(first).not.toHaveProperty('duplicate');
    expect((await pay(t.id, body).expect(200)).body).toMatchObject({ duplicate: true, ticket: { paidTotal: 10000 } });
    for (const extra of [{ amount: 10001 }, { amount: undefined }, { note: 'x' }, { paymentMethodId: k.methods.card.id }])
      expect((await pay(t.id, { ...body, ...extra }).expect(409)).body.code).toBe('REQUEST_ID_REUSED');
    expect((await pay(other.id, body).expect(409)).body.code).toBe('REQUEST_ID_REUSED');
    expect(await rows(t.id)).toEqual([{ amount: 10000, note: 'Telefon', source: 'PANEL' }]);
    expect(await rows(other.id)).toEqual([]);
    // Eş zamanlı istekler.
    const same = part({ amount: 5000 });
    const all = await Promise.all([1, 2, 3].map(() => pay(t.id, same)));
    expect(all.map(r => r.status)).toEqual([200, 200, 200]);
    expect(all.filter(r => r.body.duplicate)).toHaveLength(2);
    // Kalanı kapatan ödemenin tekrarı kapanmış adisyonda da ilk yanıtı alır.
    const rest = part({ amount: undefined, note: undefined });
    await pay(t.id, rest).expect(200);
    expect((await pay(t.id, rest).expect(200)).body).toMatchObject({ duplicate: true, ticket: { status: 'PAID', paidTotal: 30000 } });
    expect((await rows(t.id)).map(r => r.amount)).toEqual([10000, 5000, 15000]);
  });

  it('kimliksiz istek eskisi gibi ayrı ödemedir; reddedilen istek kimliği tüketmez; yetkisiz kişi öğrenemez', async () => {
    const t = await k.ticketWith(k.M(), [[k.items.kebap, 1]]);
    const { clientRequestId: _, ...old } = part();
    for (const empty of [{}, { clientRequestId: null }]) expect((await pay(t.id, { ...old, ...empty }).expect(200)).body).not.toHaveProperty('duplicate');
    const body = part({ amount: 10001 });
    await pay(t.id, body).expect(422);
    await pay(t.id, { ...body, amount: 9000 }).expect(200);
    await pay(t.id, { ...body, clientRequestId: 'x' }).expect(400);
    await k.kit.api(k.A).post('/roles').send({ name: 'Raporcu', permissions: [{ permission: 'SALES_VIEW', scope: 'BRANCH' }] }).expect(201);
    const viewer = await k.kit.invite('Raporcu', [{ branchId: k.A.branchId }], 'Rapor');
    const seen = await k.kit.api(viewer, k.A).post(`/pos-admin/tickets/${t.id}/payments`).send({ ...body, amount: 9000 });
    expect(seen.status).toBe(403);
    expect(await rows(t.id)).toHaveLength(3);
  });

  it('aynı kimlik aynı anda iki içerikle ya da iki adisyonda gelirse biri yazılır, öteki reddedilir', async () => {
    const t = await k.ticketWith(k.M(), [[k.items.kebap, 1]]), other = await k.ticketWith(k.M(), [[k.items.kebap, 1]]);
    for (const [second, extra] of [[t, { amount: 7000 }], [t, { note: 'Başka' }], [other, {}]] as const) {
      const before = (await rows(t.id)).length + (await rows(other.id)).length;
      const body = part({ amount: 4000 });
      const both = await Promise.all([pay(t.id, body), pay(second.id, { ...body, ...extra })]);
      expect(both.map(r => r.status).sort()).toEqual([200, 409]);
      expect((await rows(t.id)).length + (await rows(other.id)).length).toBe(before + 1);
    }
  });

  it('bağlı cihazlı kart yönteminde panel ödemesi PANEL kaynaklı kalır; silinen ödemenin tekrarı onu geri getirmez', async () => {
    const t = await k.ticketWith(k.M(), [[k.items.kebap, 1]]);
    const body = part({ paymentMethodId: k.methods.card.id, amount: 6000 });
    await pay(t.id, body).expect(200);
    expect(await rows(t.id)).toEqual([{ amount: 6000, note: 'Telefon', source: 'PANEL' }]);
    const paid = (await k.db.query('SELECT id FROM pos_ticket_payments WHERE ticket_id=$1', [t.id])).rows[0].id;
    await k.kit.api(k.A).post(`/pos-admin/tickets/${t.id}/payments/${paid}/void`).send({ reason: 'Yanlış tutar' }).expect(200);
    expect((await pay(t.id, body).expect(200)).body).toMatchObject({ duplicate: true, ticket: { paidTotal: 0 } });
    expect(await rows(t.id)).toHaveLength(1);
  });

  it('kasa kapanışı onaylıyken tekrar ilk ödemeyi bildirir, yeni ödeme yazılmaz', async () => {
    const t = await k.ticketWith(k.M(), [[k.items.kebap, 1]]), body = part({ amount: 3000 });
    await pay(t.id, body).expect(200);
    const { rows: [closing] } = await k.db.query(`INSERT INTO cash_closings (id, account_id, business_id, branch_id, business_date, status, created_by_name, approved_at, approved_by_name, updated_at)
      SELECT gen_random_uuid(), account_id, business_id, branch_id, business_date, 'APPROVED', 'Sahip', now(), 'Sahip', now() FROM pos_tickets WHERE id = $1 RETURNING id`, [t.id]);
    try {
      expect((await pay(t.id, body).expect(200)).body).toMatchObject({ duplicate: true, ticket: { paidTotal: 3000 } });
      expect((await pay(t.id, part()).expect(409)).body.code).toBe('CLOSING_LOCKED');
      expect(await rows(t.id)).toHaveLength(1);
    } finally { await k.db.query('DELETE FROM cash_closings WHERE id = $1', [closing.id]); }
  });
});
