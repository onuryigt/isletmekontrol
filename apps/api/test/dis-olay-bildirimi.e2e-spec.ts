/**
 * Dış sisteme olay bildirimi ve API anahtarının veri grubu ile yenilenmesi
 * (docs/sozlesme/dis-olay-bildirimi.md). Alıcı bu makinedeki sahte sunucudur; dışarı bağlantı kurulmaz.
 */
import { INestApplication } from '@nestjs/common';
import { createHmac, randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from 'pg';
import request from 'supertest';

import { ApiAccessScheduler } from '../src/api-access/api-access.scheduler';
import { ApiUsageRecorder } from '../src/api-access/api-key.guard';
import { WebhookDispatcher } from '../src/api-access/webhook-dispatcher';
import { WebhookTransport } from '../src/api-access/webhook-transport';
import { PrismaService } from '../src/db/prisma.service';
import { upsert } from '../src/sales/sales-writer';
import { as, createTestApp, secretScan, setBusinessModel, signup, SignedUp, testEnv } from './helpers';
import { posKit } from './pos-helpers';

const MINUTE = 60_000;
interface Hit { path: string; headers: http.IncomingHttpHeaders; body: string; json: any }

describe('dış sisteme olay bildirimi', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let other: string;
  let staff: { token: string; membershipId: string };
  let receiver: http.Server;
  let hits: Hit[] = [];
  let answer: (res: http.ServerResponse, path: string) => void;
  let writeKey: string;
  const kit = posKit(() => app, () => A);
  const api = (p: { token: string } = A, account = A) => as(app, p.token, account.accountId);
  const ok = (res: http.ServerResponse) => { res.writeHead(200).end('tamam'); };

  const dispatch = async (now = new Date(), accountId = A.accountId) => { await Promise.all(await app.get(WebhookDispatcher).start({ accountId, now })); };
  const add = async (body: object = {}, who = A) =>
    (await as(app, who.token, who.accountId).post('/api-access/webhooks').send({ name: 'Muhasebe', url: 'https://kanca.ornek.com/roof', events: ['sale.completed', 'sale.cancelled', 'sale.refunded'], ...body }).expect(201)).body as { id: string; secret: string };
  const remove = (id: string) => api().delete(`/api-access/webhooks/${id}`).expect(200);
  const queue = async (id: string, query = '') => (await api().get(`/api-access/webhooks/${id}/deliveries${query}`).expect(200)).body.items as any[];
  const sell = (externalId: string, extra: object = {}, branchId = A.branchId) =>
    request(app.getHttpServer()).post(`/v1/sales?branchId=${branchId}`).set('Authorization', `Bearer ${writeKey}`)
      .send({ sales: [{ externalId, soldAt: new Date(Date.now() - 60_000).toISOString(), total: 80, items: [{ name: 'Latte', quantity: 1, unitPrice: 80 }], payments: [{ method: 'Kart', amount: 80 }], ...extra }] });

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Olay Kafe');
    B = await signup(app, 'Başka Olay');
    await setBusinessModel(A.accountId, 'MULTI_BRANCH');
    other = (await api().post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    for (const m of ['API_ACCESS', 'SALES', 'POS', 'STOCK']) await api().put('/modules/' + m).send({ enabled: true }).expect(200);
    staff = await kit.invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür');
    writeKey = (await api().post('/api-access/keys').send({ name: 'Yazan', scope: 'READ_WRITE' }).expect(201)).body.key;
    receiver = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        hits.push({ path: req.url!, headers: req.headers, body, json: JSON.parse(body) });
        answer(res, req.url!);
      });
    });
    await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r));
    // Yalnız adres çözümü yerele çevrilir; imza, süre ve yönlendirme kuralı gerçek koddur.
    jest.spyOn(app.get(WebhookTransport) as any, 'target').mockImplementation(async () => ({ address: '127.0.0.1', family: 4, port: (receiver.address() as AddressInfo).port, secure: false }));
  });
  beforeEach(() => { hits = []; answer = ok; });
  afterAll(async () => {
    await app.get(ApiUsageRecorder).flush();
    await app.close();
    receiver.closeAllConnections();
    await new Promise((r) => receiver.close(r));
    await db.end();
  });

  it('yetki: modül kapalı hesap, yetkisiz kişi ve başka hesabın adresi', async () => {
    expect((await as(app, B.token, B.accountId).get('/api-access/webhooks').expect(403)).body.code).toBe('MODULE_DISABLED');
    await as(app, B.token, B.accountId).put('/modules/API_ACCESS').send({ enabled: true }).expect(200);
    const mine = await add();
    const d = randomUUID();
    const calls: [('get' | 'post' | 'patch' | 'delete'), string, object?][] = [
      ['patch', '', { name: 'Çalıntı' }], ['delete', ''], ['post', '/secret', {}], ['post', '/test'], ['get', '/deliveries'], ['get', '/deliveries/' + d], ['post', '/deliveries/' + d + '/retry'], ['post', '/retry-failed'],
    ];
    for (const [method, path, body] of calls) {
      const url = `/api-access/webhooks/${mine.id}${path}`;
      await as(app, B.token, B.accountId)[method](url).send(body).expect(404);
      await api(staff)[method](url).send(body).expect(403);
    }
    await api(staff).get('/api-access/webhooks').expect(403);
    await api(staff).post('/api-access/webhooks').send({ name: 'Ad', url: 'https://ornek.com', events: ['sale.completed'] }).expect(403);
    expect((await as(app, B.token, B.accountId).get('/api-access/webhooks').expect(200)).body.endpoints).toEqual([]);
    await as(app, B.token, B.accountId).post('/api-access/webhooks').send({ name: 'Şube', url: 'https://ornek.com', events: ['sale.completed'], branchIds: [A.branchId] }).expect(400);
    await api().patch(`/api-access/webhooks/${mine.id}`).send({ branchIds: [B.branchId] }).expect(400);
    expect(hits).toEqual([]);
    await remove(mine.id);
  });

  it('iç ağ adresi, bilinmeyen olay ve null alan kaydedilmez', async () => {
    for (const url of ['https://10.0.0.5/k', 'https://127.0.0.1', 'http://ornek.com', 'https://localhost/k']) {
      expect((await api().post('/api-access/webhooks').send({ name: 'Ad', url, events: ['sale.completed'] }).expect(400)).body.code).toBe('WEBHOOK_URL');
    }
    await api().post('/api-access/webhooks').send({ name: 'Ad', url: 'https://ornek.com', events: ['kasa.acildi'] }).expect(400);
    await api().post('/api-access/webhooks').send({ name: 'Ad', url: 'https://ornek.com', events: [] }).expect(400);
    const e = await add();
    for (const body of [{ name: null }, { events: null }, { active: null }, { branchIds: null }, { url: 'https://10.0.0.5' }]) await api().patch(`/api-access/webhooks/${e.id}`).send(body).expect(400);
    await remove(e.id);
  });

  it('imza anahtarı bir kez görünür; veritabanında şifreli durur, listeye, işlem kaydına ve hesap dökümüne girmez', async () => {
    const created = await api().post('/api-access/webhooks').send({ name: 'Gizli', url: 'https://kanca.ornek.com/yol-gizli', events: ['sale.completed'] }).expect(201);
    expect(created.headers['cache-control']).toBe('no-store');
    const { id, secret } = created.body;
    expect(secret).toMatch(/^whsec_[\w-]{43}$/);
    const list = (await api().get('/api-access/webhooks').expect(200)).body;
    expect(list).toMatchObject({ acceptsWebhooks: true, outboundOpen: true, limits: { maxEndpoints: 10, retryMinutes: [1, 5, 15, 60, 180, 360, 720, 1440] } });
    const row = (await db.query('SELECT secret_enc FROM webhook_endpoints WHERE id = $1', [id])).rows[0];
    expect(row.secret_enc).toMatch(/^p1\./);
    const audit = (await db.query("SELECT meta FROM audit_logs WHERE account_id = $1 AND entity_id = $2 AND action = 'webhook.created'", [A.accountId, id])).rows;
    expect(audit[0].meta).toMatchObject({ host: 'kanca.ornek.com' });
    const dump = (await api().get('/account/export').expect(200)).body;
    expect(JSON.stringify(dump)).toContain('webhookEndpoints');
    for (const text of [JSON.stringify(list), JSON.stringify(dump), JSON.stringify(row)]) {
      expect(text).not.toContain(secret);
      expect(text).not.toMatch(/secretEnc/i);
    }
    expect(JSON.stringify(audit)).not.toContain('yol-gizli');
    await remove(id);
    expect((await db.query('SELECT secret_enc FROM webhook_endpoints WHERE id = $1', [id])).rows[0].secret_enc).toBeNull();
  });

  it('kasadaki satış ve iade imzalı gider; açık adisyon gitmez, iade asıl satışı gösterir', async () => {
    const item = (await api().post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 3000, taxRateBp: 1000 }).expect(201)).body.id;
    await api().put('/pos/staff/' + staff.membershipId + '/pin').send({ pin: '2580' }).expect(200);
    const { deviceToken } = await kit.pairedTerminal(A, A.branchId);
    const t = kit.terminal(deviceToken, await kit.login(deviceToken, staff.membershipId, '2580'));
    const cash = (await api().get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH').id;
    const e = await add();
    const opened = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const added = (await kit.cmd(t, opened, { type: 'ADD_ITEM', menuItemId: item })).ticket;
    await dispatch();
    expect(hits).toEqual([]);
    const paid = (await kit.cmd(t, added, { type: 'PAY', paymentMethodId: cash, tendered: 3000 })).ticket;
    await dispatch();
    expect(hits).toHaveLength(1);
    const [sale] = hits;
    expect(sale.path).toBe('/roof');
    expect(sale.headers).toMatchObject({ host: 'kanca.ornek.com', 'content-type': 'application/json; charset=utf-8', 'x-roof-event': 'sale.completed', 'x-roof-event-id': sale.json.id });
    const [, ts, mac] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(sale.headers['x-roof-signature'] as string)!;
    expect(mac).toBe(createHmac('sha256', e.secret).update(`${ts}.${sale.body}`).digest('hex'));
    expect(sale.json).toMatchObject({ type: 'sale.completed', branchId: A.branchId, data: { sale: { type: 'SALE', status: 'COMPLETED', total: 30, originalSaleId: null, items: [{ name: 'Çay', quantity: 1, total: 30, taxRate: 10 }], payments: [{ method: 'CASH', amount: 30 }] } } });
    expect(sale.body).not.toMatch(/customerRef|cardLast4|authCode/);

    hits = [];
    await kit.cmd(t, paid, { type: 'REFUND', reason: 'Müşteri iade etti' });
    await dispatch();
    expect(hits.map((h) => h.json.type)).toEqual(['sale.refunded']);
    expect(hits[0].json.data.sale).toMatchObject({ type: 'RETURN', total: 30, originalSaleId: sale.json.data.sale.id });
    expect((await queue(e.id)).map((d) => [d.event, d.status, d.log.length])).toEqual([['sale.refunded', 'DELIVERED', 1], ['sale.completed', 'DELIVERED', 1]]);
    await remove(e.id);
  });

  it('geri alınan işlem olay bırakmaz; aynı fişin yeniden gönderimi ikinci olay üretmez', async () => {
    const e = await add();
    const first = await sell('geri-1').expect(200);
    await sell('geri-1').expect(200);
    expect(await queue(e.id)).toHaveLength(1);
    const sale: any = {
      externalId: 'geri-2', receiptNo: null, branchId: A.branchId, soldAt: new Date(), type: 'SALE', status: 'COMPLETED', total: 100, discountTotal: 0, taxTotal: null, staffId: null, staffName: null, items: [], payments: [],
    };
    const queued = jest.fn();
    await expect(app.get(PrismaService).run({ accountId: A.accountId }, async (tx) => {
      await upsert(tx, { accountId: A.accountId, businessId: A.businessId, sourceId: first.body.sourceId, currency: 'TRY' }, [sale]);
      queued(await tx.webhookDelivery.count({ where: { endpointId: e.id } }));
      throw new Error('geri al');
    })).rejects.toThrow('geri al');
    expect(queued).toHaveBeenCalledWith(2);
    expect(await queue(e.id)).toHaveLength(1);
    await sell('geri-1', { status: 'CANCELLED' }).expect(200);
    expect((await queue(e.id)).map((d) => d.event)).toEqual(['sale.cancelled', 'sale.completed']);
    await remove(e.id);
  });

  it('yavaş alıcı satışı ve öteki alıcıyı bekletmez', async () => {
    const slow = await add({ name: 'Yavaş', url: 'https://kanca.ornek.com/yavas' });
    const fast = await add({ name: 'Hızlı', url: 'https://kanca.ornek.com/hizli' });
    const held: http.ServerResponse[] = [];
    answer = (res, path) => { if (path === '/yavas') held.push(res); else ok(res); };
    await sell('yavas-1').expect(200);
    const work = await app.get(WebhookDispatcher).start({ accountId: A.accountId });
    expect(work).toHaveLength(2);
    await Promise.race(work);
    for (let i = 0; i < 100 && !held.length; i++) await new Promise((r) => setTimeout(r, 20));
    expect(hits.map((h) => h.path).sort()).toEqual(['/hizli', '/yavas']);
    // Yavaş gönderim sürerken: satış, ayar değişikliği ve ikinci tur çalışır; süren alıcıya ikinci kez gidilmez.
    const began = Date.now();
    await sell('yavas-2').expect(200);
    await api().patch(`/api-access/webhooks/${slow.id}`).send({ name: 'Yavaş alıcı' }).expect(200);
    await dispatch();
    expect(Date.now() - began).toBeLessThan(5000);
    expect(held).toHaveLength(1);
    expect((await queue(fast.id)).map((d) => d.status)).toEqual(['DELIVERED', 'DELIVERED']);
    answer = ok;
    held.forEach(ok);
    await Promise.all(work);
    await dispatch();
    expect((await queue(slow.id)).map((d) => d.status)).toEqual(['DELIVERED', 'DELIVERED']);
    await remove(slow.id);
    await remove(fast.id);
  });

  it('başarısız gönderim artan aralıkla denenir, her deneme görünür; bitince elle yeniden gönderilir', async () => {
    const e = await add();
    await sell('tekrar-1').expect(200);
    answer = (res) => { res.writeHead(500).end('gizli hata metni'); };
    let now = new Date();
    const waits: number[] = [];
    for (let i = 1; i <= 9; i++) {
      await dispatch(now);
      expect(hits).toHaveLength(i);
      const [d] = await queue(e.id);
      expect(d).toMatchObject({ attempts: i, status: i < 9 ? 'PENDING' : 'FAILED' });
      if (i === 9) break;
      const next = new Date(d.nextAttemptAt);
      waits.push((next.getTime() - now.getTime()) / MINUTE);
      await dispatch(new Date(next.getTime() - 1000));
      expect(hits).toHaveLength(i);
      now = next;
    }
    expect(waits).toEqual([1, 5, 15, 60, 180, 360, 720, 1440]);
    expect(new Set(hits.map((h) => h.json.id)).size).toBe(1);
    const [d] = await queue(e.id, '?status=FAILED');
    expect(d.log).toHaveLength(9);
    expect(d.log[0]).toEqual({ at: expect.any(String), durationMs: expect.any(Number), status: 500, error: 'HTTP_STATUS' });
    expect(JSON.stringify(d)).not.toContain('gizli hata');
    expect((await api().get('/api-access/webhooks').expect(200)).body.endpoints[0]).toMatchObject({ failed: 1, pending: 0, consecutiveFailures: 9, active: true });
    expect((await api().get(`/api-access/webhooks/${e.id}/deliveries/${d.id}`).expect(200)).body.payload).toMatchObject({ type: 'sale.completed', id: d.eventId });

    answer = ok;
    expect((await api().post(`/api-access/webhooks/${e.id}/retry-failed`).expect(200)).body).toEqual({ queued: 1 });
    expect((await api().post(`/api-access/webhooks/${e.id}/deliveries/${d.id}/retry`).expect(409)).body.code).toBe('WEBHOOK_NOT_RETRYABLE');
    await dispatch(new Date(Date.now() + 1000));
    expect(hits[9].json.id).toBe(d.eventId);
    expect((await queue(e.id))[0]).toMatchObject({ status: 'DELIVERED', log: expect.objectContaining({ length: 10 }) });
    expect((await api().post(`/api-access/webhooks/${e.id}/deliveries/${d.id}/retry`).expect(200)).body).toEqual({ queued: 1 });
    await remove(e.id);
    expect((await db.query('SELECT status FROM webhook_deliveries WHERE id = $1', [d.id])).rows[0].status).toBe('CANCELLED');
  });

  it('üç gün yanıt vermeyen alıcı durur ve hesap sahibine haber verilir; açılınca bekleyenler gider', async () => {
    const e = await add();
    await sell('dur-1').expect(200);
    await db.query("UPDATE webhook_endpoints SET consecutive_failures = 12, failing_since = now() - interval '73 hours' WHERE id = $1", [e.id]);
    answer = (res) => { res.socket!.destroy(); };
    await dispatch();
    const read = async () => (await api().get('/api-access/webhooks').expect(200)).body.endpoints.find((x: any) => x.id === e.id);
    expect(await read()).toMatchObject({ active: false, pausedReason: 'FAILING', pending: 1 });
    expect((await db.query("SELECT title FROM notifications WHERE account_id = $1 AND kind = 'WEBHOOK_PAUSED'", [A.accountId])).rows).toEqual([{ title: 'Dış sisteme bildirim durduruldu: Muhasebe' }]);
    await sell('dur-2').expect(200);
    expect(await queue(e.id)).toHaveLength(1);
    expect((await api().post(`/api-access/webhooks/${e.id}/retry-failed`).expect(409)).body.code).toBe('WEBHOOK_PAUSED');
    answer = ok;
    await api().patch(`/api-access/webhooks/${e.id}`).send({ active: true }).expect(200);
    await dispatch(new Date(Date.now() + 2 * MINUTE));
    expect(await read()).toMatchObject({ active: true, pausedReason: null, consecutiveFailures: 0, failingSince: null, pending: 0 });
    expect(hits).toHaveLength(2);
    await remove(e.id);
  });

  it('anahtar yenilenince geçiş süresinde iki imza gider, sonra yalnız yenisi', async () => {
    const e = await add();
    const fresh = await api().post(`/api-access/webhooks/${e.id}/secret`).send({ graceHours: 2 }).expect(200);
    expect(fresh.body.secret).not.toBe(e.secret);
    const macs = (h: Hit) => {
      const ts = /t=(\d+)/.exec(h.headers['x-roof-signature'] as string)![1];
      const sent = [...(h.headers['x-roof-signature'] as string).matchAll(/v1=([0-9a-f]+)/g)].map((m) => m[1]);
      return [sent.length, ...[fresh.body.secret, e.secret].map((s) => sent.includes(createHmac('sha256', s).update(`${ts}.${h.body}`).digest('hex')))];
    };
    await sell('anahtar-1').expect(200);
    await dispatch();
    expect(macs(hits[0])).toEqual([2, true, true]);
    await sell('anahtar-2').expect(200);
    await dispatch(new Date(Date.now() + 3 * 60 * MINUTE));
    expect(macs(hits[1])).toEqual([1, true, false]);
    await remove(e.id);
  });

  it('şube seçimi, şubede kapatılan modül ve hesapta kapatılan modül', async () => {
    const e = await add({ branchIds: [other] });
    await sell('sube-1').expect(200);
    expect(await queue(e.id)).toEqual([]);
    await sell('sube-2', {}, other).expect(200);
    expect((await queue(e.id)).map((d) => d.branchId)).toEqual([other]);
    const all = await add({ name: 'Hepsi' });
    const path = `/modules/branches/${A.branchId}/policy`;
    const rev = (await api().get(path).expect(200)).body.revision;
    const cashKey = await kasaKey();
    const done = await api().put(path).send({ revision: rev, blocked: ['API_ACCESS'] }).expect(200);
    await push(cashKey, 'sube-3').expect(200);
    expect(await queue(all.id)).toEqual([]);
    await api().put(path).send({ revision: done.body.revision, blocked: [] }).expect(200);
    await api().put('/modules/API_ACCESS').send({ enabled: false }).expect(200);
    await push(cashKey, 'sube-4').expect(200);
    await dispatch();
    expect(hits).toEqual([]);
    await api().put('/modules/API_ACCESS').send({ enabled: true }).expect(200);
    expect(await queue(all.id)).toEqual([]);
    await push(cashKey, 'sube-5').expect(200);
    expect(await queue(all.id)).toHaveLength(1);
    await remove(e.id);
    await remove(all.id);
  });

  async function kasaKey() {
    const src = (await api().post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201)).body.id;
    return (await api().post(`/sales-sources/${src}/keys`).send({ branchId: A.branchId, name: 'Kasa 1' }).expect(201)).body.key as string;
  }
  const push = (key: string, externalId: string) => request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`)
    .send({ sales: [{ externalId, soldAt: new Date(Date.now() - 60_000).toISOString(), total: 50, items: [{ name: 'Su', quantity: 1, unitPrice: 50 }], payments: [{ method: 'Nakit', amount: 50 }] }] });

  it('stok hareketi tek olayda gider; maliyet dışarı çıkmaz', async () => {
    const e = await add({ events: ['stock.changed'] });
    const kg = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    const cat = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Olay' }).expect(201)).body.id;
    const product = async (name: string) => (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name, unitId: kg }).expect(201)).body.id;
    const [un, seker] = [await product('Olay unu'), await product('Olay şekeri')];
    const wh = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === A.branchId && w.isSales).id;
    await api().post('/stock/entries').send({ warehouseId: wh, lines: [{ productId: un, quantity: 3, unitId: kg, unitPrice: 777 }, { productId: seker, quantity: 2, unitId: kg, unitPrice: 777 }] }).expect(201);
    await dispatch();
    expect(hits).toHaveLength(1);
    expect(hits[0].json).toMatchObject({ type: 'stock.changed', branchId: A.branchId, data: { movements: [
      { productId: un, productName: 'Olay unu', quantity: '3', balanceAfter: '3', unit: 'kg', type: 'PURCHASE' }, { productId: seker, quantity: '2' },
    ] } });
    expect(secretScan(hits[0].body)).not.toMatch(/777|cost/i);
    await remove(e.id);
  });

  it('deneme gönderimi sonucu hemen döner, sağlık sayacını bozmaz, yeniden denenmez', async () => {
    const e = await add();
    const good = (await api().post(`/api-access/webhooks/${e.id}/test`).expect(200)).body;
    expect(good).toMatchObject({ ok: true, status: 200, error: null });
    expect(hits[0].json).toMatchObject({ id: good.eventId, type: 'webhook.test', branchId: null });
    answer = (res) => { res.writeHead(302, { Location: 'http://127.0.0.1/ic' }).end(); };
    expect((await api().post(`/api-access/webhooks/${e.id}/test`).expect(200)).body).toMatchObject({ ok: false, status: 302, error: 'REDIRECT' });
    await dispatch(new Date(Date.now() + 10 * MINUTE));
    expect(hits).toHaveLength(2);
    expect((await queue(e.id)).map((d) => d.status)).toEqual(['FAILED', 'DELIVERED']);
    expect((await api().get('/api-access/webhooks').expect(200)).body.endpoints[0].consecutiveFailures).toBe(0);
    const page = (await api().get(`/api-access/webhooks/${e.id}/deliveries?limit=1`).expect(200)).body;
    const next = (await api().get(`/api-access/webhooks/${e.id}/deliveries?limit=1&cursor=${page.nextCursor}`).expect(200)).body;
    expect([page.items[0].status, next.items[0].status, next.nextCursor]).toEqual(['FAILED', 'DELIVERED', null]);
    await remove(e.id);
  });

  it('en çok on adres eklenir; 30 günü geçen gönderim kaydı silinir', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 9; i++) ids.push((await add({ name: `Adres ${i}` })).id);
    const last = await Promise.all([0, 1].map(() => api().post('/api-access/webhooks').send({ name: 'Son', url: 'https://ornek.com', events: ['sale.completed'] })));
    expect(last.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(last.find((r) => r.status === 409)!.body.code).toBe('WEBHOOK_LIMIT');
    ids.push(last.find((r) => r.status === 201)!.body.id);
    await sell('eski-1').expect(200);
    await db.query("UPDATE webhook_deliveries SET created_at = now() - interval '31 days' WHERE endpoint_id = $1", [ids[0]]);
    await app.get(ApiAccessScheduler).pruneWebhooks();
    expect(await queue(ids[0])).toEqual([]);
    expect(await queue(ids[1])).toHaveLength(1);
    for (const id of ids) await remove(id);
  });

  describe('API anahtarı', () => {
    const v1 = (key: string, path: string) => request(app.getHttpServer()).get('/v1' + path).set('Authorization', `Bearer ${key}`);
    const range = `?from=${new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)}&to=${new Date().toISOString().slice(0, 10)}`;
    const PATHS = { SALES: ['/sales/summary' + range, '/sales/receipts' + range], STAFF: ['/staff', '/shifts' + range, '/attendance' + range], STOCK: ['/stock/levels'] };

    it('her veri grubu ayrı verilir; izinsiz uç 403 SCOPE, eski anahtar bugünkü gibi hepsini okur', async () => {
      for (const group of ['SALES', 'STAFF', 'STOCK'] as const) {
        const made = (await api().post('/api-access/keys').send({ name: 'Yalnız ' + group, scope: 'READ', dataGroups: [group] }).expect(201)).body;
        expect(made.key).toMatch(/^ikr_/);
        expect((await v1(made.key, '/me').expect(200)).body.key.dataGroups).toEqual([group]);
        await v1(made.key, '/branches').expect(200);
        for (const [g, paths] of Object.entries(PATHS)) {
          for (const p of paths) {
            const res = await v1(made.key, p).expect(g === group ? 200 : 403);
            if (g !== group) expect(res.body.code).toBe('SCOPE');
          }
        }
      }
      for (const p of Object.values(PATHS).flat()) await v1(writeKey, p).expect(200);
      expect((await v1(writeKey, '/me').expect(200)).body.key.dataGroups).toBeNull();
      const stockWriter = (await api().post('/api-access/keys').send({ name: 'Stok yazan', scope: 'READ_WRITE', dataGroups: ['STOCK'] }).expect(201)).body.key;
      expect((await request(app.getHttpServer()).post(`/v1/sales?branchId=${A.branchId}`).set('Authorization', `Bearer ${stockWriter}`).send({ sales: [] }).expect(403)).body.code).toBe('SCOPE');
      for (const dataGroups of [[], null, ['CIRO']]) await api().post('/api-access/keys').send({ name: 'Yanlış', scope: 'READ', dataGroups }).expect(400);
      await api().post('/api-access/keys').send({ name: 'Yanlış', scope: 'POS_READ', branchIds: [A.branchId], dataGroups: ['SALES'] }).expect(400);
      const list = (await api().get('/api-access/keys').expect(200)).body;
      expect(list).toMatchObject({ acceptsDataGroups: true, acceptsRotation: true });
      expect(list.keys.find((k: any) => k.name === 'Yazan').dataGroups).toBeNull();
    });

    it('yenilenen anahtarın eskisi seçilen anda kapanır; o ana kadar istekler geldiği anahtarın altında görünür', async () => {
      const old = (await api().post('/api-access/keys').send({ name: 'Döner', scope: 'READ', dataGroups: ['STAFF'], branchIds: [A.branchId], dailyLimit: 50 }).expect(201)).body;
      const closeOldAt = new Date(Date.now() + 60 * MINUTE).toISOString();
      const [r1, r2] = await Promise.all([0, 1].map(() => api().post(`/api-access/keys/${old.id}/rotate`).send({ closeOldAt })));
      expect([r1.status, r2.status].sort()).toEqual([201, 409]);
      const [made, refused] = r1.status === 201 ? [r1, r2] : [r2, r1];
      expect(refused.body.code).toBe('KEY_ALREADY_ROTATED');
      expect(made.headers['cache-control']).toBe('no-store');
      expect(made.body).toMatchObject({ name: 'Döner', scope: 'READ', expiresAt: null, old: { id: old.id, prefix: old.prefix, closesAt: closeOldAt } });
      await v1(old.key, '/staff').expect(200);
      await v1(made.body.key, '/staff').expect(200);
      await v1(made.body.key, '/stock/levels').expect(403);
      await app.get(ApiUsageRecorder).flush();
      const log = (await api().get('/api-access/requests').expect(200)).body.items.filter((i: any) => i.path === '/v1/staff' && i.keyName === 'Döner');
      expect(log.map((i: any) => i.keyPrefix).sort()).toEqual([old.prefix, made.body.prefix].sort());
      const keys = (await api().get('/api-access/keys').expect(200)).body.keys;
      expect(keys.find((k: any) => k.id === old.id)).toMatchObject({ rotatedToId: made.body.id, expiresAt: closeOldAt, status: 'ACTIVE' });
      expect(keys.find((k: any) => k.id === made.body.id)).toMatchObject({ rotatedFromId: old.id, rotatedToId: null, dailyLimit: 50, dataGroups: ['STAFF'], branches: [{ id: A.branchId }] });
      await db.query("UPDATE api_keys SET expires_at = now() - interval '1 second' WHERE id = $1", [old.id]);
      expect((await v1(old.key, '/staff').expect(401)).body.code).toBe('KEY_EXPIRED');
      await v1(made.body.key, '/staff').expect(200);
      expect((await api().post(`/api-access/keys/${old.id}/rotate`).send({}).expect(409)).body.code).toBe('KEY_NOT_ACTIVE');
      await api().post(`/api-access/keys/${made.body.id}/rotate`).send({ closeOldAt: new Date(Date.now() + 31 * 1440 * MINUTE).toISOString() }).expect(400);
      await as(app, B.token, B.accountId).post(`/api-access/keys/${made.body.id}/rotate`).send({}).expect(404);
      await api(staff).post(`/api-access/keys/${made.body.id}/rotate`).send({}).expect(403);
    });
  });
});
