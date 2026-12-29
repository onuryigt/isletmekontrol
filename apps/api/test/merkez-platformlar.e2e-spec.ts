/** Bütün şubelerin yemek platformları tek listede; toplu açma, kapama ve hazırlama süresi (docs/sozlesme/merkez-platformlar.md). */
import { type INestApplication, Logger } from '@nestjs/common';
import { Client } from 'pg';

import { PrismaService } from '../src/db/prisma.service';
import { createTestApp, setBusinessModel, testEnv } from './helpers';
import { type DeliveryKit, deliveryKit } from './pos-delivery-kit';

jest.setTimeout(180_000);

describe('merkezden platform yönetimi', () => {
  let app: INestApplication;
  let db: Client;
  let A: DeliveryKit, B: DeliveryKit;
  let second: string, third: string;
  let manager: { token: string };
  const old = process.env.POS_DELIVERY_DEMO;
  const URL = '/pos/delivery-platforms';
  const list = async (by: any = A.api) => (await by.get(URL).expect(200)).body;
  const branch = async (id: string, by?: any) => (await list(by)).branches.find((b: any) => b.branchId === id);
  const change = (body: object, by: any = A.api) => by.post(URL).send(body);
  const connect = (branchId: string, platform: string, enabled = true) =>
    A.api.post(`/pos/delivery/${branchId}/platform`).send({ platform, enabled, key: 'deneme-anahtarı', remoteBranch: 'örnek', autoAccept: false, minutes: 15, alertMinutes: 10, commissionBp: 0, mappings: [] }).expect(201);
  const stateOf = (b: any, platform: string) => b.platforms.find((p: any) => p.platform === platform);

  beforeAll(async () => {
    process.env.POS_DELIVERY_DEMO = '1';
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    [A, B] = [await deliveryKit(app, 'Merkez Pide'), await deliveryKit(app, 'Komşu Pide')];
    await setBusinessModel(A.accountId, 'MULTI_BRANCH');
    second = (await A.api.post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    third = (await A.api.post('/branches').send({ businessId: A.businessId, name: 'Moda' }).expect(201)).body.id;
    manager = await A.kit.invite('Şube Müdürü', [{ branchId: second }], 'Kadıköy Müdürü');
    await connect(A.branchId, 'GETIR');
    await connect(A.branchId, 'TRENDYOL', false);
    await connect(second, 'GETIR');
  });
  afterAll(async () => {
    if (old === undefined) delete process.env.POS_DELIVERY_DEMO; else process.env.POS_DELIVERY_DEMO = old;
    await db?.end();
    await app?.close();
  });

  it('şubeleri, bağlantı durumunu ve bugünün siparişlerini tek listede verir', async () => {
    const pull = (externalId: string) => A.post('/pull', A.order({ platform: 'GETIR', externalId, paymentChannel: 'ONLINE' }));
    const kept = (await pull('G-1')).body;
    const gone = (await pull('G-2')).body;
    expect(kept.id ?? kept.orderId).toBeTruthy();
    await db.query(`UPDATE pos_deliveries SET status = 'CANCELLED', completed_at = now() WHERE id = $1`, [gone.id ?? gone.orderId]);
    const r = await list();
    expect(r.branches.map((b: any) => b.branchName).sort()).toEqual(['Kadıköy', 'Moda', (await A.api.get('/branches').query({ businessId: A.businessId })).body.find?.((b: any) => b.id === A.branchId)?.name ?? expect.any(String)].sort());
    const main = await branch(A.branchId);
    expect(main).toMatchObject({ businessId: A.businessId, today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect(stateOf(main, 'GETIR')).toEqual({ platform: 'GETIR', state: 'OPEN', minutes: 15, orders: 1, total: 10000, cancelled: 1, waiting: 1 });
    expect(stateOf(main, 'TRENDYOL')).toMatchObject({ state: 'CLOSED', orders: 0, total: 0 });
    expect(stateOf(main, 'MIGROS')).toMatchObject({ state: 'NONE', minutes: null });
    expect((await branch(third)).platforms.every((p: any) => p.state === 'NONE')).toBe(true);
    // Bağlantı anahtarı ve şube kodu listede yoktur.
    expect(JSON.stringify(r)).not.toMatch(/secret|remoteBranch|deneme-anahtar/);
  });

  it('seçilen şubelerde birlikte kapatır ve açar; yapılamayan satır nedenini söyler', async () => {
    const all = [A.branchId, second, third];
    const off = (await change({ branchIds: all, platforms: ['GETIR'], enabled: false }).expect(200)).body;
    expect(off).toMatchObject({ changed: 2, unchanged: 0, failed: 0, skipped: 1 });
    expect(off.results).toHaveLength(3);
    expect(off.results.find((x: any) => x.branchId === third)).toEqual({ branchId: third, platform: 'GETIR', status: 'SKIPPED', code: 'NOT_CONNECTED', message: expect.any(String) });
    for (const id of [A.branchId, second]) expect(stateOf(await branch(id), 'GETIR').state).toBe('CLOSED');
    expect((await change({ branchIds: all, platforms: ['GETIR'], enabled: false }).expect(200)).body).toMatchObject({ changed: 0, unchanged: 2 });
    // Kapalı bağlantı sınanmadan açılmaz; biri açılamazsa öteki açılır.
    const real = A.drivers.provider.bind(A.drivers);
    const spy = jest.spyOn(A.drivers, 'provider').mockImplementation(((s: any, c: any) => s.branchId === second ? { ...real(s, c), test: async () => false } : real(s, c)) as any);
    const on = (await change({ branchIds: all, platforms: ['GETIR'], enabled: true }).expect(200)).body;
    spy.mockRestore();
    expect(on).toMatchObject({ changed: 1, failed: 1, skipped: 1 });
    expect(on.results.find((x: any) => x.branchId === second)).toMatchObject({ status: 'FAILED', message: expect.any(String) });
    expect(stateOf(await branch(A.branchId), 'GETIR').state).toBe('OPEN');
    expect(stateOf(await branch(second), 'GETIR').state).toBe('CLOSED');
    const logs = (await db.query(`SELECT entity_id, meta FROM audit_logs WHERE account_id = $1 AND action = 'pos.channel_switched' ORDER BY created_at`, [A.accountId])).rows;
    expect(logs.map((l) => [l.entity_id, l.meta.platform, l.meta.enabled])).toEqual(expect.arrayContaining([[A.branchId, 'GETIR', false], [second, 'GETIR', false], [A.branchId, 'GETIR', true]]));
    expect(logs).toHaveLength(3);
  });

  it('bir satırın teknik hatası ötekileri kesmez: yanıt bütün şubeler bitince ve satır satır gelir', async () => {
    const all = [A.branchId, second, third];
    await connect(third, 'GETIR');
    await change({ branchIds: all, platforms: ['GETIR'], enabled: false }).expect(200);
    const real = A.drivers.provider.bind(A.drivers);
    const order: string[] = [];
    const after = (ms: number) => new Promise(r => setTimeout(r, ms));
    // Sıra saatle değil işaretle kurulur: ikinci birincinin bitmesini, üçüncü ikincinin teknik hatasını bekler.
    const signal = () => { let done!: () => void; const wait = new Promise<void>((ok) => { done = ok; }); return { done, wait }; };
    const [first, failed] = [signal(), signal()];
    const spy = jest.spyOn(A.drivers, 'provider').mockImplementation(((s: any, c: any) => ({ ...real(s, c), test: async () => {
      if (s.branchId === second) { await first.wait; order.push('B'); failed.done(); throw Object.assign(new Error('10.0.0.7:5432 parola'), { code: 'ECONNREFUSED' }); }
      if (s.branchId === third) { await failed.wait; await after(30); order.push('C'); } else { order.push('A'); first.done(); }
      return true;
    } })) as any);
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const r = (await change({ branchIds: all, platforms: ['GETIR'], enabled: true }).set('Accept-Language', 'en').expect(200)).body;
    spy.mockRestore();
    // Günlükte satır ve hata türü vardır; hatanın metni bağlantı bilgisi taşıyabilir, yazılmaz.
    const logged = JSON.stringify(log.mock.calls);
    log.mockRestore();
    expect(logged).toContain(second);
    expect(logged).toContain('NOT_APPLIED');
    expect(logged).toContain('ECONNREFUSED');
    expect(logged).not.toMatch(/10\.0\.0\.7|parola/);
    expect(order).toEqual(['A', 'B', 'C']);
    expect(r).toMatchObject({ changed: 2, failed: 1, unknown: 0 });
    expect(r.results.map((x: any) => [x.branchId, x.status])).toEqual([[A.branchId, 'CHANGED'], [second, 'FAILED'], [third, 'CHANGED']]);
    expect(r.results[1]).toMatchObject({ code: 'NOT_APPLIED', message: 'The change could not be made. Nothing was changed on this row.' });
    expect(JSON.stringify(r)).not.toMatch(/10\.0\.0\.7|parola/);
    expect(await Promise.all(all.map(async id => stateOf(await branch(id), 'GETIR').state))).toEqual(['OPEN', 'CLOSED', 'OPEN']);
  });

  it('kaydın sonucu doğrulanamazsa satır ayrı döner ve kendiliğinden yinelenmez', async () => {
    const prisma = app.get(PrismaService);
    const run = prisma.run.bind(prisma);
    let writes = 0;
    // İşin kendisi biter, yanıtı yolda kaybolur: yazılıp yazılmadığını sunucu bilemez.
    const spy = jest.spyOn(prisma, 'run').mockImplementation((async (ctx: any, fn: any, opts: any) => {
      const result = await run(ctx, fn, opts);
      if (opts?.timeoutMs === 30000 && (result as any)?.branchId === second) { writes++; throw Object.assign(new Error('10.0.0.7:5432 parola'), { code: 'p 10.0.0.7' }); }
      return result;
    }) as any);
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const r = (await change({ branchIds: [A.branchId, second, third], platforms: ['GETIR'], minutes: 30 }).expect(200)).body;
    spy.mockRestore();
    const logged = JSON.stringify(log.mock.calls);
    log.mockRestore();
    expect(logged).toContain('RESULT_UNKNOWN');
    expect(logged).not.toMatch(/10\.0\.0\.7|parola/);
    expect(writes).toBe(1);
    expect(r).toMatchObject({ changed: 2, failed: 0, unknown: 1 });
    expect(r.results[1]).toMatchObject({ branchId: second, status: 'UNKNOWN', code: 'RESULT_UNKNOWN', message: 'Sonuç doğrulanamadı. Listeyi yenileyip bu satıra yeniden bakın.' });
    expect(stateOf(await branch(second), 'GETIR').minutes).toBe(30);
    await db.query(`UPDATE pos_delivery_settings SET settings = settings #- '{platforms,GETIR}' WHERE branch_id = $1`, [third]);
    await change({ branchIds: [A.branchId, second], platforms: ['GETIR'], minutes: 15 }).expect(200);
    await change({ branchIds: [second], platforms: ['GETIR'], enabled: false }).expect(200);
  });

  it('satır nedeni ekranın dilinde gelir', async () => {
    const r = (await change({ branchIds: [third], platforms: ['GETIR'], enabled: true }).set('Accept-Language', 'en').expect(200)).body;
    expect(r.results[0].message).toBe('This platform is not connected at this branch.');
    const spy = jest.spyOn(A.drivers, 'provider').mockReturnValue({ test: async () => false } as any);
    const f = (await change({ branchIds: [second], platforms: ['GETIR'], enabled: true }).set('Accept-Language', 'en').expect(200)).body;
    spy.mockRestore();
    expect(f.results[0]).toMatchObject({ status: 'FAILED', message: 'Connection test failed.' });
  });

  it('hazırlama süresi topluca ve kasadan değişir; açık kapalı durumu değişmez', async () => {
    expect((await change({ branchIds: [A.branchId, second], platforms: ['GETIR', 'TRENDYOL'], minutes: 30 }).expect(200)).body).toMatchObject({ changed: 3, skipped: 1 });
    expect(stateOf(await branch(A.branchId), 'GETIR')).toMatchObject({ minutes: 30, state: 'OPEN' });
    expect(stateOf(await branch(A.branchId), 'TRENDYOL')).toMatchObject({ minutes: 30, state: 'CLOSED' });
    // Kasa: yoğunken yönetici süreyi uzatır.
    await A.post('/prep-time', { platform: 'GETIR', minutes: 20 }, 200);
    expect(stateOf(await branch(A.branchId), 'GETIR').minutes).toBe(20);
    expect((await A.get()).body.platforms.find((p: any) => p.platform === 'GETIR')).toEqual({ platform: 'GETIR', state: 'OPEN', minutes: 20 });
    expect((await A.get()).body.acceptsPrepTime).toBe(true);
    const trail = (await A.api.get('/audit-trail?action=pos.channel_prep_time&limit=1').expect(200)).body.items[0];
    expect(JSON.stringify(trail)).toContain('Hazırlama süresi (dakika)');
    await A.post('/prep-time', { platform: 'GETIR', minutes: 17 }, 400);
    await A.post('/prep-time', { platform: 'MIGROS', minutes: 20 }, 400);
    await change({ branchIds: [A.branchId], platforms: ['GETIR'] }).expect(400);
    const many = Array.from({ length: 51 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    expect((await change({ branchIds: many, platforms: ['GETIR', 'TRENDYOL'], enabled: false }).expect(400)).body.code).toBe('POS_PLATFORM_ROWS_LIMIT');
    await change({ branchIds: [A.branchId], platforms: ['GETIR'], minutes: 12 }).expect(400);
  });

  it('yetkili yalnız kendi şubesini görür ve değiştirir', async () => {
    const mine = A.kit.api(manager);
    expect((await list(mine)).branches.map((b: any) => b.branchId)).toEqual([second]);
    const r = (await change({ branchIds: [A.branchId, second], platforms: ['GETIR'], minutes: 10 }, mine).expect(200)).body;
    expect(r.results.map((x: any) => [x.branchId, x.status])).toEqual([[A.branchId, 'FAILED'], [second, 'CHANGED']]);
    expect(stateOf(await branch(A.branchId), 'GETIR').minutes).toBe(20);
    expect((await change({ branchIds: [B.branchId], platforms: ['GETIR'], enabled: false }).expect(200)).body).toMatchObject({ failed: 1, changed: 0 });
  });
});
