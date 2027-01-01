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

  it('kart kodlu satış müşteri kartındaki kişiye yazılır: üyenin telefonundaki kart, yoksa üyeye bağlı tek kart', async () => {
    const [own, other] = [await type('Kendi'), await type('Bağlı')];
    const mine = await add({ name: 'Kendi kartı', phone: '05321110006', typeId: own }), linked = await add({ name: 'Bağlanan', phone: '05321110007', typeId: other });
    const member = (await db.query(`INSERT INTO loyalty_members (id, account_id, business_id, code, name, phone_hash, created_by_name, consent_at, updated_at)
      SELECT gen_random_uuid(), account_id, $2, '77770002', 'Üye', phone_hash, 'Panel', now(), now() FROM pos_customers WHERE id = $1 RETURNING id`, [mine, a.businessId])).rows[0].id;
    await db.query('UPDATE pos_customers SET member_id = $2 WHERE id = $1', [linked, member]);
    await sale(mine, 1, 1_100, { ref: 'c:77770002' });
    const of = async (id: string) => (await results(a)).types.find((t: { typeId: string }) => t.typeId === id);
    expect(await of(own)).toMatchObject({ came: 1, spend: 1_100 });
    expect(await of(other)).toBeUndefined();
  });

  it('müşterisi sonradan değişen paket yeni müşterisine, silinmiş müşterinin satışı kimseye yazılmaz', async () => {
    const [old, next] = [await type('Eski'), await type('Yeni')];
    const first = await add({ name: 'İlk', phone: '05321110008', typeId: old }), second = await add({ name: 'Sonraki', phone: '05321110009', typeId: next });
    await sale(second, 1, 2_200);
    await db.query(`INSERT INTO pos_deliveries (id, account_id, branch_id, ticket_id, customer_id, client_op_id, channel, courier, status, payment_channel, items, note, timeline, commission_bp, created_at)
      SELECT gen_random_uuid(), account_id, branch_id, id, $1, gen_random_uuid(), 'PHONE', 'OWN', 'DELIVERED', 'CASH', '[]', '', '[]', 0, now() FROM pos_tickets WHERE account_id = $2 AND total = 2200`, [first, a.accountId]);
    await sale(second, 1, 9_900);
    await db.query('UPDATE pos_tickets SET customer_erased_at = now() WHERE account_id = $1 AND total = 9900', [a.accountId]);
    const r = await results(a);
    expect(r.types.find((t: { typeId: string }) => t.typeId === next)).toMatchObject({ came: 1, orders: 1, spend: 2_200 });
    expect(r.types.find((t: { typeId: string }) => t.typeId === old)).toBeUndefined();
    // Kartın telefonu değişince eski numarayla yazılmış paketi yine kartındır.
    await db.query('UPDATE pos_deliveries SET customer_id = $1 WHERE account_id = $2 AND customer_id = $3', [second, a.accountId, first]);
    await db.query('UPDATE pos_customers SET phone_hash = $2 WHERE id = $1', [second, 'yeni-numara']);
    expect((await results(a)).types.find((t: { typeId: string }) => t.typeId === next)).toMatchObject({ came: 1, orders: 1, spend: 2_200 });
  });

  it('iki şubede türü farklı kişi bir kişidir: şube değiştirince gelmeyen sayılmaz', async () => {
    const [one, two] = [await type('Birinci'), await type('İkinci')];
    const id = await add({ name: 'Gezen', phone: '05321110010', typeId: one });
    const { rows: [{ other, twin }] } = await db.query(`WITH b AS (INSERT INTO branches SELECT (jsonb_populate_record(NULL::branches, to_jsonb(x) || jsonb_build_object('id', gen_random_uuid(), 'name', 'İkinci şube'))).* FROM branches x WHERE id = $1 RETURNING id),
      c AS (INSERT INTO pos_customers SELECT (jsonb_populate_record(NULL::pos_customers, to_jsonb(x) || jsonb_build_object('id', gen_random_uuid(), 'branch_id', b.id, 'type_id', $3::text))).* FROM pos_customers x, b WHERE x.id = $2 RETURNING id)
      SELECT b.id AS other, c.id AS twin FROM b, c`, [a.branchId, id, two]);
    await sale(id, 40, 3_300);
    await sale(twin, 2, 4_400); await sale(twin, 3, 4_400);
    await db.query('UPDATE pos_tickets SET branch_id = $1 WHERE account_id = $2 AND total = 4400', [other, a.accountId]);
    const r = await results(a), of = (x: string) => r.types.find((t: { typeId: string }) => t.typeId === x);
    expect(of(two)).toMatchObject({ came: 1, cameBefore: 1, gone: 0, orders: 2, spend: 8_800, spendBefore: 3_300 });
    expect(of(one)).toBeUndefined();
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
