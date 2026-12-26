/** Birleşen sadakat, komisyon ve rapor işlerinin şube yetkisi ve dosya denetimi. */
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { createTestApp, testEnv } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';

jest.setTimeout(180_000);

describe('sadakat ve komisyon: yetki ve dosya biçimleri', () => {
  const env = process.env;
  let app: INestApplication, db: Client, k: DeliveryKit;
  const day = (offset = 0) => new Date(Date.now() + 3 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    process.env = { ...env, DELIVERY_PLATFORM_DRIVER: 'fake' };
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    k = await deliveryKit(app, 'Denetim Kafe');
  });
  afterAll(async () => {
    process.env = env;
    await db?.end();
    await app?.close();
  });

  it('komisyon oranını yalnız o şubenin satış ekranını yöneten yazar ve görür', async () => {
    const second = (await k.api.post('/branches').send({ businessId: k.businessId, name: 'İkinci' }).expect(201)).body;
    const secondId = second.id ?? second.branch.id;
    const boss = await k.kit.invite('Şube Müdürü', [{ branchId: secondId }], 'Öteki Müdür');
    const waiter = await k.kit.invite('Personel', [{ branchId: k.branchId }], 'Garson Can');
    for (const who of [boss, waiter]) {
      await k.kit.api(who).post(k.panel + '/commission').send({ platform: 'GETIR', rateBp: 100 }).expect(403);
      await k.kit.api(who).get(k.panel).expect(403);
    }
    expect((await db.query('SELECT 1 FROM pos_channel_commissions WHERE account_id = $1', [k.accountId])).rowCount).toBe(0);
    await k.kit.api(boss).post(`/pos/delivery/${secondId}/commission`).send({ platform: 'GETIR', rateBp: 100 }).expect(200);
  });

  it('oranı girilmemiş kanal üç dosya biçiminde de hazırlanır', async () => {
    await k.platform({ platform: 'GETIR', commissionBp: 0 });
    const id = (await k.post('/pull', k.order({ platform: 'GETIR', externalId: 'D1', paymentChannel: 'ONLINE', courier: 'PLATFORM', orderType: 'DELIVERY' }))).body.id as string;
    await k.act(id, 'approve', { minutes: 15 });
    for (const action of ['prepared', 'handover', 'deliver']) await k.act(id, action);
    for (const format of ['csv', 'xlsx', 'pdf']) {
      const file = (await k.api.post('/report-files').send({ slug: 'channels', format, params: { from: day(), to: day() } }).expect(201)).body.id as string;
      let body: { status: string; error: string | null } = { status: 'PENDING', error: null };
      for (let i = 0; i < 200 && ['PENDING', 'RUNNING'].includes(body.status); i += 1) {
        body = (await k.api.get(`/report-files/${file}`).expect(200)).body;
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(body).toMatchObject({ status: 'READY', error: null });
    }
  });
});
