/**
 * Açık kurye vardiyasında nakit ya da teslim edilmemiş paket varken kişi
 * silinmez, pasife alınmaz, ayrılışı kaydedilmez ve satış yetkisi kaldırılmaz.
 * Yönetici vardiyayı satış ekranından kapatınca engel kalkar; boş vardiya
 * kendiliğinden kapanır; kasası artık açılamayan şubenin vardiyası engellemez.
 */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { defaults } from '../src/pos/delivery/settings';
import { createTestApp, signup, testEnv } from './helpers';
import { posKit } from './pos-helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';

jest.setTimeout(180_000);

describe('açık kurye vardiyası olan kişi', () => {
  let app: INestApplication;
  let db: Client;
  let a: DeliveryKit;
  const roles: Record<string, string> = {};
  const couriers: string[] = [];
  const today = () => new Date().toISOString().slice(0, 10);

  const open = async (name: string, role = 'Personel') => {
    const { membershipId } = await a.kit.invite(role, [{ branchId: a.branchId }], name);
    couriers.push(membershipId);
    await a.save('/settings', { ...defaults.branch, assign: true, couriers });
    const shift = (await a.post('/shift/open', { membershipId })).body;
    return { id: membershipId, shiftId: shift.id as string };
  };
  const drop = (id: string) => couriers.splice(couriers.indexOf(id), 1);
  const send = async (shiftId: string) => {
    const { id } = (await a.post('/orders', a.order({ ...(await a.address()), orderType: 'DELIVERY' }))).body;
    await a.act(id, 'approve', { minutes: 15 });
    await a.act(id, 'prepared');
    await a.act(id, 'call', { shiftId });
    return id as string;
  };
  const finish = async (order: string) => {
    await a.act(order, 'handover');
    await a.act(order, 'arrive');
    await a.act(order, 'deliver');
  };
  const shiftRow = async (id: string) => (await db.query('SELECT closed_at IS NOT NULL AS closed, cash FROM pos_courier_shifts WHERE id = $1', [id])).rows[0];
  const patch = (id: string, body: object) => a.api.patch('/members/' + id).send(body);
  const depart = (id: string) => a.api.post(`/personnel/people/${id}/departure`).send({ leftOn: today(), reason: 'RESIGNED' });
  const check = async (id: string) => (await a.api.get(`/personnel/people/${id}/departure-check`).expect(200)).body.openCourierShifts;
  const refused = {
    statusCode: 409,
    code: 'MEMBER_COURIER_SHIFT_OPEN',
    message: 'Bu kişinin kapanmamış kurye vardiyası var. Önce satış ekranında paketleri sonuçlandırın, elindeki nakdi teslim alıp vardiyayı kapatın.',
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    a = await deliveryKit(app);
    for (const r of (await a.api.get('/roles').expect(200)).body) roles[r.name] = r.id;
    roles['Satışsız'] = (await a.api.post('/roles').send({ name: 'Satışsız', permissions: [{ permission: 'ATTENDANCE_SELF', scope: 'OWN' }] }).expect(201)).body.id;
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('teslim edilmemiş paket ve teslim edilmemiş nakit her yolu kapatır; yönetici kapatınca açılır', async () => {
    const p = await open('Kurye Bir');
    const order = await send(p.shiftId);
    const branch = (await a.api.post('/branches').send({ businessId: a.businessId, name: 'Öteki' }).expect(201)).body.id as string;
    const ways: [string, () => ReturnType<typeof patch>][] = [
      ['pasif', () => patch(p.id, { status: 'DISABLED' })],
      ['silme', () => a.api.delete('/members/' + p.id)],
      ['ayrılış', () => depart(p.id)],
      ['rol', () => patch(p.id, { roleId: roles['Satışsız'] })],
      ['birim', () => patch(p.id, { units: [{ branchId: branch }] })],
      ['istisna', () => a.api.put(`/members/${p.id}/permission-overrides/POS_SELL`).send({ effect: 'REVOKE' })],
    ];
    const allRefused = async () => {
      for (const [name, run] of ways) {
        const res = await run();
        expect({ name, status: res.status, body: res.body }).toEqual({ name, status: 409, body: refused });
      }
      expect(await shiftRow(p.shiftId)).toMatchObject({ closed: false });
      expect((await db.query('SELECT status, role_id FROM memberships WHERE id = $1', [p.id])).rows[0]).toEqual({ status: 'ACTIVE', role_id: roles['Personel'] });
    };
    await allRefused();
    expect(await check(p.id)).toEqual([{ branchName: expect.any(String), openedAt: expect.any(String), hasCash: false, packages: 1 }]);
    await finish(order);
    expect(await shiftRow(p.shiftId)).toEqual({ closed: false, cash: 10000 });
    await allRefused();
    const { body } = await a.api.get(`/personnel/people/${p.id}/departure-check`).expect(200);
    expect(body.openCourierShifts).toEqual([{ branchName: expect.any(String), openedAt: expect.any(String), hasCash: true, packages: 0 }]);
    expect((await depart(p.id).set('Accept-Language', 'de').expect(409)).body.message).toMatch(/Kurierschicht/);

    // Satış yetkisi kaldırılmayan değişiklik engellenmez.
    await patch(p.id, { roleId: roles['Vardiya Sorumlusu'] }).expect(200);
    await a.post('/shift/close', { membershipId: p.id });
    expect(await check(p.id)).toEqual([]);
    drop(p.id);
    await depart(p.id).expect(200);
  });

  it('rolün satış izni kaldırılırken de aynı kural; satış izni duran düzenleme geçer', async () => {
    const permissions = [{ permission: 'POS_SELL', scope: 'BRANCH' }];
    roles['Kuryeler'] = (await a.api.post('/roles').send({ name: 'Kuryeler', permissions }).expect(201)).body.id;
    const [p, idle] = [await open('Rol Kuryesi', 'Kuryeler'), await open('Boş Kurye', 'Kuryeler')];
    const order = await send(p.shiftId);
    const save = (list: object[]) => a.api.patch('/roles/' + roles['Kuryeler']).send({ permissions: list });
    const res = await save([{ permission: 'POS_REPRINT', scope: 'BRANCH' }]).expect(409);
    expect(res.body).toMatchObject({ code: 'MEMBER_COURIER_SHIFT_OPEN', message: expect.stringContaining('1 kişinin') });
    expect(await shiftRow(idle.shiftId)).toMatchObject({ closed: false });
    await save([...permissions, { permission: 'POS_REPRINT', scope: 'BRANCH' }]).expect(200);
    await finish(order);
    await a.post('/shift/close', { membershipId: p.id });
    await save([{ permission: 'POS_REPRINT', scope: 'BRANCH' }]).expect(200);
    expect(await shiftRow(idle.shiftId)).toMatchObject({ closed: true });
    [p, idle].forEach((x) => drop(x.id));
  });

  it('boş vardiya kendiliğinden kapanır ve kayda geçer; paket ayarları kilitlenmez', async () => {
    const [gone, passive, left] = [await open('Silinen'), await open('Pasif'), await open('Ayrılan')];
    await a.api.delete('/members/' + gone.id).expect(200);
    await patch(passive.id, { status: 'DISABLED' }).expect(200);
    await depart(left.id).expect(200);
    for (const p of [gone, passive, left]) {
      expect(await shiftRow(p.shiftId)).toEqual({ closed: true, cash: 0 });
      expect((await db.query("SELECT 1 FROM audit_logs WHERE action = 'pos.courier_shift_closed' AND entity_id = $1", [p.shiftId])).rows).toHaveLength(1);
      drop(p.id);
    }
    await a.save('/settings', { ...defaults.branch, assign: true, couriers });
  });

  it('o anda tamamlanan teslimat araya giremez', async () => {
    const p = await open('Yarışan');
    const holder = new Client({ connectionString: testEnv().ownerUrl });
    await holder.connect();
    try {
      await holder.query('BEGIN');
      await holder.query("SELECT pg_advisory_xact_lock(hashtextextended('pos-delivery:' || $1, 0))", [a.branchId]);
      const sent = patch(p.id, { status: 'DISABLED' }).then((r) => r);
      let waiting = false;
      for (let i = 0; i < 160 && !waiting; i += 1) {
        await new Promise((r) => setTimeout(r, 25));
        waiting = (await db.query("SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'advisory'")).rows.length > 0;
      }
      expect(waiting).toBe(true);
      // Kişi satırı beklerken kilitli değildir: teslimat işlemi bitebilir.
      await holder.query('SELECT id FROM memberships WHERE id = $1 FOR UPDATE NOWAIT', [p.id]);
      await holder.query('UPDATE pos_courier_shifts SET cash = cash + 10000 WHERE id = $1', [p.shiftId]);
      await holder.query('COMMIT');
      expect((await sent).body.code).toBe('MEMBER_COURIER_SHIFT_OPEN');
    } finally {
      await holder.end();
    }
    await a.post('/shift/close', { membershipId: p.id });
    drop(p.id);
  });

  it('kapsam dışındaki şubenin vardiyası yalnız "var" olarak görünür', async () => {
    const p = await open('Uzak Kurye');
    const far = (await a.api.post('/branches').send({ businessId: a.businessId, name: 'Uzak Şube' }).expect(201)).body.id as string;
    const m = await a.kit.invite('Şube Müdürü', [{ branchId: far }], 'Uzak Müdür');
    await patch(p.id, { units: [{ branchId: a.branchId }, { branchId: far }] }).expect(200);
    const { body } = await a.kit.api(m, a.owner).get(`/personnel/people/${p.id}/departure-check`).expect(200);
    expect(body.openCourierShifts).toEqual([{ branchName: 'Başka bir şube', elsewhere: true, openedAt: expect.any(String), hasCash: null, packages: null }]);
    await a.post('/shift/close', { membershipId: p.id });
    drop(p.id);
  });

  it('kasası artık açılamayan şubenin vardiyası kişiyi sonsuza dek bağlamaz', async () => {
    const kapali = (await a.api.post('/branches').send({ businessId: a.businessId, name: 'Kapanan Şube' }).expect(201)).body.id as string;
    const { membershipId } = await a.kit.invite('Personel', [{ branchId: a.branchId }, { branchId: kapali }], 'Eski Kurye');
    const shift = randomUUID();
    await db.query('INSERT INTO pos_courier_shifts (id, account_id, branch_id, membership_id, name, cash) VALUES ($1, $2, $3, $4, $5, 5000)', [shift, a.accountId, kapali, membershipId, 'Eski Kurye']);
    await depart(membershipId).expect(409);
    await db.query('UPDATE branches SET archived_at = now() WHERE id = $1', [kapali]);
    await depart(membershipId).expect(200);
    // Kapatılmamış nakit sessizce silinmez: kayıt olduğu gibi durur.
    expect(await shiftRow(shift)).toEqual({ closed: false, cash: 5000 });
  });

  // Panel, açık kasa ya da paket varken satış ekranını kapattırmaz; paket süresi bitince ya da eski kayıtta böyle olabilir.
  it.each([
    ['işletme kapatılınca', 'UPDATE businesses SET archived_at = now() WHERE account_id = $1', 'UPDATE businesses SET archived_at = NULL WHERE account_id = $1'],
    ['şubede satış ekranı kapatılınca', "INSERT INTO branch_module_policies (account_id, branch_id, blocked, revision) SELECT account_id, id, '{POS}', 1 FROM branches WHERE account_id = $1", 'DELETE FROM branch_module_policies WHERE account_id = $1'],
    ['satış modülü kapatılınca', "UPDATE account_modules SET enabled = false WHERE module = 'POS' AND account_id = $1", "UPDATE account_modules SET enabled = true WHERE module = 'POS' AND account_id = $1"],
  ])('%s vardiya engellemez, listede görünmez; paketi olan kayıt durur', async (name, close, reopen) => {
    const p = await open('Kapalı ' + name);
    await send(p.shiftId);
    await depart(p.id).expect(409);
    await db.query(close, [a.accountId]);
    try {
      expect(await check(p.id)).toEqual([]);
      await depart(p.id).expect(200);
    } finally {
      await db.query(reopen, [a.accountId]);
    }
    expect(await shiftRow(p.shiftId)).toEqual({ closed: false, cash: 0 });
    // Kasa yeniden açılınca yönetici, ayrılmış kuryenin paketini ve vardiyasını da sonuçlandırabilir.
    const order = (await db.query('SELECT id FROM pos_deliveries WHERE shift_id = $1', [p.shiftId])).rows[0].id as string;
    await finish(order);
    await a.post('/shift/close', { membershipId: p.id });
    expect(await shiftRow(p.shiftId)).toEqual({ closed: true, cash: 10000 });
    drop(p.id);
  });

  it('satış yetkisi zaten olmayan kişinin rolü değişir; pasife alma rolle birlikte gelirse boş vardiya bir kez kapanır', async () => {
    const p = await open('Yetkisiz Kalan');
    await db.query('UPDATE pos_courier_shifts SET cash = 5000 WHERE id = $1', [p.shiftId]);
    await db.query('UPDATE memberships SET role_id = $2 WHERE id = $1', [p.id, roles['Satışsız']]);
    await patch(p.id, { roleId: roles['Denetçi'] }).expect(200);
    await patch(p.id, { status: 'DISABLED' }).expect(409);
    await a.post('/shift/close', { membershipId: p.id });
    drop(p.id);

    const empty = await open('İkisi Birden');
    await patch(empty.id, { status: 'DISABLED', roleId: roles['Satışsız'] }).expect(200);
    expect(await shiftRow(empty.shiftId)).toEqual({ closed: true, cash: 0 });
    expect((await db.query("SELECT 1 FROM audit_logs WHERE action = 'pos.courier_shift_closed' AND entity_id = $1", [empty.shiftId])).rows).toHaveLength(1);
    drop(empty.id);
  });

  it('sahiplik devri: satış yetkisini yitirecek eski sahip elindeki nakitle devredemez', async () => {
    const O = await signup(app, 'Devir Kafe');
    const kit = posKit(() => app, () => O);
    await kit.api(O).put('/modules/POS').send({ enabled: true }).expect(200);
    const heir = await kit.invite('Şube Müdürü', [{ branchId: O.branchId }], 'Devralan');
    const me = (await kit.api(O).get('/members').expect(200)).body.find((m: { role: { isOwner: boolean } }) => m.role.isOwner).id;
    const list = (await kit.api(O).get('/roles').expect(200)).body as { id: string; name: string }[];
    const shift = randomUUID();
    await db.query('INSERT INTO pos_courier_shifts (id, account_id, branch_id, membership_id, name, cash) VALUES ($1, $2, $3, $4, $5, 5000)', [shift, O.accountId, O.branchId, me, 'Sahip']);
    const transfer = (role: string) => kit.api(O).post('/account/ownership-transfer').send({ membershipId: heir.membershipId, password: 'parola-12345', newRoleId: list.find((r) => r.name === role)!.id });
    expect((await transfer('Denetçi').expect(409)).body.code).toBe('MEMBER_COURIER_SHIFT_OPEN');
    await transfer('Personel').expect(200);
  });
});
