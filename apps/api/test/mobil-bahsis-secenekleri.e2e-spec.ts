/** Misafirin telefonundaki bahşiş önerisi: yüzde ya da tutar listesi ve önceden seçili değer. */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import request from 'supertest';
import { defaults } from '../src/pos/delivery/settings';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(240_000);

describe('Mobil bahşiş seçenekleri', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit, token: string, ticketToken: string;
  const http = () => request(app.getHttpServer());
  const put = async (settings: object, status = 200, k = a) => (await k.api.put('/pos/settings').send({ businessId: a.businessId, settings }).expect(status)).body;
  const quote = async () => (await http().post('/pos/qr/quote').set('x-menu-token', token)
    .send({ session: randomUUID(), requestId: randomUUID(), ticketToken, lines: [a.line] }).expect(201)).body;

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Bahşiş veren');
    b = await deliveryKit(app, 'Öteki hesap');
    const tableId = await a.table();
    await a.save('/menu', { ...defaults.qr, published: true, orders: true });
    await a.t.post('/pos/tickets').send({ tableId, clientOpId: randomUUID() }).expect(200);
    token = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === tableId).url.split('#')[1];
    ticketToken = (await http().get('/pos/qr').set('x-menu-token', token).expect(200)).body.ticketToken;
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('ayar kapalıyken öneri dönmez', async () => {
    const q = await quote();
    expect(q.total).toBe(10000);
    expect(q).not.toHaveProperty('tips');
    expect(q).not.toHaveProperty('tipOptions');
  });
  it('yüzde seçenekleri ve varsayılan döner; eski tips listesi aynen kalır', async () => {
    await put({ mobileTips: true, tipPresets: [5, 10], mobileTipDefault: 10 });
    expect(await quote()).toMatchObject({
      total: 10000, tips: [{ percent: 5, amount: 500 }, { percent: 10, amount: 1000 }],
      tipOptions: { kind: 'PERCENT', options: [{ value: 5, amount: 500 }, { value: 10, amount: 1000 }], default: 10 },
    });
  });
  it('tutar seçenekleri ve varsayılan döner; eski istemciye yüzde diye tutar gitmez', async () => {
    await put({ mobileTips: true, tipPresets: [5, 10], mobileTipKind: 'AMOUNT', mobileTipAmounts: [5000, 2000, 2000], mobileTipDefault: 2000 });
    const q = await quote();
    expect(q.tipOptions).toEqual({ kind: 'AMOUNT', options: [{ value: 2000, amount: 2000 }, { value: 5000, amount: 5000 }], default: 2000 });
    expect(q).not.toHaveProperty('tips');
    expect(q.total).toBe(10000);
  });
  it('seçenekleri bilmeyen ekranın kaydı tercihi silmez, null kaldırır', async () => {
    await put({ mobileTips: true, tipPresets: [5, 10] });
    expect((await quote()).tipOptions).toMatchObject({ kind: 'AMOUNT', default: 2000 });
    await put({ mobileTips: true, tipPresets: [5, 10], mobileTipKind: null, mobileTipAmounts: null, mobileTipDefault: 5 });
    expect((await quote()).tipOptions).toMatchObject({ kind: 'PERCENT', default: 5 });
    // Varsayılan yüzde listeden çıkınca eski ekranın kaydı reddedilmez, varsayılan düşer.
    await put({ mobileTips: true, tipPresets: [15] });
    expect((await quote()).tipOptions).toEqual({ kind: 'PERCENT', options: [{ value: 15, amount: 1500 }], default: null });
  });
  it('geçersiz seçenek ve başka hesap reddedilir; profil ve terminal değiştiremez', async () => {
    for (const bad of [{ mobileTipKind: 'X' }, { mobileTipAmounts: [0] }, { mobileTipAmounts: [1.5] }, { mobileTipAmounts: [1, 2, 3, 4, 5, 6] }, { tipPresets: [5], mobileTipDefault: 7 }, { mobileTipKind: 'AMOUNT', mobileTipAmounts: [100], mobileTipDefault: 5 }])
      expect((await put(bad, 400)).code).toBe('POS_SETTINGS_INVALID');
    await put({ mobileTipKind: 'AMOUNT' }, 404, b);
    await a.api.patch('/pos/terminals/' + a.terminal.id).send({ settings: { mobileTipKind: 'AMOUNT' } }).expect(400);
    expect((await quote()).tipOptions.options).toEqual([{ value: 15, amount: 1500 }]);
  });
});
