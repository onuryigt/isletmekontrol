/**
 * Çağrının alıcısı: "garson çağrısı bildirimi alır" ayarı açık bir terminal
 * varsa çağrı yalnız ona gider. Şubede hiç alıcı yoksa çağrı kaybolmaz:
 * satış yapan bütün terminaller görür, bildirim alır ve yanıtlayabilir.
 */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';

import { defaults } from '../src/pos/delivery/settings';
import { fakeKitchenPush } from '../src/pos/kitchen/kitchen-notifications';
import { createTestApp } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { openSse, sleep, SseStream } from './pos6-kit';

jest.setTimeout(180_000);

describe('çağrı alıcısı', () => {
  let app: INestApplication;
  let a: DeliveryKit;
  let port: number;
  let tableId: string;
  let token: string;
  const streams: SseStream[] = [];
  type Screen = { id: string; deviceToken: string; session: string; t: ReturnType<DeliveryKit['kit']['terminal']> };
  let kasa: Screen;
  let tablet: Screen;
  let mutfak: Screen;
  let kiosk: { id: string };

  const screen = async (name: string, role?: string): Promise<Screen> => {
    const p = await a.kit.pairedTerminal(a.owner, a.branchId, name);
    if (role) {
      const profile = (await a.api.post('/pos/terminal-profiles').send({ businessId: a.businessId, name, role }).expect(201)).body;
      await a.api.patch(`/pos/terminals/${p.id}`).send({ profileId: profile.id }).expect(200);
    }
    const session = await a.kit.login(p.deviceToken, a.membershipId, '8642');
    return { ...p, session, t: a.kit.terminal(p.deviceToken, session) };
  };
  const receives = (id: string, waiterCalls: boolean | null) => a.api.patch(`/pos/terminals/${id}`).send({ settings: waiterCalls === null ? {} : { waiterCalls } }).expect(200);
  const guest = async (kind: string) => (await request(app.getHttpServer()).post('/pos/qr/call').set('x-menu-token', token).send({ session: randomUUID(), kind }).expect(201)).body.id as string;
  const seen = async (s: Screen) => (await s.t.get(a.root + '/inbox').expect(200)).body.calls.map((c: { id: string }) => c.id) as string[];
  const answer = (s: Screen, id: string, status: number) => s.t.post(`${a.root}/answer/${id}`).send({}).expect(status);
  const pushed = (id: string) => [...a.drivers.push.sent.values()].filter((m) => m.id === id).map((m) => m.terminalId).sort();
  const receivers = async () => ((await a.api.get(a.panel).expect(200)).body.receivers as string[]).sort();
  const listen = async (s: Screen) => {
    const stream = await openSse(port, '/pos/terminal-events/stream', { Authorization: `Bearer ${s.deviceToken}`, 'X-Pos-Session': s.session });
    streams.push(stream);
    return { hello: (await stream.waitFor((e) => e.event === 'hello')).data, stream };
  };
  const heard = (stream: SseStream, id: string) => stream.events.some((e) => e.event === 'waiter_call' && e.data.data.call.id === id);
  const kitchenPushed = (id: string, terminalId: string) => fakeKitchenPush.list(a.accountId, a.branchId, terminalId).some((m) => m.messageId === `WAITER/${id}`);

  beforeAll(async () => {
    app = await createTestApp();
    a = await deliveryKit(app, 'Çağrı alıcısı şubesi');
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as { port: number }).port;
    tableId = await a.table();
    await a.save('/menu', { ...defaults.qr, published: true, orders: true, calls: true });
    token = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === tableId).url.split('#')[1];
    kasa = { ...a.terminal, session: '', t: a.t };
    tablet = await screen('Garson tableti', 'ORDER');
    mutfak = await screen('Mutfak ekranı', 'KDS');
    kiosk = await screen('Kiosk', 'KIOSK');
    for (const s of [kasa, tablet, mutfak]) await s.t.post(a.root + '/push').send({ token: `deneme-${s.id}` });
    // Başka şubenin açık alıcısı bu şubenin alıcısı sayılmaz.
    const other = (await a.api.post('/branches').send({ businessId: a.businessId, name: 'İkinci şube' }).expect(201)).body.id;
    await receives((await a.kit.pairedTerminal(a.owner, other, 'İkinci kasa')).id, true);
    // Eşleşmemiş terminal alıcı sayılmaz.
    const waiting = (await a.api.post('/pos/terminals').send({ branchId: a.branchId, name: 'Kurulmamış' }).expect(201)).body.terminal.id;
    await receives(waiting, true);
    // Yalnız kioskta açık ayar da alıcı sayılmaz.
    await receives(kiosk.id, true);
  });
  afterAll(async () => {
    streams.forEach((s) => s.close());
    await app?.close();
  });

  it('şubede alıcı yokken satış terminallerinin hepsi görür, bildirim alır ve yanıtlar', async () => {
    expect(await receivers()).toEqual([]);
    const id = await guest('BILL');
    expect(await seen(kasa)).toEqual([id]);
    expect(await seen(tablet)).toEqual([id]);
    expect(pushed(id)).toEqual([kasa.id, tablet.id].sort());
    await answer(tablet, id, 201);
    expect(await seen(kasa)).toEqual([]);
  });

  it('bir alıcı varsa öbür kasa görmez, bildirim almaz ve yanıtlayamaz', async () => {
    await receives(tablet.id, true);
    expect(await receivers()).toEqual(['Garson tableti']);
    const id = await guest('WATER');
    expect(await seen(kasa)).toEqual([]);
    expect(await seen(tablet)).toEqual([id]);
    expect(pushed(id)).toEqual([tablet.id]);
    await answer(kasa, id, 404);
    await answer(tablet, id, 201);
    await receives(tablet.id, null);
  });

  it('terminalden açılan garson çağrısı aynı kurala uyar', async () => {
    const till = await screen('İkinci kasa ekranı');
    const [t, k, m] = [await listen(till), await listen(tablet), await listen(mutfak)];
    expect([t, k, m].map((x) => x.hello.waiterCalls)).toEqual([true, true, false]);
    const call = async (kind: string) => (await kasa.t.post('/pos/waiter-calls').send({ tableId, kind }).expect(200)).body.call.id as string;

    const open = await call('BILL');
    await t.stream.waitFor((e) => e.event === 'waiter_call');
    await k.stream.waitFor((e) => e.event === 'waiter_call');
    expect([till, tablet, kasa, mutfak, kiosk].map((s) => kitchenPushed(open, s.id))).toEqual([true, true, true, false, false]);

    // Alıcı seçilince açık akışlar yeniden bağlanmadan yeni kurala geçer.
    await receives(tablet.id, true);
    const chosen = await call('WATER');
    await k.stream.waitFor((e) => e.event === 'waiter_call' && e.data.data.call.id === chosen);
    await sleep(300);
    expect([t, k, m].map((x) => heard(x.stream, open))).toEqual([true, true, false]);
    expect([t, k, m].map((x) => heard(x.stream, chosen))).toEqual([false, true, false]);
    expect([till, tablet, kasa, mutfak, kiosk].map((s) => kitchenPushed(chosen, s.id))).toEqual([false, true, false, false, false]);
    expect(JSON.stringify(k.stream.events)).not.toContain('terminalIds');
  });

  it('alıcı terminal iptal edilince çağrı yeniden kasaya düşer', async () => {
    const id = await guest('WAITER');
    expect(await seen(kasa)).toEqual([]);
    await a.api.delete(`/pos/terminals/${tablet.id}`).expect(200);
    expect(await seen(kasa)).toEqual([id]);
    await answer(kasa, id, 201);
  });
});
