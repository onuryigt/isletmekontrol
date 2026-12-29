/**
 * Yetki değişikliğinin sınırları: onay ya da kasa yönetimi yetkisi kazanan
 * kişi başkasının verdiği PIN'le kalmaz; PIN'i yalnız kasada kullanılan
 * izinler geniş yapar ve PIN oturumu panele geçmez; kimse kendininkinden geniş
 * yetkili kişiyi ya da rolü değiştiremez; izin adları istek dilinde döner.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

type Who = { token: string };
type Scoped = [string, string][];

describe('yetki değişikliğinin sınırları', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let ikinci: string;
  let device: string;
  let ownerId: string;
  let mudur: Person;
  const roles: Record<string, string> = {};
  const { api, invite, pairedTerminal, terminal, login } = posKit(() => app, () => A);

  const scoped = (list: Scoped) => list.map(([permission, scope]) => ({ permission, scope }));
  const newRole = async (name: string, permissions: Scoped) => {
    roles[name] = (await api(A).post('/roles').send({ name, permissions: scoped(permissions) }).expect(201)).body.id;
    return roles[name];
  };
  const patch = (id: string, body: object, by: Who = A) => api(by).patch(`/members/${id}`).send(body);
  const override = (id: string, permission: string, body: object, by: Who = A) => api(by).put(`/members/${id}/permission-overrides/${permission}`).send(body);
  const clearOverride = (id: string, permission: string, by: Who = A) => api(by).delete(`/members/${id}/permission-overrides/${permission}`);
  const today = () => new Date().toISOString().slice(0, 10);
  const depart = (id: string, by: Who = A) => api(by).post(`/personnel/people/${id}/departure`).send({ leftOn: today(), reason: 'RESIGNED' });
  const hasPin = async (id: string) => (await db.query('SELECT 1 FROM pos_staff_pins WHERE membership_id = $1', [id])).rows.length > 0;
  const give = async (id: string) => (await api(A).put(`/pos/staff/${id}/pin`).send({ generate: true }).expect(200)).body.pin as string;
  const here = () => [{ branchId: A.branchId }];
  const both = () => [{ branchId: A.branchId }, { branchId: ikinci }];

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Sınır Kafe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    for (const r of (await api(A).get('/roles').expect(200)).body) roles[r.name] = r.id;
    ownerId = (await api(A).get('/members').expect(200)).body[0].id;
    ikinci = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'İkinci' }).expect(201)).body.id;
    device = (await pairedTerminal(A, A.branchId)).deviceToken;
    mudur = await invite('Şube Müdürü', here(), 'Merkez Müdürü');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  describe('onay ya da kasa yönetimi yetkisi kazanan kişinin PIN’i', () => {
    it('rolü yükseltilince verilen PIN kaldırılır, o PIN’le açılmış oturum biter; kendi seçtiği PIN durur', async () => {
      const p = await invite('Personel', here(), 'Yükselen');
      const session = await login(device, p.membershipId, await give(p.membershipId));
      await terminal(device, session).get('/pos/session').expect(200);
      const res = await patch(p.membershipId, { roleId: roles['Şube Müdürü'] }).expect(200);
      expect(res.body.pinRemoved).toBe(true);
      expect(await hasPin(p.membershipId)).toBe(false);
      await terminal(device, session).get('/pos/session').expect(401);

      const own = await invite('Personel', here(), 'Kendi Seçen');
      await api(own).put('/pos/me/pin').send({ pin: '482917' }).expect(200);
      expect((await patch(own.membershipId, { roleId: roles['Şube Müdürü'] }).expect(200)).body.pinRemoved).toBeUndefined();
      expect(await hasPin(own.membershipId)).toBe(true);
    });

    it('yetki kazanmayan kişide hiçbir şey değişmez', async () => {
      const p = await invite('Personel', here(), 'Kasiyer');
      const session = await login(device, p.membershipId, await give(p.membershipId));
      for (const body of [{ units: both() }, { roleId: roles['Vardiya Sorumlusu'] }, { units: here() }, { roleId: roles['Personel'] }]) {
        expect((await patch(p.membershipId, body).expect(200)).body.pinRemoved).toBeUndefined();
      }
      expect((await override(p.membershipId, 'POS_VOID', { effect: 'GRANT', scope: 'BRANCH' }).expect(200)).body.pinRemoved).toBeUndefined();
      expect((await clearOverride(p.membershipId, 'POS_VOID').expect(200)).body.pinRemoved).toBeUndefined();
      expect(await hasPin(p.membershipId)).toBe(true);
      await terminal(device, session).get('/pos/session').expect(200);
    });

    it('yetkisini yeni bir şubede kazananın PIN’i kaldırılır; şubesi azalanın ve aynı şubede kalanın durur', async () => {
      const p = await invite('Şube Müdürü', here(), 'Büyüyen Müdür');
      await give(p.membershipId);
      expect((await patch(p.membershipId, { units: both() }).expect(200)).body.pinRemoved).toBe(true);
      await give(p.membershipId);
      expect((await patch(p.membershipId, { units: both().reverse() }).expect(200)).body.pinRemoved).toBeUndefined();
      expect((await patch(p.membershipId, { units: here() }).expect(200)).body.pinRemoved).toBeUndefined();
      expect(await hasPin(p.membershipId)).toBe(true);
    });

    it('kişiye özel izinle kazanan ve geri alınmış izni kaldırılan da aynı kuralda', async () => {
      const p = await invite('Personel', here(), 'İstisnalı');
      await give(p.membershipId);
      expect((await override(p.membershipId, 'POS_APPROVE', { effect: 'GRANT', scope: 'BRANCH' }).expect(200)).body).toMatchObject({ permission: 'POS_APPROVE', pinRemoved: true });
      expect(await hasPin(p.membershipId)).toBe(false);

      const m = await invite('Şube Müdürü', here(), 'Geri Alınan');
      for (const permission of ['POS_APPROVE', 'POS_MANAGE']) {
        await override(m.membershipId, permission, { effect: 'REVOKE' }).expect(200);
      }
      await give(m.membershipId);
      expect((await clearOverride(m.membershipId, 'POS_MANAGE').expect(200)).body).toEqual({ removed: true, pinRemoved: true });
      expect(await hasPin(m.membershipId)).toBe(false);
    });

    it('rolün izinleri genişletilince o roldeki herkes için geçerlidir; yanıt kaç PIN’in kaldırıldığını söyler', async () => {
      const kasa: Scoped = [['POS_SELL', 'BRANCH'], ['POS_TAKE_PAYMENT', 'BRANCH']];
      const id = await newRole('Kasa Sorumlusu', kasa);
      const [a, b, own, passive] = [await invite('Kasa Sorumlusu', here(), 'Bir'), await invite('Kasa Sorumlusu', both(), 'İki'), await invite('Kasa Sorumlusu', here(), 'Üç'), await invite('Kasa Sorumlusu', here(), 'Pasif')];
      const till = (await api(A).post('/members/till').send({ id: randomUUID(), fullName: 'Yalnız Kasa', roleId: id, branchIds: [A.branchId] }).expect(201)).body.member.id as string;
      for (const p of [a, b, passive]) await give(p.membershipId);
      await api(own).put('/pos/me/pin').send({ pin: '482918' }).expect(200);
      await patch(passive.membershipId, { status: 'DISABLED' }).expect(200);
      const save = (permissions: Scoped) => api(A).patch(`/roles/${id}`).send({ permissions: scoped(permissions) }).expect(200);
      expect((await save([...kasa, ['POS_VOID', 'BRANCH']])).body.pinRemoved).toBe(0);
      expect((await save([...kasa, ['POS_APPROVE', 'BRANCH']])).body.pinRemoved).toBe(3);
      expect(await Promise.all([a, b, passive, own].map((p) => hasPin(p.membershipId)))).toEqual([false, false, false, true]);
      // Yalnız kasada çalışan kişi rolü genişlese de onay veremez: PIN'i durur.
      expect(await hasPin(till)).toBe(true);
      expect((await save([...kasa, ['POS_APPROVE', 'BRANCH']])).body.pinRemoved).toBe(0);
      expect((await api(A).patch(`/roles/${id}`).send({ description: 'Yalnız açıklama' }).expect(200)).body.pinRemoved).toBeUndefined();
    });

    it('onaycı, iade ya da ödeme silme iznini kazanınca verilen PIN kalkar: rol, rolün izinleri, istisna, toplu işlem', async () => {
      const onayci: Scoped = [['POS_SELL', 'BRANCH'], ['POS_APPROVE', 'BRANCH']];
      const refund: Scoped = [...onayci, ['POS_REFUND', 'BRANCH']];
      await newRole('Onaycı', onayci);
      const iadeci = await newRole('Onaycı İade', refund);
      const silen = await newRole('Onaycı Silme', [...onayci, ['POS_PAYMENT_VOID', 'BRANCH']]);
      const person = async (name: string) => {
        const { membershipId } = await invite('Onaycı', here(), name);
        await give(membershipId);
        return membershipId;
      };
      const gone = async (id: string) => expect(await hasPin(id)).toBe(false);

      for (const roleId of [iadeci, silen]) {
        const id = await person('Rolü Değişen');
        expect((await patch(id, { roleId }).expect(200)).body.pinRemoved).toBe(true);
        await gone(id);
      }
      for (const permission of ['POS_REFUND', 'POS_PAYMENT_VOID']) {
        const id = await person('İstisnayla Kazanan');
        expect((await override(id, permission, { effect: 'GRANT', scope: 'BRANCH', confirmSensitive: true }).expect(200)).body.pinRemoved).toBe(true);
        await gone(id);
      }
      const back = (await invite('Onaycı İade', here(), 'İzni Geri Verilen')).membershipId;
      await override(back, 'POS_REFUND', { effect: 'REVOKE' }).expect(200);
      await give(back);
      expect((await clearOverride(back, 'POS_REFUND').expect(200)).body).toEqual({ removed: true, pinRemoved: true });
      await gone(back);

      const many = await person('Toplu');
      const { version } = (await api(A).get('/members').expect(200)).body.find((m: any) => m.id === many);
      const bulk = await api(A).post('/members/bulk').send({ action: 'ROLE', roleId: iadeci, members: [{ id: many, expectedVersion: version }] }).expect(200);
      expect(bulk.body.items[0]).toMatchObject({ result: 'DONE', pinRemoved: true });
      await gone(many);

      // Rolün kendisi genişler: kendi seçtiği PIN kalır, verilen kalkar.
      const given = await person('Rolü Genişleyen');
      const own = await invite('Onaycı', here(), 'Kendi Seçen Onaycı');
      await api(own).put('/pos/me/pin').send({ pin: '482931' }).expect(200);
      const save = (permissions: Scoped) => api(A).patch(`/roles/${roles['Onaycı']}`).send({ permissions: scoped(permissions) }).expect(200);
      expect((await save(refund)).body.pinRemoved).toBe(1);
      await gone(given);
      expect(await hasPin(own.membershipId)).toBe(true);
      // İzni yitirmek PIN'i düşürmez.
      await give(given);
      expect((await save(onayci)).body.pinRemoved).toBe(0);
      expect(await hasPin(given)).toBe(true);
    });

    it('iade izni onay yetkisiyle aynı şubede birleşince sayılır; onaycı olmayan kasiyerin PIN’i durur', async () => {
      const kasa: Scoped = [['POS_SELL', 'BRANCH'], ['POS_TAKE_PAYMENT', 'BRANCH']];
      await newRole('Kasa', kasa);
      const iadeKasa = await newRole('İade Yapan Kasa', [...kasa, ['POS_REFUND', 'BRANCH'], ['POS_PAYMENT_VOID', 'BRANCH']]);
      const c = (await invite('Kasa', here(), 'İade Yapan Kasiyer')).membershipId;
      await give(c);
      expect((await patch(c, { roleId: iadeKasa }).expect(200)).body.pinRemoved).toBeUndefined();
      expect((await patch(c, { units: both() }).expect(200)).body.pinRemoved).toBeUndefined();
      expect(await hasPin(c)).toBe(true);

      // Onayı bütün hesapta, iadesi yalnız kendi şubelerinde: yeni şubeyle o şubede iade onaycısı olur.
      await newRole('Hesap Onaycısı', [['POS_SELL', 'BRANCH'], ['POS_APPROVE', 'ACCOUNT'], ['POS_REFUND', 'BRANCH']]);
      const wide = (await invite('Hesap Onaycısı', here(), 'Şubesi Artan')).membershipId;
      await give(wide);
      expect((await patch(wide, { units: both() }).expect(200)).body.pinRemoved).toBe(true);
      expect(await hasPin(wide)).toBe(false);
    });

    it('satış ekranı kapalıyken kazanılan yetki de sayılır: modül açılınca eski PIN geçerli olmaz', async () => {
      const p = await invite('Personel', here(), 'Modül Kapalıyken');
      await give(p.membershipId);
      await db.query("UPDATE account_modules SET enabled = false WHERE module = 'POS' AND account_id = $1", [A.accountId]);
      try {
        expect((await patch(p.membershipId, { roleId: roles['Şube Müdürü'] }).expect(200)).body.pinRemoved).toBe(true);
      } finally {
        await db.query("UPDATE account_modules SET enabled = true WHERE module = 'POS' AND account_id = $1", [A.accountId]);
      }
      expect(await hasPin(p.membershipId)).toBe(false);
    });

    it('davet: PIN kasiyere geçer, onay ya da kasa yönetimi yetkisiyle katılana geçmez', async () => {
      const kasa = await newRole('Davet Rolü', [['POS_SELL', 'BRANCH']]);
      const join = async (roleId: string, posPin: string, before?: () => Promise<unknown>) => {
        const inv = (await api(A).post('/invitations').send({ email: uniqueEmail('katilan'), roleId, units: here(), posPin }).expect(201)).body;
        await before?.();
        const { body } = await request(app.getHttpServer())
          .post('/invitations/accept')
          .send({ token: inv.token, fullName: 'Katılan', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
          .expect(200);
        return { pinRemoved: body.pinRemoved, hasPin: await hasPin(body.membershipId) };
      };
      expect(await join(kasa, '482921')).toEqual({ hasPin: true });
      expect(await join(roles['Şube Müdürü'], '482922')).toEqual({ pinRemoved: true, hasPin: false });
      // Davetten sonra genişletilen rol.
      expect(await join(kasa, '482923', () => api(A).patch(`/roles/${kasa}`).send({ permissions: scoped([['POS_SELL', 'BRANCH'], ['POS_MANAGE', 'BRANCH']]) }).expect(200))).toEqual({ pinRemoved: true, hasPin: false });
    });
  });

  describe('PIN’le kullanılan izinler', () => {
    it('panel görme izinleri olmayan kasa müdürü ekibinin PIN’ini yönetir; kasada kullanılan izni eksikse yönetemez', async () => {
      await newRole('Kasa Müdürü', [['POS_SELL', 'BRANCH'], ['POS_VIEW_ALL_TICKETS', 'BRANCH'], ['POS_VIEW_CLOSED_TICKETS', 'BRANCH'], ['POS_VIEW_PAST_TICKETS', 'BRANCH'], ['POS_MANAGE', 'BRANCH'], ['POS_TAKE_PAYMENT', 'BRANCH'], ['POS_REPRINT', 'BRANCH']]);
      const till = await invite('Kasa Müdürü', here(), 'Kasa Müdürü');
      const cashier = await invite('Personel', here(), 'Garson');
      await api(till).put(`/pos/staff/${cashier.membershipId}/pin`).send({ generate: true }).expect(200);
      expect((await api(till).get(`/pos/staff/${cashier.membershipId}/pin-status`).expect(200)).body).toMatchObject({ canManage: true, hasPin: true });
      await override(cashier.membershipId, 'POS_VOID', { effect: 'GRANT', scope: 'BRANCH' }).expect(200);
      expect((await api(till).put(`/pos/staff/${cashier.membershipId}/pin`).send({ generate: true }).expect(403)).body.code).toBe('POS_PIN_WIDER_RIGHTS');
      expect((await api(till).put(`/pos/staff/${ownerId}/pin`).send({ generate: true }).expect(403)).body.code).toBe('POS_PIN_WIDER_RIGHTS');
    });

    it('PIN oturumu panel uçlarını açmaz, sahibinin oturumu bile', async () => {
      const session = await login(device, ownerId, await give(ownerId));
      const server = app.getHttpServer();
      const calls: [string, string][] = [
        ['get', '/members'], ['get', '/roles'], ['get', '/permissions'], ['get', '/me/access'], ['get', '/reports/punctuality'], ['get', `/personnel/people/${ownerId}`],
        ['get', '/pos/staff?branchId=' + A.branchId], ['patch', `/members/${ownerId}`], ['post', '/roles'], ['put', `/pos/staff/${ownerId}/pin`], ['get', '/audit-trail'], ['get', '/branches'],
      ];
      for (const [method, url] of calls) {
        for (const headers of [{ Authorization: `Bearer ${session}` }, { Authorization: `Bearer ${device}`, 'X-Pos-Session': session }, { 'X-Pos-Session': session }]) {
          const res = await (request(server) as unknown as Record<string, (u: string) => request.Test>)[method](url).set({ ...headers, 'X-Account-Id': A.accountId }).send(method === 'get' ? undefined : {});
          expect({ method, url, status: res.status }).toEqual({ method, url, status: 401 });
        }
      }
    });

    it('PIN oturumunun yetkisi yalnız kasada kullanılan izinleri taşır', async () => {
      const { PosAuthService } = await import('../src/pos/pos-auth.service');
      const { PosHubService } = await import('../src/pos/hub.service');
      const p = await invite('İşletme Yöneticisi', [{ businessId: A.businessId }], 'Geniş Yetkili');
      const session = await login(device, p.membershipId, await give(p.membershipId));
      const ctx = await app.get(PosAuthService).staff(`Bearer ${device}`, session);
      // Merkez kasanın aktardığı işlem de aynı yetkiyle yürür.
      const hub = app.get(PosHubService) as unknown as { staffFor: (c: typeof ctx, id: string) => Promise<typeof ctx> };
      expect((await hub.staffFor(ctx, p.membershipId)).access.permissionMap()).toEqual(ctx.access.permissionMap());
      const { access } = ctx;
      expect(access.has('POS_APPROVE') && access.has('POS_MANAGE') && access.has('POS_SELL')).toBe(true);
      for (const panel of ['MEMBER_VIEW', 'MEMBER_MANAGE', 'PERSONNEL_VIEW', 'PAYROLL_VIEW', 'FINANCE_VIEW', 'ROLE_VIEW', 'AUDIT_VIEW', 'BUSINESS_VIEW', 'BRANCH_VIEW', 'SALES_VIEW']) {
        expect({ panel, has: access.has(panel) }).toEqual({ panel, has: false });
      }
    });
  });

  describe('kendininkinden geniş yetkili kişi ve rol', () => {
    let ik: Person;
    let yetkili: Person;
    beforeAll(async () => {
      await newRole('İnsan Kaynakları', [['MEMBER_VIEW', 'ACCOUNT'], ['MEMBER_MANAGE', 'ACCOUNT'], ['PERSONNEL_VIEW', 'ACCOUNT']]);
      ik = await invite('İnsan Kaynakları', here(), 'İK');
      await newRole('Rol Sorumlusu', [['ROLE_VIEW', 'ACCOUNT'], ['ROLE_MANAGE', 'ACCOUNT'], ['MEMBER_VIEW', 'ACCOUNT'], ['MEMBER_MANAGE', 'ACCOUNT'], ['POS_SELL', 'BRANCH'], ['REPORT_VIEW', 'BRANCH']]);
      yetkili = await invite('Rol Sorumlusu', [{ businessId: A.businessId }], 'Rol Sorumlusu');
    });
    const wider = { statusCode: 403, code: 'MEMBER_WIDER_RIGHTS', message: 'Bu kişinin yetkileri sizinkinden geniş. Bu değişikliği daha yetkili bir yönetici yapabilir.' };
    const row = async (id: string) => (await db.query('SELECT role_id, status, left_on::text, (SELECT count(*)::int FROM membership_units u WHERE u.membership_id = m.id) AS units FROM memberships m WHERE id = $1', [id])).rows[0];

    it('İK yöneticiyi değiştiremez, pasife alamaz, çıkaramaz, ayrılışını kaydedemez', async () => {
      for (const id of [mudur.membershipId, (await invite('İşletme Yöneticisi', [{ businessId: A.businessId }], 'İşletmeci')).membershipId]) {
        const before = await row(id);
        const tries: [string, () => request.Test][] = [
          ['rol', () => patch(id, { roleId: roles['İnsan Kaynakları'] }, ik)],
          ['birim', () => patch(id, { units: [{ branchId: ikinci }] }, ik)],
          ['pasif', () => patch(id, { status: 'DISABLED' }, ik)],
          ['silme', () => api(ik).delete(`/members/${id}`)],
          ['ayrılış', () => depart(id, ik)],
          ['istisna', () => override(id, 'REPORT_VIEW', { effect: 'REVOKE' }, yetkili)],
        ];
        for (const [name, run] of tries) {
          const res = await run();
          expect({ name, status: res.status, body: res.body }).toEqual({ name, status: 403, body: wider });
        }
        expect(await row(id)).toEqual(before);
        expect((await api(ik).get(`/personnel/people/${id}`).expect(200)).body.can).toMatchObject({ manageAccount: true, depart: false, changeRole: false });
      }
      expect((await depart(mudur.membershipId, ik).set('Accept-Language', 'en').expect(403)).body.message).toMatch(/^This person has broader permissions than you/);
    });

    it('İK sıradan çalışanın ayrılışını kaydeder, geri alır, pasife alır; vardiya sorumlusunun yetkisini değiştiremez', async () => {
      for (const role of ['Personel', 'Vardiya Sorumlusu', 'Denetçi']) {
        const p = await invite(role, here(), role);
        const can = (await api(ik).get(`/personnel/people/${p.membershipId}`).expect(200)).body.can;
        expect({ role, can }).toMatchObject({ role, can: { depart: true, changeRole: role === 'Personel' } });
        await depart(p.membershipId, ik).expect(200);
        await api(ik).post(`/personnel/people/${p.membershipId}/rehire`).send({}).expect(200);
        await patch(p.membershipId, { status: 'DISABLED' }, ik).expect(200);
        await patch(p.membershipId, { status: 'ACTIVE' }, ik).expect(200);
        const moved = await patch(p.membershipId, { units: both() }, ik);
        expect({ role, status: moved.status }).toEqual({ role, status: role === 'Personel' ? 200 : 403 });
        await api(ik).delete(`/members/${p.membershipId}`).expect(200);
      }
    });

    it('geniş yetkili kişinin istisnasını kaldıramaz da, izin kendisinde olsa bile', async () => {
      const m = await invite('Şube Müdürü', here(), 'İstisnalı Müdür');
      await override(m.membershipId, 'REPORT_VIEW', { effect: 'REVOKE' }).expect(200);
      expect((await clearOverride(m.membershipId, 'REPORT_VIEW', yetkili).expect(403)).body).toEqual(wider);
      await clearOverride(m.membershipId, 'REPORT_VIEW').expect(200);
    });

    it('bölge sorumlusunun bölgesindeki şubeler de yetkisidir', async () => {
      const p = await invite('Şube Müdürü', here(), 'Bölge Sorumlusu');
      await patch(p.membershipId, { status: 'DISABLED' }, mudur).expect(200);
      await patch(p.membershipId, { status: 'ACTIVE' }, mudur).expect(200);
      const region = randomUUID();
      await db.query('INSERT INTO network_regions (id, account_id, name, manager_membership_id, updated_at) VALUES ($1, $2, $3, $4, now())', [region, A.accountId, 'Bölge', p.membershipId]);
      await db.query('INSERT INTO branch_profiles (id, branch_id, account_id, region_id, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, now())', [ikinci, A.accountId, region]);
      expect((await patch(p.membershipId, { status: 'DISABLED' }, mudur).expect(403)).body.code).toBe('MEMBER_WIDER_RIGHTS');
      await db.query('DELETE FROM branch_profiles WHERE region_id = $1', [region]);
    });

    it('formu değiştirmeden kaydetmek engellenmez; aynı yetkideki müdür yardımcısını yönetir', async () => {
      const wide = await invite('Şube Müdürü', here(), 'Yardımcı');
      await patch(wide.membershipId, { roleId: roles['Şube Müdürü'], units: here(), status: 'ACTIVE' }, ik).expect(200);
      await patch(wide.membershipId, { status: 'DISABLED' }, mudur).expect(200);
      await patch(wide.membershipId, { status: 'ACTIVE' }, mudur).expect(200);
      await override(wide.membershipId, 'REPORT_VIEW', { effect: 'REVOKE' }).expect(200);
    });

    it('izinlerini veremeyeceği rolü düzenleyemez ve silemez', async () => {
      const wide = await newRole('Finans Rolü', [['FINANCE_VIEW', 'BUSINESS']]);
      const narrow = await newRole('Dar Rol', [['POS_SELL', 'BRANCH']]);
      const editable = async (who: Who = A) => new Map((await api(who).get('/roles').expect(200)).body.map((r: { id: string; canEdit: boolean }) => [r.id, r.canEdit]));
      const seen = await editable(yetkili);
      const own = (await db.query('SELECT role_id FROM memberships WHERE id = $1', [yetkili.membershipId])).rows[0].role_id;
      expect([seen.get(wide), seen.get(narrow), seen.get(own), seen.get(roles['Hesap Sahibi'])]).toEqual([false, true, false, false]);
      const all = await editable();
      expect([all.get(wide), all.get(roles['Hesap Sahibi'])]).toEqual([true, false]);
      // Rolleri yalnız görebilen kişi hiçbirini düzenleyemez.
      await newRole('Rol Gören', [['ROLE_VIEW', 'ACCOUNT']]);
      expect([...(await editable(await invite('Rol Gören', here(), 'Rol Gören'))).values()].some(Boolean)).toBe(false);
      const refused = { statusCode: 403, code: 'ROLE_WIDER_RIGHTS', message: 'Bu rolün izinleri sizinkinden geniş. Bu rolü daha yetkili bir yönetici değiştirebilir ya da silebilir.' };
      for (const body of [{ name: 'Başka Ad' }, { description: 'x' }, { permissions: scoped([['POS_SELL', 'BRANCH']]) }]) {
        expect((await api(yetkili).patch(`/roles/${wide}`).send(body).expect(403)).body).toEqual(refused);
      }
      expect((await api(yetkili).delete(`/roles/${wide}`).expect(403)).body).toEqual(refused);
      expect((await db.query("SELECT name, (SELECT array_agg(permission) FROM role_permissions WHERE role_id = roles.id) AS p FROM roles WHERE id = $1", [wide])).rows[0]).toEqual({ name: 'Finans Rolü', p: ['FINANCE_VIEW'] });
      await api(yetkili).patch(`/roles/${narrow}`).send({ permissions: scoped([['POS_SELL', 'BRANCH'], ['REPORT_VIEW', 'BRANCH']]) }).expect(200);
      await api(yetkili).delete(`/roles/${narrow}`).expect(200);
    });
  });

  describe('ayrılış denetimi ve pasife alma', () => {
    it('açık adisyon yalnız kapsanan şubede sayılır, PIN durumu yalnız PIN’i yönetebilene döner', async () => {
      const p = await invite('Personel', both(), 'Garson');
      await give(p.membershipId);
      const uzak = (await pairedTerminal(A, ikinci, 'Uzak')).deviceToken;
      for (const [d, n] of [[device, 1], [uzak, 2]] as const) {
        const t = terminal(d, await login(d, p.membershipId, await give(p.membershipId)));
        for (let i = 0; i < n; i += 1) await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200);
      }
      const check = async (by: Who) => (await api(by).get(`/personnel/people/${p.membershipId}/departure-check`).expect(200)).body;
      expect(await check(A)).toMatchObject({ openTickets: 3, openTicketsElsewhere: false, hasPin: true, openCourierShifts: [] });
      expect(await check(mudur)).toMatchObject({ openTickets: 1, openTicketsElsewhere: true, hasPin: true });
      const yoneten = await newRole('Yalnız İK', [['MEMBER_VIEW', 'ACCOUNT'], ['MEMBER_MANAGE', 'ACCOUNT']]);
      expect(yoneten).toBeTruthy();
      expect(await check(await invite('Yalnız İK', here(), 'İK 2'))).toMatchObject({ openTickets: 3, openTicketsElsewhere: false, hasPin: null });
    });

    it('kapatılmış şube pasife almayı engellemez; başka açık şube engeller', async () => {
      const eski = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kapanan' }).expect(201)).body.id as string;
      const units = [...here(), { branchId: eski }];
      const p = await invite('Personel', units, 'Kalan');
      await patch(p.membershipId, { status: 'DISABLED' }, mudur).expect(403);
      await db.query('UPDATE branches SET archived_at = now() WHERE id = $1', [eski]);
      // Formu olduğu gibi gönderen ekran da aynı kuraldadır.
      await patch(p.membershipId, { status: 'DISABLED', roleId: roles['Personel'], units }, mudur).expect(200);
      await patch(p.membershipId, { status: 'ACTIVE' }).expect(200);
      await patch(p.membershipId, { status: 'DISABLED', roleId: roles['Vardiya Sorumlusu'] }, mudur).expect(403);
      await patch(p.membershipId, { status: 'DISABLED', units: here() }, mudur).expect(403);
      // Yalnız kapatılmış şubede çalışan kişiyi o işletmeyi yöneten pasife alabilir, şubesi olmayan müdür alamaz.
      const isletmeci = await invite('İşletme Yöneticisi', [{ businessId: A.businessId }], 'Kapanışı Yapan');
      const kalan = await invite('Personel', [{ branchId: eski }], 'Kapanan Şubede Kalan');
      await patch(kalan.membershipId, { status: 'DISABLED' }, mudur).expect(403);
      await patch(kalan.membershipId, { status: 'DISABLED' }, isletmeci).expect(200);
    });
  });

  it('GET /permissions: izin ve grup adları istek dilinde, değişmeyen grup anahtarıyla', async () => {
    const seen = new Set<string>();
    for (const lang of ['tr', 'en', 'de', 'fr', 'es', 'ru', 'ar']) {
      const list = (await api(A).get('/permissions').set('Accept-Language', lang).expect(200)).body as { key: string; label: string; group: string; groupKey: string }[];
      const row = list.find((p) => p.key === 'TASK_MANAGE')!;
      seen.add(`${row.label} / ${row.group}`);
      expect(row.groupKey).toBe('Görev');
      expect(list.find((p) => p.key === 'POS_SELL')!.groupKey).toBe('Satış ekranı');
    }
    expect(seen.size).toBe(7);
    expect([...seen].slice(0, 2)).toEqual(['Görev ve kontrol listesi yönet / Görev', 'Manage tasks and checklists / Task']);
    const p = await invite('Personel', here(), 'Dil');
    const set = await override(p.membershipId, 'TASK_MANAGE', { effect: 'GRANT', scope: 'BRANCH' }).set('Accept-Language', 'en').expect(200);
    expect(set.body).toMatchObject({ label: 'Manage tasks and checklists', group: 'Task', groupKey: 'Görev' });
  });
});
