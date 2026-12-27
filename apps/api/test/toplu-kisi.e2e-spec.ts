/**
 * Toplu kişi işlemi: seçilenlere rol verme ve pasife alma. Tek kişilik uçların
 * kuralları aynen geçer; yapılamayan kişi kodla atlanır, ötekiler etkilenmez.
 */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { defaults } from '../src/pos/delivery/settings';
import { createTestApp, signup, testEnv } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';

jest.setTimeout(180_000);

describe('toplu rol verme ve pasife alma', () => {
  let app: INestApplication;
  let db: Client;
  let a: DeliveryKit;
  let manager: { token: string; membershipId: string };
  const roles: Record<string, string> = {};

  const person = async (role = 'Personel', branchId = a.branchId) => (await a.kit.invite(role, [{ branchId }], 'Toplu Kişi')).membershipId;
  const list = async () => (await a.api.get('/members').expect(200)).body as { id: string; version: string; status: string; role: { name: string } }[];
  const pick = async (...ids: string[]) => {
    const all = await list();
    return ids.map((id) => ({ id, expectedVersion: all.find((m) => m.id === id)?.version ?? 'yok' }));
  };
  const state = async (id: string) => (({ status, role }) => ({ status, role: role.name }))((await list()).find((m) => m.id === id)!);
  const bulk = (body: object, by?: { token: string }) => (by ? a.kit.api(by) : a.api).post('/members/bulk').send(body);
  const audits = async (id: string) => (await db.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'member.updated' AND entity_id = $1", [id])).rows[0].n as number;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    a = await deliveryKit(app);
    for (const r of (await a.api.get('/roles').expect(200)).body) roles[r.name] = r.id;
    manager = await a.kit.invite('Şube Müdürü', [{ branchId: a.branchId }], 'Mine Müdür');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('rol verilir; aynı istek yinelenince kimseye ikinci kez yazılmaz', async () => {
    const ids = [await person(), await person()];
    const body = { action: 'ROLE', roleId: roles['Vardiya Sorumlusu'], members: await pick(...ids) };
    const first = (await bulk(body).expect(200)).body;
    expect(first).toMatchObject({ done: 2, unchanged: 0, skipped: 0 });
    expect(first.items.map((i: any) => i.id)).toEqual(ids);
    for (const id of ids) expect(await state(id)).toEqual({ status: 'ACTIVE', role: 'Vardiya Sorumlusu' });
    const again = (await bulk(body).expect(200)).body;
    expect(again).toMatchObject({ done: 0, unchanged: 2, skipped: 0 });
    // Dönen sürüm sonraki işlemde kullanılabilir.
    expect(again.items.map((i: any) => i.version)).toEqual(first.items.map((i: any) => i.version));
    for (const id of ids) expect(await audits(id)).toBe(1);
  });

  it('aynı anda gelen iki istek de başarılı görünür, her kişiye bir kez yazılır', async () => {
    const ids = [await person(), await person(), await person()];
    const body = { action: 'DISABLE', members: await pick(...ids) };
    const [x, y] = await Promise.all([bulk(body), bulk(body)]);
    expect([x.body.skipped, y.body.skipped]).toEqual([0, 0]);
    expect(x.body.done + y.body.done).toBe(3);
    for (const id of ids) {
      expect((await state(id)).status).toBe('DISABLED');
      expect(await audits(id)).toBe(1);
    }
  });

  it('yetkiyi aşan, sürümü eski, hesapta olmayan ve kendisi atlanır; gerisi yapılır', async () => {
    const branch = (await a.api.post('/branches').send({ businessId: a.businessId, name: 'Uzak' }).expect(201)).body.id as string;
    const ok = await person();
    const stale = await person();
    const far = await person('Personel', branch);
    const wider = await person('İşletme Yöneticisi');
    const owner = (await list()).find((m) => m.role.name === 'Hesap Sahibi')!.id;
    const members = await pick(ok, stale, far, wider, owner, manager.membershipId, randomUUID());
    await a.api.patch('/members/' + stale).send({ roleId: roles['Denetçi'] }).expect(200);
    const res = (await bulk({ action: 'DISABLE', members }, manager).expect(200)).body;
    expect(res).toMatchObject({ done: 1, unchanged: 0, skipped: 6 });
    expect(res.items.map((i: any) => i.code ?? i.result)).toEqual(['DONE', 'MEMBER_CHANGED', 'MEMBER_NOT_COVERED', 'MEMBER_WIDER_RIGHTS', 'MEMBER_OWNER', 'MEMBER_SELF', 'MEMBER_NOT_FOUND']);
    expect(res.items.slice(1).every((i: any) => typeof i.message === 'string' && i.message.length > 5)).toBe(true);
    expect((await state(ok)).status).toBe('DISABLED');
    for (const id of [stale, far, wider, owner, manager.membershipId]) expect((await state(id)).status).toBe('ACTIVE');
    // Atlanma nedeni istek dilinde gelir.
    const de = (await bulk({ action: 'DISABLE', members: [members[4]] }, manager).set('Accept-Language', 'de').expect(200)).body;
    expect(de.items[0].message).toBe('Bei einem Kontoinhaber kann das nur ein Kontoinhaber tun.');
  });

  it('kendi yetkisinden geniş rol ve hesap sahibi rolü verilemez', async () => {
    const id = await person();
    for (const [role, code] of [['İşletme Yöneticisi', 'ROLE_ABOVE_YOUR_RIGHTS'], ['Hesap Sahibi', 'ROLE_OWNER_ONLY']]) {
      const res = (await bulk({ action: 'ROLE', roleId: roles[role], members: await pick(id) }, manager).expect(200)).body;
      expect(res.items[0]).toMatchObject({ result: 'SKIPPED', code });
    }
    expect(await state(id)).toEqual({ status: 'ACTIVE', role: 'Personel' });
  });

  it('başkasının verdiği PIN yetki artınca kalkar ve yanıtta söylenir', async () => {
    const id = await person();
    await a.api.put(`/pos/staff/${id}/pin`).send({ pin: '7391' }).expect(200);
    const res = (await bulk({ action: 'ROLE', roleId: roles['Şube Müdürü'], members: await pick(id) }).expect(200)).body;
    expect(res.items[0]).toMatchObject({ result: 'DONE', pinRemoved: true });
    expect((await db.query('SELECT 1 FROM pos_staff_pins WHERE membership_id = $1', [id])).rowCount).toBe(0);
  });

  it('kapanmamış kurye vardiyasında paketi olan kişi atlanır, öteki pasife alınır', async () => {
    const courier = await person();
    const other = await person();
    await a.save('/settings', { ...defaults.branch, assign: true, couriers: [courier] });
    const shift = (await a.post('/shift/open', { membershipId: courier })).body;
    const { id: order } = (await a.post('/orders', a.order({ ...(await a.address()), orderType: 'DELIVERY' }))).body;
    await a.act(order, 'approve', { minutes: 15 });
    await a.act(order, 'prepared');
    await a.act(order, 'call', { shiftId: shift.id });
    const res = (await bulk({ action: 'DISABLE', members: await pick(courier, other) }).expect(200)).body;
    expect(res.items.map((i: any) => i.code ?? i.result)).toEqual(['MEMBER_COURIER_SHIFT_OPEN', 'DONE']);
    expect((await state(courier)).status).toBe('ACTIVE');
    expect((await state(other)).status).toBe('DISABLED');
  });

  it('pasife alınanlar toplu geri alınır; işten ayrılan ve yetki dışındaki atlanır, yinelenen istek yazmaz', async () => {
    const ids = [await person(), await person()];
    const gone = await person();
    const wider = await person('İşletme Yöneticisi');
    await bulk({ action: 'DISABLE', members: await pick(...ids, wider) }).expect(200);
    await db.query("UPDATE memberships SET status = 'DISABLED', left_on = CURRENT_DATE - 1, leave_reason = 'RESIGNED' WHERE id = $1", [gone]);
    const body = { action: 'ENABLE', members: await pick(...ids, gone, wider) };
    const first = (await bulk(body, manager).expect(200)).body;
    expect(first).toMatchObject({ done: 2, unchanged: 0, skipped: 2 });
    expect(first.items.map((i: any) => i.code ?? i.result)).toEqual(['DONE', 'DONE', 'MEMBER_DEPARTED', 'MEMBER_WIDER_RIGHTS']);
    for (const id of ids) expect((await state(id)).status).toBe('ACTIVE');
    for (const id of [gone, wider]) expect((await state(id)).status).toBe('DISABLED');
    expect((await db.query('SELECT left_on FROM memberships WHERE id = $1', [gone])).rows[0].left_on).not.toBeNull();
    expect((await bulk({ ...body, members: body.members.slice(0, 2) }, manager).expect(200)).body).toMatchObject({ done: 0, unchanged: 2, skipped: 0 });
    for (const id of ids) expect(await audits(id)).toBe(2);
  });

  it('alan denetimi ve hesap sınırı', async () => {
    const id = await person();
    const [m] = await pick(id);
    for (const body of [
      { action: 'DELETE', members: [m] },
      { action: 'ROLE', members: [m] },
      { action: 'DISABLE', members: [] },
      { action: 'DISABLE', members: [m, m] },
      { action: 'DISABLE', members: [{ id }] },
      { action: 'DISABLE', members: Array.from({ length: 101 }, () => ({ id: randomUUID(), expectedVersion: 'x' })) },
    ]) {
      await bulk(body).expect(400);
    }
    const B = await signup(app, 'Komşu');
    expect((await a.kit.api(B, B).post('/members/bulk').send({ action: 'DISABLE', members: [m] }).expect(200)).body.items[0].code).toBe('MEMBER_NOT_FOUND');
    const staff = await a.kit.invite('Personel', [{ branchId: a.branchId }], 'Yetkisiz');
    await bulk({ action: 'DISABLE', members: [m] }, staff).expect(403);
    expect((await state(id)).status).toBe('ACTIVE');
  });
});
