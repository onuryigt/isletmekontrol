import { phoneRefHash } from '../src/sales/customer-ref';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { DeliveryClock } from '../src/pos/delivery/dispatch';
import { PrismaService } from '../src/db/prisma.service';
import { defaults } from '../src/pos/delivery/settings';
import { createTestApp } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';

describe('Android arayan numara bağlantısı', () => {
  let app: INestApplication, a: DeliveryKit, b: DeliveryKit;
  beforeAll(async () => {
    app = await createTestApp();
    a = await deliveryKit(app);
    b = await deliveryKit(app, 'Diğer hesap');
  });
  afterAll(async () => app?.close());

  const pair = (code: string) => request(app.getHttpServer()).post('/pos/caller/pair').send({ code, deviceName: 'Sipariş telefonu' });
  const device = (token: string, path = 'events') => request(app.getHttpServer()).post('/pos/caller/' + path).set('Authorization', 'Bearer ' + token);
  const status = (token: string) => request(app.getHttpServer()).get('/pos/caller/status').set('Authorization', 'Bearer ' + token);
  const event = () => ({ eventId: randomUUID(), occurredAt: new Date().toISOString(), phone: '+905000000000' });

  it('kod değişir, tek kez kullanılabilir, yönetim ekranında anahtarlar görünmez', async () => {
    const old = (await a.save('/caller/code', {})).body;
    const fresh = (await a.save('/caller/code', {})).body;
    expect(fresh.code).toMatch(/^\d{8}$/);
    await pair(old.code).expect(401);
    const attempts = await Promise.all([pair(fresh.code), pair(fresh.code)]);
    expect(attempts.map(r => r.status).sort()).toEqual([201, 401]);
    const { token, deviceId, branchName } = attempts.find(r => r.status === 201)!.body;
    expect(branchName).toBeTruthy();
    expect(token).toMatch(/^ipc_/);
    const install = '/modules/branches/' + a.branchId + '/market/installations/ANDROID_CALLER_ID';
    await a.api.put(install).send({action:'install',version:'1.0.0',revision:0}).expect(200);
    await a.api.put(install).send({action:'pause',revision:1}).expect(200);
    await status(token).expect(403);
    await device(token).send(event()).expect(403);
    await a.api.put(install).send({action:'resume',revision:2}).expect(200);
    await status(a.terminal.deviceToken).expect(401);
    await status(token).expect('Cache-Control', /no-store/).expect(200, { deviceId, branchName });
    expect((await a.get('/inbox')).body.calls).toEqual([]);
    const list = await a.api.get(a.panel + '/caller').expect(200);
    expect(list.body).toEqual([{ id: deviceId, name: 'Sipariş telefonu', pairedAt: expect.any(String), lastSeenAt: null, expiresAt: null }]);
    await b.save('/caller/' + deviceId + '/revoke', {}, 404);
    await device(token, 'revoke').send({}).expect(201);
    await status(token).expect(401);
    await device(token).send(event()).expect(401);
  });

  it('aynı olayı tekrar gönderince tek şifreli çağrı, başka hesapta görünmez, yanıt sonrası yeniden açılmaz', async () => {
    const invite = (await a.save('/caller/code', {})).body;
    const { token, deviceId } = (await pair(invite.code).expect(201)).body;
    // Pilot phones emit a stable UUIDv8 for repeated callbacks.
    const body = { ...event(), eventId: '846c2c26-d4cb-883f-9b03-f35f33574400' };
    await device(a.terminal.deviceToken).send(body).expect(401);
    await device(token).send({ ...body, branchId: b.branchId }).expect(400);
    await device(token).send({ ...body, phone: '0000000000' }).expect(400);
    await device(token).send({ ...body, occurredAt: new Date(0).toISOString() }).expect(400);
    const replies = await Promise.all([device(token).send(body).expect(201), device(token).send(body).expect(201)]);
    expect(replies.map(r => r.body)).toEqual(expect.arrayContaining([
      { ok: true, duplicate: false }, { ok: true, duplicate: true },
    ]));
    expect((await b.get('/inbox')).body.calls).toEqual([]);
    const calls = (await a.get('/inbox')).body.calls;
    expect(calls).toEqual([expect.objectContaining({ phone: '905000000000', kind: 'PHONE' })]);
    const stored = await app.get(PrismaService).run(a.owner, tx => tx.posServiceCall.findUniqueOrThrow({ where: { id: calls[0].id } }));
    expect(stored.phoneCipher).toMatch(/^p1\./);
    expect(stored.phoneCipher).not.toContain('905000000000');
    await a.post('/answer/' + calls[0].id, {});
    await device(token).send(body).expect(201, { ok: true, duplicate: true });
    expect((await a.get('/inbox')).body.calls).toEqual([]);
    await a.save('/settings', { ...defaults.branch, phone: false });
    await status(token).expect(403);
    await device(token).send(event()).expect(403);
    await a.save('/caller/code', {}, 403);
    await a.save('/caller/' + deviceId + '/revoke', {});
    await device(token).send(event()).expect(401);
  });

  it('beş dakikada yanıtlanmayan arama kaçan aramalara geçer, silinince ya da aynı numaraya dönülünce düşer', async () => {
    await a.save('/settings', { ...defaults.branch, phone: true });
    const call = async (phone: string, minutes: number) => {
      const { id } = (await a.post('/incoming', { phone })).body;
      await app.get(PrismaService).run(a.owner, tx => tx.posServiceCall.update({ where: { id }, data: { createdAt: new Date(Date.now() - minutes * 60_000) } }));
      return id as string;
    };
    const inbox = async () => (await a.get('/inbox')).body;
    expect((await inbox()).missedCalls).toEqual([]);
    const older = await call('05000000001', 90);
    const newer = await call('05000000002', 6);
    await call('05000000003', 25 * 60);
    const live = await call('05000000001', 1);
    let box = await inbox();
    expect(box.calls.map((c: any) => c.id)).toEqual([live]);
    expect(box.missedCalls).toEqual([
      { id: newer, phone: '905000000002', createdAt: expect.any(String) },
      { id: older, phone: '905000000001', createdAt: expect.any(String) },
    ]);
    expect((await b.get('/inbox')).body.missedCalls).toEqual([]);
    // Aynı numaranın yeni araması yanıtlanınca eskisi de kapanır; öteki numara kalır.
    await a.post('/answer/' + live, {});
    box = await inbox();
    expect(box.calls).toEqual([]);
    expect(box.missedCalls.map((c: any) => c.id)).toEqual([newer]);
    await a.post('/answer/' + newer, {});
    expect((await inbox()).missedCalls).toEqual([]);
    await call('05000000002', 10);
    await a.save('/settings', { ...defaults.branch, phone: false });
    expect(await inbox()).not.toHaveProperty('missedCalls');
  });

  it('24 saat sonra numara silinir, numarasız sonucu kalır; raporda siparişe dönen ve dönmeyen ayrılır', async () => {
    await a.save('/settings', { ...defaults.branch, phone: true });
    const prisma = app.get(PrismaService), clock = app.get(DeliveryClock);
    const call = async (phone: string, minutes: number, answered = false) => {
      const { id } = (await a.post('/incoming', { phone })).body, at = new Date(Date.now() - minutes * 60_000);
      await prisma.run(a.owner, tx => tx.posServiceCall.update({ where: { id }, data: { createdAt: at, answeredAt: answered ? at : null } }));
      return id as string;
    };
    await prisma.run(a.owner, tx => tx.posServiceCall.deleteMany({ where: { kind: 'PHONE' } }));
    const day = 24 * 60;
    const first = await call('05321110001', day + 5), again = await call('05321110001', day - 5);
    await call('05321110002', day + 5, true);
    const back = await call('05321110003', day + 5), walkIn = await call('05321110005', day + 5), fresh = await call('05321110004', 60);
    const customer = (await a.save('/import', { rows: [{ name: 'Dönen', phone: '05321110003', kind: 'Bireysel', address: 'Moda Cad. 1', note: '' }] })).body;
    expect(customer).toBeTruthy();
    const orderAt = async (minutes: number) => {
      const person = await prisma.run(a.owner, tx => tx.posCustomer.findFirstOrThrow({ where: { branchId: a.branchId, name: 'Dönen' } }));
      const ticketId = randomUUID();
      const at = new Date(Date.now() - minutes * 60_000);
      await prisma.run(a.owner, async tx => {
        await tx.posTicket.create({ data: { id: ticketId, accountId: a.accountId, businessId: a.businessId, branchId: a.branchId, number: 90_000 + minutes, status: 'PAID', openedAt: at, openedByName: 'Kasa' } });
        await tx.posDelivery.create({ data: { accountId: a.accountId, branchId: a.branchId, ticketId, customerId: person.id, clientOpId: randomUUID(), channel: 'PHONE', courier: 'OWN', status: 'DELIVERED', paymentChannel: 'CASH', items: [], note: '', timeline: [], commissionBp: 0, createdAt: at, completedAt: at } });
      });
    };
    await orderAt(20 * 60); await orderAt(3 * day);
    // Müşteri kartı seçilmeden, yalnız telefonuyla açılan adisyon da aramanın sonucudur.
    await prisma.run(a.owner, tx => tx.posTicket.create({ data: { accountId: a.accountId, businessId: a.businessId, branchId: a.branchId, number: 99_001, status: 'PAID', openedAt: new Date(Date.now() - day * 60_000), openedByName: 'Kasa', customerRef: 'p:' + phoneRefHash('905321110005') } }));
    // Aramalar kesilse de 90 günü geçen sonuç silinir.
    const [stale, staleB] = [randomUUID(), randomUUID()], long = new Date(Date.now() - 91 * day * 60_000);
    await prisma.run(a.owner, tx => tx.posPhoneAttempt.create({ data: { id: stale, accountId: a.accountId, branchId: a.branchId, at: long, outcome: 'LOST', known: false } }));
    await prisma.run(b.owner, tx => tx.posPhoneAttempt.create({ data: { id: staleB, accountId: b.accountId, branchId: b.branchId, at: long, outcome: 'LOST', known: false } }));
    const due = (await prisma.run({}, tx => tx.$queryRaw<{ id: string }[]>`SELECT pos_delivery_due_accounts AS id FROM pos_delivery_due_accounts()`)).map(x => x.id);
    expect(due).toContain(b.accountId);
    await clock.run(b.accountId, new Date());
    expect(await prisma.run(b.owner, tx => tx.posPhoneAttempt.count({ where: { branchId: b.branchId } }))).toBe(0);
    await clock.run(a.accountId, new Date());
    const left = await prisma.run(a.owner, tx => tx.posServiceCall.findMany({ where: { kind: 'PHONE' }, select: { id: true } }));
    expect(left.map(c => c.id)).toEqual([fresh]);
    const kept = await prisma.run(a.owner, tx => tx.posPhoneAttempt.findMany({ where: { branchId: a.branchId } }));
    expect(Object.fromEntries(kept.map(x => [x.id, x.outcome]))).toMatchObject({ [first]: 'LOST', [back]: 'ORDERED', [walkIn]: 'ORDERED' });
    expect(kept.some(x => x.id === stale)).toBe(false);
    expect(kept.some(x => x.id === again)).toBe(false);
    const path = a.panel + '/caller/missed';
    expect((await a.api.get(path).expect(200)).body).toMatchObject({ days: 30, calls: 4, existing: 0, lost: 2, lostKnown: 0, worst: [] });
    expect((await a.api.get(a.panel).expect(200)).body.missedCallReport).toBe(true);
    await b.api.get(path).expect(404);
    // Yeniden çalışınca ikinci kez yazılmaz.
    await clock.run(a.accountId, new Date());
    expect((await a.api.get(path).expect(200)).body.calls).toBe(4);
  });
});
