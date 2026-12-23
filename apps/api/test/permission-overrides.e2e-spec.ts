/**
 * 54. aşama: kişiye özel izin istisnaları. Yetki yükseltme koruması,
 * hassas izin onayı, bitiş tarihi, modül kapısı ve hesaplar arası ayrım.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

interface Person {
  token: string;
  membershipId: string;
}

describe('Kişiye özel izin istisnaları', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let staff: Person;
  let bizMgr: Person;
  let roleAdmin: Person;
  const api = (p: { token: string }, account: SignedUp = A) => as(app, p.token, account.accountId);

  async function invite(roleRef: { name?: string; id?: string }, units: object[], name: string, owner: SignedUp = A): Promise<Person> {
    let roleId = roleRef.id;
    if (!roleId) {
      const roles = await api(owner, owner).get('/roles').expect(200);
      roleId = roles.body.find((r: any) => r.name === roleRef.name).id;
    }
    const inv = await api(owner, owner).post('/invitations').send({ email: uniqueEmail('istisna'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'İstisna Kafe');
    B = await signup(app, 'Başka Kafe');
    staff = await invite({ name: 'Personel' }, [{ branchId: A.branchId }], 'Ayşe Personel');
    bizMgr = await invite({ name: 'İşletme Yöneticisi' }, [{ businessId: A.businessId }], 'Yönetici Kişi');
    const role = await api(A)
      .post('/roles')
      .send({
        name: 'Yetki Sorumlusu',
        permissions: [
          { permission: 'ROLE_VIEW', scope: 'ACCOUNT' },
          { permission: 'ROLE_MANAGE', scope: 'ACCOUNT' },
          { permission: 'MEMBER_VIEW', scope: 'ACCOUNT' },
          { permission: 'MEMBER_MANAGE', scope: 'ACCOUNT' },
          { permission: 'REPORT_VIEW', scope: 'BRANCH' },
        ],
      })
      .expect(201);
    roleAdmin = await invite({ id: role.body.id }, [{ businessId: A.businessId }], 'Yetki Kişi');
  });
  afterAll(() => app.close());

  it('sahip personele rapor izni verir; /me/access yansır; kaldırınca geri gider', async () => {
    await api(staff).get('/reports/punctuality').expect(403);
    const put = await api(A).put(`/members/${staff.membershipId}/permission-overrides/REPORT_VIEW`).send({ effect: 'GRANT', scope: 'BRANCH', note: 'Gece vardiyası raporu' }).expect(200);
    expect(put.body).toMatchObject({ permission: 'REPORT_VIEW', effect: 'GRANT', scope: 'BRANCH', label: expect.any(String) });
    const me = await api(staff).get('/me/access').expect(200);
    expect(me.body.permissions.REPORT_VIEW).toBe('BRANCH');
    expect(me.body.overrides).toEqual({ REPORT_VIEW: 'GRANT' });

    const card = await api(A).get(`/members/${staff.membershipId}/permission-overrides`).expect(200);
    expect(card.body.effectivePermissions.REPORT_VIEW).toBe('BRANCH');
    expect(card.body.rolePermissions.REPORT_VIEW).toBeUndefined();
    expect(card.body.canManage).toBe(true);
    const all = await api(A).get('/permission-overrides').expect(200);
    expect(all.body).toEqual(expect.arrayContaining([expect.objectContaining({ membershipId: staff.membershipId, permission: 'REPORT_VIEW' })]));

    await api(A).delete(`/members/${staff.membershipId}/permission-overrides/REPORT_VIEW`).expect(200);
    expect((await api(staff).get('/me/access').expect(200)).body.permissions.REPORT_VIEW).toBeUndefined();
    await api(A).delete(`/members/${staff.membershipId}/permission-overrides/REPORT_VIEW`).expect(404);

    const log = await api(A).get('/account/audit-logs?limit=10').expect(200);
    expect(log.body.items.map((i: any) => i.action)).toEqual(expect.arrayContaining(['member.permission_override_set', 'member.permission_override_removed']));
  });

  it('rolündeki izin geri alınır (REVOKE); rolde olmayanı geri almak anlamsız', async () => {
    const before = await api(staff).get('/me/access').expect(200);
    const roleHas = Object.keys(before.body.permissions).find((k) => k !== 'ATTENDANCE_SELF' && k !== 'LEAVE_REQUEST' && k !== 'COUNT_SUBMIT' && k !== 'BONUS_SELF');
    expect(roleHas).toBeTruthy();
    await api(A).put(`/members/${staff.membershipId}/permission-overrides/${roleHas}`).send({ effect: 'REVOKE' }).expect(200);
    expect((await api(staff).get('/me/access').expect(200)).body.permissions[roleHas!]).toBeUndefined();
    await api(A).put(`/members/${staff.membershipId}/permission-overrides/FINANCE_MANAGE`).send({ effect: 'REVOKE' }).expect(400);
    await api(A).delete(`/members/${staff.membershipId}/permission-overrides/${roleHas}`).expect(200);
  });

  it('kurallar: kendisi-kapsamlı izin, rolde zaten olan, geçersiz kapsam, geçmiş tarih, sahip hedefi', async () => {
    await api(A).put(`/members/${staff.membershipId}/permission-overrides/ATTENDANCE_SELF`).send({ effect: 'REVOKE' }).expect(400);
    await api(A).put(`/members/${staff.membershipId}/permission-overrides/YOK_BOYLE`).send({ effect: 'GRANT', scope: 'BRANCH' }).expect(400);
    await api(A).put(`/members/${staff.membershipId}/permission-overrides/ROLE_MANAGE`).send({ effect: 'GRANT', scope: 'BRANCH' }).expect(400);
    await api(A).put(`/members/${staff.membershipId}/permission-overrides/REPORT_VIEW`).send({ effect: 'GRANT' }).expect(400);
    await api(A)
      .put(`/members/${staff.membershipId}/permission-overrides/REPORT_VIEW`)
      .send({ effect: 'GRANT', scope: 'BRANCH', expiresAt: '2020-01-01T00:00:00Z' })
      .expect(400);
    const ownerMid = (await api(A).get('/me/access').expect(200)).body.membershipId;
    await api(A).put(`/members/${ownerMid}/permission-overrides/REPORT_VIEW`).send({ effect: 'REVOKE' }).expect(400);
  });

  it('hassas izin açık onay ister', async () => {
    const res = await api(A).put(`/members/${staff.membershipId}/permission-overrides/PERSONNEL_SENSITIVE`).send({ effect: 'GRANT', scope: 'BRANCH' }).expect(400);
    expect(res.body.code).toBe('SENSITIVE_CONFIRM_REQUIRED');
    await api(A)
      .put(`/members/${staff.membershipId}/permission-overrides/PERSONNEL_SENSITIVE`)
      .send({ effect: 'GRANT', scope: 'BRANCH', confirmSensitive: true })
      .expect(200);
    await api(A).delete(`/members/${staff.membershipId}/permission-overrides/PERSONNEL_SENSITIVE`).expect(200);
  });

  it('süresi dolan istisna etkisizdir', async () => {
    await api(A)
      .put(`/members/${staff.membershipId}/permission-overrides/REPORT_VIEW`)
      .send({ effect: 'GRANT', scope: 'BRANCH', expiresAt: new Date(Date.now() + 3600_000).toISOString() })
      .expect(200);
    expect((await api(staff).get('/me/access').expect(200)).body.permissions.REPORT_VIEW).toBe('BRANCH');
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    try {
      await db.query(`UPDATE member_permission_overrides SET expires_at = now() - interval '1 minute' WHERE membership_id = $1`, [staff.membershipId]);
    } finally {
      await db.end();
    }
    expect((await api(staff).get('/me/access').expect(200)).body.permissions.REPORT_VIEW).toBeUndefined();
    const card = await api(A).get(`/members/${staff.membershipId}/permission-overrides`).expect(200);
    expect(card.body.overrides[0].expired).toBe(true);
    await api(A).delete(`/members/${staff.membershipId}/permission-overrides/REPORT_VIEW`).expect(200);
  });

  it('yetki yükseltme koruması: rol yönetimi olmayan, kendinde olmayanı veren, kendine dokunan reddedilir', async () => {
    // İşletme yöneticisinde kişi yönetimi var ama rol yönetimi yok.
    await api(bizMgr).put(`/members/${staff.membershipId}/permission-overrides/REPORT_VIEW`).send({ effect: 'GRANT', scope: 'BRANCH' }).expect(403);
    // Yetki sorumlusu: kendinde olmayan izni ya da daha geniş kapsamı veremez.
    await api(roleAdmin).put(`/members/${staff.membershipId}/permission-overrides/FINANCE_VIEW`).send({ effect: 'GRANT', scope: 'BRANCH' }).expect(403);
    await api(roleAdmin).put(`/members/${staff.membershipId}/permission-overrides/REPORT_VIEW`).send({ effect: 'GRANT', scope: 'BUSINESS' }).expect(403);
    await api(roleAdmin).put(`/members/${staff.membershipId}/permission-overrides/REPORT_VIEW`).send({ effect: 'GRANT', scope: 'BRANCH' }).expect(200);
    // Kendine istisna tanımlayamaz.
    await api(roleAdmin).put(`/members/${roleAdmin.membershipId}/permission-overrides/FINANCE_VIEW`).send({ effect: 'GRANT', scope: 'BRANCH' }).expect(403);
    // Personel istisna tanımlayamaz.
    await api(staff).put(`/members/${bizMgr.membershipId}/permission-overrides/REPORT_VIEW`).send({ effect: 'REVOKE' }).expect(403);
    await api(A).delete(`/members/${staff.membershipId}/permission-overrides/REPORT_VIEW`).expect(200);
  });

  it('modül kapalıysa istisna da etkisiz', async () => {
    await api(A).put('/modules/SALES').send({ enabled: false }).expect(200);
    await api(A).put(`/members/${staff.membershipId}/permission-overrides/SALES_VIEW`).send({ effect: 'GRANT', scope: 'BRANCH' }).expect(200);
    expect((await api(staff).get('/me/access').expect(200)).body.permissions.SALES_VIEW).toBeUndefined();
    await api(A).put('/modules/SALES').send({ enabled: true }).expect(200);
    expect((await api(staff).get('/me/access').expect(200)).body.permissions.SALES_VIEW).toBe('BRANCH');
    await api(A).delete(`/members/${staff.membershipId}/permission-overrides/SALES_VIEW`).expect(200);
  });

  it('hesaplar arası ayrım: B hesabı A kişisinin istisnasını göremez ve yazamaz; veritabanı da vermez', async () => {
    await api(A).put(`/members/${staff.membershipId}/permission-overrides/REPORT_VIEW`).send({ effect: 'GRANT', scope: 'BRANCH' }).expect(200);
    await api(B, B).get(`/members/${staff.membershipId}/permission-overrides`).expect(404);
    await api(B, B).put(`/members/${staff.membershipId}/permission-overrides/REPORT_VIEW`).send({ effect: 'REVOKE' }).expect(404);
    await api(B, B).delete(`/members/${staff.membershipId}/permission-overrides/REPORT_VIEW`).expect(404);
    expect((await api(B, B).get('/permission-overrides').expect(200)).body).toEqual([]);

    const db = new Client({ connectionString: testEnv().appUrl });
    await db.connect();
    try {
      await db.query('BEGIN');
      await db.query(`SELECT set_config('app.account_id', $1, true)`, [B.accountId]);
      const { rows } = await db.query('SELECT id FROM member_permission_overrides');
      expect(rows).toHaveLength(0);
      await expect(
        db.query(`INSERT INTO member_permission_overrides (id, account_id, membership_id, permission, effect, scope, updated_at) VALUES (gen_random_uuid(), $1, $2, 'REPORT_VIEW', 'GRANT', 'ACCOUNT', now())`, [
          A.accountId,
          staff.membershipId,
        ]),
      ).rejects.toThrow();
      await db.query('ROLLBACK');
    } finally {
      await db.end();
    }
  });

  it('rol kaydeden kendinde olmayan izni ya da geniş kapsamı role yazamaz; verebildiğini yazar', async () => {
    const save = (permissions: object[]) => api(roleAdmin).post('/roles').send({ name: 'Rapor Bakan', permissions });
    // Hiç sahip olmadığı izin ve kendisininkinden geniş kapsam.
    await save([{ permission: 'FINANCE_VIEW', scope: 'BRANCH' }]).expect(403);
    await save([{ permission: 'REPORT_VIEW', scope: 'ACCOUNT' }]).expect(403);
    const role = (await save([{ permission: 'REPORT_VIEW', scope: 'BRANCH' }]).expect(201)).body;
    for (const permissions of [[{ permission: 'FINANCE_VIEW', scope: 'BRANCH' }], [{ permission: 'REPORT_VIEW', scope: 'ACCOUNT' }]]) {
      await api(roleAdmin).patch(`/roles/${role.id}`).send({ permissions }).expect(403);
    }
    const saved = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.id === role.id);
    expect(saved.permissions).toEqual([{ permission: 'REPORT_VIEW', scope: 'BRANCH' }]);
    await api(roleAdmin).patch(`/roles/${role.id}`).send({ permissions: [{ permission: 'MEMBER_VIEW', scope: 'BRANCH' }] }).expect(200);
  });

  it('kişi kendi rolünü düzenleyemez, kendine başka rol veremez', async () => {
    const roles = async () => (await api(A).get('/roles').expect(200)).body as any[];
    const me = async () => (await api(A).get('/members').expect(200)).body.find((m: any) => m.id === roleAdmin.membershipId);
    const own = (await roles()).find((r) => r.name === 'Yetki Sorumlusu');
    // İkisi de elindekinden dar yetkidir: tek engel rolün ve kaydın kendisinin olmasıdır.
    const res = await api(roleAdmin).patch(`/roles/${own.id}`).send({ permissions: [{ permission: 'REPORT_VIEW', scope: 'BRANCH' }] }).expect(403);
    expect(res.body.message).toBe('Kendi rolünüzü değiştiremezsiniz.');
    const other = (await api(A).post('/roles').send({ name: 'Dar Rol', permissions: [{ permission: 'REPORT_VIEW', scope: 'BRANCH' }] }).expect(201)).body.id;
    await api(roleAdmin).patch(`/members/${roleAdmin.membershipId}`).send({ roleId: other }).expect(403);
    expect((await roles()).find((r) => r.id === own.id).permissions).toHaveLength(own.permissions.length);
    expect((await me()).role.id).toBe(own.id);
  });

  it('kişisi olan rol silinemez; kişi başka role taşınınca silinir', async () => {
    const make = async (name: string) => (await api(A).post('/roles').send({ name, permissions: [{ permission: 'REPORT_VIEW', scope: 'BRANCH' }] }).expect(201)).body.id as string;
    const used = await make('Kullanılan Rol');
    const next = await make('Yeni Rol');
    const person = await invite({ id: used }, [{ branchId: A.branchId }], 'Taşınacak Kişi');
    const res = await api(A).delete(`/roles/${used}`).expect(409);
    expect(res.body.message).toBe('Bu role atanmış kişiler var. Önce başka role taşıyın.');
    expect((await api(A).get('/roles').expect(200)).body.find((r: any) => r.id === used)._count.memberships).toBe(1);
    await api(A).patch(`/members/${person.membershipId}`).send({ roleId: next }).expect(200);
    await api(A).delete(`/roles/${used}`).expect(200);
    expect((await api(A).get('/roles').expect(200)).body.map((r: any) => r.id)).not.toContain(used);
  });
});
