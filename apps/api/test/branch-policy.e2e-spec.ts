import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { PrismaService } from '../src/db/prisma.service';
import { guardPosOpening } from '../src/modules/pos-operation-lock';

import { as, createTestApp, signup as baseSignup, setBusinessModel, testEnv } from './helpers';
import { posKit } from './pos-helpers';

// Şube ayarları tek işletmeli hesapta kapalı; bu testler çok şubeli hesapla çalışır.
const signup = async (...args: Parameters<typeof baseSignup>) => {
  const who = await baseSignup(...args);
  await setBusinessModel(who.accountId, 'MULTI_BRANCH');
  return who;
};

const preview = '/modules/branch-batches/preview';
const apply = '/modules/branch-batches/apply';
const policy = (id: string) => '/modules/branches/' + id + '/policy';
const runtime = (id: string) => '/modules/branches/' + id + '/runtime';

describe('Şube modülleri ve cihaz yetkileri', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => app.close());

  it('kapanışla yarışan kasa, kilit açıldığında yeni durumu okur', async () => {
    const o = await signup(app);
    const api=as(app,o.token,o.accountId);
    await api.put('/modules/POS').send({enabled:true}).expect(200);
    const db = new Client({connectionString:testEnv().ownerUrl});
    await db.connect();
    const open=()=>app.get(PrismaService).run({accountId:o.accountId},tx=>guardPosOpening(tx,o));
    try {
      await open();
      await db.query('BEGIN');
      await db.query('SELECT pg_advisory_xact_lock(110728,hashtext($1))',[o.accountId]);
      await db.query("UPDATE account_modules SET enabled=false WHERE account_id=$1 AND module='POS'",[o.accountId]);
      const inFlight=open().then(()=>null,e=>e);
      let waiting=false;
      for (let i=0;i<100 && !waiting;i++) {
        const locks=await db.query("SELECT 1 FROM pg_locks WHERE locktype='advisory' AND classid=110728 AND NOT granted AND pg_backend_pid()=ANY(pg_blocking_pids(pid))");
        waiting=!!locks.rowCount;
        if(!waiting) await new Promise(r=>setTimeout(r,15));
      }
      await db.query('COMMIT');
      expect(await inFlight).toMatchObject({response:{code:'MODULE_DISABLED'}});
      expect(waiting).toBe(true);
      await api.put('/modules/POS').send({enabled:true}).expect(200);
      await open();
    } finally { await db.end(); }
  });

  it('satış kapatılınca bağımlılıklar da kapanır, diğer şube ve hesap ayarları korunur', async () => {
    const owner = await signup(app);
    const { branchId, businessId, accountId } = owner;
    const api = as(app, owner.token, accountId);
    const sibling = (await api.post('/branches').send({ businessId, name: 'İkinci şube' }).expect(201)).body.id;
    await api.put('/modules/POS').send({ enabled: true }).expect(200);
    await api.put('/modules/POS_HUB').send({ enabled: true }).expect(200);
    const path = policy(branchId);
    const start = (await api.get(path).expect(200)).body;
    expect(start).toMatchObject({ branchId, revision: 0 });
    for (const key of ['POS', 'POS_HUB']) {
      expect(start.modules).toContainEqual(expect.objectContaining({
        key, label: expect.any(String), enabled: true, accountEnabled: true, blocked: false, requires: ['SALES'],
      }));
    }
    const initial = (await api.get(runtime(branchId)).expect(200)).body;
    expect(initial).toMatchObject({
      schemaVersion: 1, branchId, businessId, accountId, revision: expect.stringMatching(/^[a-f0-9]{64}$/),
      modules: { SALES: true, POS: true, POS_HUB: true, AI: false },
      capabilities: { sell: true, pay: true, manage: true, setupAi: false },
      surfaces: expect.arrayContaining(['owner']), checkedAt: expect.any(String),
    });
    expect((await api.get(runtime(branchId)).expect(200)).body.revision).toBe(initial.revision);
    await api.put(path).send({ revision: 0, blocked: ['SALES'] }).expect(200);
    const saved = (await api.get(path).expect(200)).body;
    expect(saved.revision).toBe(1);
    expect(saved.modules).toContainEqual(expect.objectContaining({ key: 'SALES', accountEnabled: true, enabled: false, blocked: true }));
    for (const key of ['POS', 'POS_HUB']) {
      expect(saved.modules).toContainEqual(expect.objectContaining({ key, accountEnabled: true, enabled: false }));
    }
    const changed = (await api.get(runtime(branchId)).expect(200)).body;
    expect(changed.revision).not.toBe(initial.revision);
    expect(changed.modules).toMatchObject({ SALES: false, POS: false, POS_HUB: false });
    expect(changed.capabilities).toMatchObject({ sell: false, pay: false, deliver: false });
    expect((await api.get(runtime(sibling)).expect(200)).body.modules).toMatchObject({ SALES: true, POS: true, POS_HUB: true });
    expect((await api.get('/modules').expect(200)).body).toContainEqual(expect.objectContaining({ key: 'POS', enabled: true }));
    await api.put(path).send({ revision: 0, blocked: [] }).expect(409);
    expect((await api.get(runtime(branchId)).expect(200)).body.revision).toBe(changed.revision);
    await api.put(path).send({ revision: 1, blocked: [] }).expect(200);
    const reset = (await api.get(runtime(branchId)).expect(200)).body;
    expect(reset.modules).toEqual(initial.modules);
    expect(reset.capabilities).toEqual(initial.capabilities);
    // Account-disabled modules must stay off, even after resetting the branch.
    await api.put('/modules/POS').send({ enabled: false }).expect(200);
    const off = (await api.get(runtime(branchId)).expect(200)).body;
    expect(off.modules.POS).toBe(false);
    expect(off.capabilities.sell).toBe(false);
    expect(off.revision).not.toBe(reset.revision);
  });

  it('personelin modül yönetimi ve başka şube erişimi engellenir, hesap kimliği değiştirilemez', async () => {
    const o = await signup(app);
    const other = await signup(app, 'Başka hesap');
    const kit = posKit(() => app, () => o);
    const api = kit.api(o);
    const sibling = (await api.post('/branches').send({ businessId: o.businessId, name: 'Ek şube' }).expect(201)).body.id;
    await api.put('/modules/POS').send({ enabled: true }).expect(200);
    await api.post('/roles').send({
      name: 'Garson', permissions: ['BRANCH_VIEW', 'POS_SELL'].map(permission => ({ permission, scope: 'BRANCH' })),
    }).expect(201);
    const waiter = kit.api(await kit.invite('Garson', [{ branchId: o.branchId }], 'Deneme Garson'));
    const dto = { revision: 0, blocked: ['POS'] };
    await waiter.get(policy(o.branchId)).expect(403);
    await waiter.put(policy(o.branchId)).send(dto).expect(403);
    const staff = (await waiter.get(runtime(o.branchId)).expect(200)).body;
    expect(staff.capabilities).toMatchObject({ sell: true, pay: false, manage: false, setupAi: false });
    expect(staff.surfaces).toContain('waiter');
    expect(staff.surfaces).not.toContain('owner');
    expect(staff.surfaces).not.toContain('cashier');
    expect([403, 404]).toContain((await waiter.get(runtime(sibling))).status);
    await api.get(policy(other.branchId)).expect(404);
    await api.put(policy(other.branchId)).send(dto).expect(404);
    await api.get(runtime(other.branchId)).expect(404);
    await as(app, o.token, other.accountId).get(runtime(other.branchId)).expect(403);
    for (const bad of [{ ...dto, enabled: ['AI'] }, { ...dto, blocked: ['UNKNOWN'] }, { ...dto, revision: -1 }]) {
      await api.put(policy(o.branchId)).send(bad).expect(400);
    }
    expect((await api.get(policy(o.branchId)).expect(200)).body.revision).toBe(0);
    expect((await kit.api(other, other).get(policy(other.branchId)).expect(200)).body.revision).toBe(0);
  });

  it('eşzamanlı iki düzenlemeden biri kabul edilir, eski seçim yeni ayarın üzerine yazılmaz', async () => {
    const owner = await signup(app);
    const api = as(app, owner.token, owner.accountId);
    await api.put('/modules/POS').send({ enabled: true }).expect(200);
    const url = policy(owner.branchId);
    const changes = await Promise.all(['POS', 'SALES'].map(key => api.put(url).send({ revision: 0, blocked: [key] })));
    expect(changes.map(r => r.status).sort()).toEqual([200, 409]);
    const result = (await api.get(url).expect(200)).body;
    expect(result.revision).toBe(1);
    const key = changes[0].status === 200 ? 'POS' : 'SALES';
    expect(result.modules).toContainEqual(expect.objectContaining({ key, blocked: true }));
  });

  it('önceden eşlenen kasayı da sınırlar, açık adisyon varken satış veya POS kapatılamaz', async () => {
    const owner = await signup(app);
    const kit = posKit(() => app, () => owner);
    const { branchId, businessId } = owner;
    const api = kit.api(owner);
    const path = policy(branchId);
    await api.put('/modules/POS').send({ enabled: true }).expect(200);
    const { membershipId } = await kit.invite('Şube Müdürü', [{ branchId }], 'Deneme Müdürü');
    await api.put('/pos/staff/' + membershipId + '/pin').send({ pin: '8642' }).expect(200);
    const item = (await api.post('/pos/menu/items').send({ businessId, name: 'Çay', price: 1500, taxRateBp: 1000 }).expect(201)).body.id;
    const { deviceToken } = await kit.pairedTerminal(owner, branchId);
    await api.put(path).send({ revision: 0, blocked: ['POS'] }).expect(200);
    await kit.terminal(deviceToken).post('/pos/session').send({ membershipId, pin: '8642' }).expect(403);
    await api.put(path).send({ revision: 1, blocked: [] }).expect(200);
    const session = await kit.login(deviceToken, membershipId, '8642');
    const terminal = kit.terminal(deviceToken, session);
    await api.put(path).send({ revision: 2, blocked: ['POS'] }).expect(409);
    // Yalnız açık kasa oturumu bile hesap düzeyinde kapatmayı engeller.
    await api.put('/modules/POS').send({ enabled: false }).expect(409);
    const ticket = (await terminal.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    await kit.cmd(terminal, ticket, { type: 'ADD_ITEM', menuItemId: item, quantity: 1 });
    for (const key of ['POS', 'SALES']) {
      await api.put(path).send({ revision: 2, blocked: [key] }).expect(409);
      await api.put('/modules/' + key).send({ enabled: false }).expect(409);
    }
    expect((await api.get(path).expect(200)).body.revision).toBe(2);
    expect((await api.get(runtime(branchId)).expect(200)).body.modules).toMatchObject({ POS: true, SALES: true });
  });

  it('hesap anahtarı ikinci şubedeki adisyon ve paket tamamlanıncaya kadar korunur', async () => {
    const o = await signup(app);
    const api = as(app, o.token, o.accountId);
    const branchId = (await api.post('/branches').send({ businessId: o.businessId, name: 'Sahil' }).expect(201)).body.id;
    await api.put('/modules/POS').send({ enabled: true }).expect(200);
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    try {
      const ticket = randomUUID();
      await db.query(`INSERT INTO pos_tickets(id,account_id,business_id,branch_id,number,opened_by_name,updated_at)
        VALUES($1,$2,$3,$4,1,'Test',now())`, [ticket, o.accountId, o.businessId, branchId]);
      await api.put('/modules/POS').send({ enabled: false }).expect(409);
      await api.put('/modules/SALES').send({ enabled: false }).expect(409);
      await api.put('/modules/AI').send({ enabled: true }).expect(200);
      await api.put('/modules/AI').send({ enabled: false }).expect(200);
      await db.query("UPDATE pos_tickets SET status='PAID' WHERE id=$1", [ticket]);
      await db.query(`INSERT INTO pos_deliveries(id,account_id,branch_id,ticket_id,client_op_id,channel,courier,
        payment_channel,items,note,timeline,commission_bp)
        VALUES(gen_random_uuid(),$1,$2,$3,gen_random_uuid(),'PHONE','OWN','ONLINE','[]','','[]',0)`,
        [o.accountId, branchId, ticket]);
      await api.put('/modules/POS').send({ enabled: false }).expect(409);
      await api.put('/modules/SALES').send({ enabled: false }).expect(409);
      expect((await api.get(runtime(branchId)).expect(200)).body.modules).toMatchObject({ POS: true, SALES: true });
      await db.query("UPDATE pos_deliveries SET status='DELIVERED' WHERE ticket_id=$1", [ticket]);
      await api.put('/modules/SALES').send({ enabled: false }).expect(200);
      await api.put('/modules/POS').send({ enabled: false }).expect(200);
    } finally {
      await db.end();
    }
  });

  it('toplu önizleme yazmaz, yalnız seçili anahtarı değiştirir, bağımlılıklar ve eski sürüm denetlenir', async () => {
    const owner = await signup(app);
    const api = as(app, owner.token, owner.accountId);
    const first = owner.branchId;
    const second = (await api.post('/branches').send({ businessId: owner.businessId, name: 'Sahil' }).expect(201)).body.id;
    const ids = [first, second].sort();
    await api.put('/modules/POS').send({ enabled: true }).expect(200);
    await api.put('/modules/POS_HUB').send({ enabled: true }).expect(200);
    await api.put(policy(second)).send({ revision: 0, blocked: ['POS_HUB'] }).expect(200);
    const action = { key: 'SALES', blocked: true };
    const check = await api.post(preview).send({ ...action, branchIds: [...ids].reverse() }).expect(200);
    expect(check.headers['cache-control']).toBe('no-store');
    const items = check.body.items;
    expect(items.map((i: any) => i.branchId)).toEqual(ids);
    expect(items.find((i: any) => i.branchId === first)).toMatchObject({
      revision: 0, name: expect.any(String), businessName: expect.any(String), issue: null, blocked: false,
      enabled: true, nextEnabled: false, affected: expect.arrayContaining(['SALES', 'POS_HUB', 'POS']),
    });
    expect(items.find((i: any) => i.branchId === second).affected.sort()).toEqual(['CHANNELS', 'POS', 'QR', 'RESERVATION', 'SALES']);
    expect((await api.get(policy(first)).expect(200)).body.revision).toBe(0);
    const targets = items.map(({ branchId, revision }: any) => ({ branchId, revision }));
    const stale = targets.map((t: any, i: number) => ({ ...t, revision: t.revision + i }));
    await api.post(apply).send({ ...action, targets: stale }).expect(409);
    expect((await api.get(policy(ids[0])).expect(200)).body.revision).toBe(targets[0].revision);
    const applied = await api.post(apply).send({ ...action, targets }).expect(200);
    expect(applied.headers['cache-control']).toBe('no-store');
    for (const [index, item] of applied.body.items.entries()) {
      expect(item).toMatchObject({ revision: targets[index].revision + 1, enabled: false, blocked: true, nextEnabled: false, affected: [], issue: null });
    }
    await api.post(apply).send({ ...action, targets }).expect(409);
    const latest = applied.body.items.map(({ branchId, revision }: any) => ({ branchId, revision }));
    expect((await api.post(apply).send({ ...action, targets: latest }).expect(200)).body).toEqual(applied.body);
    await api.post(apply).send({ key: 'SALES', blocked: false, targets: latest }).expect(200);
    expect((await api.get(runtime(first)).expect(200)).body.modules).toMatchObject({ SALES: true, POS: true, POS_HUB: true });
    expect((await api.get(runtime(second)).expect(200)).body.modules).toMatchObject({ SALES: true, POS: true, POS_HUB: false });
    const logs = (await api.get('/account/audit-logs').expect(200)).body.items;
    expect(logs.filter((r: any) => r.action === 'module.branch_policy')).toHaveLength(5);
  });

  it('toplu değişiklikte yetki, hesap ve hedef listesi denetlenir', async () => {
    const o = await signup(app);
    const b = await signup(app);
    const kit = posKit(() => app, () => o);
    const api = kit.api(o);
    const staff = kit.api(await kit.invite('Şube Müdürü', [{ branchId: o.branchId }], 'Şube Yetkilisi'));
    const data = { key: 'POS', blocked: true };
    const id = o.branchId;
    const target = { branchId: id, revision: 0 };
    await staff.post(preview).send({ ...data, branchIds: [id] }).expect(403);
    await staff.post(apply).send({ ...data, targets: [target] }).expect(403);
    await api.post(preview).send({ ...data, branchIds: [id, b.branchId] }).expect(404);
    await api.post(apply).send({ ...data, targets: [target, { branchId: b.branchId, revision: 0 }] }).expect(404);
    for (const branchIds of [[], [id, id.toUpperCase()], ['bad-id'], Array.from({ length: 26 }, () => randomUUID())]) {
      await api.post(preview).send({ ...data, branchIds }).expect(400);
      await api.post(apply).send({ ...data, targets: branchIds.map(branchId => ({ branchId, revision: 0 })) }).expect(400);
    }
    for (const targets of [[null], [{ branchId: id }], [{ ...target, revision: -1 }], [{ ...target, enabled: true }]]) {
      await api.post(apply).send({ ...data, targets }).expect(400);
    }
    await api.post(preview).send({ ...data, key: 'UNKNOWN', branchIds: [id] }).expect(400);
    await api.post(apply).send({ ...data, blocked: 'false', targets: [target] }).expect(400);
    expect((await api.get(policy(id)).expect(200)).body.revision).toBe(0);
  });

  it('25 şubelik grubun birinde açık işlem varsa hiçbir şubeye yazılmaz', async () => {
    const o = await signup(app);
    const api = as(app, o.token, o.accountId);
    await api.put('/modules/POS').send({ enabled: true }).expect(200);
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    try {
      const seeded = await db.query<{ id: string }>(`
        INSERT INTO branches(id,account_id,business_id,name,updated_at)
        SELECT gen_random_uuid(),$1::uuid,$2::uuid,'Toplu '||n,now() FROM generate_series(1,24) n RETURNING id`,
        [o.accountId, o.businessId]);
      const branchIds = [o.branchId, ...seeded.rows.map(r => r.id)].sort();
      const targets = branchIds.map(branchId => ({ branchId, revision: 0 }));
      const data = { key: 'SALES', blocked: true };
      const busy = branchIds[24];
      await db.query(`INSERT INTO pos_tickets(id,account_id,business_id,branch_id,number,opened_by_name,updated_at)
        VALUES(gen_random_uuid(),$1,$2,$3,1,'Test',now())`, [o.accountId, o.businessId, busy]);
      const rows = (await api.post(preview).send({ ...data, branchIds }).expect(200)).body.items;
      expect(rows).toHaveLength(25);
      expect(rows.filter((i: any) => !!i.issue).map((i: any) => i.branchId)).toEqual([busy]);
      await api.post(apply).send({ ...data, targets }).expect(409);
      expect((await api.get(policy(branchIds[0])).expect(200)).body.revision).toBe(0);
      // An unrelated module may be disabled without interrupting an open ticket.
      const applied = await api.post(apply).send({ key: 'AI', blocked: true, targets }).expect(200);
      expect(applied.body.items).toHaveLength(25);
      expect(applied.body.items.every((i: any) => i.blocked && i.revision === 1 && i.enabled === false)).toBe(true);
    } finally {
      await db.end();
    }
  });
});
