/** Kurye raporu: en uzun süren paketlerde süre nerede geçiyor. */
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { createTestApp, testEnv } from './helpers';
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
});
