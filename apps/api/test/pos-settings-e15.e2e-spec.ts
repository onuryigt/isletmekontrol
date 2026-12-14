import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { defaults } from '../src/pos/delivery/settings';
import { createTestApp } from './helpers';
import { type DeliveryKit, deliveryKit } from './pos-delivery-kit';

jest.setTimeout(120_000);

describe('E15 · iki hesapta işletme, şube ve terminal', () => {
  let app: INestApplication, a: DeliveryKit, b: DeliveryKit;
  beforeAll(async () => {
    app = await createTestApp();
    a = await deliveryKit(app, 'Deneme bir');
    b = await deliveryKit(app, 'Deneme iki');
  });
  afterAll(async () => { await app?.close(); });

  it('A·P-97/05,10 · yönetilen şubeye bağlanır, onaylanan kod ve geçici doğrulama bilgisi tekrar kullanılamaz', async () => {
    const post = (path: string, data: object) => request(app.getHttpServer()).post('/pos/terminal/' + path).send(data);
    const { code, proof } = (await post('device-code', {}).expect(201)).body;
    const body = { branchId: a.branchId, name: 'Deneme ekranı', code };
    await b.api.post('/pos/terminals/attach').send(body).expect(404);
    const result = await a.api.post('/pos/terminals/attach').send(body).expect(201);
    expect(result.body.deviceToken).toBeUndefined();
    await b.api.post('/pos/terminals/attach').send({ ...body, branchId: b.branchId }).expect(400);
    await post('device-target', { proof: 'x'.repeat(43) }).expect(400);
    expect((await post('device-target', { proof }).expect(200)).body.name).toBe(body.name);
    const attempts = await Promise.all([post('device-pair', { proof }), post('device-pair', { proof })]);
    expect(attempts.map(r => r.status).sort()).toEqual([200, 400]);
    const token = attempts.find(r => r.status === 200)!.body.deviceToken;
    expect((await a.kit.terminal(token).get('/pos/terminal').expect(200)).body.terminal.id).toBe(result.body.id);
    await post('device-target', { proof }).expect(400);
  });

  it('X-08/05,12 · yalnız işletme ayarı, mesai kodu açık kalır ve öteki hesap etkilenmez', async () => {
    const settings = { mobileTips: true, breakQr: false, tipPresets: [10] };
    const body = { businessId: a.businessId, settings };
    await b.api.put('/pos/settings').send(body).expect(404);
    await a.api.put('/pos/settings').send(body).expect(200);
    await a.api.patch('/pos/terminals/' + a.terminal.id).send({ settings }).expect(400);
    await a.api.post('/pos/terminal-profiles').send({ ...body, name: 'Deneme', role: 'ORDER' }).expect(400);
    const attendance = (k: DeliveryKit) => k.t.post('/pos/terminal/attendance-qr').send({}).expect(200);
    expect((await attendance(a)).body).toMatchObject({ pause: null, shift: expect.stringContaining('<svg') });
    expect((await attendance(b)).body.pause).toContain('<svg');
    expect((await a.t.get('/pos/terminal/settings').expect(200)).body.settings).toMatchObject(settings);
    expect((await b.t.get('/pos/terminal/settings').expect(200)).body.settings).toMatchObject({ mobileTips: false, breakQr: true });
  });

  it('§7/15 ve X-08/12 · şube özeti ve QR menü önerileri hesaplar arasında taşınmaz', async () => {
    await a.api.put('/pos/settings').send({ businessId: a.businessId, settings: { mobileTips: true, tipPresets: [10] } }).expect(200);
    await b.api.get('/pos/terminals').query({ branchId: a.branchId }).expect(404);
    for (const k of [a, b]) {
      const tableId = await k.table();
      await k.save('/menu', { ...defaults.qr, published: true, orders: true, kiosk: k === a });
      const list = (await k.api.get('/pos/terminals').query({ branchId: k.branchId }).expect(200)).body;
      expect(list).toContainEqual(expect.objectContaining({ id: k.terminal.id, summary: expect.objectContaining({ kiosk: k === a, published: true }) }));
      expect(JSON.stringify(list)).not.toContain('platforms');
      await k.t.post('/pos/tickets').send({ tableId, clientOpId: randomUUID() }).expect(200);
      const token = (await k.api.get(k.panel).expect(200)).body.links.find((l: { id: string }) => l.id === tableId).url.split('#')[1];
      const { ticketToken } = (await request(app.getHttpServer()).get('/pos/qr').set('x-menu-token', token).expect(200)).body;
      const price = (await request(app.getHttpServer()).post('/pos/qr/quote').set('x-menu-token', token)
        .send({ session: randomUUID(), requestId: randomUUID(), ticketToken, lines: [k.line] }).expect(201)).body;
      expect(price.total).toBe(10000);
      expect(price.tips).toEqual(k === a ? [{ percent: 10, amount: 1000 }] : undefined);
      await k.t.post('/pos/terminal/fiscal/heartbeat').send({}).expect(201).expect(r => expect(r.body.bridgeMs).toBeNull());
    }
  });
});
