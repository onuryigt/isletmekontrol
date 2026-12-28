/**
 * Yeni işletmenin hazır ödeme yöntemleri: menü daha hiç istenmeden yöntem
 * okuyan her ekran nakit ve kartı bulur; aynı anda gelen ilk istekler
 * yöntemleri bir kez açar.
 */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { PrismaService } from '../src/db/prisma.service';
import { MobilePosService } from '../src/mobile-app/mobile-pos.service';
import { createTestApp } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';

jest.setTimeout(240_000);

describe('ilk oturumda ödeme yöntemleri', () => {
  let app: INestApplication;
  const READY = ['Kredi kartı', 'Nakit', 'Yemek kartı'];
  const names = (rows: { name: string }[]) => rows.map((m) => m.name).filter((n) => READY.includes(n)).sort();
  const fresh = (name: string) => deliveryKit(app, name);
  const stored = (a: DeliveryKit) => app.get(PrismaService).run({ accountId: a.accountId }, (tx) => tx.posPaymentMethod.findMany({ where: { businessId: a.businessId } }));

  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => app?.close());

  it('yazıcı paketi menüden önce istenirse yöntemler ve çekmece ayarı eksiksiz gelir', async () => {
    const a = await fresh('Yazıcı Önce Kafe');
    const { methods } = (await a.t.get('/pos/print/kit').expect(200)).body;
    expect(names(methods)).toEqual(READY);
    expect(methods.find((m: any) => m.name === 'Nakit')).toMatchObject({ openDrawer: true });
    // Arşivlenen yöntem pakette kalır: eski fişteki adı ve çekmece ayarı kesintide de bulunur.
    const meal = methods.find((m: any) => m.name === 'Yemek kartı').id;
    await a.api.patch(`/pos/payment-methods/${meal}`).send({ archived: true }).expect(200);
    expect(names((await a.t.get('/pos/print/kit').expect(200)).body.methods)).toEqual(READY);
  });

  it('ilk menü ve yazıcı istekleri aynı anda gelirse hepsi aynı yöntemleri görür', async () => {
    const a = await fresh('Aynı Anda Kafe');
    const [kit, menu, kit2, menu2] = await Promise.all(['/pos/print/kit', '/pos/menu/terminal', '/pos/print/kit', '/pos/menu/terminal'].map((path) => a.t.get(path).expect(200)));
    for (const r of [kit, kit2]) expect(names(r.body.methods)).toEqual(READY);
    const ids = (rows: any[]) => rows.map((m) => m.id).sort();
    expect(ids(menu.body.paymentMethods)).toEqual(ids(kit.body.methods));
    expect(ids(menu2.body.paymentMethods)).toEqual(ids(kit2.body.methods));
    expect(await stored(a)).toHaveLength(READY.length);
  });

  it('bütün yöntemleri arşivleyen işletmeye hazırlar yeniden açılmaz', async () => {
    const a = await fresh('Arşivli Kafe');
    await a.api.get('/pos/payment-methods').query({ businessId: a.businessId }).expect(200);
    await app.get(PrismaService).run({ accountId: a.accountId }, (tx) => tx.posPaymentMethod.updateMany({ where: { businessId: a.businessId }, data: { archivedAt: new Date() } }));
    await a.t.get('/pos/print/kit').expect(200);
    const rows = await stored(a);
    expect(rows).toHaveLength(READY.length);
    expect(rows.every((m) => m.archivedAt)).toBe(true);
  });

  it('muhasebe eşlemesi, ödeme cihazı, sadakat ve çekmece ekranları da ilk istekte yöntemleri bulur', async () => {
    const [acc, fiscal, loyalty, drawer] = [await fresh('Muhasebe Kafe'), await fresh('Cihaz Kafe'), await fresh('Sadakat Kafe'), await fresh('Çekmece Kafe')];
    await loyalty.api.put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    expect(names((await acc.api.get(`/pos/accounting/${acc.branchId}`).expect(200)).body.methods)).toEqual(READY);
    expect(names((await fiscal.api.get(`/pos/fiscal/${fiscal.branchId}`).expect(200)).body.methods)).toEqual(READY);
    expect(names((await loyalty.api.get('/pos-admin/loyalty').query({ businessId: loyalty.businessId }).expect(200)).body.methods)).toEqual(READY);
    expect((await drawer.t.get('/pos/drawers').expect(200)).body.spotCountKinds).toEqual(expect.arrayContaining(['CASH', 'CARD', 'MEAL_CARD']));
  });

  it('dış programın adisyon seçenekleri ilk istekte nakdi verir', async () => {
    const a = await fresh('Dış Program Kafe');
    await a.api.put('/modules/API_ACCESS').send({ enabled: true }).expect(200);
    const { key } = (await a.api.post('/api-access/keys').send({ name: 'Program', scope: 'READ_WRITE', dataGroups: ['TICKETS_WRITE'] }).expect(201)).body;
    const r = await request(app.getHttpServer()).get('/v1/tickets/options').query({ branchId: a.branchId }).set('Authorization', `Bearer ${key}`).expect(200);
    expect(r.body.paymentMethods.map((m: any) => m.name)).toContain('Nakit');
  });

  it('uygulama ödemesinin yöntemi önce açılsa da nakit ve kart eksik kalmaz', async () => {
    const a = await fresh('Uygulama Kafe');
    const service = app.get(MobilePosService) as any;
    await app.get(PrismaService).run({ accountId: a.accountId }, (tx) => service.appMethod(tx, a.accountId, a.businessId));
    expect(names((await a.t.get('/pos/menu/terminal').expect(200)).body.paymentMethods)).toEqual(READY);
  });
});
