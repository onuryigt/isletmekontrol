/** Kasa açılırken aynı anda giden isteklerin yetki denetimi bir kez yapılır; biten denetim hiçbir zaman yeniden kullanılmaz. */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import type { Client } from 'pg';
import request from 'supertest';

import { AccessService } from '../src/access/access.service';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(180_000);

describe('aynı anda süren yetki denetimi', () => {
  let app: INestApplication, db: Client, a: DeliveryKit;
  let load: jest.SpyInstance, release: () => void, open: Promise<void>;
  /** Denetim, kapı açılana dek yarıda bekler. */
  const hold = () => { open = new Promise<void>((r) => { release = r; }); };
  const calls = (n: number) => new Promise<void>((done, fail) => {
    const until = Date.now() + 8000;
    const look = () => (load.mock.calls.length >= n ? done() : Date.now() > until ? fail(new Error(`denetim ${load.mock.calls.length} kez başladı`)) : setTimeout(look, 10));
    look();
  });
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const session = async () => {
    const key = await a.kit.login(a.terminal.deviceToken, a.membershipId, '8642');
    const close = () => request(app.getHttpServer()).delete('/pos/session').set({ Authorization: `Bearer ${a.terminal.deviceToken}`, 'x-pos-session': key }).expect(200);
    return { ...a.kit.terminal(a.terminal.deviceToken, key), close };
  };
  /** supertest isteği `then` ile başlar. */
  const go = <T,>(r: PromiseLike<T>) => Promise.resolve(r);

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Paylaşım');
    const person = (await db.query('SELECT user_id FROM memberships WHERE id = $1', [a.membershipId])).rows[0].user_id as string;
    const service = app.get(AccessService);
    const real = service.load.bind(service);
    open = Promise.resolve();
    load = jest.spyOn(service, 'load').mockImplementation(async (...args: Parameters<AccessService['load']>) => { const r = await real(...args); if (args[0] === person) await open; return r; });
  });
  beforeEach(() => { load.mockClear(); open = Promise.resolve(); });
  afterAll(async () => { load?.mockRestore(); await db?.end(); await app?.close(); });

  it('birlikte giden okumalar tek denetimle yanıtlanır; biten denetim sonraki istekte yinelenir', async () => {
    const t = await session();
    load.mockClear();
    hold();
    const first = go(t.get('/pos/session').expect(200));
    await calls(1);
    const rest = Array.from({ length: 6 }, () => go(t.get('/pos/session').expect(200)));
    await sleep(400);
    expect(load).toHaveBeenCalledTimes(1);
    release();
    for (const r of await Promise.all([first, ...rest])) expect(r.body.staff.membershipId).toBe(a.membershipId);
    await t.get('/pos/session').expect(200);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('satış komutu süren denetime katılmaz', async () => {
    const t = await session();
    load.mockClear();
    hold();
    const read = go(t.get('/pos/session').expect(200));
    await calls(1);
    const write = go(t.post('/pos/tickets').send({ clientOpId: '4b1f6a52-2f0e-4c58-9a55-3f1f4c1d2a10' }).expect(200));
    await calls(2);
    release();
    await Promise.all([read, write]);
  });

  it('oturum kapatılınca yeni istek, kapanmadan önce başlamış denetime katılmaz', async () => {
    const t = await session();
    load.mockClear();
    hold();
    const before = go(t.get('/pos/session'));
    await calls(1);
    await t.close();
    const after = await t.get('/pos/session').expect(401);
    expect(after.body.code).toBe('POS_SESSION_REQUIRED');
    release();
    await before;
  });

  it('kişinin yetkisi değişince yeni istek eski denetime katılmaz; başka oturum kendi denetimini yapar', async () => {
    const t = await session();
    load.mockClear();
    hold();
    const before = go(t.get('/pos/session'));
    await calls(1);
    await a.api.put('/pos/staff/' + a.membershipId + '/pin').send({ pin: '7531' }).expect(200);
    await t.get('/pos/session').expect(401);
    release();
    await before;
    await a.api.put('/pos/staff/' + a.membershipId + '/pin').send({ pin: '8642' }).expect(200);
    const x = await session(), y = await session();
    load.mockClear();
    hold();
    const both = [go(x.get('/pos/session').expect(200)), go(y.get('/pos/session').expect(200))];
    await calls(2);
    release();
    await Promise.all(both);
  });
});
