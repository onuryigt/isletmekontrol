/** Müşteri türlerinin sonucu: türün müşterileri son 30 günde ve ondan önceki 30 günde ne yaptı. */
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import { as } from './helpers';
import { type DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(180_000);

describe('Müşteri türlerinin sonucu', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit, number = 9000;
  const add = async (row: object): Promise<string> => (await a.save('/import', { rows: [{ kind: 'Bireysel', ...row }] })).body.ids[0];
  const type = async (name: string) => (await a.api.post('/pos/customer-types').send({ businessId: a.businessId, name }).expect(201)).body.id as string;
  const results = async (k: DeliveryKit, businessId = k.businessId, status = 200) => (await k.api.get('/pos/customer-types/results').query({ businessId }).expect(status)).body;
  /** Ödenmiş adisyon; müşteri telefonundan (`ref`) ya da paket kaydından (`delivery`) bulunur. */
  const sale = async (customerId: string, days: number, total: number, x: { refunded?: number; status?: string; ref?: string } = {}) => {
    const ref = x.ref ?? 'p:' + (await db.query('SELECT phone_hash FROM pos_customers WHERE id = $1', [customerId])).rows[0].phone_hash;
    await db.query(`INSERT INTO pos_tickets (id, account_id, business_id, branch_id, number, status, opened_at, closed_at, opened_by_name, updated_at, total, refunded_total, customer_ref)
      VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now() - make_interval(days => $6, mins => 30), now() - make_interval(days => $6), 'Kasa', now(), $7, $8, $9)`,
    [a.accountId, a.businessId, a.branchId, number++, x.status ?? 'PAID', days, total, x.refunded ?? 0, ref]);
  };

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Tür işletmesi');
    b = await deliveryKit(app, 'Tür rakibi');
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('iki dönemin müşterisi, siparişi ve harcaması tür tür ayrılır; iade düşer, iptal ve eski satış sayılmaz', async () => {
    const [vip, site] = [await type('Vip'), await type('Site sakini')];
    const [ayse, can, ece, none] = [await add({ name: 'Ayşe', phone: '05321110001', typeId: vip }), await add({ name: 'Can', phone: '05321110002', typeId: vip }), await add({ name: 'Ece', phone: '05321110003', typeId: site }), await add({ name: 'Türsüz', phone: '05321110004' })];
    await sale(ayse, 2, 10_000); await sale(ayse, 5, 20_000, { refunded: 5_000 }); await sale(ayse, 40, 8_000);
    await sale(can, 45, 6_000); await sale(can, 90, 99_000);
    await sale(ece, 3, 7_000, { refunded: 7_000 }); await sale(ece, 3, 7_000, { status: 'CANCELLED' });
    await sale(none, 1, 4_000);
    const r = await results(a);
    expect(r).toMatchObject({ days: 30, currency: 'TRY' });
    const row = (typeId: string | null) => r.types.find((t: { typeId: string | null }) => t.typeId === typeId);
    // Can önceki dönemde geldi, bu dönemde gelmedi.
    expect(row(vip)).toEqual({ typeId: vip, came: 1, cameBefore: 2, gone: 1, orders: 2, spend: 25_000, spendBefore: 14_000 });
    expect(row(site)).toBeUndefined();
    expect(row(null)).toEqual({ typeId: null, came: 1, cameBefore: 0, gone: 0, orders: 1, spend: 4_000, spendBefore: 0 });
    expect((await results(b)).types).toEqual([]);
    await results(b, a.businessId, 404);
  });

  it('karta bağlı üyenin kart koduyla yazılan satış da müşterinindir, bir kez sayılır', async () => {
    const id = await add({ name: 'Üyeli', phone: '05321110005', typeId: await type('Üyeler') });
    await db.query(`INSERT INTO loyalty_members (id, account_id, business_id, code, name, phone_hash, created_by_name, consent_at, updated_at)
      SELECT gen_random_uuid(), account_id, $2, '77770001', 'Üyeli', phone_hash, 'Panel', now(), now() FROM pos_customers WHERE id = $1`, [id, a.businessId]);
    await sale(id, 1, 3_000, { ref: 'c:77770001' }); await sale(id, 1, 2_000);
    expect((await results(a)).types.find((t: { spend: number }) => t.spend === 5_000)).toMatchObject({ came: 1, orders: 2 });
  });

  it('harcama gösterdiği için rapor izni ister; izni olmayana listede sonuç sunulmaz', async () => {
    const q = { businessId: a.businessId };
    expect((await a.api.get('/pos/customer-types').query(q).expect(200)).body.results).toBe(true);
    await a.api.post('/roles').send({ name: 'Kasa kuran', permissions: [{ permission: 'POS_MANAGE', scope: 'BUSINESS' }] }).expect(201);
    const p = await a.kit.invite('Kasa kuran', [{ businessId: a.businessId }], 'Kurulum');
    const api = as(app, p.token, a.accountId);
    expect((await api.get('/pos/customer-types').query(q).expect(200)).body.results).toBe(false);
    await api.get('/pos/customer-types/results').query(q).expect(403);
  });
});
