import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { createTestApp, testEnv } from './helpers';
import { deliveryKit } from './pos-delivery-kit';

jest.setTimeout(120000);
describe('POS-7 · kanal fiyatından satış raporuna', () => {
  let app: INestApplication;
  let db: Client;
  beforeAll(async () => { app = await createTestApp(); db = new Client({ connectionString: testEnv().ownerUrl }); await db.connect(); });
  afterAll(async () => { await db?.end(); await app?.close(); });
  it('salon 100, paket 110, Getir 120, gel-al kalıtımla 100 TL', async () => {
    const a = await deliveryKit(app);
    const sale = async (id: string) => (await db.query('SELECT total, order_type, channel FROM sales WHERE account_id=$1 AND external_id=$2', [a.accountId, id])).rows[0];
    await a.platform();
    for (const [channel, price] of [['DELIVERY', 11000], ['GETIR', 12000]]) await a.save('/prices', { target: 'item:' + a.item, channel, price });
    const tableId = await a.table();
    const opened = await a.t.post('/pos/tickets').send({ tableId, clientOpId: randomUUID() }).expect(200);
    const dine = await a.kit.cmd(a.t, opened.body.ticket, { type: 'ADD_ITEM', ...a.line });
    expect(await sale(dine.ticket.id)).toMatchObject({ order_type: 'DINE_IN', channel: 'Salon', total: 10000 });
    const own = await a.post('/orders', a.order({ ...await a.address(), orderType: 'DELIVERY' }));
    const remote = await a.post('/pull', a.order({ platform: 'GETIR', externalId: 'g1', orderType: 'DELIVERY' }));
    const pickup = await a.post('/orders', a.order());
    expect(await sale(own.body.ticketId)).toMatchObject({ order_type: 'DELIVERY', channel: 'Paket', total: 11000 });
    expect(await sale(remote.body.ticketId)).toMatchObject({ order_type: 'DELIVERY', channel: 'Getir', total: 12000 });
    expect(await sale(pickup.body.ticketId)).toMatchObject({ order_type: 'TAKEAWAY', channel: 'Gel-al', total: 10000 });
    await a.save('/prices', { target: 'item:' + a.item, channel: 'DELIVERY', price: null });
    expect((await a.t.get('/pos/menu/terminal?channel=DELIVERY').expect(200)).body.items[0].price).toBe(10000);
  });
});
