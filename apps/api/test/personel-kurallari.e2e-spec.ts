/**
 * Personel yetki kuralları: kimse kendininkinden geniş yetkili birinin PIN'ini
 * yönetemez ve davet bağlantısını alamaz; işten çıkış ve yeniden işe alma
 * kişinin bütün açık şubelerini kapsamayı ister; ayrılış denetimi kapsam
 * dışındaki şubenin bilgisini vermez; ayrılış eski ekrandan geri alınmaz;
 * hazır metinler istek dilinde döner.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

describe('personel yetki kuralları', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let kadikoy: string;
  let device: string;
  let ownerId: string;
  let mudur: Person;
  let ikili: Person;
  const roles: Record<string, string> = {};
  const { api, invite, pairedTerminal, terminal, login } = posKit(() => app, () => A);

  type Who = { token: string };
  const newRole = async (name: string, permissions: [string, string][]) =>
    (await api(A).post('/roles').send({ name, description: 'Kendi rolümüz', permissions: permissions.map(([permission, scope]) => ({ permission, scope })) }).expect(201)).body.id as string;
  const putPin = (id: string, by: Who = A) => api(by).put(`/pos/staff/${id}/pin`).send({ generate: true });
  const status = async (id: string, by: Who) => (await api(by).get(`/pos/staff/${id}/pin-status`).expect(200)).body;
  const listed = async (id: string, by: Who, branchId = A.branchId) => (await api(by).get(`/pos/staff?branchId=${branchId}`).expect(200)).body.find((p: { membershipId: string }) => p.membershipId === id);
  const pinRow = async (id: string) => (await db.query('SELECT pin_hash, temporary FROM pos_staff_pins WHERE membership_id = $1', [id])).rows[0];
  const member = async (id: string) => (await db.query('SELECT status, left_on::text, leave_reason FROM memberships WHERE id = $1', [id])).rows[0];
  const patch = (id: string, body: object, by: Who = A) => api(by).patch(`/members/${id}`).send(body);
  const today = () => new Date().toISOString().slice(0, 10);
  const depart = (id: string, by: Who = A) => api(by).post(`/personnel/people/${id}/departure`).send({ leftOn: today(), reason: 'RESIGNED' });
  const rehire = (id: string, by: Who = A) => api(by).post(`/personnel/people/${id}/rehire`).send({});
  const newBranch = async (name: string) => (await api(A).post('/branches').send({ businessId: A.businessId, name }).expect(201)).body.id as string;
  const till = async (branchIds: string[], by: Who = A) => {
    const { body } = await api(by).post('/members/till').send({ id: randomUUID(), fullName: 'Kasa Kişisi', roleId: roles['Personel'], branchIds }).expect(201);
    return { membershipId: body.member.id as string, pin: body.pin as string };
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kural Kafe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    for (const r of (await api(A).get('/roles').expect(200)).body) roles[r.name] = r.id;
    ownerId = (await api(A).get('/members').expect(200)).body[0].id;
    kadikoy = await newBranch('Kadıköy');
    device = (await pairedTerminal(A, A.branchId)).deviceToken;
    mudur = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Merkez Müdürü');
    ikili = await invite('Şube Müdürü', [{ branchId: A.branchId }, { branchId: kadikoy }], 'İki Şube Müdürü');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  describe('PIN', () => {
    it('şube müdürü ekibinin PIN’ini verir, yeniler, kaldırır; listede ve kartta yetkili görünür', async () => {
      const team: Record<string, string> = {
        garson: (await invite('Personel', [{ branchId: A.branchId }], 'Garson')).membershipId,
        'iki şubeli kasiyer': (await invite('Personel', [{ branchId: A.branchId }, { branchId: kadikoy }], 'Kasiyer')).membershipId,
        'vardiya sorumlusu': (await invite('Vardiya Sorumlusu', [{ branchId: A.branchId }], 'Sorumlu')).membershipId,
        'aynı şubenin müdürü': (await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Yardımcı Müdür')).membershipId,
        'kasa personeli': (await till([A.branchId], mudur)).membershipId,
        kendisi: mudur.membershipId,
      };
      for (const [name, id] of Object.entries(team)) {
        const res = await putPin(id, mudur);
        expect({ name, status: res.status, pin: res.body.pin }).toEqual({ name, status: 200, pin: expect.stringMatching(/^\d{6}$/) });
        await terminal(device).post('/pos/session').send({ membershipId: id, pin: res.body.pin }).expect(200);
        expect({ name, list: (await listed(id, mudur)).canManage, card: await status(id, mudur) }).toMatchObject({ name, list: true, card: { canManage: true, hasPin: true } });
        await api(mudur).delete(`/pos/staff/${id}/pin`).expect(200);
      }
    });

    it('daha geniş yetkili kişinin PIN’i belirlenemez, üretilemez, kaldırılamaz ve durumu görünmez', async () => {
      const special = await invite('Personel', [{ branchId: A.branchId }], 'İstisnalı');
      await api(A).put(`/members/${special.membershipId}/permission-overrides/POS_VOID`).send({ effect: 'GRANT', scope: 'BUSINESS' }).expect(200);
      const wider: Record<string, string> = {
        'hesap sahibi': ownerId,
        'işletme yöneticisi': (await invite('İşletme Yöneticisi', [{ businessId: A.businessId }], 'İşletmeci')).membershipId,
        'iki şubenin müdürü': ikili.membershipId,
        'ek izinli personel': special.membershipId,
      };
      for (const [name, id] of Object.entries(wider)) {
        const own = (await putPin(id).expect(200)).body.pin as string;
        const before = await pinRow(id);
        const refused = { statusCode: 403, code: 'POS_PIN_WIDER_RIGHTS', message: "Bu kişinin yetkileri sizinkinden geniş. PIN'ini kendisi ya da daha yetkili bir yönetici belirleyebilir." };
        for (const res of [await putPin(id, mudur), await api(mudur).put(`/pos/staff/${id}/pin`).send({ pin: '482915' }), await api(mudur).delete(`/pos/staff/${id}/pin`)]) {
          expect({ name, status: res.status, body: res.body }).toEqual({ name, status: 403, body: refused });
        }
        expect(await pinRow(id)).toEqual(before);
        expect((await listed(id, mudur)).canManage).toBe(false);
        expect(await status(id, mudur)).toMatchObject({ eligible: true, canManage: false, hasPin: null });
        await terminal(device).post('/pos/session').send({ membershipId: id, pin: own }).expect(200);
      }
      const de = await putPin(ownerId, mudur).set('Accept-Language', 'de').expect(403);
      expect(de.body.message).toMatch(/^Diese Person hat weitergehende Rechte als Sie/);
      // Geniş yetkili müdür dar yetkiliyi yönetir; kişi kendi PIN'ini her zaman belirler.
      await putPin(mudur.membershipId, ikili).expect(200);
      await api(ikili).put('/pos/me/pin').send({ pin: '715283' }).expect(200);
      expect((await listed(ownerId, A)).canManage).toBe(true);
    });

    it('PIN verilirken rolü yükseltilen kişi yeni yetkisine göre denetlenir', async () => {
      const p = await invite('Personel', [{ branchId: A.branchId }], 'Yükselen');
      const holder = new Client({ connectionString: testEnv().ownerUrl });
      await holder.connect();
      try {
        await holder.query('BEGIN');
        await holder.query("SELECT pg_advisory_xact_lock(hashtextextended('pos-pin:' || $1, 0))", [A.accountId.toLowerCase()]);
        const sent = putPin(p.membershipId, mudur).then((r) => r);
        for (let i = 0; i < 160; i += 1) {
          const { rows } = await db.query("SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'advisory'");
          if (rows.length) break;
          await new Promise((r) => setTimeout(r, 25));
        }
        await holder.query('UPDATE memberships SET role_id = $2 WHERE id = $1', [p.membershipId, roles['İşletme Yöneticisi']]);
        await holder.query('COMMIT');
        expect((await sent).status).toBe(403);
        expect(await pinRow(p.membershipId)).toBeUndefined();
      } finally {
        await holder.end();
      }
    });

    it('davet: müdür kendi veremediği rolün bağlantısını yeniden göndererek alamaz', async () => {
      const send = async (role: string) => (await api(A).post('/invitations').send({ email: uniqueEmail('davet'), roleId: roles[role], units: [{ branchId: A.branchId }] }).expect(201)).body.id as string;
      const [wide, narrow] = [await send('İşletme Yöneticisi'), await send('Personel')];
      await db.query("UPDATE invitations SET created_at = now() - interval '1 hour', last_sent_at = now() - interval '1 hour' WHERE id = ANY($1::uuid[])", [[wide, narrow]]);
      const res = await api(mudur).post(`/invitations/${wide}/resend`).expect(403);
      expect(res.body.token).toBeUndefined();
      expect((await api(mudur).post(`/invitations/${narrow}/resend`)).body.token).toEqual(expect.any(String));
      expect((await api(A).post(`/invitations/${wide}/resend`)).body.token).toEqual(expect.any(String));
    });

    it('sahiplik devri: yöneticinin verdiği PIN kaldırılır, kişinin kendi belirlediği durur', async () => {
      const heirs = async (setsOwn: boolean) => {
        const O = await signup(app, 'Devir Kafe');
        await api(O, O).put('/modules/POS').send({ enabled: true }).expect(200);
        const heir = await invite('Şube Müdürü', [{ branchId: O.branchId }], 'Devralan', O);
        await api(O, O).put(`/pos/staff/${heir.membershipId}/pin`).send({ pin: '482916' }).expect(200);
        if (setsOwn) await api(heir, O).put('/pos/me/pin').send({ pin: '593027' }).expect(200);
        const newRoleId = (await api(O, O).get('/roles').expect(200)).body.find((r: { name: string }) => r.name === 'Şube Müdürü').id;
        const { body } = await api(O, O).post('/account/ownership-transfer').send({ membershipId: heir.membershipId, password: 'parola-12345', newRoleId }).expect(200);
        return { pinRemoved: body.pinRemoved, hasPin: !!(await pinRow(heir.membershipId)) };
      };
      expect(await heirs(false)).toEqual({ pinRemoved: true, hasPin: false });
      expect(await heirs(true)).toEqual({ pinRemoved: false, hasPin: true });
    });

    it('rolü Hesap Sahibi yapılan kişide de aynı kural; işaretsiz eski PIN’de verenin adına bakılır', async () => {
      const B = await signup(app, 'Ortak Kafe');
      await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
      const ownerRole = (await api(B, B).get('/roles').expect(200)).body.find((r: { isOwner: boolean }) => r.isOwner).id;
      const partner = async (name: string, prepare: (p: Person) => Promise<unknown>) => {
        const p = await invite('Şube Müdürü', [{ branchId: B.branchId }], name, B);
        await prepare(p);
        const { body } = await api(B, B).patch(`/members/${p.membershipId}`).send({ roleId: ownerRole }).expect(200);
        return { pinRemoved: body.pinRemoved, hasPin: !!(await pinRow(p.membershipId)) };
      };
      const given = (p: Person) => api(B, B).put(`/pos/staff/${p.membershipId}/pin`).send({ generate: true }).expect(200);
      expect(await partner('Verilen Ortak', given)).toEqual({ pinRemoved: true, hasPin: false });
      expect(
        await partner('Eski Ortak', async (p) => {
          await given(p);
          await db.query('UPDATE pos_staff_pins SET temporary = false WHERE membership_id = $1', [p.membershipId]);
        }),
      ).toEqual({ pinRemoved: true, hasPin: false });
      expect(await partner('Kendi Ortak', (p) => api(p, B).put('/pos/me/pin').send({ pin: '593028' }).expect(200))).toEqual({ hasPin: true });
      expect(await partner('Pinsiz Ortak', async () => undefined)).toEqual({ hasPin: false });
      // Adı PIN'i verenle aynı olan kişi: işaretli PIN yine kaldırılır.
      expect(await partner('Hesap Sahibi', given)).toEqual({ pinRemoved: true, hasPin: false });
      // Zaten hesap sahibi olanın formu aynı rolle kaydedilince PIN'i durur.
      const p = await invite('Şube Müdürü', [{ branchId: B.branchId }], 'Eski Sahip', B);
      const save = () => api(B, B).patch(`/members/${p.membershipId}`).send({ roleId: ownerRole }).expect(200);
      await save();
      await given(p);
      expect((await save()).body.pinRemoved).toBeUndefined();
      expect(await pinRow(p.membershipId)).toMatchObject({ temporary: true });
    });

    it('hesap sahibi yapılırken önce PIN kilidi alınır, kişi satırı beklerken kilitli kalmaz', async () => {
      const C = await signup(app, 'Kilit Kafe');
      const ownerRole = (await api(C, C).get('/roles').expect(200)).body.find((r: { isOwner: boolean }) => r.isOwner).id;
      const p = await invite('Şube Müdürü', [{ branchId: C.branchId }], 'Beklenen', C);
      const holder = new Client({ connectionString: testEnv().ownerUrl });
      await holder.connect();
      try {
        await holder.query('BEGIN');
        await holder.query("SELECT pg_advisory_xact_lock(hashtextextended('pos-pin:' || $1, 0))", [C.accountId.toLowerCase()]);
        const sent = api(C, C).patch(`/members/${p.membershipId}`).send({ roleId: ownerRole }).then((r) => r);
        let waiting = false;
        for (let i = 0; i < 160 && !waiting; i += 1) {
          await new Promise((r) => setTimeout(r, 25));
          waiting = (await db.query("SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'advisory'")).rows.length > 0;
        }
        expect(waiting).toBe(true);
        await holder.query('SELECT id FROM memberships WHERE id = $1 FOR UPDATE NOWAIT', [p.membershipId]);
        await holder.query('COMMIT');
        expect((await sent).status).toBe(200);
      } finally {
        await holder.end();
      }
    });
  });

  describe('işten çıkış ve yeniden işe alma', () => {
    it('kişinin şubelerinden yalnız birini yöneten kaydedemez; bütün şubelerini ya da hesabı kapsayan kaydeder', async () => {
      const ik = await newRole('İnsan Kaynakları', [['MEMBER_VIEW', 'ACCOUNT'], ['MEMBER_MANAGE', 'ACCOUNT'], ['PERSONNEL_VIEW', 'ACCOUNT']]);
      expect(ik).toBeTruthy();
      const hr = await invite('İnsan Kaynakları', [{ branchId: kadikoy }], 'İK');
      const can = async (id: string, by: Who) => (await api(by).get(`/personnel/people/${id}`).expect(200)).body.can;
      const people = [(await till([A.branchId, kadikoy])).membershipId, (await invite('Personel', [{ businessId: A.businessId }], 'İşletme Geneli')).membershipId];
      for (const id of people) {
        // Aynı kural pasife almada da geçerlidir.
        await patch(id, { status: 'DISABLED' }, mudur).expect(403);
        const no = await depart(id, mudur).expect(403);
        expect(no.body.message).toBe('Bu kişi yetkiniz dışındaki bir şubede de çalışıyor. Bu işlemi bütün şubelerini yöneten biri yapabilir.');
        expect(await member(id)).toEqual({ status: 'ACTIVE', left_on: null, leave_reason: null });
        expect(await can(id, mudur)).toMatchObject({ manageAccount: true, depart: false });
        expect((await can(id, hr)).depart).toBe(true);
        await depart(id, hr).expect(200);
        await rehire(id, mudur).expect(403);
        expect((await member(id)).status).toBe('DISABLED');
        await rehire(id, hr).expect(200);
      }
      expect((await can(people[0], ikili)).depart).toBe(true);
      await depart(people[0], ikili).expect(200);
      await rehire(people[0], ikili).expect(200);
      await depart(people[1], ikili).expect(403);
    });

    it('kapatılmış şubeye bakılmaz; tek açık şubesini yöneten müdür kaydeder', async () => {
      const eski = await newBranch('Kapanacak');
      const p = await till([A.branchId, eski]);
      await depart(p.membershipId, mudur).expect(403);
      await db.query('UPDATE branches SET archived_at = now() WHERE id = $1', [eski]);
      await depart(p.membershipId, mudur).expect(200);
      await rehire(p.membershipId, mudur).expect(200);
    });

    it('ayrılış denetimi kapsam dışındaki kasanın ve mesainin yalnız varlığını söyler', async () => {
      const p = await till([A.branchId, kadikoy]);
      const url = `/personnel/people/${p.membershipId}/departure-check`;
      const uzak = await pairedTerminal(A, kadikoy, 'Gizli Kasa Adı');
      await login(uzak.deviceToken, p.membershipId, p.pin);
      await db.query("UPDATE pos_drawer_sessions SET opened_at = '2026-12-20 06:11:00' WHERE cashier_id = $1", [p.membershipId]);
      await db.query("INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, '2026-12-21 07:58:00', now())", [A.accountId, kadikoy, p.membershipId]);

      const start = Date.now();
      const { body, text } = await api(mudur).get(url).expect(200);
      expect(body).toEqual({
        openAttendance: { branchName: 'Başka bir şube', elsewhere: true, clockInAt: expect.any(String) },
        openDrawers: [{ branchName: 'Başka bir şube', terminalName: 'Kasa', elsewhere: true, openedAt: expect.any(String) }],
        openTickets: 0,
        openTicketsElsewhere: false,
        openCourierShifts: [],
        hasPin: true,
      });
      for (const secret of ['Gizli Kasa Adı', 'Kadıköy', '2026-12-20', '2026-12-21T07:58', kadikoy, uzak.id]) expect(text).not.toContain(secret);
      // Ekran geçerli bir tarih bekler: denetimin yapıldığı an döner.
      for (const at of [body.openAttendance.clockInAt, body.openDrawers[0].openedAt]) expect(Date.parse(at)).toBeGreaterThanOrEqual(start - 1000);
      expect((await api(mudur).get(url).set('Accept-Language', 'en').expect(200)).body.openDrawers).toMatchObject([{ branchName: 'Another branch', terminalName: 'Register' }]);

      // Kendi şubesindeki kasa adıyla gelir, uzaktaki ayrı satırda kalır.
      await login(device, p.membershipId, p.pin);
      const mixed = (await api(mudur).get(url).expect(200)).body.openDrawers;
      expect(mixed).toEqual([{ branchName: 'Merkez', terminalName: 'Kasa 1', openedAt: expect.any(String) }, expect.objectContaining({ elsewhere: true })]);
      // Bütün şubelerini kapsayan her şeyi görür.
      const all = (await api(ikili).get(url).expect(200)).body;
      expect(all.openAttendance).toEqual({ branchName: 'Kadıköy', clockInAt: '2026-12-21T07:58:00.000Z' });
      expect(all.openDrawers[0]).toEqual({ branchName: 'Kadıköy', terminalName: 'Gizli Kasa Adı', openedAt: '2026-12-20T06:11:00.000Z' });
    });
  });

  describe('ayrılmış kişiyi etkinleştirme', () => {
    it('sürüm göndermeyen ekran ayrılışı silemez; yeniden işe almaya yönlendirilir', async () => {
      const p = await till([A.branchId]);
      await depart(p.membershipId).expect(200);
      const before = await member(p.membershipId);
      for (const body of [{ status: 'ACTIVE' }, { status: 'ACTIVE', fullName: 'Başka Ad', expectedVersion: null }]) {
        const res = await patch(p.membershipId, body).expect(409);
        expect(res.body).toEqual({ statusCode: 409, code: 'MEMBER_DEPARTED', message: 'Bu kişinin işten ayrılışı kayıtlı. Yeniden çalışacaksa kişi kartından yeniden işe alın.' });
      }
      expect((await patch(p.membershipId, { status: 'ACTIVE' }).set('Accept-Language', 'fr').expect(409)).body.message).toMatch(/^Le départ de cette personne est enregistré/);
      expect(await member(p.membershipId)).toEqual(before);
      // Durum göndermeyen kayıt ayrılışa dokunmaz; yeniden işe alma çalışır.
      await patch(p.membershipId, { fullName: 'Düzelen Ad' }).expect(200);
      expect(await member(p.membershipId)).toEqual(before);
      await rehire(p.membershipId).expect(200);
    });

    it('ayrılmamış kişi için eski ekran önceki gibi çalışır', async () => {
      const p = await till([A.branchId]);
      await patch(p.membershipId, { status: 'ACTIVE', fullName: 'Yeni Ad' }).expect(200);
      await patch(p.membershipId, { status: 'DISABLED' }).expect(200);
      await patch(p.membershipId, { status: 'ACTIVE' }).expect(200);
      expect((await member(p.membershipId)).status).toBe('ACTIVE');
    });
  });

  describe('hazır metinlerin dili', () => {
    const options = async (lang: string) => (await api(A).get('/members/till/options').set('Accept-Language', lang).expect(200)).body.roles as { name: string; description: string | null; blockedPermissions: { permission: string; label: string }[] }[];

    it('hazır rolün açıklaması ve engelleyen izinler istek dilinde, işletmenin metni olduğu gibi', async () => {
      await newRole('Bizim Rol', [['POS_SELL', 'BRANCH']]);
      const seen = new Set<string>();
      for (const lang of ['tr', 'en', 'de', 'fr', 'es', 'ru', 'ar']) {
        const list = await options(lang);
        const lead = list.find((r) => r.name === 'Vardiya Sorumlusu')!;
        seen.add(`${lead.description} / ${lead.blockedPermissions.find((p) => p.permission === 'TASK_MANAGE')!.label}`);
        expect(list.find((r) => r.name === 'Bizim Rol')!.description).toBe('Kendi rolümüz');
        expect((await api(A).get('/roles').set('Accept-Language', lang).expect(200)).body.find((r: { name: string }) => r.name === 'Vardiya Sorumlusu').description).toBe(lead.description);
      }
      expect(seen.size).toBe(7);
      expect([...seen].slice(0, 2)).toEqual([
        'Şubedeki vardiyayı ve görevleri takip eder. / Görev ve kontrol listesi yönet',
        'Follows the shift and the tasks at the branch. / Manage tasks and checklists',
      ]);
    });

    it('ret yanıtındaki izin adları da istek dilindedir', async () => {
      const res = await api(A).post('/members/till').set('Accept-Language', 'es').send({ id: randomUUID(), fullName: 'Olmaz Kişi', roleId: roles['Vardiya Sorumlusu'], branchIds: [A.branchId] }).expect(400);
      expect(res.body.blockedPermissions).toContainEqual({ permission: 'TASK_MANAGE', scope: 'BRANCH', label: 'Gestionar tareas y listas de control' });
    });

    it('başka dildeki rol formundan kaydetmek hazır açıklamayı o dile çevirmez', async () => {
      const id = roles['Denetçi'];
      const stored = async () => (await db.query('SELECT description FROM roles WHERE id = $1', [id])).rows[0].description;
      const before = await stored();
      const shown = (await api(A).get('/roles').set('Accept-Language', 'ru').expect(200)).body.find((r: { id: string }) => r.id === id).description;
      expect(shown).not.toBe(before);
      expect((await api(A).patch(`/roles/${id}`).set('Accept-Language', 'ru').send({ description: shown }).expect(200)).body.description).toBe(shown);
      expect(await stored()).toBe(before);
      await api(A).patch(`/roles/${id}`).set('Accept-Language', 'ru').send({ description: 'Bizim denetçimiz' }).expect(200);
      expect(await stored()).toBe('Bizim denetçimiz');
      expect((await api(A).get('/roles').set('Accept-Language', 'ru').expect(200)).body.find((r: { id: string }) => r.id === id).description).toBe('Bizim denetçimiz');
    });
  });
});
