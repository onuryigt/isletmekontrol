/**
 * Kişi sürümü ve şubeden çıkarma yetkisi. Eski bir formdan kaydetmek, form
 * açıkken başka bir yöneticinin kaydettiği ayrılışı, pasife almayı, şube ya da
 * rol değişikliğini geri almamalıdır; yetkili, PIN'lerini yönetemediği açık
 * şubeden kimseyi çıkaramamalıdır.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import type { Response, Test } from 'supertest';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

describe('kişi sürümü', () => {
  let app: INestApplication;
  let db: Client;
  let holder: Client;
  let A: SignedUp;
  let kadikoy: string;
  let device: string;
  let staffRole: string;
  let cashierRole: string;
  const { api, invite, pairedTerminal, terminal } = posKit(() => app, () => A);

  type Body = Record<string, unknown>;
  type Who = { token: string };
  const CHANGED = { statusCode: 409, code: 'MEMBER_CHANGED', message: 'Kişinin bilgileri siz düzenlerken değişti. Sayfayı yenileyip yeniden deneyin.' };
  const add = async (over: Body = {}) => {
    const { body } = await api(A).post('/members/till').send({ id: randomUUID(), fullName: 'Ali Demir', roleId: staffRole, branchIds: [A.branchId], ...over }).expect(201);
    return { id: body.member.id as string, pin: body.pin as string, version: body.member.version as string };
  };
  const row = async (id: string, by: Who = A) => (await api(by).get('/members').expect(200)).body.find((m: Body) => m.id === id);
  const card = async (id: string, by: Who = A) => (await api(by).get(`/personnel/people/${id}`).expect(200)).body.person;
  /** Listedeki, zengin listedeki ve karttaki sürüm aynı olmalı. */
  const version = async (id: string): Promise<string> => {
    const list = (await row(id)).version;
    const people = (await api(A).get('/personnel/people?state=ALL').expect(200)).body.people.find((p: Body) => p.id === id).version;
    expect(typeof list).toBe('string');
    expect([people, (await card(id)).version]).toEqual([list, list]);
    return list;
  };
  const patch = (id: string, body: Body, by: Who = A) => api(by).patch(`/members/${id}`).send(body);
  const depart = (id: string, body: Body = {}) => api(A).post(`/personnel/people/${id}/departure`).send({ leftOn: new Date().toISOString().slice(0, 10), reason: 'RESIGNED', ...body });
  const rehire = (id: string, body: Body = {}) => api(A).post(`/personnel/people/${id}/rehire`).send(body);
  const employment = (id: string, body: Body) => api(A).patch(`/personnel/people/${id}/employment`).send(body);
  /** Kişiyle ilgili bütün satırlar: "hiçbir şey yazılmadı" bununla ölçülür. */
  const stored = async (id: string) =>
    (
      await db.query(
        `SELECT to_jsonb(m) AS m, to_jsonb(u) AS u, to_jsonb(p) AS p,
                (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM membership_units x WHERE x.membership_id = m.id) AS units,
                (SELECT count(*)::int FROM audit_logs a WHERE a.entity_id = m.id::text) AS audits
         FROM memberships m JOIN users u ON u.id = m.user_id LEFT JOIN pos_staff_pins p ON p.membership_id = m.id WHERE m.id = $1`,
        [id],
      )
    ).rows[0];
  const pinLogin = (pin: string) => terminal(device).post('/pos/session/pin').send({ pin });
  const newBranch = async (name: string) => (await api(A).post('/branches').send({ businessId: A.businessId, name }).expect(201)).body.id as string;
  const newRole = async (name: string, permissions: [string, string][]) =>
    (await api(A).post('/roles').send({ name, permissions: permissions.map(([permission, scope]) => ({ permission, scope })) }).expect(201)).body.id as string;

  beforeAll(async () => {
    app = await createTestApp();
    [db, holder] = [new Client({ connectionString: testEnv().ownerUrl }), new Client({ connectionString: testEnv().ownerUrl })];
    await Promise.all([db.connect(), holder.connect()]);
    A = await signup(app, 'Sürüm Kafe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    staffRole = (await api(A).get('/roles').expect(200)).body.find((r: { name: string }) => r.name === 'Personel').id;
    cashierRole = await newRole('Kasacı', [['POS_SELL', 'BRANCH']]);
    kadikoy = await newBranch('Kadıköy');
    device = (await pairedTerminal(A, A.branchId)).deviceToken;
  });
  afterAll(async () => {
    await Promise.all([db?.end(), holder?.end()]);
    await app?.close();
  });

  describe('eski formdan kaydetme', () => {
    /** Formun gönderdiği tam gövde: yalnız ad düzeltildi, gerisi formun açıldığı andaki hal. */
    const staleForm = (expectedVersion: string) => ({ fullName: 'Ali Demirci', roleId: staffRole, status: 'ACTIVE', units: [{ branchId: A.branchId }], expectedVersion });

    it.each<[string, (id: string) => Test]>([
      ['ayrılış', (id) => depart(id)],
      ['pasife alma', (id) => patch(id, { status: 'DISABLED' })],
      ['şube değişikliği', (id) => patch(id, { units: [{ branchId: kadikoy }] })],
      ['rol değişikliği', (id) => patch(id, { roleId: cashierRole })],
      ['ad değişikliği', (id) => patch(id, { fullName: 'Başka Ad' })],
      ['mesaiyi kapatma', (id) => employment(id, { shiftEnabled: false })],
    ])('%s geri alınmaz: 409 MEMBER_CHANGED döner, hiçbir şey yazılmaz', async (_name, change) => {
      const p = await add();
      const opened = await version(p.id);
      expect(p.version).toBe(opened);
      await change(p.id).expect(200);
      const before = await stored(p.id);
      const res = await patch(p.id, staleForm(opened));
      expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: CHANGED });
      expect(await stored(p.id)).toEqual(before);
      // Yenilenen form kaydeder.
      await patch(p.id, { ...staleForm(await version(p.id)), status: undefined }).expect(200);
    });

    it('pasife alınan kişinin eski PIN’i kasayı yeniden açmaz', async () => {
      const p = await add();
      await pinLogin(p.pin).expect(200);
      await patch(p.id, { status: 'DISABLED' }).expect(200);
      expect((await patch(p.id, staleForm(p.version))).status).toBe(409);
      expect((await pinLogin(p.pin)).body.code).toBe('POS_PIN_INVALID');
    });

    it('ayrılış, yeniden işe alma ve işe giriş bilgisi de eski ekrandan kaydedilmez', async () => {
      const p = await add();
      await patch(p.id, { roleId: cashierRole }).expect(200);
      let before = await stored(p.id);
      expect((await depart(p.id, { expectedVersion: p.version }).expect(409)).body).toEqual(CHANGED);
      expect((await employment(p.id, { hiredOn: '2025-01-05', expectedVersion: p.version }).expect(409)).body).toEqual(CHANGED);
      expect(await stored(p.id)).toEqual(before);

      const left = (await depart(p.id, { expectedVersion: await version(p.id) }).expect(200)).body.version;
      expect(left).toBe(await version(p.id));
      await patch(p.id, { fullName: 'Ayrılırken Düzelen' }).expect(200);
      before = await stored(p.id);
      expect((await rehire(p.id, { expectedVersion: left }).expect(409)).body).toEqual(CHANGED);
      expect(await stored(p.id)).toEqual(before);
      const back = (await rehire(p.id, { expectedVersion: await version(p.id) }).expect(200)).body.version;
      const hired = (await employment(p.id, { hiredOn: '2025-01-05', expectedVersion: back }).expect(200)).body.version;
      expect(hired).not.toBe(back);
      expect(hired).toBe(await version(p.id));
    });

    it('ayrılmış kişinin formu sürümle gönderilirse etkinleştirme yeniden işe almadır', async () => {
      const p = await add();
      const { version: left } = (await depart(p.id).expect(200)).body;
      const res = await patch(p.id, { status: 'ACTIVE', expectedVersion: left }).expect(200);
      expect(res.body).toMatchObject({ status: 'ACTIVE', leftOn: null, version: await version(p.id) });
    });

    it('sürüm göndermeyen istemci önceki gibi çalışır; yalnız kayıtlı ayrılışı geri alamaz', async () => {
      const p = await add();
      await patch(p.id, { status: 'DISABLED' }).expect(200);
      const { expectedVersion: _none, ...old } = staleForm('');
      expect((await patch(p.id, old).expect(200)).body.status).toBe('ACTIVE');
      await depart(p.id).expect(200);
      const before = await stored(p.id);
      expect((await patch(p.id, old).expect(409)).body.code).toBe('MEMBER_DEPARTED');
      expect(await stored(p.id)).toEqual(before);
    });

    it('yetkisi olmayan kişi sürümden değişiklik öğrenemez; ileti istek dilinde döner', async () => {
      const p = await add();
      const outsider = await invite('Şube Müdürü', [{ branchId: kadikoy }], 'Kadıköy Müdürü');
      expect((await patch(p.id, { status: 'DISABLED', expectedVersion: 'eski' }, outsider).expect(403)).body.code).not.toBe('MEMBER_CHANGED');
      const res = await patch(p.id, { status: 'DISABLED', expectedVersion: 'eski' }).set('Accept-Language', 'en').expect(409);
      expect(res.body.message).toBe("This person's details changed while you were editing. Refresh the page and try again.");
      await patch(p.id, { status: 'DISABLED', expectedVersion: '' }).expect(400);
    });
  });

  describe('sürüm kilitten sonra denetlenir', () => {
    const requests: [string, string, (id: string, expectedVersion: string) => Test][] = ['kasa', 'panel'].flatMap((kind) => [
      [kind, 'düzenleme', (id: string, expectedVersion: string) => patch(id, { status: 'ACTIVE', expectedVersion })],
      [kind, 'ayrılış', (id: string, expectedVersion: string) => depart(id, { expectedVersion })],
      [kind, 'işe giriş', (id: string, expectedVersion: string) => employment(id, { shiftEnabled: false, expectedVersion })],
      [kind, 'yeniden işe alma', (id: string, expectedVersion: string) => rehire(id, { expectedVersion })],
    ]) as [string, string, (id: string, expectedVersion: string) => Test][];

    it.each(requests)('%s, %s: satır kilidi beklenirken değişen kişi üzerine yazılmaz', async (kind, name, send) => {
      const id = kind === 'kasa' ? (await add()).id : (await invite('Personel', [{ branchId: A.branchId }], 'Panel Kişi')).membershipId;
      if (name === 'yeniden işe alma') await depart(id).expect(200);
      const opened = await version(id);
      let done = false;
      let sent: Promise<Response>;
      let before: unknown;
      await holder.query('BEGIN');
      try {
        await holder.query('SELECT 1 FROM memberships WHERE id = $1 FOR UPDATE', [id]);
        sent = send(id, opened).then((r) => r);
        void sent.catch(() => undefined).then(() => { done = true; });
        for (let i = 0; ; i += 1) {
          const { rows } = await db.query("SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'");
          if (done || rows.length) break;
          if (i > 1600) throw new Error('İstek kilitte beklemedi.');
          await new Promise((r) => setTimeout(r, 25));
        }
        // Yalnız birimler değişir: üyelik satırının kendisi aynı kalır.
        await holder.query('UPDATE membership_units SET branch_id = $2 WHERE membership_id = $1', [id, kadikoy]);
        await holder.query('COMMIT');
        before = await stored(id);
      } catch (e) {
        await holder.query('ROLLBACK');
        throw e;
      }
      const res = await sent;
      expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: CHANGED });
      expect(await stored(id)).toEqual(before);
    });
  });

  describe('sürüm her ilgili değişiklikte değişir', () => {
    it('kişiyi yazan bütün işlemler: yanıttaki sürüm yeni sürümdür', async () => {
      const p = await add();
      const seen = [p.version];
      const steps: [string, () => Test][] = [
        ['ad', () => patch(p.id, { fullName: 'Yeni Ad' })],
        ['rol', () => patch(p.id, { roleId: cashierRole })],
        ['şube ekleme', () => patch(p.id, { units: [{ branchId: A.branchId }, { branchId: kadikoy }] })],
        ['şube çıkarma', () => patch(p.id, { units: [{ branchId: kadikoy }] })],
        ['işe giriş', () => employment(p.id, { hiredOn: '2025-02-01' })],
        ['mesai', () => employment(p.id, { shiftEnabled: false })],
        ['pasif', () => patch(p.id, { status: 'DISABLED' })],
        ['etkin ve başka ad', () => patch(p.id, { status: 'ACTIVE', fullName: 'Üçüncü Ad' })],
        ['ayrılış', () => depart(p.id)],
        ['yeniden işe alma', () => rehire(p.id, { hiredOn: '2026-01-05' })],
        ['ikinci ayrılış', () => depart(p.id)],
        ['etkinleştirerek işe alma', () => patch(p.id, { status: 'ACTIVE', fullName: 'Dördüncü Ad', expectedVersion: seen[seen.length - 1] })],
      ];
      for (const [name, step] of steps) {
        const { body } = await step().expect(200);
        const now = await version(p.id);
        expect({ name, returned: body.version, fresh: !seen.includes(now) }).toEqual({ name, returned: now, fresh: true });
        seen.push(now);
      }
    });

    it('panel üyesinin kendi yazdıkları: ad ve hesabını silme değiştirir, panel dili değiştirmez', async () => {
      const p = await invite('Personel', [{ branchId: A.branchId }], 'Panel Kişi');
      const first = await version(p.membershipId);
      await api(p).put('/account/languages/me').send({ language: 'en' }).expect(200);
      expect(await version(p.membershipId)).toBe(first);
      await api(p).put('/me/profile').send({ fullName: 'Evlenen Kişi' }).expect(200);
      const renamed = await version(p.membershipId);
      expect(renamed).not.toBe(first);
      await api(p).post('/me/delete').send({ password: 'parola-12345' }).expect(200);
      expect(await version(p.membershipId)).not.toBe(renamed);
      // Silinen hesap, eski formla yeniden etkinleştirilemez.
      await patch(p.membershipId, { status: 'ACTIVE', expectedVersion: renamed }).expect(409);
    });

    it('sahiplik devri iki kişinin de sürümünü değiştirir', async () => {
      const O = await signup(app, 'Devir Kafe');
      const heir = await invite('Şube Müdürü', [{ branchId: O.branchId }], 'Devralan', O);
      const versions = async () => new Map<string, string>((await api(O, O).get('/members').expect(200)).body.map((m: { id: string; version: string }) => [m.id, m.version]));
      const before = await versions();
      const newRoleId = (await api(O, O).get('/roles').expect(200)).body.find((r: { name: string }) => r.name === 'İşletme Yöneticisi').id;
      await api(O, O).post('/account/ownership-transfer').send({ membershipId: heir.membershipId, password: 'parola-12345', newRoleId }).expect(200);
      const after = await versions();
      expect(before.size).toBe(2);
      for (const [id, v] of before) expect(after.get(id)).not.toBe(v);
    });

    describe('sahiplik devri kişi değişikliğiyle yarışırsa', () => {
      const waiting = async (count: number) => {
        for (let i = 0; i < 1600; i += 1) {
          const { rows } = await db.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'");
          if (rows[0].n >= count) return;
          await new Promise((r) => setTimeout(r, 25));
        }
        throw new Error('İstek kilitte beklemedi.');
      };
      const setup = async (name: string) => {
        const O = await signup(app, name);
        const heir = await invite('Şube Müdürü', [{ branchId: O.branchId }], 'Devralan', O);
        const newRoleId = (await api(O, O).get('/roles').expect(200)).body.find((r: { name: string }) => r.name === 'İşletme Yöneticisi').id;
        const transfer = () => api(O, O).post('/account/ownership-transfer').send({ membershipId: heir.membershipId, password: 'parola-12345', newRoleId });
        const owners = async () =>
          (await db.query('SELECT m.id, m.status FROM memberships m JOIN roles r ON r.id = m.role_id WHERE m.account_id = $1 AND r.is_owner', [O.accountId])).rows;
        return { O, heir: heir.membershipId, transfer, owners };
      };
      /** Kişinin satırını tutar, istekler sıraya girince `change` ile bırakır. */
      const held = async (id: string, sends: (() => Test)[], change?: string) => {
        const sent: Promise<Response>[] = [];
        await holder.query('BEGIN');
        try {
          await holder.query('SELECT 1 FROM memberships WHERE id = $1 FOR UPDATE', [id]);
          for (const send of sends) {
            sent.push(send().then((r) => r));
            void sent.at(-1)!.catch(() => undefined);
            await waiting(sent.length);
          }
          if (change) await holder.query(change, [id]);
          await holder.query('COMMIT');
        } catch (e) {
          await holder.query('ROLLBACK');
          throw e;
        }
        return Promise.all(sent);
      };

      it('ikisi de sırayla kaydedilir, birbirini kilitlemez', async () => {
        const { O, heir, transfer, owners } = await setup('Kilit Kafe');
        const results = await held(heir, [() => api(O, O).patch(`/personnel/people/${heir}/employment`).send({ shiftEnabled: false }), transfer]);
        expect(results.map((r) => r.status)).toEqual([200, 200]);
        expect(await owners()).toEqual([{ id: heir, status: 'ACTIVE' }]);
      });

      it('o sırada ayrılışı kaydedilen kişiye sahiplik geçmez; hesap sahipsiz kalmaz', async () => {
        const { heir, transfer, owners } = await setup('Sahipsiz Kafe');
        const before = await owners();
        const [res] = await held(heir, [transfer], "UPDATE memberships SET status = 'DISABLED', left_on = '2026-02-02', leave_reason = 'RESIGNED', departed_at = now() WHERE id = $1");
        expect(res.status).toBe(400);
        expect(await owners()).toEqual(before);
      });
    });

    it('sürümü bilmeyen bir yazma da gizlenemez: her alan veritabanında tek tek değiştirilir', async () => {
      const p = await add();
      const other = (await db.query('SELECT user_id FROM memberships WHERE id = $1', [(await add()).id])).rows[0].user_id;
      const seen = [await version(p.id)];
      // Ayrılış bilgisi yalnız birlikte yazılabilir (veritabanı denetler); sonra her parçası ayrı değişir.
      const writes: [string, string, unknown][] = [
        ['rol', 'role_id = $2', cashierRole],
        ['işe giriş', 'hired_on = $2', '2025-03-03'],
        ['mesai', 'shift_enabled = $2', false],
        ['durum', 'status = $2', 'DISABLED'],
        ['ayrılış', "left_on = $2, leave_reason = 'RESIGNED', departed_at = '2026-02-02'", '2026-02-02'],
        ['ayrılış günü', 'left_on = $2', '2026-02-01'],
        ['ayrılış nedeni', 'leave_reason = $2', 'RETIRED'],
        ['ayrılış notu', 'leave_note = $2', 'not'],
        ['ayrılış kaydı', 'departed_at = $2', '2026-02-03'],
        ['kullanıcı', 'user_id = $2', await freeUser(other)],
      ];
      for (const [name, sql, value] of writes) {
        await db.query(`UPDATE memberships SET ${sql} WHERE id = $1`, [p.id, value]);
        const now = await version(p.id);
        expect({ name, fresh: !seen.includes(now) }).toEqual({ name, fresh: true });
        seen.push(now);
      }
      await db.query('DELETE FROM membership_units WHERE membership_id = $1', [p.id]);
      expect(seen).not.toContain(await version(p.id));
    });
    /** Aynı ad ve türde, üyeliği olmayan ikinci kullanıcı. */
    const freeUser = async (like: string) =>
      (
        await db.query(
          "INSERT INTO users (id, full_name, password_hash, till_account_id, updated_at) SELECT gen_random_uuid(), full_name, '!', till_account_id, now() FROM users WHERE id = $1 RETURNING id",
          [like],
        )
      ).rows[0].id as string;

    it('PIN yenilemek açık formu düşürmez', async () => {
      const p = await add();
      await api(A).put(`/pos/staff/${p.id}/pin`).send({ generate: true }).expect(200);
      await patch(p.id, { fullName: 'PIN Yenilendi', expectedVersion: p.version }).expect(200);
    });
  });

  describe('yetkilinin göremediği şube', () => {
    let hr: Person;
    let closed: string;
    const unitsOf = async (id: string) => (await db.query('SELECT branch_id FROM membership_units WHERE membership_id = $1', [id])).rows.map((r) => r.branch_id).sort();
    const flags = (rows: { branchId: string; archived: boolean; locked: boolean }[]) =>
      Object.fromEntries(rows.map((u) => [{ [A.branchId]: 'merkez', [kadikoy]: 'kadikoy', [closed]: 'kapali' }[u.branchId], [u.archived && 'archived', u.locked && 'locked'].filter(Boolean).join()]));

    beforeAll(async () => {
      closed = await newBranch('Gizli Kapanan');
      await newRole('Kişi Müdürü', [['MEMBER_MANAGE', 'ACCOUNT'], ['MEMBER_VIEW', 'ACCOUNT'], ['POS_MANAGE', 'BRANCH'], ['POS_SELL', 'BRANCH']]);
      hr = await invite('Kişi Müdürü', [{ branchId: A.branchId }], 'Kenan Kişi');
    });

    it('PIN’lerini yönetemediği açık şubeden kişi çıkarılamaz; diğer alanlar kaydedilir', async () => {
      const p = await add({ roleId: cashierRole, branchIds: [A.branchId, kadikoy] });
      const before = await stored(p.id);
      for (const units of [[{ branchId: A.branchId }], [{ branchId: A.branchId }, { branchId: closed }]]) {
        const res = await patch(p.id, { units, fullName: 'Yazılmaz' }, hr);
        expect({ status: res.status, code: res.body.code }).toEqual({ status: 403, code: 'TILL_BRANCH_FORBIDDEN' });
      }
      expect((await patch(p.id, { units: [{ branchId: A.branchId }] }, hr).expect(403)).body.message).toBe(
        'Kişinin çalıştığı şubelerden birinde PIN yönetme yetkiniz yok; kişiyi o şubeden çıkaramazsınız.',
      );
      expect(await stored(p.id)).toEqual(before);
      await patch(p.id, { fullName: 'Yalnız Ad' }, hr).expect(200);
      await patch(p.id, { fullName: 'Aynı Şubeler', units: [{ branchId: kadikoy }, { branchId: A.branchId }] }, hr).expect(200);
      expect(await unitsOf(p.id)).toEqual([A.branchId, kadikoy].sort());
      await patch(p.id, { units: [{ branchId: A.branchId }] }).expect(200);
    });

    it('kapatılmış şubeden taşınabilir; yanıt kapalı şubeyle yetkisiz şubeyi ayırır, ad sızdırmaz', async () => {
      const stuck = await add({ roleId: cashierRole, branchIds: [closed] });
      const mixed = await add({ roleId: cashierRole, branchIds: [A.branchId, kadikoy, closed] });
      await api(A).post(`/branches/${closed}/archive`).send({});
      await db.query('UPDATE branches SET archived_at = COALESCE(archived_at, now()) WHERE id = $1', [closed]);

      const expected = { merkez: '', kadikoy: 'locked', kapali: 'archived' };
      const listed = await row(mixed.id, hr);
      expect(flags(listed.units)).toEqual(expected);
      expect(flags((await card(mixed.id, hr)).units)).toEqual(expected);
      expect(flags((await patch(mixed.id, { fullName: 'Karışık' }, hr).expect(200)).body.units)).toEqual(expected);
      expect(JSON.stringify(listed)).not.toMatch(/Kadıköy|Gizli Kapanan/);
      expect(Object.keys(listed.units[0]).sort()).toEqual(['archived', 'branchId', 'businessId', 'locked']);
      expect(flags((await row(mixed.id)).units)).toEqual({ merkez: '', kadikoy: '', kapali: 'archived' });

      const moved = await patch(stuck.id, { units: [{ branchId: A.branchId }] }, hr).expect(200);
      expect(flags(moved.body.units)).toEqual({ merkez: '' });
      expect(await unitsOf(stuck.id)).toEqual([A.branchId]);
    });

    it('satış ekranı yalnız o şubede kapalıysa PIN yetkisi olan kişiyi çıkarabilir, olmayan çıkaramaz', async () => {
      const p = await add({ roleId: cashierRole, branchIds: [A.branchId, kadikoy] });
      const policy = `/modules/branches/${kadikoy}/policy`;
      await api(A).put(policy).send({ revision: 0, blocked: ['POS'] }).expect(200);
      try {
        expect(flags((await row(p.id)).units)).toEqual({ merkez: '', kadikoy: '' });
        expect(flags((await row(p.id, hr)).units)).toEqual({ merkez: '', kadikoy: 'locked' });
        await patch(p.id, { units: [{ branchId: A.branchId }] }, hr).expect(403);
        await patch(p.id, { units: [{ branchId: A.branchId }] }).expect(200);
      } finally {
        await api(A).put(policy).send({ revision: 1, blocked: [] }).expect(200);
      }
    });

    it('listede düzenlenebilir bilgisi kaydetme kuralıyla aynıdır: kişinin bütün şubeleri kapsanmalı', async () => {
      const boss = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Dar Müdür');
      const both = await add({ roleId: cashierRole, branchIds: [A.branchId, kadikoy] });
      const one = await add({ roleId: cashierRole, branchIds: [A.branchId] });
      const panel = await invite('Personel', [{ branchId: A.branchId }, { branchId: kadikoy }], 'İki Şubeli');
      for (const [id, manageable] of [[both.id, false], [one.id, true], [panel.membershipId, false]] as const) {
        expect((await row(id, boss)).manageable).toBe(manageable);
        expect((await api(boss).get(`/personnel/people/${id}`).expect(200)).body.can).toMatchObject({ manageAccount: true, editMember: manageable });
        await patch(id, { status: 'ACTIVE' }, boss).expect(manageable ? 200 : 403);
      }
      expect((await row(both.id)).manageable).toBe(true);
    });

    it('panel üyesinde şube bırakmak PIN yetkisi istemez', async () => {
      const m = await invite('Personel', [{ branchId: A.branchId }, { branchId: kadikoy }], 'İki Şubeli Panel');
      expect(flags((await row(m.membershipId, hr)).units)).toEqual({ merkez: '', kadikoy: '' });
      await patch(m.membershipId, { units: [{ branchId: A.branchId }] }, hr).expect(200);
    });
  });
});
