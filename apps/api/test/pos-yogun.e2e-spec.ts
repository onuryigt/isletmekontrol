/** Kasadan "yoğun" durumu: süreler uzar ya da müşterinin kendi verdiği sipariş durur; süresi dolunca kendiliğinden biter. */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { type ContentKit, contentKit, SURFACES } from './qr-icerik-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(240_000);

describe('Yoğun durumu', () => {
  let app: INestApplication, db: Client, k: ContentKit;
  const busy = (data: object, status = 200) => k.post('/busy', data, status);
  const board = async () => (await k.get()).body;
  const minutesOf = async (id: string) => {
    const o = (await board()).orders.find((x: { id: string }) => x.id === id);
    const at = o.timeline.find((e: { action: string }) => e.action === 'approve').at;
    return Math.round((+new Date(o.promisedAt) - +new Date(at)) / 60000);
  };
  const phoneOrder = async () => (await k.post('/orders', k.order())).body.id as string;

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    k = await contentKit(app, db, 'Yoğun şube');
    await k.save('/menu', { ...k.menu, products: [k.product({ prepMinutes: 12 })] });
  });
  afterAll(async () => { await db?.end(); await app?.close(); });
  beforeEach(() => busy({ minutes: 0 }));

  it('kapalı gelir ve hiçbir yanıtı değiştirmez', async () => {
    expect(await board()).toMatchObject({ acceptsBusy: true, busy: null });
    for (const s of SURFACES) {
      expect((await k.page(s)).busy).toBeUndefined();
      expect((await k.find(s))!.prepMinutes).toBe(12);
    }
  });

  it('süre uzatılınca misafir uzamış süreyi görür, sipariş alınmaya devam eder', async () => {
    await busy({ minutes: 60, extra: 20 });
    const { busy: state } = await board();
    expect(state).toMatchObject({ extra: 20, stop: false });
    expect(Math.round((+new Date(state.until) - Date.now()) / 60000)).toBe(60);
    for (const s of SURFACES) {
      const page = await k.page(s);
      expect(page).toMatchObject({ open: true, busy: { extra: 20, stop: false } });
      expect((await k.find(s))!.prepMinutes).toBe(32);
      await k.send(s, 'quote');
    }
  });

  it('telefon siparişi uzamış süreyle onaylanır; kişinin seçtiği süre değişmez', async () => {
    const before = await phoneOrder();
    await k.act(before, 'approve');
    expect(await minutesOf(before)).toBe(15);
    await busy({ minutes: 60, extra: 30 });
    const later = await phoneOrder();
    await k.act(later, 'approve');
    expect(await minutesOf(later)).toBe(45);
    const typed = await phoneOrder();
    await k.act(typed, 'approve', { minutes: 10 });
    expect(await minutesOf(typed)).toBe(10);
    expect(await minutesOf(before)).toBe(15);
  });

  it('platform siparişinde platformun tanıdığı bir üst süreye çıkar', async () => {
    await k.platform({ autoAccept: true, minutes: 10 });
    await busy({ minutes: 30, extra: 10 });
    const pull = async () => (await k.post('/pull', k.order({ platform: 'GETIR', externalId: randomUUID(), paymentChannel: 'ONLINE' }))).body.id as string;
    expect(await minutesOf(await pull())).toBe(20);
    await busy({ minutes: 30, extra: 30 });
    expect(await minutesOf(await pull())).toBe(30);
  });

  it('durdurulunca müşteri siparişi alınmaz, menü görünür; verilmiş siparişin yanıtı değişmez', async () => {
    const requestId = randomUUID(), session = randomUUID();
    const placed = await k.send('QR', 'order', undefined, 201, { requestId, session });
    await busy({ minutes: 30, stop: true });
    for (const s of SURFACES) {
      const page = await k.page(s);
      expect(page).toMatchObject({ open: false, busy: { stop: true } });
      expect(page.items.length).toBeGreaterThan(0);
      expect((await k.send(s, 'order', undefined, 403)).message).toBe('Mutfak şu an çok yoğun, yeni sipariş alınmıyor. Kısa süre sonra yeniden deneyin.');
      await k.send(s, 'quote', undefined, 403);
    }
    expect((await k.send('QR', 'order', undefined, 201, { requestId, session })).id).toBe(placed.id);
    await k.act(await phoneOrder(), 'approve');
  });

  it('süresi dolunca kendiliğinden biter', async () => {
    await busy({ minutes: 30, stop: true });
    await db.query(`UPDATE pos_delivery_settings SET settings = jsonb_set(settings, '{busy,until}', to_jsonb(now() - interval '1 second')) WHERE branch_id=$1`, [k.branchId]);
    expect((await board()).busy).toBeNull();
    expect(await k.page('QR')).toMatchObject({ open: true });
    await k.send('QR', 'order');
  });

  it('panelde ayar kaydedilince yoğun durumu kalır', async () => {
    await busy({ minutes: 60, extra: 10 });
    await k.save('/menu', { ...k.menu, products: [k.product({ prepMinutes: 12 })] });
    expect((await board()).busy).toMatchObject({ extra: 10 });
  });

  it('açan, değiştiren ve bitiren denetim kaydına yazılır; eksik seçim ve yetkisiz kişi reddedilir', async () => {
    const start = (await k.audits('pos.busy_changed')).length;
    await busy({ minutes: 60, extra: 10 });
    await busy({ minutes: 0 });
    await busy({ minutes: 0 });
    const rows = (await k.audits('pos.busy_changed')).slice(start);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ minutes: 60, extra: 10, stop: false });
    expect(rows[1]).toMatchObject({ minutes: 0 });
    await busy({ minutes: 60 }, 400);
    await busy({ minutes: 45, extra: 10 }, 400);
    await busy({ minutes: 60, extra: 11 }, 400);
    const { membershipId } = await k.kit.invite('Personel', [{ branchId: k.branchId }], 'Deneme Garson');
    await k.api.put('/pos/staff/' + membershipId + '/pin').send({ pin: '1357' }).expect(200);
    const waiter = k.kit.terminal(k.terminal.deviceToken, await k.kit.login(k.terminal.deviceToken, membershipId, '1357'));
    await waiter.post(k.root + '/busy').send({ minutes: 60, extra: 10 }).expect(403);
  });
});
