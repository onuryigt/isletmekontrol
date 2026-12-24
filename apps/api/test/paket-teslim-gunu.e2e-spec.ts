/**
 * "Bugün N paket" kuryenin bugün teslim ettikleridir: siparişin alındığı güne
 * değil teslim anına, gece yarısına değil şubenin iş günü başlangıcına bakar.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { defaults } from '../src/pos/delivery/settings';
import { createTestApp, testEnv } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { zoneAt } from './saat-kit';

jest.setTimeout(240_000);

describe('kuryenin bugünkü paketi', () => {
  const zone = zoneAt(1);
  let app: INestApplication;
  let db: Client;
  let a: DeliveryKit;
  let shiftId: string;
  const ids: Record<string, string> = {};
  const cutoff = (hour: number | null) => db.query('UPDATE branches SET day_cutoff_hour = $2 WHERE id = $1', [a.branchId, hour]);
  const courier = async () => (await a.get()).body.couriers.find((c: { id: string }) => c.id === shiftId);
  const place = (id: string, created: Date, completed: Date | null, status = 'DELIVERED') =>
    db.query(`UPDATE pos_deliveries SET created_at = $2::timestamptz AT TIME ZONE 'UTC', completed_at = $3::timestamptz AT TIME ZONE 'UTC', status = $4, shift_id = $5 WHERE id = $1`, [id, created, completed, status, shiftId]);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    a = await deliveryKit(app);
    await db.query('UPDATE branches SET timezone = $2 WHERE id = $1', [a.branchId, zone.name]);
    await a.save('/settings', { ...defaults.branch, assign: true, couriers: [a.membershipId] });
    shiftId = (await a.post('/shift/open', { membershipId: a.membershipId })).body.id;
    for (const key of ['gece', 'gece2', 'aksam', 'dun', 'iptal']) ids[key] = (await a.post('/orders', a.order())).body.id;
    // Dün gece alınıp bugün teslim edilen iki paket, dün 22:00'de teslim edilen, dünden önceki gün ve bugün iptal.
    await place(ids.gece, zone.at(1, 23.66), zone.at(0, 0.33));
    await place(ids.gece2, zone.at(1, 23.9), zone.at(0, 0.5));
    await place(ids.aksam, zone.at(1, 21), zone.at(1, 22));
    await place(ids.dun, zone.at(2, 20), zone.at(2, 21));
    await place(ids.iptal, zone.at(0, 0.1), zone.at(0, 0.2), 'CANCELLED');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('gün gece yarısı dönüyorsa: dün alınıp bugün teslim edilen bugündür, iptal sayılmaz', async () => {
    await cutoff(0);
    expect(await courier()).toMatchObject({ daily: 2, active: 0 });
  });
  it('gün 04:00 dönüyorsa: gece 01:00 hâlâ dünkü iş günüdür, akşamın teslimatı da bugündür', async () => {
    await cutoff(4);
    expect(await courier()).toMatchObject({ daily: 3, active: 0 });
  });
  it('kanal raporu ve geçmiş listesi süren iş gününü açar', async () => {
    await cutoff(4);
    const panel = (await a.api.get(a.panel + '/orders').expect(200)).body;
    expect(panel.reportRange).toEqual({ from: zone.day(1), to: zone.day(1) });
    expect(panel.channels.reduce((n: number, c: { count: number }) => n + c.count, 0)).toBe(4);
    const history = (await a.api.get(a.panel + '/history').expect(200)).body;
    expect(history).toMatchObject({ total: 4, range: { from: zone.day(1), to: zone.day(1) } });
    await cutoff(0);
    expect((await a.api.get(a.panel + '/orders').expect(200)).body.reportRange).toEqual({ from: zone.day(0), to: zone.day(0) });
  });
});
