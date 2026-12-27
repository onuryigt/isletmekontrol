/** Dış programın kasa personeli yazması ve kasa, adisyon hareketi okuması (docs/sozlesme/dis-personel.md). */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { createTestApp, setBusinessModel, SignedUp, signup, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(240_000);

describe('dış programın personel yazması ve hareket okuması', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp, B: SignedUp;
  let second: string, tillRole: string, panelRole: string;
  let key: string, scoped: string;
  let manager: Person;
  const { api, invite, pairedTerminal, terminal, login, cmd } = posKit(() => app, () => A);
  const newKey = (body: object, by: { token: string } = A, account = A) => api(by, account).post('/api-access/keys').send({ name: 'İK programı', scope: 'READ_WRITE', ...body });
  const call = (method: 'get' | 'post', path: string, by = key) => request(app.getHttpServer())[method]('/v1/' + path).set('Authorization', `Bearer ${by}`);
  const write = async (staff: object[], by = key) => (await call('post', 'staff', by).send({ staff }).expect(200)).body;
  const one = async (row: object, by = key) => (await write([row], by)).results[0];
  const person = (externalId: string, more: object = {}) => ({ externalId, fullName: 'Deniz Kaya', roleId: tillRole, branchIds: [A.branchId], ...more });
  const member = async (id: string) => (await api(A).get('/members').expect(200)).body.find((m: any) => m.id === id);
  const today = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    [A, B] = [await signup(app, 'Vardiya Kafe'), await signup(app, 'Yan Kafe')];
    await setBusinessModel(A.accountId, 'MULTI_BRANCH');
    for (const who of [A, B]) for (const m of ['POS', 'API_ACCESS']) await api(who, who).put('/modules/' + m).send({ enabled: true }).expect(200);
    second = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    const roles = (await api(A).get('/roles').expect(200)).body;
    panelRole = roles.find((r: any) => r.name === 'Şube Müdürü').id;
    tillRole = roles.find((r: any) => r.name === 'Personel').id;
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mert Müdür');
    key = (await newKey({ dataGroups: ['STAFF', 'STAFF_WRITE'] }).expect(201)).body.key;
    scoped = (await newKey({ dataGroups: ['STAFF_WRITE'], branchIds: [second] }).expect(201)).body.key;
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('izin açıkça verilir: okuma anahtarına, eski anahtara ve kişi yönetemeyene kapalıdır', async () => {
    expect((await api(A).get('/api-access/keys').expect(200)).body).toMatchObject({ acceptsStaffWrite: true, acceptsPosActivity: true });
    await newKey({ dataGroups: ['STAFF_WRITE'], scope: 'READ' }).expect(400);
    const old = (await newKey({}).expect(201)).body.key;
    expect((await call('post', 'staff', old).send({ staff: [person('X')] }).expect(403)).body.code).toBe('SCOPE');
    for (const path of ['staff/roles', `cash-movements?from=${today}&to=${today}`, `ticket-events?from=${today}&to=${today}`]) expect((await call('get', path, old).expect(403)).body.code).toBe('SCOPE');
    // API anahtarı açabilen ama kişi yönetemeyen biri, anahtarla kendine bu yetkiyi açamaz.
    const role = (await api(A).post('/roles').send({ name: 'Entegrasyoncu', permissions: [{ permission: 'API_MANAGE', scope: 'ACCOUNT' }] }).expect(201)).body;
    const clerk = await invite('Entegrasyoncu', [{ businessId: A.businessId }], 'Ece Entegre');
    expect(role.id).toBeTruthy();
    await newKey({ dataGroups: ['STAFF'] }, clerk).expect(201);
    expect((await newKey({ dataGroups: ['STAFF_WRITE'] }, clerk).expect(403)).body.code).toBe('KEY_ABOVE_YOUR_RIGHTS');
  });

  it('kişiyi PIN\'siz ekler, kodla günceller, değişmeyeni yazmaz', async () => {
    const { roles } = (await call('get', 'staff/roles').expect(200)).body;
    expect(roles).toContainEqual({ id: tillRole, name: 'Personel' });
    expect(roles.map((r: any) => r.id)).not.toContain(panelRole);

    const first = await write([person('IK-1', { hiredOn: '2026-01-05' }), person('IK-2', { fullName: 'Ada Can', shiftEnabled: false })]);
    expect(first).toMatchObject({ received: 2, created: 2, updated: 0, unchanged: 0, failed: 0 });
    const id = first.results[0].id;
    expect(first.results[0]).toEqual({ externalId: 'IK-1', id, status: 'CREATED' });
    expect(await member(id)).toMatchObject({ role: { id: tillRole }, status: 'ACTIVE' });
    expect((await db.query('SELECT count(*)::int n FROM pos_staff_pins WHERE membership_id = $1', [id])).rows[0].n).toBe(0);
    const listed = (await call('get', 'staff').expect(200)).body.items;
    expect(listed.find((m: any) => m.id === id)).toMatchObject({ externalId: 'IK-1', fullName: 'Deniz Kaya', hiredOn: '2026-01-05', units: [{ branchId: A.branchId }] });
    expect(listed.find((m: any) => m.fullName === 'Ada Can')).toMatchObject({ externalId: 'IK-2', shiftEnabled: false });

    // Aynı istek yeniden gelirse ikinci kişi açılmaz.
    expect(await write([person('IK-1', { hiredOn: '2026-01-05' })])).toMatchObject({ created: 0, updated: 0, unchanged: 1 });
    // Yalnız gönderilen alan değişir.
    expect(await one({ externalId: 'IK-1', fullName: 'Deniz Kaya Er', branchIds: [A.branchId, second] })).toEqual({ externalId: 'IK-1', id, status: 'UPDATED' });
    expect(await one({ externalId: 'IK-1', hiredOn: null, shiftEnabled: false })).toMatchObject({ status: 'UPDATED' });
    const after = (await call('get', 'staff').expect(200)).body.items.find((m: any) => m.id === id);
    expect(after).toMatchObject({ fullName: 'Deniz Kaya Er', role: 'Personel', hiredOn: null, shiftEnabled: false });
    expect(after.units.map((u: any) => u.branchId).sort()).toEqual([A.branchId, second].sort());

    // Kayıtta işi yapan kişi değil anahtar görünür.
    const logs = (await db.query(`SELECT actor_user_id, meta FROM audit_logs WHERE account_id = $1 AND entity_id = $2 ORDER BY created_at`, [A.accountId, id])).rows;
    expect(logs.length).toBeGreaterThanOrEqual(3);
    for (const l of logs) expect(l).toMatchObject({ actor_user_id: null, meta: { via: 'API', keyName: 'İK programı', keyPrefix: key.slice(0, 10) } });
  });

  it('aynı kod aynı anda iki kez gelirse tek kişi açılır', async () => {
    const [a, b] = await Promise.all([one(person('IK-ES')), one(person('IK-ES'))]);
    expect(a.id).toBe(b.id);
    expect([a.status, b.status].sort()).toEqual(['CREATED', 'UNCHANGED']);
  });

  it('geçersiz satır ötekileri durdurmaz ve nedenini söyler', async () => {
    const r = await write([
      person('H-1', { roleId: panelRole }),
      { externalId: 'H-2', fullName: 'Eksik Kişi' },
      person('H-3', { branchIds: [B.branchId] }),
      person('H-4'),
    ]);
    expect(r).toMatchObject({ received: 4, created: 1, failed: 3 });
    expect(r.results.map((x: any) => [x.externalId, x.status, x.code ?? null])).toEqual([
      ['H-1', 'FAILED', 'TILL_ROLE_NOT_ALLOWED'], ['H-2', 'FAILED', 'VALIDATION'], ['H-3', 'FAILED', 'TILL_BRANCH_INVALID'], ['H-4', 'CREATED', null],
    ]);
    for (const x of r.results.slice(0, 3)) expect(x.message).toEqual(expect.any(String));
    await call('post', 'staff').send({ staff: [person('T-1'), person('T-1')] }).expect(400);
    await call('post', 'staff').send({ staff: [person('T-1', { pin: '1234' })] }).expect(400);
    await call('post', 'staff').send({ staff: [] }).expect(400);
  });

  it('şubeye verilmiş anahtar yalnız o şubedeki kişiyi değiştirir', async () => {
    const mine = await one(person('S-1', { branchIds: [second] }), scoped);
    expect(mine.status).toBe('CREATED');
    expect(await one(person('S-2'), scoped)).toMatchObject({ status: 'FAILED', code: 'BRANCH_SCOPE' });
    expect(await one({ externalId: 'S-1', branchIds: [A.branchId, second] }, scoped)).toMatchObject({ status: 'FAILED', code: 'BRANCH_SCOPE' });
    // İki şubede çalışan kişinin öteki şubesi anahtarın dışındadır.
    expect(await one({ externalId: 'IK-1', fullName: 'Başka Ad' }, scoped)).toMatchObject({ status: 'FAILED', code: 'BRANCH_SCOPE' });
    expect(await one({ externalId: 'S-1', fullName: 'Yeni Ad' }, scoped)).toMatchObject({ status: 'UPDATED' });
  });

  it('panelde eklenmiş kasa personeli koda bağlanır; panel üyesine dokunulmaz', async () => {
    const id = randomUUID();
    await api(A).post('/members/till').send({ id, fullName: 'Elle Eklenen', roleId: tillRole, branchIds: [A.branchId], pin: '7391' }).expect(201);
    expect(await one({ externalId: 'P-1', id, fullName: 'Elle Eklenen' })).toEqual({ externalId: 'P-1', id, status: 'UPDATED' });
    expect((await db.query('SELECT count(*)::int n FROM pos_staff_pins WHERE membership_id = $1', [id])).rows[0].n).toBe(1);
    // Kişi tek koda, kod tek kişiye bağlıdır.
    expect(await one({ externalId: 'P-2', id })).toMatchObject({ status: 'FAILED', code: 'EXTERNAL_ID_CONFLICT' });
    expect(await one({ externalId: 'IK-2', id })).toMatchObject({ status: 'FAILED', code: 'EXTERNAL_ID_CONFLICT' });
    expect(await one({ externalId: 'P-3', id: manager.membershipId, leftOn: today })).toMatchObject({ status: 'FAILED', code: 'STAFF_PANEL_MEMBER' });
    expect(await one({ externalId: 'P-4', id: randomUUID(), fullName: 'Yok' })).toMatchObject({ status: 'FAILED', code: 'MEMBER_NOT_FOUND' });
    expect((await member(manager.membershipId)).status).toBe('ACTIVE');
  });

  it('ayrılan kişi kasadan düşer, kendiliğinden geri alınmaz', async () => {
    const id = (await one(person('A-1', { hiredOn: '2026-01-05' }))).id;
    await api(A).put(`/pos/staff/${id}/pin`).send({ pin: '8264' }).expect(200);
    expect(await one({ externalId: 'A-1', leftOn: today, leaveReason: 'RESIGNED' })).toMatchObject({ status: 'UPDATED' });
    expect((await db.query('SELECT status, leave_reason, (SELECT count(*)::int FROM pos_staff_pins p WHERE p.membership_id = m.id) pins FROM memberships m WHERE id = $1', [id])).rows[0]).toEqual({ status: 'DISABLED', leave_reason: 'RESIGNED', pins: 0 });
    expect(await one({ externalId: 'A-1', leftOn: today })).toMatchObject({ status: 'UNCHANGED' });
    expect(await one({ externalId: 'A-1', fullName: 'Geri Gelen' })).toMatchObject({ status: 'FAILED', code: 'MEMBER_DEPARTED' });
  });

  it('anahtarı açan kişinin şubesi daralırsa öteki şubedeki kişi koda bağlanmaz, sorgulanmaz', async () => {
    const by = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Derya Daralan');
    await db.query(`UPDATE memberships SET role_id = (SELECT id FROM roles WHERE account_id = $1 AND is_owner) WHERE id = $2`, [A.accountId, by.membershipId]);
    const k = (await newKey({ dataGroups: ['STAFF_WRITE'] }, by).expect(201)).body.key;
    expect(await one(person('D-1', { branchIds: [second] }), k)).toMatchObject({ status: 'CREATED' });
    await db.query(`UPDATE memberships SET role_id = $1 WHERE id = $2`, [panelRole, by.membershipId]);
    const id = randomUUID();
    await api(A).post('/members/till').send({ id, fullName: 'Öteki Şube', roleId: tillRole, branchIds: [second], pin: '6284' }).expect(201);
    for (const row of [{ externalId: 'D-2', id }, person('D-1', { branchIds: [second] })]) expect(await one(row, k)).toMatchObject({ status: 'FAILED', code: 'MEMBER_NOT_COVERED' });
    expect((await db.query('SELECT count(*)::int n FROM member_external_codes WHERE membership_id = $1', [id])).rows[0].n).toBe(0);
    expect(await one(person('D-3'), k)).toMatchObject({ status: 'CREATED' });
  });

  it('anahtarı açan kişi yetkisini yitirirse anahtar personel yazamaz', async () => {
    const by = manager;
    await db.query(`UPDATE memberships SET role_id = (SELECT id FROM roles WHERE account_id = $1 AND is_owner) WHERE id = $2`, [A.accountId, by.membershipId]);
    const k = (await newKey({ dataGroups: ['STAFF_WRITE'] }, by).expect(201)).body.key;
    expect(await one(person('Y-1'), k)).toMatchObject({ status: 'CREATED' });
    await db.query(`UPDATE memberships SET role_id = $1 WHERE id = $2`, [tillRole, by.membershipId]);
    expect((await call('post', 'staff', k).send({ staff: [person('Y-2')] }).expect(403)).body.code).toBe('KEY_OWNER_RIGHTS');
    await db.query(`UPDATE memberships SET status = 'DISABLED' WHERE id = $1`, [by.membershipId]);
    expect((await call('post', 'staff', k).send({ staff: [person('Y-2')] }).expect(403)).body.code).toBe('KEY_OWNER_RIGHTS');
  });

  it('kasa ve adisyon hareketleri okunur; müşteri bilgisi ve başka şube görünmez', async () => {
    const chief = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Selin Şef');
    await api(A).put(`/pos/staff/${chief.membershipId}/pin`).send({ pin: '6284' }).expect(200);
    const tost = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Tost', price: 12_550, taxRateBp: 1000 }).expect(201)).body.id;
    const till = await pairedTerminal(A, A.branchId);
    const t = terminal(till.deviceToken, await login(till.deviceToken, chief.membershipId, '6284'));
    const drawer = (await t.get('/pos/drawers').expect(200)).body;
    await t.post(`/pos/drawers/${drawer.id}/movements`).send({ kind: 'IN', amount: 50_000, reason: 'Bozuk para' }).expect(200);
    await t.post(`/pos/drawers/${drawer.id}/movements`).send({ kind: 'OUT', amount: 12_550, reason: 'Ekmek' }).expect(200);
    let tk = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    tk = (await cmd(t, tk, { type: 'ADD_ITEM', menuItemId: tost, quantity: 2 })).ticket;
    tk = (await cmd(t, tk, { type: 'SET_INFO', guestCount: 2, customerName: 'Gizli Müşteri' })).ticket;
    // Kaydedilen kalemin iptali tutar taşır.
    tk = (await t.post(`/pos/tickets/${tk.id}/unlock`).expect(200)).body.ticket;
    await cmd(t, tk, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' });

    const activity = (await newKey({ dataGroups: ['POS_ACTIVITY'], scope: 'READ', branchIds: [A.branchId] }).expect(201)).body.key;
    const elsewhere = (await newKey({ dataGroups: ['POS_ACTIVITY'], scope: 'READ', branchIds: [second] }).expect(201)).body.key;
    const day = `from=${today}&to=${today}`;
    const cash = (await call('get', 'cash-movements?' + day, activity).expect(200)).body;
    expect(cash.nextCursor).toBeNull();
    expect(cash.items.map((m: any) => [m.kind, m.direction, m.amount, m.reason])).toEqual([['OPEN', 'IN', 0, null], ['IN', 'IN', 500, 'Bozuk para'], ['OUT', 'OUT', 125.5, 'Ekmek']]);
    expect(cash.items[1]).toEqual({ id: expect.any(String), branchId: A.branchId, sessionId: expect.any(String), membershipId: chief.membershipId, staffName: 'Selin Şef', kind: 'IN', label: 'Kasaya giriş', direction: 'IN', amount: 500, currency: 'TRY', reason: 'Bozuk para', at: expect.any(String) });

    const events = (await call('get', 'ticket-events?' + day, activity).expect(200)).body.items;
    expect(events.map((e: any) => e.type)).toEqual(expect.arrayContaining(['OPEN', 'ADD_ITEM', 'SET_INFO', 'CANCEL_TICKET']));
    expect(events.find((e: any) => e.type === 'CANCEL_TICKET')).toMatchObject({ ticketId: tk.id, number: tk.number, branchId: A.branchId, label: 'Adisyon iptali', staffName: 'Selin Şef', membershipId: chief.membershipId, amount: 251, reason: 'Müşteri ayrıldı', offline: false });
    expect(JSON.stringify(events)).not.toContain('Gizli');
    // Sayfalar arasında kayıt atlanmaz, yinelenmez.
    const seen: string[] = [];
    for (let cursor: string | null = ''; cursor !== null;) {
      const p: any = (await call('get', `ticket-events?${day}&limit=1${cursor ? '&cursor=' + cursor : ''}`, activity).expect(200)).body;
      seen.push(...p.items.map((e: any) => e.id));
      cursor = p.nextCursor;
    }
    expect(seen).toEqual(events.map((e: any) => e.id));

    for (const path of ['cash-movements', 'ticket-events']) {
      expect((await call('get', `${path}?${day}`, elsewhere).expect(200)).body.items).toEqual([]);
      expect((await call('get', `${path}?${day}&branchId=${A.branchId}`, elsewhere).expect(403)).body.code).toBe('BRANCH_SCOPE');
      await call('get', `${path}?from=2026-01-01&to=2026-12-01`, activity).expect(400);
    }
  });
});
