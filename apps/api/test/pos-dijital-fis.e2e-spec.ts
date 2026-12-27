/** Fişteki karekodla dijital fiş: basılı fişin tutarları, kişisel bilgi yok, süre ve kapsam denetimi. */
import request from 'supertest';

import { receiptTrackingUrl } from '../src/pos/qr/receipt-tracking';
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('dijital fiş', () => {
  let k: Pos5;
  const DAY = 24 * 3600_000;
  const link = (ticketId: string, over: object = {}, now = Date.now(), kind: 'receipt' | 'tracking' = 'receipt') =>
    receiptTrackingUrl({ accountId: k.A.accountId, branchId: k.A.branchId, ticketId, ...over }, now, kind).split('#')[1];
  const read = (token: unknown) => request(k.app.getHttpServer()).post('/pos/qr/receipt').send({ token });

  beforeAll(async () => { k = await pos5Setup('Dijital Kafe'); });
  afterAll(async () => k?.close());

  it('ürün, KDV, indirim ve ödemeyi fişle aynı gösterir; kişisel bilgi ve şifre vermez', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 2], [k.items.cay, 1]]);
    t = (await k.kit.cmd(k.M(), t, { type: 'SET_TICKET_NOTE', ticketNote: 'Gizli not' })).ticket;
    t = (await k.kit.cmd(k.M(), t, { type: 'DISCOUNT', discountType: 'PERCENT', discountValue: 1_000, reason: 'Sadık müşteri' })).ticket;
    await k.db.query(`UPDATE pos_tickets SET customer_name = 'Gizli Müşteri', customer_label = '0532 *** ** 67' WHERE id = $1`, [t.id]);
    await k.db.query(`INSERT INTO pos_branch_infos (id, branch_id, account_id, wifi, updated_at) VALUES (gen_random_uuid(), $1, $2, '[{"ssid":"Kafe","password":"gizli-sifre"}]', now()) ON CONFLICT (branch_id) DO UPDATE SET wifi = EXCLUDED.wifi`, [k.A.branchId, k.A.accountId]);
    const token = link(t.id);
    expect((await read(token).expect(200)).body).toMatchObject({ status: 'OPEN', total: 55_800, payments: [], paidTotal: 0 });
    t = (await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, tendered: 60_000 })).ticket;
    const res = await read(token).expect(200).expect('Cache-Control', /no-store/);
    expect(res.body).toMatchObject({
      status: 'PAID', ticketNumber: t.number, subtotal: 62_000, discountTotal: 6_200, total: 55_800, refundedTotal: 0, fiscal: false, currency: 'TRY',
      business: { name: 'Dijital Kafe' }, payments: [{ name: 'Nakit', amount: 55_800 }],
    });
    expect(res.body.lines.map((l: any) => [l.name, l.quantity, l.total])).toEqual([['Kebap', 2, 60_000], ['Çay', 1, 2_000]]);
    expect(res.body.taxes.reduce((a: number, x: any) => a + x.base + x.tax, 0)).toBe(55_800);
    for (const secret of ['Gizli', 'gizli-sifre', '0532', k.manager.name]) expect(JSON.stringify(res.body)).not.toContain(secret);
    // Aynı karekod sipariş durumunu da açar.
    await request(k.app.getHttpServer()).post('/pos/qr/receipt-status').send({ token }).expect(200);
  });

  it('süresi dolan, başka şubeye ait, takip için üretilen ve bozuk kod açılmaz; iptal edilen adisyon görünmez', async () => {
    const t = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    await read(link(t.id, {}, Date.now() - 29 * DAY)).expect(200);
    for (const token of [link(t.id, {}, Date.now() - 30 * DAY), link(t.id, { branchId: t.id }), link(t.id, { accountId: t.id }), link(t.id, {}, Date.now(), 'tracking'), 'x', null]) await read(token).expect(404);
    await k.kit.cmd(k.M(), t, { type: 'CANCEL_TICKET', reason: 'Yanlış adisyon' });
    await read(link(t.id)).expect(404);
  });

  it('tartılan ürünün birimi kg gelir', async () => {
    const t = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    await k.db.query(`UPDATE pos_menu_items SET sale_unit = 'KG' WHERE id = $1`, [k.items.cay]);
    expect((await read(link(t.id)).expect(200)).body.lines[0]).toMatchObject({ name: 'Çay', unit: 'kg' });
  });
});
