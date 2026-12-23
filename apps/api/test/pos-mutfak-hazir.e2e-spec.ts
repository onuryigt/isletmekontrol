/** Mutfağın "hazır" bilgisi: masa planında garsona, paket ekranında siparişin durumuna ulaşır. */
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { PosEventsService } from '../src/pos/events.service';
import { FakeProvider } from '../src/pos/delivery/drivers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp, kitchenItems, kitchenSetup, sleep, until } from './pos6-kit';

jest.setTimeout(180_000);

describe('mutfak hazır bilgisi', () => {
  let app: INestApplication;
  let db: Client;
  const env = process.env;
  beforeAll(async () => {
    process.env = { ...env, DELIVERY_PLATFORM_DRIVER: 'fake' };
    ({ app, db } = await kitchenApp());
  });
  afterAll(async () => {
    process.env = env;
    await db?.end();
    await app?.close();
  });

  describe('masada', () => {
    let S: Awaited<ReturnType<typeof kitchenSetup>>;
    let cay: string, tost: string;
    beforeAll(async () => {
      S = await kitchenSetup(app, 'Hazır Lokanta');
      cay = await S.item({ name: 'Çay', price: 2_000 });
      tost = await S.item({ name: 'Tost', price: 9_000 });
    });
    const table = async (name: string) => (await S.W().get('/pos/floor').expect(200)).body.areas[0].tables.find((t: any) => t.name === name).tickets[0];
    const set = async (ticketId: string, name: string, status: string) => {
      const item = (await kitchenItems(db, ticketId)).find(i => i.name === name)!;
      await S.K().post(`/pos/kds/items/${item.id}/status`).send({ status, version: item.version }).expect(200);
    };

    it('ilk kalem hazır olunca masada görünür ve ekranlar yenilenir; servis edilince kalkar', async () => {
      const t = await S.ticket(S.W(), [cay, tost], { table: 'M1' });
      const other = await S.ticket(S.W(), [cay], { table: 'M2' });
      const seen: string[] = [];
      const off = app.get(PosEventsService).subscribe(S.A.branchId, e => { if (e.type === 'floor') seen.push(e.ticketId ?? ''); });
      try {
        expect(await table('M1')).toMatchObject({ ready: false });
        await set(t.id, 'Çay', 'PREPARING');
        expect(seen).toEqual([]);
        await set(t.id, 'Çay', 'READY');
        expect(await until(async () => seen, s => s.length === 1)).toEqual([t.id]);
        expect(await table('M1')).toMatchObject({ ready: true });
        expect(await table('M2')).toMatchObject({ id: other.id, ready: false });
        // Mutfak "servis edildi" derse de kalkar.
        await set(t.id, 'Çay', 'SERVED');
        await until(async () => seen, s => s.length === 2);
        expect(await table('M1')).toMatchObject({ ready: false });

        const [order] = (await S.K().get('/pos/kds/state').expect(200)).body.orders.filter((o: any) => o.ticketId === t.id);
        await S.K().post('/pos/kds/bulk').send({ itemIds: order.items.filter((i: any) => i.name === 'Tost').map((i: any) => i.id), status: 'READY' }).expect(200);
        await until(async () => seen, s => s.length === 3);
        expect(await table('M1')).toMatchObject({ ready: true });
        await S.K().post(`/pos/kds/orders/${order.id}/recall`).expect(200);
        await until(async () => seen, s => s.length === 4);
        expect(await table('M1')).toMatchObject({ ready: false });

        await S.K().post('/pos/kds/bulk').send({ orderId: order.id, status: 'READY' }).expect(200);
        await S.cmd(S.W(), await S.relock(S.W(), t.id), { type: 'MARK_SERVED' });
        expect(await table('M1')).toMatchObject({ ready: false });
      } finally { off(); }
    });
  });

  describe('paket siparişinde', () => {
    let a: DeliveryKit;
    let kds: ReturnType<DeliveryKit['kit']['terminal']>;
    let address: Awaited<ReturnType<DeliveryKit['address']>>;
    beforeAll(async () => {
      a = await deliveryKit(app, 'Hazır paket şubesi');
      const { id, deviceToken } = await a.kit.pairedTerminal(a.owner, a.branchId, 'Mutfak ekranı');
      const profile = (await a.api.post('/pos/terminal-profiles').send({ businessId: a.businessId, name: 'Mutfak', role: 'KDS' }).expect(201)).body;
      await a.api.patch('/pos/terminals/' + id).send({ profileId: profile.id }).expect(200);
      kds = a.kit.terminal(deviceToken);
      address = await a.address();
    });
    const row = async (id: string) => (await a.get()).body.orders.find((o: any) => o.id === id);
    const steps = async (id: string) => (await row(id)).timeline.map((s: any) => s.action);
    const create = async (items = 1) => {
      const { id } = (await a.post('/orders', a.order({ ...address, orderType: 'DELIVERY', items: Array.from({ length: items }, (_, i) => ({ ...a.line, note: 'Not ' + i })) }))).body;
      await a.act(id, 'approve');
      const { ticketId } = await row(id);
      return { id, ticketId, items: await kitchenItems(db, ticketId) };
    };
    const ready = async (item: { id: string; version: number }, status = 'READY') =>
      (await kds.post(`/pos/kds/items/${item.id}/status`).send({ status, version: item.version }).expect(200)).body.item;

    it('bütün kalemler hazır olunca bir kez duruma işlenir, geri çağırma siparişi geri almaz', async () => {
      const o = await create(2);
      expect(o.items).toHaveLength(2);
      await ready(o.items[0]);
      await sleep(400);
      expect(await row(o.id)).toMatchObject({ status: 'ACCEPTED' });
      await ready(o.items[1]);
      expect(await until(() => row(o.id), r => r.status === 'READY')).toMatchObject({ nextActions: expect.arrayContaining(['handover']) });
      expect((await row(o.id)).timeline.at(-1)).toMatchObject({ action: 'prepared', by: 'Mutfak ekranı' });
      await kds.post(`/pos/kds/orders/${o.items[0].order_id}/recall`).expect(200);
      await sleep(400);
      expect(await row(o.id)).toMatchObject({ status: 'READY' });
      await kds.post('/pos/kds/bulk').send({ orderId: o.items[0].order_id, status: 'READY' }).expect(200);
      await sleep(400);
      expect(await steps(o.id)).toEqual(['create', 'approve', 'prepared']);
    });

    it('kuryeye verilmiş ve iptal edilmiş sipariş yerinde kalır', async () => {
      const road = await create();
      await a.act(road.id, 'prepared');
      await a.act(road.id, 'handover');
      await ready(road.items[0]);
      const gone = await create();
      await a.act(gone.id, 'cancel', { reason: 'Ürün tükendi' });
      const [voided] = await kitchenItems(db, gone.ticketId);
      await kds.post(`/pos/kds/items/${voided.id}/status`).send({ status: 'READY', version: voided.version }).expect(409);
      await sleep(400);
      expect(await row(road.id)).toMatchObject({ status: 'HANDOVER' });
      expect(await row(gone.id)).toMatchObject({ status: 'CANCELLED' });
    });

    it('platforma kasadaki düğmeyle aynı bildirim gider; platform yanıt vermezse sipariş Onaylandı kalır', async () => {
      await a.platform({ platform: 'GETIR', mappings: [{ code: 'PIDE', itemId: a.item }] });
      const pull = async (externalId: string) => {
        const { id, ticketId } = (await a.post('/pull', a.order({ platform: 'GETIR', externalId, productCode: 'PIDE', orderType: 'DELIVERY', paymentChannel: 'ONLINE', courier: 'PLATFORM' }))).body;
        await a.act(id, 'approve');
        return { id, item: (await kitchenItems(db, ticketId))[0] };
      };
      const ok = await pull('HAZIR-1');
      await ready(ok.item);
      await until(() => row(ok.id), r => r.status === 'READY');
      expect(a.drivers.actions.filter(x => x.includes('HAZIR-1')).map(x => x.split('HAZIR-1:')[1])).toEqual(['approve:15', 'prepared']);

      const down = await pull('HAZIR-2');
      const platform = jest.spyOn(FakeProvider.prototype, 'updateStatus').mockRejectedValue(new Error('Bağlantı yok'));
      try {
        expect(await ready(down.item)).toMatchObject({ status: 'READY' });
        await until(async () => platform.mock.calls.length, n => n === 1);
        await sleep(200);
        expect(await row(down.id)).toMatchObject({ status: 'ACCEPTED', nextActions: expect.arrayContaining(['prepared']) });
      } finally { platform.mockRestore(); }
      await a.act(down.id, 'prepared');
    });
  });
});
