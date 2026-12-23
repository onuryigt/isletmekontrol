/**
 * Uçtan uca akışlar: kayıt, hesap seçimi, iki hesap arasında ayrım, rol ve
 * kapsam kuralları, davet. Gerçek PostgreSQL ve kısıtlı uygulama rolüyle.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { Client } from 'pg';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail, uniquePhone } from './helpers';

describe('API', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'A Kafe');
    B = await signup(app, 'B Restoran');
  });
  afterAll(() => app.close());

  const server = () => app.getHttpServer();

  /** Davet gönderip yeni kullanıcı olarak kabul eder. */
  async function inviteAndAccept(owner: SignedUp, roleName: string, units: object[]) {
    const roles = await as(app, owner.token, owner.accountId).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const email = uniqueEmail('davetli');
    const inv = await as(app, owner.token, owner.accountId)
      .post('/invitations')
      .send({ email, roleId: role.id, units })
      .expect(201);
    const acc = await request(server())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Davetli Kişi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken as string, email, membershipId: acc.body.membershipId as string, roleId: role.id };
  }

  describe('kayıt ve giriş', () => {
    it('kayıt hesap, işletme, şube ve hazır rolleri kurar; deneme 14 gün', async () => {
      const me = await as(app, A.token).get('/me').expect(200);
      expect(me.body.accounts).toHaveLength(1);
      expect(me.body.accounts[0]).toMatchObject({ id: A.accountId, status: 'TRIAL', role: { isOwner: true } });
      const trialDays = (new Date(me.body.accounts[0].trialEndsAt).getTime() - Date.now()) / 86_400_000;
      expect(Math.round(trialDays)).toBe(14);

      const roles = await as(app, A.token, A.accountId).get('/roles').expect(200);
      expect(roles.body.map((r: any) => r.name)).toEqual([
        'Hesap Sahibi', 'İşletme Yöneticisi', 'Şube Müdürü', 'Vardiya Sorumlusu', 'Denetçi', 'Personel',
      ]);
      const branches = await as(app, A.token, A.accountId).get('/branches').expect(200);
      expect(branches.body.map((b: any) => b.name)).toEqual(['Merkez']);
    });

    it('aynı e-postayla ikinci kayıt reddedilir', async () => {
      await request(server())
        .post('/auth/signup')
        .send({ fullName: 'Başka Kişi', email: A.email, phone: uniquePhone(), password: 'parola-12345', businessName: 'Yeni İşletme', acceptTerms: true, acceptPrivacyNotice: true })
        .expect(409);
    });

    it('giriş doğru parolayla çalışır, yanlışla 401', async () => {
      const ok = await request(server()).post('/auth/login').send({ email: A.email, password: 'parola-12345' }).expect(200);
      expect(ok.body.accounts.map((a: any) => a.id)).toEqual([A.accountId]);
      await request(server()).post('/auth/login').send({ email: A.email, password: 'yanlis-parola' }).expect(401);
      await request(server()).post('/auth/login').send({ email: 'yok@ornek.test', password: 'yanlis-parola' }).expect(401);
    });

    it('geçersiz kayıt verisi 400', async () => {
      await request(server())
        .post('/auth/signup')
        .send({ fullName: 'X', email: 'gecersiz', password: 'kisa', businessName: 'Y' })
        .expect(400);
    });

    it('giriş yapmış kişi ikinci hesap açabilir', async () => {
      const res = await as(app, A.token).post('/accounts').send({ accountName: 'A Grup 2', businessName: 'A Pizza' }).expect(201);
      const me = await as(app, A.token).get('/me').expect(200);
      expect(me.body.accounts.map((a: any) => a.id)).toEqual([A.accountId, res.body.account.id]);
      const list = await as(app, A.token, res.body.account.id).get('/businesses').expect(200);
      expect(list.body.map((b: any) => b.name)).toEqual(['A Pizza']);
    });
  });

  describe('hesaplar arası ayrım: A, B\'nin hiçbir verisini göremez', () => {
    it('jeton yoksa 401, hesap seçilmemişse 403', async () => {
      await request(server()).get('/businesses').expect(401);
      await as(app, A.token).get('/businesses').expect(403);
    });

    it('üyesi olmadığı hesabı seçemez', async () => {
      await as(app, A.token, B.accountId).get('/businesses').expect(403);
      await as(app, A.token, B.accountId).get('/members').expect(403);
    });

    it('kendi hesabından B\'nin kayıtlarına kimlikle ulaşamaz', async () => {
      const api = as(app, A.token, A.accountId);
      await api.get(`/businesses/${B.businessId}`).expect(404);
      await api.get(`/branches/${B.branchId}`).expect(404);
      await api.patch(`/businesses/${B.businessId}`).send({ name: 'ele geçirildi' }).expect(404);
      await api.patch(`/branches/${B.branchId}`).send({ name: 'ele geçirildi' }).expect(404);
      await api.post('/branches').send({ businessId: B.businessId, name: 'Sızma' }).expect(404);
      const list = await api.get('/businesses').expect(200);
      expect(list.body.map((b: any) => b.id)).toEqual([A.businessId]);
    });

    it('B\'nin rollerini ve üyelerini değiştiremez', async () => {
      const bRoles = await as(app, B.token, B.accountId).get('/roles').expect(200);
      const bMembers = await as(app, B.token, B.accountId).get('/members').expect(200);
      const api = as(app, A.token, A.accountId);
      await api.patch(`/roles/${bRoles.body[1].id}`).send({ name: 'xyz' }).expect(404);
      await api.delete(`/roles/${bRoles.body[1].id}`).expect(404);
      await api.delete(`/members/${bMembers.body[0].id}`).expect(404);
      await api
        .post('/invitations')
        .send({ email: uniqueEmail(), roleId: bRoles.body[4].id, units: [{ branchId: B.branchId }] })
        .expect(400);
      const after = await as(app, B.token, B.accountId).get('/roles').expect(200);
      expect(after.body[1].name).toBe('İşletme Yöneticisi');
    });

    it('B\'nin davet jetonunda hesap kimliği değiştirilirse çalışmaz', async () => {
      const roles = await as(app, B.token, B.accountId).get('/roles').expect(200);
      const inv = await as(app, B.token, B.accountId)
        .post('/invitations')
        .send({ email: uniqueEmail(), roleId: roles.body[4].id, units: [{ branchId: B.branchId }] })
        .expect(201);
      const [, invId, secret] = inv.body.token.split('.');
      await request(server())
        .post('/invitations/accept')
        .send({ token: `${A.accountId}.${invId}.${secret}`, fullName: 'X Y', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
        .expect(404);
    });
  });

  describe('roller ve izinler', () => {
    it('hesap kendi rolünü açabilir; tanımsız izin ve izin verilmeyen kapsam reddedilir', async () => {
      const api = as(app, A.token, A.accountId);
      const created = await api
        .post('/roles')
        .send({ name: 'Garson', permissions: [{ permission: 'TASK_VIEW', scope: 'OWN' }, { permission: 'SHIFT_VIEW', scope: 'OWN' }] })
        .expect(201);
      expect(created.body.permissions).toHaveLength(2);
      await api.post('/roles').send({ name: 'Kötü', permissions: [{ permission: 'HER_SEY', scope: 'ACCOUNT' }] }).expect(400);
      await api.post('/roles').send({ name: 'Kötü2', permissions: [{ permission: 'ROLE_MANAGE', scope: 'BRANCH' }] }).expect(400);
      await api.post('/roles').send({ name: 'Garson', permissions: [] }).expect(409);
      // B hesabı da aynı adda rol açabilir: adlar hesap içinde benzersiz.
      await as(app, B.token, B.accountId).post('/roles').send({ name: 'Garson', permissions: [] }).expect(201);
    });

    it('Hesap Sahibi rolü değiştirilemez ve silinemez; kullanılan rol silinemez', async () => {
      const api = as(app, A.token, A.accountId);
      const roles = await api.get('/roles').expect(200);
      const owner = roles.body.find((r: any) => r.isOwner);
      await api.patch(`/roles/${owner.id}`).send({ name: 'Patron' }).expect(403);
      await api.delete(`/roles/${owner.id}`).expect(403);
    });

    it('son hesap sahibi kendini düşüremez', async () => {
      const api = as(app, A.token, A.accountId);
      const members = await api.get('/members').expect(200);
      const me = members.body.find((m: any) => m.user.id === A.userId);
      const roles = await api.get('/roles').expect(200);
      const staff = roles.body.find((r: any) => r.name === 'Personel');
      await api.patch(`/members/${me.id}`).send({ roleId: staff.id }).expect(409);
      await api.delete(`/members/${me.id}`).expect(409);
    });
  });

  describe('hesap içi kapsam: şube müdürü', () => {
    let second: { id: string };
    let manager: Awaited<ReturnType<typeof inviteAndAccept>>;

    beforeAll(async () => {
      const res = await as(app, A.token, A.accountId).post('/branches').send({ businessId: A.businessId, name: 'Bornova' }).expect(201);
      second = res.body;
      manager = await inviteAndAccept(A, 'Şube Müdürü', [{ branchId: A.branchId }]);
    });

    it('yalnızca kendi şubesini görür', async () => {
      const api = as(app, manager.token, A.accountId);
      const list = await api.get('/branches').expect(200);
      expect(list.body.map((b: any) => b.id)).toEqual([A.branchId]);
      await api.get(`/branches/${second.id}`).expect(404);
      const biz = await api.get('/businesses').expect(200);
      expect(biz.body.map((b: any) => b.id)).toEqual([A.businessId]);
    });

    it('kendi şubesini düzenler, diğerini düzenleyemez', async () => {
      const api = as(app, manager.token, A.accountId);
      await api.patch(`/branches/${A.branchId}`).send({ address: 'Manisa' }).expect(200);
      await api.patch(`/branches/${second.id}`).send({ address: 'x' }).expect(404);
    });

    it('işletme açamaz, işletmeyi düzenleyemez, rolleri yönetemez', async () => {
      const api = as(app, manager.token, A.accountId);
      await api.post('/businesses').send({ name: 'Yeni' }).expect(403);
      await api.patch(`/businesses/${A.businessId}`).send({ name: 'xyz' }).expect(403);
      await api.post('/roles').send({ name: 'xyz', permissions: [] }).expect(403);
      await api.post('/branches').send({ businessId: A.businessId, name: 'xyz' }).expect(403);
    });

    it('kendi şubesine personel davet eder, başka şubeye edemez', async () => {
      const api = as(app, manager.token, A.accountId);
      const roles = await as(app, A.token, A.accountId).get('/roles').expect(200);
      const staff = roles.body.find((r: any) => r.name === 'Personel');
      const bizManager = roles.body.find((r: any) => r.name === 'İşletme Yöneticisi');
      const owner = roles.body.find((r: any) => r.isOwner);
      await api.post('/invitations').send({ email: uniqueEmail(), roleId: staff.id, units: [{ branchId: A.branchId }] }).expect(201);
      await api.post('/invitations').send({ email: uniqueEmail(), roleId: staff.id, units: [{ branchId: second.id }] }).expect(403);
      await api.post('/invitations').send({ email: uniqueEmail(), roleId: staff.id, units: [{ businessId: A.businessId }] }).expect(403);
      // Kendinden geniş rol veremez.
      await api.post('/invitations').send({ email: uniqueEmail(), roleId: bizManager.id, units: [{ branchId: A.branchId }] }).expect(403);
      await api.post('/invitations').send({ email: uniqueEmail(), roleId: owner.id, units: [{ branchId: A.branchId }] }).expect(403);
    });

    it('kendi rolünü yükseltemez, hesap sahibini değiştiremez', async () => {
      const api = as(app, manager.token, A.accountId);
      const roles = await as(app, A.token, A.accountId).get('/roles').expect(200);
      const owner = roles.body.find((r: any) => r.isOwner);
      await api.patch(`/members/${manager.membershipId}`).send({ roleId: owner.id }).expect(403);
      const members = await as(app, A.token, A.accountId).get('/members').expect(200);
      const ownerMember = members.body.find((m: any) => m.user.id === A.userId);
      await api.patch(`/members/${ownerMember.id}`).send({ status: 'DISABLED' }).expect(403);
      await api.delete(`/members/${ownerMember.id}`).expect(403);
    });

    it('yalnızca kendi şubesindeki kişileri görür', async () => {
      const other = await inviteAndAccept(A, 'Personel', [{ branchId: second.id }]);
      const mine = await inviteAndAccept(A, 'Personel', [{ branchId: A.branchId }]);
      const list = await as(app, manager.token, A.accountId).get('/members').expect(200);
      const ids = list.body.map((m: any) => m.id);
      expect(ids).toContain(mine.membershipId);
      expect(ids).toContain(manager.membershipId);
      expect(ids).not.toContain(other.membershipId);
      // Başka şubedeki kişiyi yönetemez.
      await as(app, manager.token, A.accountId).delete(`/members/${other.membershipId}`).expect(403);
    });
  });

  describe('personel', () => {
    it('kişileri ve rolleri göremez, işletmesini ve şubesini görür', async () => {
      const staff = await inviteAndAccept(A, 'Personel', [{ branchId: A.branchId }]);
      const api = as(app, staff.token, A.accountId);
      await api.get('/members').expect(403);
      await api.get('/roles').expect(403);
      await api.post('/invitations').send({ email: uniqueEmail(), roleId: staff.roleId, units: [] }).expect(403);
      const br = await api.get('/branches').expect(200);
      expect(br.body.map((b: any) => b.id)).toEqual([A.branchId]);
    });
  });

  describe('arayüz için yetki özeti (/me/access)', () => {
    it('sahip bütün izinleri hesap kapsamında görür', async () => {
      const res = await as(app, A.token, A.accountId).get('/me/access').expect(200);
      expect(res.body.account).toMatchObject({ id: A.accountId, name: 'A Kafe', status: 'TRIAL' });
      expect(res.body.role).toMatchObject({ name: 'Hesap Sahibi', isOwner: true });
      expect(res.body.permissions.MEMBER_MANAGE).toBe('ACCOUNT');
      expect(res.body.permissions.ROLE_MANAGE).toBe('ACCOUNT');
    });

    it('personel yalnızca kendi izinlerini ve şubesini görür; başka hesabı seçemez', async () => {
      const staff = await inviteAndAccept(A, 'Personel', [{ branchId: A.branchId }]);
      const res = await as(app, staff.token, A.accountId).get('/me/access').expect(200);
      expect(res.body.role).toMatchObject({ name: 'Personel', isOwner: false });
      expect(res.body.permissions.MEMBER_MANAGE).toBeUndefined();
      expect(res.body.permissions.ATTENDANCE_SELF).toBe('OWN');
      expect(res.body.units).toEqual({ businessIds: [], branchIds: [A.branchId] });
      await as(app, staff.token, B.accountId).get('/me/access').expect(403);
      await as(app, staff.token).get('/me/access').expect(403);
    });
  });

  describe('davet önizleme', () => {
    it('geçerli jeton hesap adını, e-postayı ve rolü gösterir; kullanılmış veya bozuk jeton 404', async () => {
      const roles = await as(app, A.token, A.accountId).get('/roles').expect(200);
      const staff = roles.body.find((r: any) => r.name === 'Personel');
      const email = uniqueEmail('onizleme');
      const inv = await as(app, A.token, A.accountId)
        .post('/invitations')
        .send({ email, roleId: staff.id, units: [{ branchId: A.branchId }] })
        .expect(201);
      const pre = await request(server()).get('/invitations/preview').query({ token: inv.body.token }).expect(200);
      expect(pre.body).toMatchObject({ accountName: 'A Kafe', email, roleName: 'Personel', hasUser: false });

      // Gizli kısım değiştirilirse görünmez.
      const [acc, id] = inv.body.token.split('.');
      const forged = `${acc}.${id}.${'A'.repeat(43)}`;
      await request(server()).get('/invitations/preview').query({ token: forged }).expect(404);
      await request(server()).get('/invitations/preview').query({ token: 'bozuk' }).expect(404);
      await request(server()).get('/invitations/preview').expect(404);

      await request(server()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Ön İzleme', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
      await request(server()).get('/invitations/preview').query({ token: inv.body.token }).expect(404);
    });

    it('süresi dolmuş davet ne gösterilir ne kabul edilir', async () => {
      const api = as(app, A.token, A.accountId);
      const staff = (await api.get('/roles').expect(200)).body.find((r: any) => r.name === 'Personel');
      const inv = await api.post('/invitations').send({ email: uniqueEmail('dolmus'), roleId: staff.id, units: [{ branchId: A.branchId }] }).expect(201);
      const db = new Client({ connectionString: testEnv().ownerUrl });
      await db.connect();
      try {
        await db.query("UPDATE invitations SET expires_at = now() - interval '1 minute' WHERE id = $1", [inv.body.token.split('.')[1]]);
      } finally {
        await db.end();
      }
      await request(server()).get('/invitations/preview').query({ token: inv.body.token }).expect(404);
      const res = await request(server()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Geç Kalan', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.body.message).toMatch(/süresi/);
    });

    it('kayıtlı e-postaya giden davette hasUser doğrudur', async () => {
      const roles = await as(app, A.token, A.accountId).get('/roles').expect(200);
      const staff = roles.body.find((r: any) => r.name === 'Personel');
      const C = await signup(app, 'C Pastane');
      const inv = await as(app, A.token, A.accountId)
        .post('/invitations')
        .send({ email: C.email, roleId: staff.id, units: [{ branchId: A.branchId }] })
        .expect(201);
      const pre = await request(server()).get('/invitations/preview').query({ token: inv.body.token }).expect(200);
      expect(pre.body.hasUser).toBe(true);
    });
  });

  describe('davet', () => {
    it('jeton bir kez kullanılır; iptal edilen davet çalışmaz', async () => {
      const roles = await as(app, A.token, A.accountId).get('/roles').expect(200);
      const staff = roles.body.find((r: any) => r.name === 'Personel');
      const api = as(app, A.token, A.accountId);
      const inv = await api.post('/invitations').send({ email: uniqueEmail(), roleId: staff.id, units: [{ branchId: A.branchId }] }).expect(201);
      await request(server()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Bir Kişi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
      await request(server()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Bir Kişi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(404);

      const inv2 = await api.post('/invitations').send({ email: uniqueEmail(), roleId: staff.id, units: [{ branchId: A.branchId }] }).expect(201);
      await api.delete(`/invitations/${inv2.body.id}`).expect(200);
      await request(server()).post('/invitations/accept').send({ token: inv2.body.token, fullName: 'Bir Kişi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(404);
    });

    it('kayıtlı kişi giriş yapıp daveti kabul eder ve iki hesabı da görür', async () => {
      const roles = await as(app, A.token, A.accountId).get('/roles').expect(200);
      const staff = roles.body.find((r: any) => r.name === 'Personel');
      const inv = await as(app, A.token, A.accountId)
        .post('/invitations')
        .send({ email: B.email, roleId: staff.id, units: [{ branchId: A.branchId }] })
        .expect(201);
      // Giriş yapmadan aynı e-postayla yeni kullanıcı açılamaz.
      await request(server()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'X Y', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(409);
      // Başka bir kullanıcı bu daveti kendi hesabıyla kabul edemez.
      await as(app, A.token).post('/invitations/accept').send({ token: inv.body.token }).expect(403);
      await as(app, B.token).post('/invitations/accept').send({ token: inv.body.token }).expect(200);
      const me = await as(app, B.token).get('/me').expect(200);
      expect(me.body.accounts.map((a: any) => a.id).sort()).toEqual([A.accountId, B.accountId].sort());
      // B, A hesabında yalnızca personel: rolleri göremez.
      await as(app, B.token, A.accountId).get('/roles').expect(403);
      // B kendi hesabında hâlâ sahip.
      await as(app, B.token, B.accountId).get('/roles').expect(200);
    });
  });

  describe('hesap durumu', () => {
    async function setStatus(accountId: string, status: string) {
      const db = new Client({ connectionString: testEnv().ownerUrl });
      await db.connect();
      await db.query(`UPDATE accounts SET status = $1::"AccountStatus" WHERE id = $2`, [status, accountId]);
      await db.end();
    }

    it('salt okunur hesapta okuma çalışır, yazma engellenir; askıdaki hesaba girilemez', async () => {
      const C = await signup(app, 'C Büfe');
      const api = as(app, C.token, C.accountId);
      await setStatus(C.accountId, 'READ_ONLY');
      await api.get('/branches').expect(200);
      await api.post('/branches').send({ businessId: C.businessId, name: 'Yeni Şube' }).expect(403);
      await setStatus(C.accountId, 'SUSPENDED');
      await api.get('/branches').expect(403);
    });
  });
});
