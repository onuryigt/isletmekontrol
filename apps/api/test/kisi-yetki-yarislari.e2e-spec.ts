/**
 * Aynı anda gelen istekler: yetki yükselirken verilen PIN, teslim edilirken
 * silinen kurye, açılıp kapanırken pasife alınan kuryenin vardiyası. Hangi
 * istek önce biterse bitsin sonuç kurala uyar ve hiçbir istek 500 dönmez.
 * Ayrıca iki hesap birbirinin kişisine ve rolüne dokunamaz.
 */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { defaults } from '../src/pos/delivery/settings';
import { createTestApp, signup, testEnv, uniqueEmail } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';
import { posKit, type Person } from './pos-helpers';

jest.setTimeout(240_000);

describe('kişi değişikliğinde aynı anda gelen istekler', () => {
  let app: INestApplication;
  let db: Client;
  let a: DeliveryKit;
  let kasaMuduru: Person;
  const roles: Record<string, string> = {};
  const couriers: string[] = [];
  const here = () => [{ branchId: a.branchId }];
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const newRole = async (name: string, keys: string[]) =>
    (roles[name] = (await a.api.post('/roles').send({ name, permissions: keys.map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201)).body.id as string);
  const patch = (id: string, body: object) => a.api.patch('/members/' + id).send(body);
  const hasPin = async (id: string) => (await db.query('SELECT 1 FROM pos_staff_pins WHERE membership_id = $1', [id])).rows.length > 0;
  /** Vardiyadan geriye kalan: kayıt yoksa `null`. */
  const shiftOf = async (id: string) => (await db.query('SELECT closed_at IS NOT NULL AS closed, cash::int AS cash FROM pos_courier_shifts WHERE membership_id = $1 ORDER BY created_at DESC LIMIT 1', [id])).rows[0] ?? null;
  const courier = async (name: string) => {
    const { membershipId } = await a.kit.invite('Personel', here(), name);
    couriers.push(membershipId);
    await a.save('/settings', { ...defaults.branch, assign: true, couriers });
    return membershipId;
  };
  const drop = (id: string) => couriers.splice(couriers.indexOf(id), 1);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    a = await deliveryKit(app);
    for (const r of (await a.api.get('/roles').expect(200)).body) roles[r.name] = r.id;
    // Kasiyerin PIN'ini verir, onay yetkisi olanınkini veremez.
    await newRole('Kasa Sorumlusu', ['POS_SELL', 'POS_MANAGE', 'POS_TAKE_PAYMENT', 'POS_REPRINT']);
    kasaMuduru = await a.kit.invite('Kasa Sorumlusu', here(), 'Kasa Sorumlusu');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('yetkisi yükselen kişide, o sırada daha dar yetkilinin verdiği PIN kalmaz', async () => {
    for (let i = 0; i < 8; i += 1) {
      const p = await a.kit.invite('Personel', here(), 'Yükselen ' + i);
      const give = () => a.kit.api(kasaMuduru, a.owner).put(`/pos/staff/${p.membershipId}/pin`).send({ generate: true });
      const raise = () => (i % 4 < 2 ? patch(p.membershipId, { roleId: roles['Şube Müdürü'] }) : a.api.put(`/members/${p.membershipId}/permission-overrides/POS_APPROVE`).send({ effect: 'GRANT', scope: 'BRANCH' }));
      // supertest isteği `then` ile başlar: sıra her turda değişir.
      const [given, raised] = i % 2 ? await Promise.all([give(), raise()]) : (await Promise.all([raise(), give()])).reverse();
      expect({ i, raised: raised.status, given: [200, 403].includes(given.status) }).toEqual({ i, raised: 200, given: true });
      expect({ i, hasPin: await hasPin(p.membershipId) }).toEqual({ i, hasPin: false });
    }
  });

  it('rol genişlerken PIN verilen ve PIN’li davetle katılan kişi de aynı kuralda', async () => {
    const id = await newRole('Genişleyen', ['POS_SELL']);
    const p = await a.kit.invite('Genişleyen', here(), 'Rolü Genişleyen');
    const inv = (await a.api.post('/invitations').send({ email: uniqueEmail('yaris'), roleId: id, units: here(), posPin: '482931' }).expect(201)).body;
    const [saved, , joined] = await Promise.all([
      a.api.patch('/roles/' + id).send({ permissions: ['POS_SELL', 'POS_APPROVE'].map((permission) => ({ permission, scope: 'BRANCH' })) }),
      a.kit.api(kasaMuduru, a.owner).put(`/pos/staff/${p.membershipId}/pin`).send({ generate: true }),
      request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.token, fullName: 'O Anda Katılan', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }),
    ]);
    expect([saved.status, joined.status]).toEqual([200, 200]);
    expect(await Promise.all([p.membershipId, joined.body.membershipId].map(hasPin))).toEqual([false, false]);
  });

  it('nakit teslimat ile silme aynı anda gelirse nakit sahipsiz kalmaz', async () => {
    for (let i = 0; i < 6; i += 1) {
      const id = await courier('Teslim Eden ' + i);
      const shift = (await a.post('/shift/open', { membershipId: id })).body.id as string;
      const order = (await a.post('/orders', a.order({ ...(await a.address()), orderType: 'DELIVERY' }))).body.id as string;
      await a.act(order, 'approve', { minutes: 15 });
      await a.act(order, 'prepared');
      await a.act(order, 'call', { shiftId: shift });
      await a.act(order, 'handover');
      await a.act(order, 'arrive');
      const [, gone] = await Promise.all([a.act(order, 'deliver'), wait(i * 8).then(() => a.api.delete('/members/' + id))]);
      expect({ i, status: gone.status, code: gone.body.code }).toEqual({ i, status: 409, code: 'MEMBER_COURIER_SHIFT_OPEN' });
      expect(await shiftOf(id)).toEqual({ closed: false, cash: 10000 });
      const [closed, passive] = await Promise.all([a.t.post(a.root + '/shift/close').send({ membershipId: id }), wait(i * 4).then(() => patch(id, { status: 'DISABLED' }))]);
      expect({ i, closed: closed.status, passive: [200, 409].includes(passive.status) }).toEqual({ i, closed: 201, passive: true });
      expect(await shiftOf(id)).toEqual({ closed: true, cash: 10000 });
      await patch(id, { status: 'DISABLED' }).expect(200);
      drop(id);
    }
  });

  it('vardiya açılırken pasife alınan kuryenin açık vardiyası kalmaz', async () => {
    for (let i = 0; i < 6; i += 1) {
      const id = await courier('Açılan ' + i);
      const [opened, passive] = await Promise.all([a.t.post(a.root + '/shift/open').send({ membershipId: id }), wait(i * 4).then(() => patch(id, { status: 'DISABLED' }))]);
      expect({ i, opened: [201, 403].includes(opened.status), passive: passive.status }).toEqual({ i, opened: true, passive: 200 });
      expect([null, true]).toContain((await shiftOf(id))?.closed ?? null);
      drop(id);
    }
    // Şubenin kurye ayarları kilitlenmemiştir.
    await a.save('/settings', { ...defaults.branch, assign: true, couriers });
  });

  it('aynı anda gelen kişi, rol, istisna ve paket işlemleri birbirini kilitlemez', async () => {
    const id = await newRole('Yoğun', ['POS_SELL']);
    const people = await Promise.all(['Bir', 'İki', 'Üç'].map((n) => a.kit.invite('Yoğun', here(), 'Yoğun ' + n)));
    couriers.push(...people.map((p) => p.membershipId));
    await a.save('/settings', { ...defaults.branch, assign: true, couriers });
    const all = await Promise.all([
      ...people.flatMap((p) => [
        a.t.post(a.root + '/shift/open').send({ membershipId: p.membershipId }),
        patch(p.membershipId, { status: 'DISABLED' }),
        a.t.post(a.root + '/shift/close').send({ membershipId: p.membershipId }),
        a.api.put(`/members/${p.membershipId}/permission-overrides/POS_VOID`).send({ effect: 'GRANT', scope: 'BRANCH' }),
      ]),
      a.api.patch('/roles/' + id).send({ permissions: [{ permission: 'POS_REPRINT', scope: 'BRANCH' }] }),
      a.api.delete('/members/' + people[0].membershipId),
    ]);
    expect(all.map((r) => r.status).filter((s) => s >= 500)).toEqual([]);
    expect((await db.query('SELECT 1 FROM pos_courier_shifts WHERE membership_id = ANY($1::uuid[]) AND closed_at IS NULL', [people.map((p) => p.membershipId)])).rows).toEqual([]);
    people.forEach((p) => drop(p.membershipId));
  });

  it('başka hesabın kişisi ve rolü bulunamaz, hiçbir şey değişmez', async () => {
    const other = await signup(app, 'Öteki Hesap');
    const kit = posKit(() => app, () => other);
    const p = await a.kit.invite('Personel', here(), 'Korunan');
    await a.api.put(`/pos/staff/${p.membershipId}/pin`).send({ generate: true }).expect(200);
    const shift = randomUUID();
    await db.query('INSERT INTO pos_courier_shifts (id, account_id, branch_id, membership_id, name) VALUES ($1, $2, $3, $4, $5)', [shift, a.accountId, a.branchId, p.membershipId, 'Korunan']);
    const mine = kit.api(other);
    const role = (await mine.get('/roles').expect(200)).body.find((r: { name: string }) => r.name === 'Şube Müdürü').id as string;
    const url = '/members/' + p.membershipId;
    const tries: [string, request.Test][] = [
      ['rol', mine.patch(url).send({ roleId: role })],
      ['pasif', mine.patch(url).send({ status: 'DISABLED' })],
      ['istisna', mine.put(url + '/permission-overrides/POS_APPROVE').send({ effect: 'GRANT', scope: 'BRANCH' })],
      ['istisna kaldırma', mine.delete(url + '/permission-overrides/POS_APPROVE')],
      ['silme', mine.delete(url)],
      ['ayrılış', mine.post(`/personnel/people/${p.membershipId}/departure`).send({ leftOn: new Date().toISOString().slice(0, 10), reason: 'RESIGNED' })],
      ['denetim', mine.get(`/personnel/people/${p.membershipId}/departure-check`)],
      ['rol tanımı', mine.patch('/roles/' + roles['Personel']).send({ permissions: [{ permission: 'POS_APPROVE', scope: 'BRANCH' }] })],
      ['rol silme', mine.delete('/roles/' + roles['Personel'])],
    ];
    for (const [name, run] of tries) expect({ name, status: (await run).status }).toEqual({ name, status: 404 });
    expect((await db.query('SELECT status, role_id FROM memberships WHERE id = $1', [p.membershipId])).rows[0]).toEqual({ status: 'ACTIVE', role_id: roles['Personel'] });
    expect(await hasPin(p.membershipId)).toBe(true);
    expect(await shiftOf(p.membershipId)).toMatchObject({ closed: false });
  });
});
