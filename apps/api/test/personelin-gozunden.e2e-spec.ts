/**
 * Personelin gözünden görme: kısa süreli, salt okunur; yetki bakanınkiyle
 * kesişir; kişisel alanlar kapalıdır; bakanın oturumu ya da yetkisi bitince
 * görüntüleme de biter.
 */
import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { MemberViewService } from '../src/members/member-view.service';
import { CentralBankRates } from '../src/pos/central-bank-rates';
import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(240_000);

describe('personelin gözünden görme', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let mgr: { token: string; membershipId: string };
  let lead: { token: string; membershipId: string };
  let staff: { token: string; membershipId: string };
  const roles: Record<string, string> = {};
  const kit = posKit(() => app, () => A);
  const api = (p: { token: string }) => as(app, p.token, A.accountId);
  const start = async (id: string, by: { token: string } = A) => {
    const body = (await api(by).post(`/members/${id}/view`).expect(201)).body;
    return { ...body, token: body.viewToken as string } as { token: string; viewSessionId: string; expiresAt: string };
  };
  const newRole = async (name: string, permissions: [string, string][]) =>
    (roles[name] = (await api(A).post('/roles').send({ name, permissions: permissions.map(([permission, scope]) => ({ permission, scope })) }).expect(201)).body.id);
  const audits = async (id: string) =>
    (await db.query("SELECT action, actor_user_id FROM audit_logs WHERE entity_id = $1 AND action LIKE 'member.view%' ORDER BY created_at, action DESC", [id])).rows;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Göz');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    for (const r of (await api(A).get('/roles').expect(200)).body) roles[r.name] = r.id;
    mgr = await kit.invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    lead = await kit.invite('Vardiya Sorumlusu', [{ branchId: A.branchId }], 'Veli Sorumlu');
    staff = await kit.invite('Personel', [{ branchId: A.branchId }], 'Ayşe Personel');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('panel kişinin izin ve kapsamıyla açılır; iletişim bilgisi, başka hesapları ve güvenlik ayarı söylenmez', async () => {
    const view = await start(lead.membershipId, mgr);
    const me = (await api(view).get('/me').expect(200)).body;
    expect(me).toMatchObject({ user: { fullName: 'Veli Sorumlu', email: '', phone: null }, memberView: { sessionId: view.viewSessionId, membershipId: lead.membershipId, fullName: 'Veli Sorumlu' } });
    expect(me.accounts.map((a: any) => a.id)).toEqual([A.accountId]);
    const theirs = (await api(lead).get('/me/access').expect(200)).body;
    const seen = (await api(view).get('/me/access').expect(200)).body;
    expect(seen).toMatchObject({ membershipId: lead.membershipId, role: { name: 'Vardiya Sorumlusu' }, units: theirs.units, twoFactor: { required: false } });
    const mine = (await api(mgr).get('/me/access').expect(200)).body.permissions;
    expect(Object.keys(seen.permissions).length).toBeGreaterThan(3);
    for (const p of Object.keys(seen.permissions)) {
      expect(theirs.permissions[p]).toBe(seen.permissions[p]);
      expect(mine[p]).toBeDefined();
    }
    for (const p of ['ATTENDANCE_SELF', 'LEAVE_REQUEST', 'BONUS_SELF', 'AI_USE', 'SUPPORT_CREATE']) expect(seen.permissions[p]).toBeUndefined();
    // Müdürün kendi yetkisi görüntülemeye karışmaz.
    await api(view).get('/invitations').expect(403);
  });

  it('kişide olup yöneticide olmayan izin görünmez', async () => {
    await newRole('Yalnız kişi', [['MEMBER_MANAGE', 'ACCOUNT'], ['MEMBER_VIEW', 'ACCOUNT'], ['BRANCH_VIEW', 'ACCOUNT']]);
    const narrow = await kit.invite('Yalnız kişi', [{ branchId: A.branchId }], 'Dar Yönetici');
    const seen = (await api(await start(staff.membershipId, narrow)).get('/me/access').expect(200)).body.permissions;
    expect(seen).toEqual({ BRANCH_VIEW: 'BRANCH' });
    const view = await start(staff.membershipId, narrow);
    for (const path of ['/shifts', '/tasks', '/attendance']) await api(view).get(path).query({ from: '2026-01-01', to: '2026-01-07' }).expect(403);
    // Kişinin yetkisini aşan yönetici olmayan: geniş yetkili kişi açılamaz.
    expect((await api(narrow).post(`/members/${mgr.membershipId}/view`).expect(403)).body.code).toBe('MEMBER_WIDER_RIGHTS');
  });

  it('kişinin kendi vardiyası görünür, izin ve özlük sayfaları görünmez', async () => {
    const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const next = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    for (const membershipId of [staff.membershipId, lead.membershipId]) {
      await db.query(
        `INSERT INTO shifts (id, account_id, branch_id, membership_id, starts_at, ends_at, created_by_id, updated_at)
         SELECT gen_random_uuid(), $1, $2, $3, $4::date + interval '9 hours', $4::date + interval '17 hours', $5, now()`,
        [A.accountId, A.branchId, membershipId, day, A.userId],
      );
    }
    const list = (p: { token: string }) => api(p).get('/shifts').query({ branchId: A.branchId, from: day, to: next });
    const own = (await list(staff).expect(200)).body;
    const view = await start(staff.membershipId, mgr);
    const seen = (await list(view).expect(200)).body;
    expect(JSON.stringify(own)).toContain(staff.membershipId);
    expect(JSON.stringify(seen)).toContain(staff.membershipId);
    expect(JSON.stringify(seen)).not.toContain(lead.membershipId);
    for (const path of ['/leaves/mine', '/personnel/my-file', '/notifications', '/hq-messages', '/feedback', '/announcements/my', '/ai/conversations', '/ai/connections', '/support/tickets', '/pos/me/pin', '/me/sessions', '/me/two-factor', '/overview/mobile/home', `/members/${mgr.membershipId}/sessions`, `/members/${mgr.membershipId}/phone-link`]) {
      const r = await api(view).get(path);
      expect({ path, status: r.status }).toEqual({ path, status: 403 });
    }
  });

  it('her yazma isteği 403; dışa aktarma kapalı; okurken yazan uç da hiçbir şey yazmaz', async () => {
    const view = await start(lead.membershipId);
    const before = (await db.query('SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1', [A.accountId])).rows[0].n;
    const v = api(view);
    for (const r of [
      await v.post('/tasks').send({ branchId: A.branchId, title: 'Yazılmasın' }),
      await v.patch('/members/' + staff.membershipId).send({ status: 'DISABLED' }),
      await v.delete('/members/' + staff.membershipId),
      await v.put('/pos/me/pin').send({ pin: '7391' }),
      await v.post(`/members/${staff.membershipId}/view`),
      await v.post('/auth/session/renew'),
      await v.post('/auth/logout'),
      await v.get('/stock/products/export'),
      await v.get('/members').query({ format: 'csv' }),
    ]) {
      expect([r.status, r.body.code]).toEqual([403, 'MEMBER_VIEW_READ_ONLY']);
    }
    expect((await db.query('SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1', [A.accountId])).rows[0].n).toBe(before);
    // Okurken kayıt yazan uç: kayıt oluşmaz; yazmadan açılamıyorsa istek reddedilir.
    const methods = async () => (await db.query('SELECT count(*)::int AS n FROM pos_payment_methods WHERE account_id = $1', [A.accountId])).rows[0].n;
    expect(await methods()).toBe(0);
    const chief = await kit.invite('İşletme Yöneticisi', [{ businessId: A.businessId }], 'İdil Yönetici');
    const wide = await start(chief.membershipId);
    // Hazır yöntemleri ilk okuyan açar; görüntüleme açmaz, sayfa boş listeyle gelir.
    expect((await api(wide).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods).toEqual([]);
    const get = await api(wide).get('/operational-requests').expect(403);
    expect(get.body).toMatchObject({ code: 'MEMBER_VIEW_READ_ONLY', message: 'Salt okunur görüntüleme: değişiklik yapılamaz.' });
    expect(await methods()).toBe(0);
    // Görüntüleme jetonu başka hesapta ve normal oturum yerine geçmez.
    const B = await signup(app, 'Komşu');
    await as(app, wide.token, B.accountId).get('/me/access').expect(403);
  });

  it('bütün parametresiz okuma uçları: ya açılır ya reddedilir, hiçbiri hata vermez', async () => {
    // Merkez Bankası'nın sitesi teste girmez: site yanıt vermeyince kur ucu bilerek 503 döner.
    app.get(CentralBankRates).fetch = async () => new Response('<Tarih_Date Tarih="30.12.2026"><Currency CurrencyCode="USD"><Unit>1</Unit><BanknoteBuying>40.0000</BanknoteBuying></Currency></Tarih_Date>');
    const boss = await kit.invite('İşletme Yöneticisi', [{ businessId: A.businessId }], 'Bora Yönetici');
    const view = await start(boss.membershipId);
    const stack = (app.getHttpAdapter().getInstance() as any).router?.stack ?? (app.getHttpAdapter().getInstance() as any)._router.stack;
    const paths = [...new Set(stack.filter((l: any) => l.route?.methods?.get).flatMap((l: any) => l.route.path))].filter((p): p is string => typeof p === 'string' && !p.includes(':') && !p.startsWith('/platform') && !p.includes('stream'));
    expect(paths.length).toBeGreaterThan(200);
    const failed: { path: string; status: number }[] = [];
    let opened = 0;
    const day = new Date().toISOString().slice(0, 10);
    const next = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const unit = [{}, { branchId: A.branchId }, { businessId: A.businessId }];
    const queries = [...unit, ...unit.map((u) => ({ ...u, from: day, to: next })), ...unit.map((u) => ({ ...u, date: day })), ...unit.map((u) => ({ ...u, month: day.slice(0, 7) }))];
    for (const path of paths) {
      let status = 400;
      // Uçların istediği süzgeçler farklı: kabul edilen ilkine kadar denenir.
      for (const q of queries) {
        status = (await api(view).get(path).query(q)).status;
        if (status !== 400) break;
      }
      if (status >= 500) failed.push({ path, status });
      if (status === 200) opened += 1;
    }
    expect(failed).toEqual([]);
    expect(opened).toBeGreaterThan(150);
  });

  it('yetki: kendisi, hesap sahibi, kapsam dışı, geniş yetkili, pasif ve kasa personeli açılamaz', async () => {
    const owner = (await api(A).get('/members').expect(200)).body.find((m: any) => m.role.isOwner).id;
    const branch = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Uzak' }).expect(201)).body.id;
    const far = await kit.invite('Personel', [{ branchId: branch }], 'Uzak Kişi');
    const wide = await kit.invite('İşletme Yöneticisi', [{ businessId: A.businessId }], 'Geniş Kişi');
    for (const [id, code] of [[mgr.membershipId, 'MEMBER_SELF'], [owner, 'MEMBER_OWNER'], [far.membershipId, 'MEMBER_NOT_COVERED'], [wide.membershipId, 'MEMBER_NOT_COVERED']]) {
      const r = await api(mgr).post(`/members/${id}/view`);
      expect([r.status, r.body.code]).toEqual([403, code]);
    }
    await api(staff).post(`/members/${lead.membershipId}/view`).expect(403);
    await api(A).patch('/members/' + far.membershipId).send({ status: 'DISABLED' }).expect(200);
    expect((await api(A).post(`/members/${far.membershipId}/view`).expect(409)).body.code).toBe('MEMBER_VIEW_NO_PANEL');
    const till = await api(A).post('/members/till').send({ id: randomUUID(), fullName: 'Kasa Kişi', roleId: roles['Personel'], branchIds: [A.branchId], shiftEnabled: true }).expect(201);
    expect((await api(A).post(`/members/${till.body.member.id}/view`).expect(409)).body.code).toBe('MEMBER_VIEW_NO_PANEL');
  });

  it('başlama ve bitiş kaydolur; bitince, süre dolunca, yenisi açılınca, oturum kapanınca ve yetki kalkınca jeton ölür', async () => {
    const dead = async (v: { token: string }) => {
      const r = await api(v).get('/me/access');
      expect([r.status, r.body.code]).toEqual([401, 'MEMBER_VIEW_ENDED']);
    };
    const p = await kit.invite('Personel', [{ branchId: A.branchId }], 'Kayıtlı Kişi');
    const v1 = await start(p.membershipId);
    await as(app, v1.token, A.accountId).post('/member-view/end').expect(200);
    await dead(v1);
    expect(await audits(p.membershipId)).toEqual([{ action: 'member.view_started', actor_user_id: A.userId }, { action: 'member.view_ended', actor_user_id: A.userId }]);
    await api(A).post('/member-view/end').expect(403);

    const v2 = await start(p.membershipId);
    const v3 = await start(p.membershipId);
    await dead(v2);
    await api(v3).get('/me/access').expect(200);
    const service = app.get(MemberViewService);
    service.now = () => new Date(Date.now() + 16 * 60_000);
    await dead(v3);
    service.now = () => new Date();

    // Bakanın oturumu bu hesapta kapatılınca.
    const other = await kit.invite('Şube Müdürü', [{ branchId: A.branchId }], 'İkinci Müdür');
    const v4 = await start(p.membershipId, other);
    await api(v4).get('/me/access').expect(200);
    await api(A).post(`/members/${other.membershipId}/sessions/close-all`).expect(200);
    await dead(v4);

    // Bakanın yetkisi kalkınca; kişi pasife alınınca.
    const third = await kit.invite('Şube Müdürü', [{ branchId: A.branchId }], 'Üçüncü Müdür');
    const v5 = await start(p.membershipId, third);
    await api(A).patch('/members/' + third.membershipId).send({ roleId: roles['Personel'] }).expect(200);
    await dead(v5);
    const v6 = await start(p.membershipId);
    await api(A).patch('/members/' + p.membershipId).send({ status: 'DISABLED' }).expect(200);
    await dead(v6);
  });

  it('kişinin kendi hakkında göremediği özlük kaydı ve düzeltme isteği görüntülemeyle de açılmaz: ne bakanınki ne görülenin', async () => {
    const file: [string, string][] = [['MEMBER_VIEW', 'ACCOUNT'], ['PERSONNEL_VIEW', 'ACCOUNT']];
    await newRole('Özlük Yöneticisi', [['MEMBER_MANAGE', 'ACCOUNT'], ...file]);
    await newRole('Özlük Gören', file);
    const viewer = await kit.invite('Özlük Yöneticisi', [{ branchId: A.branchId }], 'Vedat Yönetici');
    const viewed = await kit.invite('Özlük Gören', [{ branchId: A.branchId }], 'Gül Gören');
    const other = await kit.invite('Personel', [{ branchId: A.branchId }], 'Olcay Başka');
    const records = (id: string) => `/personnel/people/${id}/records`;
    const changeOf = new Map<string, string>();
    for (const p of [viewer, viewed, other]) {
      await api(A).post(records(p.membershipId)).send({ kind: 'WARNING', occurredOn: '2026-01-05', title: 'Gizli kayıt', body: 'Ayrıntı', visibleToMember: false }).expect(201);
      await api(p).post('/personnel/my-file/changes').send({ city: 'İzmir' }).expect(200);
      changeOf.set(p.membershipId, (await db.query('SELECT id FROM member_profile_changes WHERE membership_id = $1', [p.membershipId])).rows[0].id);
    }
    const listed = async (by: { token: string }) => (await api(by).get('/personnel/change-requests').expect(200)).body.changes.map((c: any) => c.person.id).sort();
    const change = (id: string) => `/personnel/change-requests/${changeOf.get(id)}`;
    const own = [viewer.membershipId, viewed.membershipId];
    for (const [by, hidden] of [[viewer, own.slice(0, 1)], [await start(viewed.membershipId, viewer), own], [await start(viewed.membershipId), own.slice(1)]] as const) {
      for (const id of [...own, other.membershipId]) {
        const hides = hidden.includes(id);
        expect([id, (await api(by).get(records(id))).status]).toEqual([id, hides ? 403 : 200]);
        expect([id, (await api(by).get(change(id))).status]).toEqual([id, hides ? 404 : 200]);
        const card = (await api(by).get(`/personnel/people/${id}`).expect(200)).body;
        expect([id, card.can.recordsView]).toEqual([id, !hides]);
      }
      expect(await listed(by)).toEqual([...own, other.membershipId].filter((id) => !hidden.includes(id)).sort());
    }
  });

  it('aynı anda gelen başlatmalarda da yönetici bir kişiyi görür; ötekiler bitmiş ve kaydolmuştur', async () => {
    const lone = await kit.invite('Şube Müdürü', [{ branchId: A.branchId }], 'Tek Müdür');
    for (let round = 0; round < 3; round += 1) {
      const views = await Promise.all([lead, staff, lead, staff].map((p) => start(p.membershipId, lone)));
      const alive = await Promise.all(views.map(async (v) => (await api(v).get('/me/access')).status));
      expect(alive.filter((s) => s === 200)).toHaveLength(1);
      const ended = (await db.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'member.view_ended' AND meta->>'sessionId' = ANY($1)", [views.map((v) => v.viewSessionId)])).rows[0].n;
      expect(ended).toBe(3);
    }
  });

  it('birden çok hesapta üye olan kişide yalnız bu hesap görünür', async () => {
    const B = await signup(app, 'İkinci Hesap');
    const email = (await db.query('SELECT u.email FROM users u JOIN memberships m ON m.user_id = u.id WHERE m.id = $1', [staff.membershipId])).rows[0].email;
    const roleId = (await as(app, B.token, B.accountId).get('/roles').expect(200)).body.find((r: any) => r.name === 'Personel').id;
    const inv = await as(app, B.token, B.accountId).post('/invitations').send({ email, roleId, units: [{ branchId: B.branchId }] }).expect(201);
    await request(app.getHttpServer()).post('/invitations/accept').set('Authorization', `Bearer ${staff.token}`).send({ token: inv.body.token }).expect(200);
    const view = await start(staff.membershipId);
    const me = await api(view).get('/me').expect(200);
    expect(me.body.accounts.map((a: any) => a.id)).toEqual([A.accountId]);
    expect(JSON.stringify(me.body)).not.toContain(B.accountId);
  });
});
