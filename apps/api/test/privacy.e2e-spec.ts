/**
 * KVKK araçları ve güvenlik: veri dışa aktarma, hesap kapatma ve silme,
 * kişisel hesabı silme, işlem kaydı ve istek sınırı.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { MemoryRateLimiter } from '../src/common/rate-limit';
import { PrivacyService } from '../src/privacy/privacy.service';
import { FakePaymentProvider, PAYMENT_PROVIDER } from '../src/billing/payment-provider';
import { addTillPerson, as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { istanbulDay } from './saat-kit';

const DAY = 86_400_000;
const PASSWORD = 'parola-12345';

interface Person {
  token: string;
  email: string;
  membershipId: string;
}

describe('KVKK ve güvenlik', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let s1: Person;

  const server = () => app.getHttpServer();
  const api = (p: { token: string }, account: SignedUp | null = A) => as(app, p.token, account?.accountId);

  async function invite(owner: SignedUp, roleName: string, name: string): Promise<Person> {
    const roles = await api(owner, owner).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const email = uniqueEmail('kvkk');
    const inv = await api(owner, owner).post('/invitations').send({ email, roleId: role.id, units: [{ branchId: owner.branchId }] }).expect(201);
    const acc = await request(server())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, email, membershipId: acc.body.membershipId };
  }

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Gizlilik Kafe');
    B = await signup(app, 'Başka Hesap');
    s1 = await invite(A, 'Personel', 'Selin Personel');
    await api(s1).post('/attendance/clock-in').send({}).expect(201);
    await api(s1).post('/leaves').send({ type: 'ANNUAL', startDate: istanbulDay(Date.now() + 14 * 86_400_000), endDate: istanbulDay(Date.now() + 14 * 86_400_000), note: 'Tatil' }).expect(201);
  });
  afterAll(() => app.close());

  describe('dışa aktarma', () => {
    it('kişi kendi verisini bütün hesaplardan indirir', async () => {
      const res = await api(s1, null).get('/me/export').expect(200);
      expect(res.headers['content-disposition']).toMatch(/attachment; filename="kisisel-verilerim_/);
      expect(res.body).toMatchObject({ format: 'isletme-kisisel-veri', user: { email: s1.email, fullName: 'Selin Personel' } });
      expect(res.body.user.passwordHash).toBeUndefined();
      expect(res.body.accounts).toHaveLength(1);
      const acc = res.body.accounts[0];
      expect(acc).toMatchObject({ account: { id: A.accountId }, role: 'Personel' });
      expect(acc.attendance).toHaveLength(1);
      expect(acc.leaveRequests[0]).toMatchObject({ type: 'ANNUAL', note: 'Tatil' });
      expect(res.body.user.legalAcceptances.length).toBeGreaterThanOrEqual(2);
    });

    it('hesap sahibi hesabın bütün verisini indirir; gizli alanlar çıkarılır', async () => {
      const res = await api(A).get('/account/export').expect(200);
      expect(res.headers['content-disposition']).toMatch(/hesap-verisi_/);
      expect(res.body).toMatchObject({ format: 'isletme-hesap-verisi', account: { id: A.accountId, name: 'Gizlilik Kafe' } });
      expect(res.body.members.map((m: any) => m.fullName).sort()).toEqual(['Hesap Sahibi', 'Selin Personel']);
      expect(res.body.attendance).toHaveLength(1);
      const text = JSON.stringify(res.body);
      expect(text).not.toContain('passwordHash');
      expect(text).not.toContain('secretHash');
      expect(text).not.toContain(B.accountId);
    });

    it('e-postasız kasa personeli hesap dökümünde boş e-posta ve giriş biçimiyle yer alır', async () => {
      const till = await addTillPerson(A, 'Kasım Kasa');
      const res = await api(A).get('/account/export').expect(200);
      expect(res.body.members.find((m: any) => m.id === till.membershipId)).toMatchObject({ fullName: 'Kasım Kasa', email: '', phone: null, loginType: 'TILL' });
      expect(res.body.members.find((m: any) => m.id === s1.membershipId)).toMatchObject({ email: s1.email, loginType: 'PANEL' });
    });

    it('personel hesap verisini indiremez, kapatma isteyemez, işlem kaydını göremez', async () => {
      await api(s1).get('/account/export').expect(403);
      await api(s1).post('/account/closure').send({ password: PASSWORD, confirmName: 'Gizlilik Kafe' }).expect(403);
      await api(s1).get('/account/audit-logs').expect(403);
    });
  });

  describe('işlem kaydı', () => {
    it('hassas işlemler kaydedilir; kim, ne zaman, hangi adresten', async () => {
      const res = await api(A).get('/account/audit-logs').expect(200);
      const actions = res.body.items.map((i: any) => i.action);
      expect(actions).toEqual(expect.arrayContaining(['account.created', 'invitation.created', 'member.joined', 'account.exported']));
      const joined = res.body.items.find((i: any) => i.action === 'member.joined');
      expect(joined).toMatchObject({ label: expect.any(String), actor: { fullName: 'Selin Personel' } });
      expect(joined.ip).toBeTruthy();
      const filtered = await api(A).get('/account/audit-logs?action=invitation.created').expect(200);
      expect(filtered.body.items.every((i: any) => i.action === 'invitation.created')).toBe(true);
      // Başka hesabın kaydı görünmez.
      const other = await api(B, B).get('/account/audit-logs').expect(200);
      expect(other.body.items.some((i: any) => i.action === 'member.joined')).toBe(false);
    });

    it('rol ve kişi değişiklikleri kaydedilir', async () => {
      const roles = await api(A).get('/roles').expect(200);
      const mgrRole = roles.body.find((r: any) => r.name === 'Şube Müdürü');
      await api(A).patch(`/members/${s1.membershipId}`).send({ roleId: mgrRole.id }).expect(200);
      const res = await api(A).get('/account/audit-logs?action=member.updated').expect(200);
      expect(res.body.items[0].meta).toMatchObject({ roleFrom: 'Personel', roleTo: 'Şube Müdürü' });
      const back = roles.body.find((r: any) => r.name === 'Personel');
      await api(A).patch(`/members/${s1.membershipId}`).send({ roleId: back.id }).expect(200);
    });

    it('uygulama rolü işlem kaydını değiştiremez ve silemez', async () => {
      const db = new Client({ connectionString: testEnv().appUrl });
      await db.connect();
      try {
        await db.query('BEGIN');
        await db.query(`SELECT set_config('app.account_id', $1, true)`, [A.accountId]);
        await expect(db.query(`UPDATE audit_logs SET action = 'x'`)).rejects.toThrow(/permission denied/);
        await db.query('ROLLBACK');
        await db.query('BEGIN');
        await db.query(`SELECT set_config('app.account_id', $1, true)`, [A.accountId]);
        await expect(db.query(`DELETE FROM audit_logs`)).rejects.toThrow(/permission denied/);
        await db.query('ROLLBACK');
        // Hesap seçilmeden hiçbir kayıt görünmez.
        const { rows } = await db.query('SELECT count(*)::int AS n FROM audit_logs');
        expect(rows[0].n).toBe(0);
      } finally {
        await db.end();
      }
    });
  });

  describe('hesap kapatma', () => {
    let C: SignedUp;
    let staff: Person;

    beforeAll(async () => {
      C = await signup(app, 'Kapanacak Büfe');
      staff = await invite(C, 'Personel', 'Kapanış Personeli');
    });

    it('parola ve hesap adı doğru olmalı', async () => {
      await api(C, C).post('/account/closure').send({ password: 'yanlis-parola', confirmName: 'Kapanacak Büfe' }).expect(400);
      const res = await api(C, C).post('/account/closure').send({ password: PASSWORD, confirmName: 'Başka Ad' }).expect(400);
      expect(res.body.message).toContain('eşleşmiyor');
      expect((await api(C, C).get('/account/closure').expect(200)).body).toMatchObject({ requested: false, graceDays: 30 });
    });

    it('talep sonrası hesap salt okunur olur, personel bilgilendirilir', async () => {
      const res = await api(C, C).post('/account/closure').send({ password: PASSWORD, confirmName: 'kapanacak büfe' }).expect(200);
      const when = new Date(res.body.deletionScheduledFor).getTime();
      expect(Math.abs(when - (Date.now() + 30 * DAY))).toBeLessThan(60_000);
      const status = await api(C, C).get('/account/closure').expect(200);
      expect(status.body).toMatchObject({ requested: true, requestedBy: 'Hesap Sahibi' });
      const access = await api(C, C).get('/me/access').expect(200);
      expect(access.body.account).toMatchObject({ status: 'READ_ONLY', statusReason: 'CLOSING' });
      const blocked = await api(C, C).post('/branches').send({ businessId: C.businessId, name: 'Yeni' }).expect(403);
      expect(blocked.body).toMatchObject({ code: 'ACCOUNT_READ_ONLY', reason: 'CLOSING' });
      // Kapatılırken abonelik başlatılamaz.
      await api(C, C).post('/billing/checkout').send({ branches: 1, period: 'MONTHLY' }).expect((r) => expect([400, 409]).toContain(r.status));
      const notes = await api(staff, C).get('/notifications').expect(200);
      expect(notes.body.items[0]).toMatchObject({ kind: 'ACCOUNT_CLOSING', entityType: 'ACCOUNT' });
      // Veri hâlâ indirilebilir.
      await api(C, C).get('/account/export').expect(200);
      await api(C, C).post('/account/closure').send({ password: PASSWORD, confirmName: 'Kapanacak Büfe' }).expect(409);
    });

    it('talep geri alınabilir', async () => {
      await api(C, C).post('/account/closure/cancel').expect(200);
      const access = await api(C, C).get('/me/access').expect(200);
      expect(access.body.account.statusReason).toBeNull();
      await api(C, C).post('/branches').send({ businessId: C.businessId, name: 'Geri Döndü' }).expect(201);
      await api(C, C).post('/account/closure/cancel').expect(409);
      const logs = await api(C, C).get('/account/audit-logs').expect(200);
      expect(logs.body.items.map((i: any) => i.action)).toEqual(expect.arrayContaining(['account.closure_requested', 'account.closure_cancelled']));
    });

    it('bekleme süresi dolunca hesap ve bütün verisi silinir; kişiler kalır', async () => {
      // Ücretli abonelik: sağlayıcıda saklanan kart da silinmeli.
      await api(C, C)
        .put('/billing/profile')
        .send({ partyType: 'INDIVIDUAL', name: 'Ad Soyad', taxId: '10000000146', address: 'Örnek Mah. 1', city: 'İstanbul', email: 'fatura@ornek.test' })
        .expect(200);
      const branches = (await api(C, C).get('/branches').expect(200)).body.length;
      await api(C, C).post('/billing/checkout').send({ branches, period: 'MONTHLY' }).expect(200);
      await api(C, C).post('/billing/cancel').expect(200);
      await api(C, C).post('/account/closure').send({ password: PASSWORD, confirmName: 'Kapanacak Büfe' }).expect(200);
      // Silme işi veritabanındaki bütün hesaplara bakar; başka testlerin süresi dolan
      // hesapları da aynı turda silinebilir. Bu hesabın kartı kimliğiyle izlenir.
      const owner = new Client({ connectionString: testEnv().ownerUrl });
      await owner.connect();
      let method: string;
      try {
        method = (await owner.query(`SELECT payment_method_ref FROM subscriptions WHERE account_id = $1`, [C.accountId])).rows[0].payment_method_ref;
      } finally {
        await owner.end();
      }
      expect(method).toMatch(/^fake_pm_/);
      const till = await addTillPerson(C, 'Kasım Kasa');
      const privacy = app.get(PrivacyService);
      // Süre dolmadan silinmez.
      expect(await privacy.purgeDueAccounts(new Date())).not.toContain(C.accountId);
      const purged = await privacy.purgeDueAccounts(new Date(Date.now() + 31 * DAY));
      expect(purged).toContain(C.accountId);
      expect(purged).not.toContain(A.accountId);
      const payments = app.get(PAYMENT_PROVIDER) as FakePaymentProvider;
      expect(payments.deletedMethods.filter((m) => m === method)).toHaveLength(1);

      const me = await api(C, null).get('/me').expect(200);
      expect(me.body.accounts).toEqual([]);
      const staffMe = await api(staff, null).get('/me').expect(200);
      expect(staffMe.body.accounts).toEqual([]);
      await api(C, C).get('/businesses').expect(403);
      // Diğer hesaplar etkilenmez.
      await api(A).get('/businesses').expect(200);

      // Veritabanında hesabın hiçbir satırı kalmaz.
      const db = new Client({ connectionString: testEnv().ownerUrl });
      await db.connect();
      try {
        const tables = await db.query(
          `SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'account_id'`,
        );
        for (const { table_name } of tables.rows) {
          // Deneme hakkı kayıtları bilerek kalır: numaranın özeti, aynı numarayla yeniden deneme açılmasın diye.
          if (table_name === 'trial_claims') continue;
          const { rows } = await db.query(`SELECT count(*)::int AS n FROM "${table_name}" WHERE account_id = $1`, [C.accountId]);
          expect({ table: table_name, n: rows[0].n }).toEqual({ table: table_name, n: 0 });
        }
        // Kasa personeli yalnız bu hesaba aittir: kişi kaydı da silinir. Panel kişileri kalır.
        const left = await db.query('SELECT id FROM users WHERE id = ANY($1::uuid[])', [[till.userId, C.userId]]);
        expect(left.rows.map((r) => r.id)).toEqual([C.userId]);
      } finally {
        await db.end();
      }
    });

    it('silmesi 5 saniyeden uzun süren büyük hesap da silinir', async () => {
      const D = await signup(app, 'Büyük Kapanan');
      const db = new Client({ connectionString: testEnv().ownerUrl });
      await db.connect();
      try {
        await db.query(`UPDATE accounts SET deletion_scheduled_for = now() - interval '1 day' WHERE id = $1`, [D.accountId]);
        await db.query(`CREATE FUNCTION test_slow_purge() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(6); RETURN OLD; END $$`);
        await db.query(`CREATE TRIGGER test_slow_purge BEFORE DELETE ON accounts FOR EACH ROW WHEN (OLD.id = '${D.accountId}') EXECUTE FUNCTION test_slow_purge()`);
        expect(await app.get(PrivacyService).purgeDueAccounts()).toContain(D.accountId);
        expect((await db.query('SELECT 1 FROM accounts WHERE id = $1', [D.accountId])).rowCount).toBe(0);
      } finally {
        await db.query('DROP FUNCTION IF EXISTS test_slow_purge() CASCADE');
        await db.end();
      }
    }, 60_000);
  });

  describe('kişisel hesabı silme', () => {
    it('hesap sahibi, hesabı açıkken kendini silemez', async () => {
      const res = await api(A, null).post('/me/delete').send({ password: PASSWORD }).expect(403);
      expect(res.body.message).toContain('Sahibi olduğunuz');
    });

    it('personel kendini siler: bilgileri anonimleşir, oturumu kapanır, kayıtlar kalır', async () => {
      const p = await invite(A, 'Personel', 'Silinecek Kişi');
      await api(p).post('/attendance/clock-in').send({}).expect(201);
      await api(p, null).post('/me/delete').send({ password: 'yanlis' }).expect(400);
      await api(p, null).post('/me/delete').send({ password: PASSWORD }).expect(200);
      await api(p, null).get('/me').expect(401);
      await request(server()).post('/auth/login').send({ email: p.email, password: PASSWORD }).expect(401);

      const members = await api(A).get('/members').expect(200);
      const gone = members.body.find((m: any) => m.id === p.membershipId);
      expect(gone).toMatchObject({ status: 'DISABLED', user: { fullName: 'Silinmiş kullanıcı', phone: null } });
      expect(gone.user.email).not.toBe(p.email);
      const exp = await api(A).get('/account/export').expect(200);
      expect(exp.body.attendance.some((r: any) => r.membershipId === p.membershipId)).toBe(true);
      expect(JSON.stringify(exp.body.members)).not.toContain(p.email);
    });
  });

  describe('istek sınırı', () => {
    let limited: INestApplication;

    beforeAll(async () => {
      limited = await createTestApp({ rateLimiter: new MemoryRateLimiter() });
    });
    afterAll(() => limited.close());

    it('aynı e-postaya çok sayıda giriş denemesi 429 döner', async () => {
      const email = uniqueEmail('kaba-kuvvet');
      for (let i = 0; i < 10; i++) {
        await request(limited.getHttpServer()).post('/auth/login').send({ email, password: 'yanlis-parola' }).expect(401);
      }
      const res = await request(limited.getHttpServer()).post('/auth/login').send({ email, password: 'yanlis-parola' }).expect(429);
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      expect(res.body.message).toContain('Çok fazla deneme');
      // Başka e-posta etkilenmez.
      await request(limited.getHttpServer()).post('/auth/login').send({ email: uniqueEmail('baska'), password: 'yanlis-parola' }).expect(401);
    });

    it('parola sıfırlama isteği sınırlıdır', async () => {
      const email = uniqueEmail('sifirla');
      for (let i = 0; i < 5; i++) {
        await request(limited.getHttpServer()).post('/auth/password/forgot').send({ email }).expect(200);
      }
      await request(limited.getHttpServer()).post('/auth/password/forgot').send({ email }).expect(429);
    });
  });
});
