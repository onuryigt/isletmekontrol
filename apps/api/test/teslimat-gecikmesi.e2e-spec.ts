/** Kurye raporu: en uzun süren paketlerde süre nerede geçiyor. */
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { createTestApp, testEnv } from './helpers';
import { defaults } from '../src/pos/delivery/settings';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';

jest.setTimeout(240_000);

describe('paketler nerede bekliyor', () => {
  let app: INestApplication, db: Client, a: DeliveryKit;
  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    a = await deliveryKit(app, 'Gecikme');
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('adımların anından aşama sürelerini okur; ileri saatli sipariş sayılmaz, şube yetkisi aranır', async () => {
    await a.post('/customer', { name: 'Müşteri', kind: 'Bireysel', phone: '05310000001', address: 'Caferağa Mah. 1' });
    const [row] = (await a.post('/customers', { query: '05310000001' })).body;
    const ids: string[] = [];
    for (let i = 0; i < 22; i++) {
      const { id } = (await a.post('/orders', a.order({ orderType: 'DELIVERY', customerId: row.id, addressId: row.addresses[0].id }))).body;
      await a.act(id, 'approve', { minutes: 15 });
      for (const step of ['prepared', 'handover', 'deliver']) await a.act(id, step);
      ids.push(id);
    }
    const read = async (q: object = {}, k = a.api) => (await k.get(a.panel + '/courier-deliveries/delays').query(q).expect(200)).body;
    // Akışın kendi kayıtlarıyla her paket hesaba girer.
    expect(await read()).toMatchObject({ packages: 22, skipped: 0, usual: 0, slow: { count: 5 }, main: null });

    // Son beşi hazır olduktan 30 dakika sonra yola çıkmış, saatleri üç saat geriye yazılmış.
    await db.query(`UPDATE pos_deliveries d SET created_at = base, accepted_at = base + interval '1 minute', completed_at = base + make_interval(mins => 23 + wait),
      timeline = (SELECT jsonb_agg(e || jsonb_build_object('at', to_char(base + make_interval(mins => CASE e->>'action' WHEN 'prepared' THEN 11 WHEN 'handover' THEN 13 + wait ELSE 0 END), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))) FROM jsonb_array_elements(d.timeline) e)
      FROM (SELECT id, date_trunc('second', created_at) - interval '3 hours' AS base, CASE WHEN id = ANY($1::uuid[]) THEN 30 ELSE 0 END AS wait FROM pos_deliveries WHERE id = ANY($2::uuid[])) x WHERE x.id = d.id`, [ids.slice(17), ids]);
    const r = await read();
    expect(r).toMatchObject({ packages: 22, skipped: 0, usual: 23, slow: { count: 5, minutes: 53 }, main: 'WAIT', zone: null });
    expect(r.stages).toEqual([{ key: 'ACCEPT', usual: 1, slow: 1 }, { key: 'KITCHEN', usual: 10, slow: 10 }, { key: 'WAIT', usual: 2, slow: 32 }, { key: 'ROAD', usual: 10, slow: 10 }]);

    // Teslim edilemeyip yeniden yola çıkan paket ilk çıkışında yola çıkmış sayılır.
    await db.query(`UPDATE pos_deliveries SET timeline = timeline || jsonb_build_array(jsonb_build_object('action', 'prepared', 'at', to_char(completed_at - interval '2 minutes', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
      jsonb_build_object('action', 'handover', 'at', to_char(completed_at - interval '1 minute', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))) WHERE id = ANY($1::uuid[])`, [ids.slice(0, 17)]);
    expect((await read()).stages).toEqual(r.stages);

    await db.query(`UPDATE pos_deliveries SET timeline = (SELECT jsonb_agg(CASE WHEN e->>'action' = 'approve' THEN e || '{"timeSource":"CHOSEN"}' ELSE e END) FROM jsonb_array_elements(timeline) e) WHERE id = $1`, [ids[21]]);
    await db.query(`UPDATE pos_deliveries SET timeline = (SELECT jsonb_agg(e) FROM jsonb_array_elements(timeline) e WHERE e->>'action' <> 'prepared') WHERE id = $1`, [ids[0]]);
    expect(await read()).toMatchObject({ packages: 20, skipped: 1 });
    expect(await read({ courier: 'PLATFORM' })).toMatchObject({ packages: 0, slow: null });
    await a.api.get(a.panel + '/courier-deliveries/delays').query({ from: '2024-01-01', to: '2024-12-01' }).expect(400);

    const other = (await a.api.post('/branches').send({ businessId: a.businessId, name: 'Öteki şube' }).expect(201)).body.id;
    const manager = a.kit.api(await a.kit.invite('Şube Müdürü', [{ branchId: other }], 'Öteki müdür'));
    await manager.get(a.panel + '/courier-deliveries/delays').expect((x: { status: number }) => expect([403, 404]).toContain(x.status));
  });

  it('kurye paket sınırı: turları kuryenin kendi kayıtlarından okur, öteki işletmeyi karıştırmaz', async () => {
    const b = await deliveryKit(app, 'Sınır');
    await b.save('/settings', { ...defaults.branch, assign: true, couriers: [b.membershipId], requireMinutes: false });
    const { id: shiftId } = (await b.post('/shift/open', { membershipId: b.membershipId })).body;
    await b.post('/customer', { name: 'Müşteri', kind: 'Bireysel', phone: '05310000002', address: 'Moda Cad. 1' });
    const [row] = (await b.post('/customers', { query: '05310000002' })).body;
    const { id } = (await b.post('/orders', b.order({ orderType: 'DELIVERY', customerId: row.id, addressId: row.addresses[0].id }))).body;
    await b.act(id, 'approve', { minutes: 15 }); await b.act(id, 'prepared'); await b.act(id, 'call', { shiftId }); await b.act(id, 'handover'); await b.act(id, 'deliver');
    const read = async () => (await b.api.get(b.panel + '/courier-deliveries/limit').expect(200)).body;
    expect((await b.api.get(b.panel).expect(200)).body.courierLimitAdvice).toBe(true);
    // Akışın kendi kaydı bir turdur.
    expect(await read()).toMatchObject({ days: 90, limit: 0, tours: 1, sizes: [{ size: 1, tours: 1, minutes: 0, long: 0 }], advice: null });

    // 12 gün tek paketle 10 dakika, 12 gün üç paketle 40-60 dakika.
    await db.query(`WITH p AS (SELECT gen_random_uuid() AS tid, n, k, date_trunc('second', now()) - make_interval(days => n) AS at, CASE WHEN n <= 12 THEN 10 ELSE 40 + k * 10 END AS road
        FROM generate_series(1, 24) n, generate_series(0, 2) k WHERE k = 0 OR n > 12),
      t AS (INSERT INTO pos_tickets SELECT (jsonb_populate_record(NULL::pos_tickets, to_jsonb(x) || jsonb_build_object('id', p.tid, 'number', 5000 + p.n * 10 + p.k, 'sale_id', NULL, 'table_id', NULL))).* FROM pos_tickets x, p WHERE x.id = (SELECT ticket_id FROM pos_deliveries WHERE id = $1) RETURNING id)
      INSERT INTO pos_deliveries SELECT (jsonb_populate_record(NULL::pos_deliveries, to_jsonb(d) || jsonb_build_object('id', gen_random_uuid(), 'ticket_id', p.tid, 'client_op_id', gen_random_uuid(), 'order_intent_hash', NULL, 'created_at', (p.at AT TIME ZONE 'UTC'), 'completed_at', (p.at + make_interval(mins => p.road)) AT TIME ZONE 'UTC',
        'timeline', jsonb_build_array(jsonb_build_object('action', 'handover', 'at', to_char(p.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')))))).* FROM pos_deliveries d, p, (SELECT count(*) FROM t) done WHERE d.id = $1`, [id]);
    const r = await read();
    expect(r).toMatchObject({ tours: 25, advice: { limit: 2, tours: 12, otherTours: 13, otherLong: 0 } });
    expect(r.sizes.find((x: { size: number }) => x.size === 3)).toMatchObject({ tours: 12, minutes: 50 });
    // Sınır zaten o kadarsa da sonuç döner; ekran uyduğunu yazar.
    await b.save('/settings', { ...defaults.branch, assign: true, couriers: [b.membershipId], requireMinutes: false, courierLimit: 2 });
    expect(await read()).toMatchObject({ limit: 2, advice: { limit: 2 } });
    await a.api.get(b.panel + '/courier-deliveries/limit').expect(404);
  });
});
